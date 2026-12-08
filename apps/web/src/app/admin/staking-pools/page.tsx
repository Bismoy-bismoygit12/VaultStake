'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Globe,
  Layers,
  PauseCircle,
  PlayCircle,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  bpsToPercent,
  validateStakingTiers,
  type PoolContractCompatibilityReport,
  type StakingPoolTier,
} from '@staking/shared';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface AdminPoolRow {
  id: string;
  poolName: string;
  poolDescription: string | null;
  stakingModel: 'FLEXIBLE' | 'FIXED';
  contractAddress: string;
  adapterKey: string;
  stakeMethod: string;
  unstakeMethod: string;
  claimMethod: string | null;
  lockDurationSec: number;
  unbondingDurationSec: number;
  earlyWithdrawalRules: string | null;
  minAmount: string;
  maxAmount: string | null;
  maxCapacity: string | null;
  estimatedApyBps: number;
  rewardTokenSymbol: string | null;
  rewardFundingInfo: string | null;
  contractVerificationStatus: 'PENDING_REVIEW' | 'COMPATIBLE' | 'UNSUPPORTED';
  riskCategory: string;
  isVerified: boolean;
  status: string;
  isVisible: boolean;
  tiersJson?: StakingPoolTier[];
  verificationReportJson?: PoolContractCompatibilityReport | null;
  network: { name: string; code: string; isTestnet: boolean };
  asset: { ticker: string; name: string; isPublished: boolean };
}

interface ApprovedAdapter {
  key: string;
  label: string;
  ecosystem: string;
  stakingModel: 'FLEXIBLE' | 'FIXED';
  defaultStakeMethod: string;
  defaultUnstakeMethod: string;
  defaultClaimMethod: string | null;
}

const DURATION_PRESETS_SEC = [
  { label: 'Flexible (No Lock)', sec: 0 },
  { label: '7 Days', sec: 7 * 86400 },
  { label: '14 Days', sec: 14 * 86400 },
  { label: '30 Days', sec: 30 * 86400 },
  { label: '60 Days', sec: 60 * 86400 },
  { label: '90 Days', sec: 90 * 86400 },
  { label: '180 Days', sec: 180 * 86400 },
  { label: '365 Days', sec: 365 * 86400 },
];

