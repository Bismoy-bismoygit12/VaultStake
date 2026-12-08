'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Coins,
  ExternalLink,
  Globe,
  History,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { TokenDetectionResult, TokenRegistryStatusType } from '@staking/shared';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface AdminTokenRow {
  id: string;
  networkId: string;
  ticker: string;
  normalizedIdentifier: string;
  name: string;
  logoUrl: string;
  description: string;
  contractAddress: string | null;
  tokenDecimals: number;
  tokenType: 'NATIVE' | 'CONTRACT';
  tokenStandard: string;
  explorerContractUrl: string | null;
  tokenStatus: TokenRegistryStatusType;
  isVerified: boolean;
  isPublished: boolean;
  allowNewStaking: boolean;
  allowUnstaking: boolean;
  allowRewardClaim: boolean;
  minStake: string;
  maxStake: string;
  referenceUsdPrice: string;
  priceStatus: string;
  marketDataSource: string | null;
  coingeckoId: string | null;
  marketPairSymbol: string | null;
  websiteUrl: string | null;
  detectedName: string | null;
  detectedSymbol: string | null;
  detectedDecimals: number | null;
  detectedTotalSupply: string | null;
  contractVerifiedSource: string | null;
  verificationError: string | null;
  network: { id: string; name: string; code: string; networkType: string; isTestnet: boolean };
  _count?: { positions: number; stakingPools: number };
  verificationLogs?: Array<{ id: string; stepStatus: string; errorReason: string | null; createdAt: string }>;
}

const STATUS_BADGE: Record<string, 'success' | 'warning' | 'danger' | 'muted' | 'primary'> = {
  ACTIVE: 'success',
  VERIFIED: 'primary',
  DRAFT: 'muted',
  PENDING_VERIFICATION: 'warning',
  INACTIVE: 'warning',
  VERIFICATION_FAILED: 'danger',
  ARCHIVED: 'danger',
};

