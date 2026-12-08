'use client';

import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { bpsToPercent } from '@staking/shared';
import { useAdmin } from '@/components/admin/AdminContext';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { API_BASE_URL, apiFetch } from '@/lib/api';

export default function AdminStakingOpsPage() {
  const { notify } = useAdmin();
  const [assets, setAssets] = useState<Array<Record<string, unknown>>>([]);
  const [apyRequests, setApyRequests] = useState<Array<Record<string, unknown>>>([]);
  const [validators, setValidators] = useState<Array<Record<string, unknown>>>([]);
  const [ops, setOps] = useState<{ stakeReqs: Array<Record<string, unknown>> } | null>(null);
  const [rewardRecs, setRewardRecs] = useState<Array<Record<string, unknown>>>([]);
  const [ledgerRecs, setLedgerRecs] = useState<Array<Record<string, unknown>>>([]);

  const [apyAssetId, setApyAssetId] = useState('');
  const [apyGross, setApyGross] = useState('750');
  const [apyNet, setApyNet] = useState('650');
  const [apyReason, setApyReason] = useState('');

  function loadAll() {
    Promise.all([
      apiFetch<Array<Record<string, unknown>>>('/admin/assets'),
      apiFetch<Array<Record<string, unknown>>>('/admin/apy/override-requests'),
      apiFetch<Array<Record<string, unknown>>>('/admin/validators'),
      apiFetch<{ stakeReqs: Array<Record<string, unknown>> }>('/admin/operations').catch(() => ({
        stakeReqs: [],
      })),
      apiFetch<Array<Record<string, unknown>>>('/admin/reconciliation/rewards').catch(() => []),
      apiFetch<Array<Record<string, unknown>>>('/admin/reconciliation/ledger').catch(() => []),
    ])
      .then(([a, r, v, o, rr, lr]) => {
        setAssets(a);
        setApyRequests(r);
        setValidators(v);
        setOps(o);
        setRewardRecs(rr);
        setLedgerRecs(lr);
        if (!apyAssetId && a[0]?.id) setApyAssetId(String(a[0].id));
      })
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load staking ops'));
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">Staking Engine & Reconciliation</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Assets, dual-approval APY overrides, validator health, operations retry, and ledger reconciliation.
          </p>
        </div>
        <a
          href={`${API_BASE_URL}/admin/reports/export.csv?type=staking_volume`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3.5 py-2 text-xs font-semibold"
        >
          <Download className="h-3.5 w-3.5" />
          <span>Export Staking CSV</span>
        </a>
      </div>

      {/* Assets & Pause Controls */}
      <section className="panel-card space-y-2.5 p-5 text-xs">
        <h2 className="text-sm font-semibold">Supported Staking Assets</h2>
        {assets.map((a) => (
          <div
            key={String(a.id)}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          >
            <div>
              <p className="font-bold">
                {String(a.name)} ({String(a.ticker)})
              </p>
              <p className="text-[11px] text-[var(--text-muted)]">
                Net APY: {bpsToPercent(Number(a.netApyBps))}% • Fee:{' '}
                {bpsToPercent(Number(a.platformFeeBps))}% • Unbonding: {String(a.unbondingHours)}h
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void apiFetch(`/admin/assets/${String(a.id)}`, {
                  method: 'PATCH',
                  body: JSON.stringify({
                    isPaused: !a.isPaused,
                    pauseReason: !a.isPaused ? 'Paused by administrator' : null,
                  }),
                })
                  .then(() => {
                    notify('success', 'Asset state updated.');
                    loadAll();
                  })
                  .catch((e) => notify('error', e instanceof Error ? e.message : 'Forbidden'))
              }
              className={`rounded-md px-3 py-1.5 font-semibold ${
                a.isPaused
                  ? 'bg-[var(--success)] text-[var(--primary-text)]'
                  : 'bg-[var(--primary)] text-[var(--primary-text)]'
              }`}
            >
              {a.isPaused ? 'Resume Staking' : 'Pause Staking'}
            </button>
          </div>
        ))}
      </section>

      {/* APY Override Dual Approval */}
      <section className="panel-card space-y-3 p-4 sm:p-5 text-xs">
        <h2 className="text-sm font-semibold">APY Override (Dual Approval)</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <select
            value={apyAssetId}
            onChange={(e) => setApyAssetId(e.target.value)}
            className="w-full min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          >
            {assets.map((a) => (
              <option key={String(a.id)} value={String(a.id)}>
                {String(a.ticker)}
              </option>
            ))}
          </select>
          <input
            type="number"
            value={apyGross}
            onChange={(e) => setApyGross(e.target.value)}
            placeholder="Gross bps"
            className="w-full min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="number"
            value={apyNet}
            onChange={(e) => setApyNet(e.target.value)}
            placeholder="Net bps"
            className="w-full min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
          <input
            type="text"
            value={apyReason}
            onChange={(e) => setApyReason(e.target.value)}
            placeholder="Reason (min 10 chars)"
            className="w-full min-w-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2"
          />
        </div>
        <button
          type="button"
          onClick={() =>
            void apiFetch('/admin/apy/override-requests', {
              method: 'POST',
              body: JSON.stringify({
                assetId: apyAssetId,
                grossApyBps: Number(apyGross),
                netApyBps: Number(apyNet),
                reason: apyReason,
              }),
            })
              .then(() => {
                setApyReason('');
                notify('success', 'Override request submitted for second-admin approval.');
                loadAll();
              })
              .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
          }
          className="rounded-md bg-[var(--primary)] px-4 py-2 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
        >
          Request APY Override
        </button>

        {apyRequests.map((req) => (
          <div
            key={String(req.id)}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
          >
            <span className="min-w-0 break-words">
              {String(req.reason)} — <strong>{String(req.status)}</strong>
            </span>
            {req.status === 'PENDING' ? (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch(`/admin/apy/override-requests/${String(req.id)}/review`, {
                      method: 'POST',
                      body: JSON.stringify({ approve: true }),
                    })
                      .then(loadAll)
                      .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
                  }
                  className="rounded-md bg-[var(--success)] px-3 py-1 font-semibold text-[var(--primary-text)]"
                >
                  Approve
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void apiFetch(`/admin/apy/override-requests/${String(req.id)}/review`, {
                      method: 'POST',
                      body: JSON.stringify({ approve: false }),
                    })
                      .then(loadAll)
                      .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
                  }
                  className="rounded bg-[var(--negative)] px-3 py-1 font-semibold text-white"
                >
                  Reject
                </button>
              </div>
            ) : null}
          </div>
        ))}
      </section>

      {/* Validators + Reconciliation */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 space-y-2.5 p-4 sm:p-5 text-xs">
          <h2 className="text-sm font-semibold">Validator Health</h2>
          {validators.map((v) => (
            <div
              key={String(v.id)}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
            >
              <div className="min-w-0">
                <p className="break-words font-semibold">{String(v.name)}</p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Uptime: {String(v.uptimePct)}% • Health: {String(v.healthStatus)}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  void apiFetch(`/admin/validators/${String(v.id)}/delegations`, {
                    method: 'PATCH',
                    body: JSON.stringify({ allowNewDelegations: !v.allowNewDelegations }),
                  })
                    .then(loadAll)
                    .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
                }
                className="shrink-0 whitespace-nowrap rounded border border-[var(--border-subtle)] px-3 py-1"
              >
                {v.allowNewDelegations ? 'Stop Delegations' : 'Allow Delegations'}
              </button>
            </div>
          ))}
        </section>

        <section className="panel-card min-w-0 space-y-3 p-4 sm:p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Reconciliation & Operations</h2>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  void apiFetch('/admin/reconciliation/ledger/run', { method: 'POST' })
                    .then(() => {
                      notify('success', 'Ledger reconciliation run completed.');
                      loadAll();
                    })
                    .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
                }
                className="rounded-md bg-[var(--primary)] px-3 py-1.5 font-semibold text-[var(--primary-text)] hover:bg-[var(--primary-hover)]"
              >
                Reconcile Ledger
              </button>
              <button
                type="button"
                onClick={() =>
                  void apiFetch('/admin/reconciliation/rewards/run', { method: 'POST' })
                    .then(() => {
                      notify('success', 'Reward reconciliation run completed.');
                      loadAll();
                    })
                    .catch((e) => notify('error', e instanceof Error ? e.message : 'Error'))
                }
                className="rounded-md bg-[var(--success)] px-3 py-1.5 font-semibold text-[var(--primary-text)]"
              >
                Reconcile Rewards
              </button>
            </div>
          </div>

          {ledgerRecs.map((r) => (
            <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--bg-canvas)] p-2.5">
              <span className="min-w-0">
                Ledger {String(r.reconcileDate).slice(0, 10)} (Matched: {String(r.matchedCount)})
              </span>
              <StatusBadge status={String(r.status)} />
            </div>
          ))}
          {rewardRecs.map((r) => (
            <div key={String(r.id)} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--bg-canvas)] p-2.5">
              <span className="min-w-0">
                Rewards {String(r.reconcileDate).slice(0, 10)} (Diff: {String(r.discrepancy)})
              </span>
              <StatusBadge status={String(r.status)} />
            </div>
          ))}
          {ops?.stakeReqs.slice(0, 5).map((op) => (
            <div key={String(op.id)} className="flex flex-wrap items-center justify-between gap-2 rounded bg-[var(--bg-canvas)] p-2.5">
              <span className="min-w-0">Op {String(op.id).slice(0, 8)} • {String(op.amount)}</span>
              <StatusBadge status={String(op.state)} />
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