export default function AdminStakingPoolsPage() {
  const { notify } = useAdmin();
  const [pools, setPools] = useState<AdminPoolRow[]>([]);
  const [networks, setNetworks] = useState<Array<{ id: string; name: string }>>([]);
  const [tokens, setTokens] = useState<Array<{ id: string; ticker: string; name: string; networkId: string }>>([]);
  const [adapters, setAdapters] = useState<ApprovedAdapter[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [inspectReport, setInspectReport] = useState<{ pool: AdminPoolRow; report: PoolContractCompatibilityReport } | null>(null);

  const [tiers, setTiers] = useState<StakingPoolTier[]>([]);
  const [form, setForm] = useState({
    networkId: '',
    assetId: '',
    poolName: '',
    poolDescription: '',
    stakingModel: 'FLEXIBLE' as 'FLEXIBLE' | 'FIXED',
    adapterKey: 'evm_flexible_staking',
    contractAddress: '',
    stakeMethod: 'stake',
    unstakeMethod: 'unstake',
    claimMethod: 'claimRewards',
    lockDurationSec: 0,
    unbondingDurationSec: 86400,
    earlyWithdrawalRules: '',
    minAmount: '0.01',
    maxAmount: '',
    maxCapacity: '',
    estimatedApyBps: 500,
    rewardTokenSymbol: '',
    rewardTokenAddress: '',
    rewardFundingInfo: 'Smart-contract reward vault reserves',
    riskCategory: 'LOW' as 'LOW' | 'MEDIUM' | 'HIGH',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, n, t, a] = await Promise.all([
        apiFetch<AdminPoolRow[]>('/admin/web3/pools'),
        apiFetch<Array<{ id: string; name: string }>>('/admin/web3/networks'),
        apiFetch<Array<{ id: string; ticker: string; name: string; networkId: string }>>('/admin/web3/tokens'),
        apiFetch<ApprovedAdapter[]>('/admin/web3/pools/adapters'),
      ]);
      setPools(p);
      setNetworks(n);
      setTokens(t);
      setAdapters(a);
      setForm((prev) => ({
        ...prev,
        assetId: prev.assetId || t[0]?.id || '',
        networkId: prev.networkId || t[0]?.networkId || n[0]?.id || '',
      }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load pools');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  function onAdapterChange(key: string) {
    const found = adapters.find((a) => a.key === key);
    if (!found) {
      setForm({ ...form, adapterKey: key });
      return;
    }
    setForm({
      ...form,
      adapterKey: key,
      stakingModel: found.stakingModel,
      stakeMethod: found.defaultStakeMethod,
      unstakeMethod: found.defaultUnstakeMethod,
      claimMethod: found.defaultClaimMethod ?? '',
    });
  }

  function onAssetChange(assetId: string) {
    const selected = tokens.find((tok) => tok.id === assetId);
    setForm((prev) => ({
      ...prev,
      assetId,
      networkId: selected?.networkId ?? prev.networkId,
    }));
  }

  async function verifyPool(pool: AdminPoolRow) {
    try {
      const res = await apiFetch<{ report: PoolContractCompatibilityReport }>(`/admin/web3/pools/${pool.id}/verify`, {
        method: 'POST',
      });
      setInspectReport({ pool, report: res.report });
      notify('success', `${pool.poolName} verified: ${res.report.status}. Ready to publish.`);
      await load();
    } catch (err: any) {
      notify('error', err instanceof Error ? err.message : 'Contract compatibility verification failed');
      try {
        const refreshed = await apiFetch<AdminPoolRow[]>('/admin/web3/pools');
        setPools(refreshed);
        const updatedPool = refreshed.find((row) => row.id === pool.id);
        if (updatedPool?.verificationReportJson) {
          setInspectReport({ pool: updatedPool, report: updatedPool.verificationReportJson });
        }
      } catch {
        await load();
      }
    }
  }

  async function publishPool(id: string) {
    try {
      await apiFetch(`/admin/web3/pools/${id}/publish`, { method: 'POST' });
      notify('success', 'Staking pool published live for users!');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Publish failed');
    }
  }

  async function togglePause(id: string) {
    try {
      await apiFetch(`/admin/web3/pools/${id}/pause`, { method: 'POST' });
      notify('success', 'Pool availability updated.');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Status toggle failed');
    }
  }

  async function createPool(e: React.FormEvent) {
    e.preventDefault();
    const tierCheck = validateStakingTiers(tiers);
    if (!tierCheck.valid) {
      notify('error', tierCheck.error || 'Invalid amount tiers');
      return;
    }

    try {
      await apiFetch('/admin/web3/pools', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          claimMethod: form.claimMethod.trim() || null,
          maxAmount: form.maxAmount.trim() || null,
          maxCapacity: form.maxCapacity.trim() || null,
          rewardTokenSymbol: form.rewardTokenSymbol.trim() || null,
          rewardTokenAddress: form.rewardTokenAddress.trim() || null,
          earlyWithdrawalRules: form.earlyWithdrawalRules.trim() || null,
          supportedDurationsSec: [form.lockDurationSec],
          tiers,
        }),
      });
      notify('success', 'Staking pool saved cleanly. Run "Verify Contract" before publishing.');
      setShowAdd(false);
      setTiers([]);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create pool');
    }
  }

  const activeCount = pools.filter((p) => p.status === 'ACTIVE').length;
  const pausedCount = pools.filter((p) => p.status === 'PAUSED').length;
  const pendingReviewCount = pools.filter((p) => p.contractVerificationStatus !== 'COMPATIBLE').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Staking Pool Management</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Configure independent Flexible/Fixed pools per coin with approved contract adapters, tier validation & compatibility checks.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-4 w-4" />
          <span>{showAdd ? 'Close Form' : 'Create Staking Pool'}</span>
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Pools" value={String(pools.length)} />
        <StatCard label="Active / Published" value={String(activeCount)} valueTone="success" />
        <StatCard label="Pending / Unsupported" value={String(pendingReviewCount)} valueTone={pendingReviewCount > 0 ? 'primary' : 'default'} />
        <StatCard label="Paused" value={String(pausedCount)} />
      </div>

      {showAdd ? (
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-semibold">Create New Staking Pool</h2>
          <form onSubmit={createPool} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label>
              <span>Pool Name *</span>
              <input required value={form.poolName} onChange={(e) => setForm({ ...form, poolName: e.target.value })} placeholder="e.g. VLTS 30-Day Fixed" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Blockchain Network *</span>
              <select value={form.networkId} onChange={(e) => setForm({ ...form, networkId: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                {networks.map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Associated Coin *</span>
              <select value={form.assetId} onChange={(e) => onAssetChange(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                {tokens.map((t) => (
                  <option key={t.id} value={t.id}>{t.ticker} — {t.name}</option>
                ))}
              </select>
            </label>

            <label>
              <span>Approved Contract Adapter *</span>
              <select value={form.adapterKey} onChange={(e) => onAdapterChange(e.target.value)} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                {adapters.map((a) => (
                  <option key={a.key} value={a.key}>{a.label}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Staking Model</span>
              <select value={form.stakingModel} onChange={(e) => setForm({ ...form, stakingModel: e.target.value as 'FLEXIBLE' | 'FIXED' })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                <option value="FLEXIBLE">Flexible Staking</option>
                <option value="FIXED">Fixed-Term Lock Staking</option>
              </select>
            </label>
            <label>
              <span>Lock Duration</span>
              <select value={form.lockDurationSec} onChange={(e) => setForm({ ...form, lockDurationSec: Number(e.target.value) })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                {DURATION_PRESETS_SEC.map((d) => (
                  <option key={d.sec} value={d.sec}>{d.label}</option>
                ))}
              </select>
            </label>

            <label className="sm:col-span-2">
              <span>Staking Smart Contract Address *</span>
              <input required value={form.contractAddress} onChange={(e) => setForm({ ...form, contractAddress: e.target.value })} placeholder="0x..." className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono" />
            </label>
            <label>
              <span>Est. APY (bps: 500 = 5.00%)</span>
              <input type="number" value={form.estimatedApyBps} onChange={(e) => setForm({ ...form, estimatedApyBps: Number(e.target.value) })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>

            <label>
              <span>Min Stake Amount</span>
              <input value={form.minAmount} onChange={(e) => setForm({ ...form, minAmount: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Max Stake Amount (Optional)</span>
              <input value={form.maxAmount} onChange={(e) => setForm({ ...form, maxAmount: e.target.value })} placeholder="Unlimited" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Unbonding / Withdrawal Delay (hours)</span>
              <input type="number" value={Math.round(form.unbondingDurationSec / 3600)} onChange={(e) => setForm({ ...form, unbondingDurationSec: Number(e.target.value) * 3600 })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>

            <label>
              <span>Reward Token Symbol</span>
              <input value={form.rewardTokenSymbol} onChange={(e) => setForm({ ...form, rewardTokenSymbol: e.target.value.toUpperCase() })} placeholder="Defaults to staked coin" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Reward Token Address (Optional)</span>
              <input value={form.rewardTokenAddress} onChange={(e) => setForm({ ...form, rewardTokenAddress: e.target.value })} placeholder="0x..." className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono" />
            </label>
            <label>
              <span>Risk Level</span>
              <select value={form.riskCategory} onChange={(e) => setForm({ ...form, riskCategory: e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5">
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
              </select>
            </label>

            <label className="sm:col-span-3">
              <span>Pool Description & Early Withdrawal Rules</span>
              <input value={form.earlyWithdrawalRules} onChange={(e) => setForm({ ...form, earlyWithdrawalRules: e.target.value })} placeholder="Contract withdrawal & maturity conditions..." className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>

            {/* Optional Non-Overlapping Tiers */}
            <div className="sm:col-span-3 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Amount Tiers (Optional, Validated Non-Overlapping)</span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    setTiers((prev) => [
                      ...prev,
                      {
                        name: `Tier ${prev.length + 1}`,
                        minAmount: '100',
                        maxAmount: null,
                        rewardRateBps: form.estimatedApyBps,
                        lockDurationSec: form.lockDurationSec,
                      },
                    ])
                  }
                >
                  + Add Tier
                </Button>
              </div>
              {tiers.map((tier, idx) => (
                <div key={idx} className="grid grid-cols-5 gap-2">
                  <input value={tier.name} placeholder="Name" onChange={(e) => setTiers((p) => p.map((x, i) => i === idx ? { ...x, name: e.target.value } : x))} className="h-8 rounded border border-[var(--border)] bg-[var(--panel)] px-2" />
                  <input value={tier.minAmount} placeholder="Min" onChange={(e) => setTiers((p) => p.map((x, i) => i === idx ? { ...x, minAmount: e.target.value } : x))} className="h-8 rounded border border-[var(--border)] bg-[var(--panel)] px-2" />
                  <input value={tier.maxAmount ?? ''} placeholder="Max (empty=open)" onChange={(e) => setTiers((p) => p.map((x, i) => i === idx ? { ...x, maxAmount: e.target.value || null } : x))} className="h-8 rounded border border-[var(--border)] bg-[var(--panel)] px-2" />
                  <input type="number" value={tier.rewardRateBps} placeholder="Rate bps" onChange={(e) => setTiers((p) => p.map((x, i) => i === idx ? { ...x, rewardRateBps: Number(e.target.value) } : x))} className="h-8 rounded border border-[var(--border)] bg-[var(--panel)] px-2" />
                  <Button type="button" variant="danger" size="sm" onClick={() => setTiers((p) => p.filter((_, i) => i !== idx))}>Remove</Button>
                </div>
              ))}
            </div>

            <div className="sm:col-span-3">
              <Button type="submit" variant="primary" size="sm">Create Staking Pool (Pending Review)</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {inspectReport ? (
        <Card className="border-[var(--primary)]/50 p-4 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">Contract Compatibility Report: {inspectReport.pool.poolName}</h2>
            <button type="button" onClick={() => setInspectReport(null)}><X className="h-4 w-4" /></button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Badge tone={inspectReport.report.status === 'COMPATIBLE' ? 'success' : 'danger'}>{inspectReport.report.status}</Badge>
            <Badge tone="primary">Adapter: {inspectReport.report.adapterKey}</Badge>
            <Badge tone="muted">Bytecode: {inspectReport.report.bytecodeSize} bytes</Badge>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 rounded border border-[var(--border)] bg-[var(--bg)] p-2.5">
            {Object.entries(inspectReport.report.capabilities).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between">
                <span className="text-[var(--text-muted)]">{k}:</span>
                <span className={v ? 'text-[var(--success)] font-semibold' : 'text-[var(--text-muted)]'}>{v ? 'YES' : 'NO'}</span>
              </div>
            ))}
          </div>
          {inspectReport.report.reasons.length > 0 ? (
            <ul className="list-disc pl-5 text-[var(--danger)]">
              {inspectReport.report.reasons.map((r, idx) => <li key={idx}>{r}</li>)}
            </ul>
          ) : null}
        </Card>
      ) : null}

      <Card className="p-4">
        {loading ? (
          <TableSkeleton rows={5} />
        ) : pools.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-muted)]">
            No staking pools configured yet. Add one above, verify its smart contract compatibility, and publish it cleanly.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Pool & Contract</th>
                  <th className="px-2 py-2 font-normal">Coin / Network</th>
                  <th className="px-2 py-2 font-normal">Model / Lock</th>
                  <th className="px-2 py-2 text-right font-normal">Est. APY</th>
                  <th className="px-2 py-2 font-normal">Contract Check / Status</th>
                  <th className="py-2 pl-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {pools.map((p) => (
                  <tr key={p.id} className="hover:bg-[var(--panel-hover)]">
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2 font-semibold">
                        <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                        <span>{p.poolName}</span>
                      </div>
                      <div title={p.contractAddress} className="font-mono text-[10px] text-[var(--text-muted)]">
                        {p.adapterKey} · {p.contractAddress.slice(0, 10)}...{p.contractAddress.slice(-6)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <div>{p.asset?.ticker} {p.asset?.isPublished ? '' : '(Unpublished)'}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{p.network?.name}</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <div>{p.stakingModel}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {p.lockDurationSec > 0 ? `${Math.round(p.lockDurationSec / 86400)}d lock` : 'Flexible'} · {Math.round(p.unbondingDurationSec / 3600)}h unbond
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 text-right font-semibold text-[var(--success)] tabular-nums">
                      {bpsToPercent(p.estimatedApyBps)}%
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={p.contractVerificationStatus === 'COMPATIBLE' ? 'success' : p.contractVerificationStatus === 'UNSUPPORTED' ? 'danger' : 'warning'}>
                          {p.contractVerificationStatus}
                        </Badge>
                        <Badge tone={p.status === 'ACTIVE' ? 'success' : p.status === 'PAUSED' ? 'warning' : 'muted'}>
                          {p.status}
                        </Badge>
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button variant="secondary" size="sm" onClick={() => void verifyPool(p)}>
                          <ShieldCheck className="h-3 w-3" />
                          <span>Verify Contract</span>
                        </Button>
                        {p.verificationReportJson ? (
                          <Button variant="ghost" size="sm" onClick={() => setInspectReport({ pool: p, report: p.verificationReportJson! })}>
                            Report
                          </Button>
                        ) : null}
                        {p.status !== 'ACTIVE' ? (
                          <Button variant="primary" size="sm" disabled={!p.isVerified} onClick={() => void publishPool(p.id)}>
                            <Globe className="h-3 w-3" />
                            <span>Publish</span>
                          </Button>
                        ) : (
                          <Button variant="secondary" size="sm" onClick={() => void togglePause(p.id)}>
                            <PauseCircle className="h-3 w-3" />
                            <span>Pause</span>
                          </Button>
                        )}
                        {p.status === 'PAUSED' ? (
                          <Button variant="primary" size="sm" onClick={() => void togglePause(p.id)}>
                            <PlayCircle className="h-3 w-3" />
                            <span>Resume</span>
                          </Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