export default function AdminTokensPage() {
  const { notify } = useAdmin();
  const [tokens, setTokens] = useState<AdminTokenRow[]>([]);
  const [networks, setNetworks] = useState<Array<{ id: string; name: string; code: string; networkType: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'ALL' | 'PUBLISHED' | 'VERIFIED' | 'DRAFT' | 'DISABLED' | 'FAILED'>('ALL');
  const [showAdd, setShowAdd] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<TokenDetectionResult | null>(null);
  const [editing, setEditing] = useState<AdminTokenRow | null>(null);

  const [step1Form, setStep1Form] = useState({ networkId: '', identifier: '' });
  const [reviewForm, setReviewForm] = useState({
    ticker: '',
    name: '',
    tokenDecimals: 18,
    logoUrl: '',
    description: '',
    websiteUrl: '',
    coingeckoId: '',
    marketPairSymbol: '',
    minStake: '0.01',
    maxStake: '1000000',
    saveAsDraft: true,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [toks, nets] = await Promise.all([
        apiFetch<AdminTokenRow[]>('/admin/web3/tokens'),
        apiFetch<Array<{ id: string; name: string; code: string; networkType: string }>>('/admin/web3/networks'),
      ]);
      setTokens(toks);
      setNetworks(nets);
      if (!step1Form.networkId && nets[0]) {
        setStep1Form((prev) => ({ ...prev, networkId: nets[0]!.id }));
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load coins');
    } finally {
      setLoading(false);
    }
  }, [notify, step1Form.networkId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleAutoDetect(e: React.FormEvent) {
    e.preventDefault();
    setDetecting(true);
    setDetected(null);
    try {
      const res = await apiFetch<TokenDetectionResult>('/admin/web3/tokens/detect', {
        method: 'POST',
        body: JSON.stringify(step1Form),
      });
      setDetected(res);
      setReviewForm((prev) => ({
        ...prev,
        ticker: res.detectedSymbol || prev.ticker,
        name: res.detectedName || prev.name,
        tokenDecimals: res.detectedDecimals ?? 18,
      }));
      if (res.isStandardCompliant) {
        notify('success', `Detected verified ${res.tokenStandard} coin: ${res.detectedSymbol ?? res.contractAddress}`);
      } else {
        notify('error', res.error || 'Contract detected with compatibility warnings.');
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Token detection failed');
    } finally {
      setDetecting(false);
    }
  }

  async function handleRegisterCoin(e: React.FormEvent) {
    e.preventDefault();
    if (!detected) return;
    try {
      const isNative = detected.tokenStandard === 'NATIVE';
      await apiFetch('/admin/web3/tokens', {
        method: 'POST',
        body: JSON.stringify({
          networkId: detected.networkId,
          ticker: reviewForm.ticker,
          name: reviewForm.name,
          contractAddress: isNative ? null : detected.contractAddress,
          tokenDecimals: Number(reviewForm.tokenDecimals),
          logoUrl: reviewForm.logoUrl.trim(),
          tokenType: isNative ? 'NATIVE' : 'CONTRACT',
          tokenStandard: detected.tokenStandard,
          explorerContractUrl: detected.explorerContractUrl,
          description: reviewForm.description || `${reviewForm.name} on ${detected.networkName}`,
          websiteUrl: reviewForm.websiteUrl.trim() || null,
          coingeckoId: reviewForm.coingeckoId.trim() || null,
          marketPairSymbol: reviewForm.marketPairSymbol.trim() || null,
          minStake: reviewForm.minStake,
          maxStake: reviewForm.maxStake,
          saveAsDraft: reviewForm.saveAsDraft,
          detectedName: detected.detectedName,
          detectedSymbol: detected.detectedSymbol,
          detectedDecimals: detected.detectedDecimals,
          detectedTotalSupply: detected.detectedTotalSupply,
          detectedStandard: detected.tokenStandard,
          bytecodeHash: detected.bytecodeHash,
          contractVerifiedSource: detected.contractVerifiedSource,
          isStandardCompliant: detected.isStandardCompliant,
        }),
      });
      notify('success', 'Coin saved. Next step: Publish coin and/or configure verified staking pools.');
      setShowAdd(false);
      setDetected(null);
      setStep1Form((p) => ({ ...p, identifier: '' }));
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to save coin');
    }
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    try {
      await apiFetch(`/admin/web3/tokens/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editing.name,
          ticker: editing.ticker,
          logoUrl: editing.logoUrl,
          description: editing.description,
          websiteUrl: editing.websiteUrl || null,
          coingeckoId: editing.coingeckoId || null,
          marketPairSymbol: editing.marketPairSymbol || null,
        }),
      });
      notify('success', `${editing.ticker} metadata updated.`);
      setEditing(null);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update coin');
    }
  }

  async function verifyToken(id: string) {
    try {
      await apiFetch(`/admin/web3/tokens/${id}/verify`, { method: 'POST' });
      notify('success', 'On-chain token verification passed!');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Verification failed');
      await load();
    }
  }

  async function publishCoin(id: string) {
    try {
      await apiFetch(`/admin/web3/tokens/${id}/publish`, { method: 'POST' });
      notify('success', 'Coin published to user-facing catalog!');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Publish failed');
    }
  }

  async function disableCoin(id: string) {
    try {
      await apiFetch(`/admin/web3/tokens/${id}/disable`, { method: 'POST' });
      notify('success', 'Coin disabled (existing user positions, exit & rewards remain preserved).');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Disable failed');
    }
  }

  async function syncMarket(id: string) {
    try {
      const res = await apiFetch<{ available: boolean; priceUsd: string | null; source: string | null; reason?: string }>(
        `/admin/web3/tokens/${id}/sync-market`,
        { method: 'POST' }
      );
      notify(res.available ? 'success' : 'warning', res.available ? `Price synced: $${res.priceUsd} (${res.source})` : res.reason || 'Market Data Unavailable');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Market sync failed');
    }
  }

  const publishedCount = tokens.filter((t) => t.isPublished && t.tokenStatus === 'ACTIVE').length;
  const verifiedUnpubCount = tokens.filter((t) => t.isVerified && !t.isPublished).length;
  const draftCount = tokens.filter((t) => t.tokenStatus === 'DRAFT' || t.tokenStatus === 'PENDING_VERIFICATION').length;
  const disabledCount = tokens.filter((t) => t.tokenStatus === 'INACTIVE' || t.tokenStatus === 'ARCHIVED').length;

  const filtered = tokens.filter((t) => {
    if (tab === 'PUBLISHED') return t.isPublished && t.tokenStatus === 'ACTIVE';
    if (tab === 'VERIFIED') return t.isVerified && !t.isPublished;
    if (tab === 'DRAFT') return t.tokenStatus === 'DRAFT' || t.tokenStatus === 'PENDING_VERIFICATION';
    if (tab === 'DISABLED') return t.tokenStatus === 'INACTIVE' || t.tokenStatus === 'ARCHIVED';
    if (tab === 'FAILED') return t.tokenStatus === 'VERIFICATION_FAILED';
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Coin Management</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Add coins dynamically via on-chain detection, review detected metadata vs overrides, verify ERC-20/SPL/IBC compliance, map market feeds & publish cleanly.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => { setShowAdd((v) => !v); setDetected(null); }}>
          <Plus className="h-4 w-4" />
          <span>{showAdd ? 'Close Wizard' : 'Add New Coin'}</span>
        </Button>
      </div>

      {/* KPI Metrics */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Total Coins" value={String(tokens.length)} />
        <StatCard label="Published" value={String(publishedCount)} valueTone="success" />
        <StatCard label="Verified (Draft)" value={String(verifiedUnpubCount)} valueTone="primary" />
        <StatCard label="Draft / Pending" value={String(draftCount)} />
        <StatCard label="Disabled" value={String(disabledCount)} />
      </div>

      {/* Add New Coin Wizard */}
      {showAdd ? (
        <Card className="border-[var(--primary)]/40 p-5 space-y-4">
          <div className="border-b border-[var(--border)] pb-3">
            <h2 className="text-sm font-semibold">Add New Coin — Step 1: Network & Contract Auto-Detection</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Enter the contract address (EVM), mint address (Solana), or denom (Cosmos). The backend queries live RPC bytecode & metadata functions.
            </p>
          </div>

          <form onSubmit={handleAutoDetect} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label>
              <span>Blockchain Network *</span>
              <select
                value={step1Form.networkId}
                onChange={(e) => setStep1Form({ ...step1Form, networkId: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              >
                {networks.map((n) => (
                  <option key={n.id} value={n.id}>{n.name} ({n.code})</option>
                ))}
              </select>
            </label>
            <label className="sm:col-span-2">
              <span>Token Contract Address / Mint / Denom (or NATIVE:SYMBOL) *</span>
              <div className="mt-1 flex gap-2">
                <input
                  required
                  value={step1Form.identifier}
                  onChange={(e) => setStep1Form({ ...step1Form, identifier: e.target.value })}
                  placeholder="0x... contract address"
                  className="h-9 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 font-mono"
                />
                <Button type="submit" variant="primary" size="sm" disabled={detecting}>
                  <Search className="h-3.5 w-3.5" />
                  <span>{detecting ? 'Detecting...' : 'Auto-Detect'}</span>
                </Button>
              </div>
            </label>
          </form>

          {detected ? (
            <div className="space-y-4 border-t border-[var(--border)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--primary)]">
                  Step 2: Admin Review — Detected Blockchain Telemetry vs Display Overrides
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={detected.isStandardCompliant ? 'success' : 'danger'}>
                    {detected.isStandardCompliant ? `${detected.tokenStandard} Verified` : 'Check Warnings'}
                  </Badge>
                  {detected.contractVerifiedSource ? <Badge tone="primary">{detected.contractVerifiedSource}</Badge> : null}
                  {detected.duplicateAssetId ? <Badge tone="danger">Duplicate Already Registered</Badge> : null}
                </div>
              </div>

              {detected.error ? (
                <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-xs text-[var(--danger)]">
                  {detected.error}
                </div>
              ) : null}

              <div className="grid gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-xs sm:grid-cols-3">
                <div><span className="text-[var(--text-muted)]">Detected Symbol:</span> <strong>{detected.detectedSymbol ?? '—'}</strong></div>
                <div><span className="text-[var(--text-muted)]">Detected Name:</span> <strong>{detected.detectedName ?? '—'}</strong></div>
                <div><span className="text-[var(--text-muted)]">Detected Decimals:</span> <strong>{detected.detectedDecimals ?? '—'}</strong></div>
                <div><span className="text-[var(--text-muted)]">Total Supply:</span> <strong className="tabular-nums">{detected.detectedTotalSupply ?? '—'}</strong></div>
                <div><span className="text-[var(--text-muted)]">Chain ID:</span> <strong>{detected.chainId ?? detected.networkCode}</strong></div>
                <div><span className="text-[var(--text-muted)]">Bytecode Hash:</span> <span className="font-mono">{detected.bytecodeHash ? `${detected.bytecodeHash.slice(0, 12)}...` : '—'}</span></div>
              </div>

              <form onSubmit={handleRegisterCoin} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                <label>
                  <span>Display Symbol</span>
                  <input required value={reviewForm.ticker} onChange={(e) => setReviewForm({ ...reviewForm, ticker: e.target.value.toUpperCase() })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>Display Name</span>
                  <input required value={reviewForm.name} onChange={(e) => setReviewForm({ ...reviewForm, name: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>Decimals</span>
                  <input required type="number" value={reviewForm.tokenDecimals} onChange={(e) => setReviewForm({ ...reviewForm, tokenDecimals: Number(e.target.value) })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>Logo URL / Path</span>
                  <input value={reviewForm.logoUrl} onChange={(e) => setReviewForm({ ...reviewForm, logoUrl: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>CoinGecko ID (Market Map)</span>
                  <input value={reviewForm.coingeckoId} onChange={(e) => setReviewForm({ ...reviewForm, coingeckoId: e.target.value })} placeholder="e.g. usd-coin" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>Exchange Pair Map (Optional)</span>
                  <input value={reviewForm.marketPairSymbol} onChange={(e) => setReviewForm({ ...reviewForm, marketPairSymbol: e.target.value.toUpperCase() })} placeholder="e.g. VLTS/USDT" className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label className="sm:col-span-2">
                  <span>Description</span>
                  <input value={reviewForm.description} onChange={(e) => setReviewForm({ ...reviewForm, description: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <label>
                  <span>Official Website</span>
                  <input value={reviewForm.websiteUrl} onChange={(e) => setReviewForm({ ...reviewForm, websiteUrl: e.target.value })} placeholder="https://..." className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
                </label>
                <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
                  <Button type="submit" variant="primary" size="sm" disabled={Boolean(detected.duplicateAssetId)}>
                    Save Coin ({detected.isStandardCompliant ? 'Verified Draft' : 'Draft'})
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setDetected(null)}>
                    Cancel
                  </Button>
                </div>
              </form>
            </div>
          ) : null}
        </Card>
      ) : null}

      {editing ? (
        <Card className="border-[var(--primary)]/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Edit Coin Metadata: {editing.ticker} ({editing.network.name})</h2>
            <button type="button" onClick={() => setEditing(null)}><X className="h-4 w-4" /></button>
          </div>
          <form onSubmit={saveEdit} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label>
              <span>Display Name {editing.detectedName ? `(Detected: ${editing.detectedName})` : ''}</span>
              <input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Symbol</span>
              <input value={editing.ticker} onChange={(e) => setEditing({ ...editing, ticker: e.target.value.toUpperCase() })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Logo URL</span>
              <input value={editing.logoUrl} onChange={(e) => setEditing({ ...editing, logoUrl: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>CoinGecko ID</span>
              <input value={editing.coingeckoId ?? ''} onChange={(e) => setEditing({ ...editing, coingeckoId: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Market Pair Mapping</span>
              <input value={editing.marketPairSymbol ?? ''} onChange={(e) => setEditing({ ...editing, marketPairSymbol: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label>
              <span>Website URL</span>
              <input value={editing.websiteUrl ?? ''} onChange={(e) => setEditing({ ...editing, websiteUrl: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <label className="sm:col-span-3">
              <span>Description</span>
              <input value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5" />
            </label>
            <div className="sm:col-span-3 flex gap-2">
              <Button type="submit" variant="primary" size="sm">Save Overrides</Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>Close</Button>
            </div>
          </form>
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'PUBLISHED', 'VERIFIED', 'DRAFT', 'DISABLED', 'FAILED'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${tab === t ? 'bg-[var(--primary)] text-[var(--primary-text)]' : 'bg-[var(--chip)] text-[var(--text-muted)]'}`}
          >
            {t}
          </button>
        ))}
      </div>

      <Card className="p-4">
        {loading ? (
          <TableSkeleton rows={5} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Coin & Identifier</th>
                  <th className="px-2 py-2 font-normal">Network / Standard</th>
                  <th className="px-2 py-2 font-normal">Status</th>
                  <th className="px-2 py-2 font-normal">Market Price</th>
                  <th className="px-2 py-2 text-center font-normal">Pools / Staking</th>
                  <th className="py-2 pl-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((t) => (
                  <tr key={t.id} className="hover:bg-[var(--panel-hover)]">
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2 font-semibold">
                        <Coins className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                        <span>{t.ticker}</span>
                        <span className="font-normal text-[var(--text-muted)]">{t.name}</span>
                      </div>
                      {t.contractAddress ? (
                        <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-[var(--text-muted)]">
                          <span>{t.contractAddress.slice(0, 10)}...{t.contractAddress.slice(-6)}</span>
                          {t.explorerContractUrl ? (
                            <a href={t.explorerContractUrl} target="_blank" rel="noreferrer" className="text-[var(--primary)]">
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <div>{t.network?.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{t.tokenStandard} · {t.tokenDecimals} dec</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <div className="flex flex-wrap gap-1">
                        <Badge tone={STATUS_BADGE[t.tokenStatus] ?? 'muted'}>
                          {t.isPublished && t.tokenStatus === 'ACTIVE' ? 'PUBLISHED' : t.tokenStatus}
                        </Badge>
                        {t.isVerified ? <Badge tone="success">Verified</Badge> : null}
                      </div>
                      {t.verificationError ? (
                        <div className="mt-0.5 max-w-[180px] truncate text-[10px] text-[var(--danger)]" title={t.verificationError}>
                          {t.verificationError}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-2 py-3">
                      {t.priceStatus === 'LIVE' || t.priceStatus === 'STALE' ? (
                        <div>
                          <div className="font-semibold tabular-nums">${Number(t.referenceUsdPrice).toLocaleString(undefined, { maximumFractionDigits: 6 })}</div>
                          <div className="text-[10px] text-[var(--text-muted)]">{t.marketDataSource || t.priceStatus}</div>
                        </div>
                      ) : (
                        <span className="text-[var(--text-muted)]">Unavailable</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 text-center">
                      <div>{t._count?.stakingPools ?? 0} pool(s)</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Stake: {t.allowNewStaking ? 'ON' : 'OFF'}
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button variant="ghost" size="sm" onClick={() => setEditing(t)}>Edit</Button>
                        <Button variant="secondary" size="sm" onClick={() => void verifyToken(t.id)}>
                          <ShieldCheck className="h-3 w-3" />
                          <span>Verify</span>
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => void syncMarket(t.id)}>
                          <RefreshCw className="h-3 w-3" />
                          <span>Price</span>
                        </Button>
                        {!t.isPublished ? (
                          <Button variant="primary" size="sm" disabled={!t.isVerified} onClick={() => void publishCoin(t.id)}>
                            <Globe className="h-3 w-3" />
                            <span>Publish</span>
                          </Button>
                        ) : (
                          <Button variant="danger" size="sm" onClick={() => void disableCoin(t.id)}>
                            <History className="h-3 w-3" />
                            <span>Disable</span>
                          </Button>
                        )}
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
