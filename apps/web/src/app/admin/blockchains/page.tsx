'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  History,
  Network,
  Plus,
  RefreshCw,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface AdminNetworkRow {
  id: string;
  code: string;
  name: string;
  chainId: number | null;
  chainIdentifier: string | null;
  networkType: 'EVM' | 'SOLANA' | 'COSMOS';
  nativeCurrencyName: string;
  nativeCurrencySymbol: string;
  nativeDecimals: number;
  explorerTxUrlTemplate: string;
  explorerAddressUrlTemplate: string | null;
  confirmationsRequired: number;
  isTestnet: boolean;
  status: 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'DEPRECATED' | 'TESTING';
  isUnderMaintenance: boolean;
  maintenanceMessage: string | null;
  rpcVerifiedAt: string | null;
  counts: { assets: number; stakingPools: number; transactionMonitors: number };
  rpcs: Array<{
    id: string;
    label: string;
    priority: number;
    lastLatencyMs: number | null;
    lastCheckedAt: string | null;
    lastError: string | null;
  }>;
  recentLogs: Array<{
    id: string;
    rpcLabel: string;
    ok: boolean;
    returnedChainId: number | null;
    returnedChainKey: string | null;
    blockNumber: string | null;
    latencyMs: number;
    errorReason: string | null;
    createdAt: string;
  }>;
}

export default function AdminBlockchainsPage() {
  const { notify } = useAdmin();
  const [networks, setNetworks] = useState<AdminNetworkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE' | 'TESTING'>('ALL');
  const [showAdd, setShowAdd] = useState(false);
  const [editing, setEditing] = useState<AdminNetworkRow | null>(null);
  const [logsNetwork, setLogsNetwork] = useState<AdminNetworkRow | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [form, setForm] = useState({
    code: '',
    name: '',
    chainId: '',
    networkType: 'EVM' as 'EVM' | 'SOLANA' | 'COSMOS',
    nativeCurrencyName: '',
    nativeCurrencySymbol: '',
    nativeDecimals: 18,
    rpcUrl: '',
    backupRpcUrl: '',
    explorerTxUrlTemplate: 'https://etherscan.io/tx/{txHash}',
    confirmationsRequired: 2,
    isTestnet: false,
  });

  const [editForm, setEditForm] = useState({
    name: '',
    nativeCurrencySymbol: '',
    explorerTxUrlTemplate: '',
    explorerAddressUrlTemplate: '',
    confirmationsRequired: 2,
    rpcUrl: '',
    backupRpcUrl: '',
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await apiFetch<AdminNetworkRow[]>('/admin/web3/networks');
      setNetworks(rows);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load blockchain networks');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  function openEdit(n: AdminNetworkRow) {
    setEditing(n);
    setEditForm({
      name: n.name,
      nativeCurrencySymbol: n.nativeCurrencySymbol,
      explorerTxUrlTemplate: n.explorerTxUrlTemplate,
      explorerAddressUrlTemplate: n.explorerAddressUrlTemplate ?? '',
      confirmationsRequired: n.confirmationsRequired,
      rpcUrl: '',
      backupRpcUrl: '',
    });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setBusyId(editing.id);
    try {
      await apiFetch(`/admin/web3/networks/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editForm.name,
          nativeCurrencySymbol: editForm.nativeCurrencySymbol,
          explorerTxUrlTemplate: editForm.explorerTxUrlTemplate,
          explorerAddressUrlTemplate: editForm.explorerAddressUrlTemplate || null,
          confirmationsRequired: Number(editForm.confirmationsRequired),
          ...(editForm.rpcUrl.trim() ? { rpcUrl: editForm.rpcUrl.trim() } : {}),
          ...(editForm.backupRpcUrl.trim() ? { backupRpcUrl: editForm.backupRpcUrl.trim() } : {}),
        }),
      });
      notify('success', `${editing.name} updated cleanly.`);
      setEditing(null);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update network');
    } finally {
      setBusyId(null);
    }
  }

  async function testRpc(n: AdminNetworkRow) {
    setBusyId(n.id);
    try {
      const res = await apiFetch<{
        ok: boolean;
        chainId: number | null;
        blockNumber: string | null;
        latencyMs: number;
        error?: string;
        rpcsTested?: Array<{ label: string; ok: boolean; latencyMs: number; error?: string }>;
      }>(`/admin/web3/networks/${n.id}/test-rpc`, { method: 'POST' });
      if (res.ok) {
        notify('success', `${n.name} RPC Verified! Block #${res.blockNumber} (${res.latencyMs}ms)`);
      } else {
        notify('error', `${n.name} RPC failed: ${res.error}`);
      }
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'RPC test failed');
    } finally {
      setBusyId(null);
    }
  }

  async function updateStatus(n: AdminNetworkRow, status: AdminNetworkRow['status']) {
    setBusyId(n.id);
    try {
      await apiFetch(`/admin/web3/networks/${n.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('success', `${n.name} status updated to ${status}`);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Status update failed');
    } finally {
      setBusyId(null);
    }
  }

  async function deprecateNetwork(n: AdminNetworkRow) {
    setBusyId(n.id);
    try {
      await apiFetch(`/admin/web3/networks/${n.id}`, { method: 'DELETE' });
      notify('success', `${n.name} safely deprecated.`);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Cannot deprecate network');
    } finally {
      setBusyId(null);
    }
  }

  async function createNetwork(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/admin/web3/networks', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          chainId: form.networkType === 'EVM' ? Number(form.chainId) : null,
          backupRpcUrl: form.backupRpcUrl.trim() || null,
        }),
      });
      notify('success', 'Network saved with SSRF checks. Run "Test RPC" before activating.');
      setShowAdd(false);
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create network');
    }
  }

  const filtered = networks.filter((n) => filter === 'ALL' || n.status === filter);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Blockchain Management</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Configure EVM, Solana & Cosmos networks, encrypted Primary + Backup RPC endpoints, Chain ID verification & SSRF protection.
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setShowAdd((v) => !v)}>
          <Plus className="h-4 w-4" />
          <span>{showAdd ? 'Close Form' : 'Add Blockchain Network'}</span>
        </Button>
      </div>

      {showAdd ? (
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold">Add Supported or Custom EVM Network</h2>
          <form onSubmit={createNetwork} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label>
              <span>Code (e.g. VELTIS)</span>
              <input
                required
                value={form.code}
                onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })}
                placeholder="VELTIS"
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Network Name</span>
              <input
                required
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Veltis Mainnet"
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Ecosystem</span>
              <select
                value={form.networkType}
                onChange={(e) => setForm({ ...form, networkType: e.target.value as 'EVM' | 'SOLANA' | 'COSMOS' })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              >
                <option value="EVM">EVM Compatible</option>
                <option value="SOLANA">Solana</option>
                <option value="COSMOS">Cosmos (Keplr)</option>
              </select>
            </label>
            {form.networkType === 'EVM' ? (
              <label>
                <span>Chain ID</span>
                <input
                  required
                  type="number"
                  value={form.chainId}
                  onChange={(e) => setForm({ ...form, chainId: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
                />
              </label>
            ) : null}
            <label>
              <span>Native Token Symbol</span>
              <input
                required
                value={form.nativeCurrencySymbol}
                onChange={(e) =>
                  setForm({
                    ...form,
                    nativeCurrencySymbol: e.target.value.toUpperCase(),
                    nativeCurrencyName: form.nativeCurrencyName || e.target.value,
                  })
                }
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Decimals</span>
              <input
                type="number"
                value={form.nativeDecimals}
                onChange={(e) => setForm({ ...form, nativeDecimals: Number(e.target.value) })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label className="sm:col-span-2">
              <span>Primary RPC URL (encrypted, SSRF-protected)</span>
              <input
                required
                type="url"
                value={form.rpcUrl}
                onChange={(e) => setForm({ ...form, rpcUrl: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Backup RPC URL (Optional)</span>
              <input
                type="url"
                value={form.backupRpcUrl}
                onChange={(e) => setForm({ ...form, backupRpcUrl: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label className="sm:col-span-2">
              <span>Explorer Tx URL Template</span>
              <input
                required
                value={form.explorerTxUrlTemplate}
                onChange={(e) => setForm({ ...form, explorerTxUrlTemplate: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label className="flex items-center gap-2 pt-5">
              <input
                type="checkbox"
                checked={form.isTestnet}
                onChange={(e) => setForm({ ...form, isTestnet: e.target.checked })}
              />
              <span>Testnet Network</span>
            </label>
            <div className="sm:col-span-3">
              <Button type="submit" variant="primary" size="sm">Save Network Configuration</Button>
            </div>
          </form>
        </Card>
      ) : null}

      {editing ? (
        <Card className="border-[var(--primary)]/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Edit Network: {editing.name}</h2>
            <button type="button" onClick={() => setEditing(null)} className="text-[var(--text-muted)] hover:text-[var(--text)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <form onSubmit={saveEdit} className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
            <label>
              <span>Display Name</span>
              <input
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Native Symbol</span>
              <input
                required
                value={editForm.nativeCurrencySymbol}
                onChange={(e) => setEditForm({ ...editForm, nativeCurrencySymbol: e.target.value.toUpperCase() })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Confirmations Required</span>
              <input
                type="number"
                value={editForm.confirmationsRequired}
                onChange={(e) => setEditForm({ ...editForm, confirmationsRequired: Number(e.target.value) })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label className="sm:col-span-2">
              <span>Explorer Tx URL Template</span>
              <input
                required
                value={editForm.explorerTxUrlTemplate}
                onChange={(e) => setEditForm({ ...editForm, explorerTxUrlTemplate: e.target.value })}
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Explorer Address Template</span>
              <input
                value={editForm.explorerAddressUrlTemplate}
                onChange={(e) => setEditForm({ ...editForm, explorerAddressUrlTemplate: e.target.value })}
                placeholder="https://etherscan.io/address/{address}"
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label className="sm:col-span-2">
              <span>Rotate Primary RPC URL (leave blank to keep existing)</span>
              <input
                type="url"
                value={editForm.rpcUrl}
                onChange={(e) => setEditForm({ ...editForm, rpcUrl: e.target.value })}
                placeholder="https://..."
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <label>
              <span>Set / Rotate Backup RPC URL</span>
              <input
                type="url"
                value={editForm.backupRpcUrl}
                onChange={(e) => setEditForm({ ...editForm, backupRpcUrl: e.target.value })}
                placeholder="https://..."
                className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5"
              />
            </label>
            <div className="flex gap-2 sm:col-span-3">
              <Button type="submit" variant="primary" size="sm" disabled={busyId === editing.id}>
                Save Changes
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {logsNetwork ? (
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold">RPC Verification Logs: {logsNetwork.name}</h2>
            <button type="button" onClick={() => setLogsNetwork(null)} className="text-[var(--text-muted)] hover:text-[var(--text)]">
              <X className="h-4 w-4" />
            </button>
          </div>
          {logsNetwork.recentLogs.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No verification logs recorded yet. Click &ldquo;Test RPC&rdquo;.</p>
          ) : (
            <div className="space-y-1.5 text-xs">
              {logsNetwork.recentLogs.map((lg) => (
                <div key={lg.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border)] bg-[var(--bg)] px-3 py-2">
                  <div>
                    <Badge tone={lg.ok ? 'success' : 'danger'}>{lg.ok ? 'PASS' : 'FAIL'}</Badge>{' '}
                    <span className="ml-1 font-medium">{lg.rpcLabel}</span>
                    {lg.returnedChainId ? <span className="ml-2 text-[var(--text-muted)]">Chain #{lg.returnedChainId}</span> : null}
                    {lg.blockNumber ? <span className="ml-2 text-[var(--text-muted)]">Block {lg.blockNumber}</span> : null}
                    {lg.errorReason ? <span className="ml-2 text-[var(--danger)]">{lg.errorReason}</span> : null}
                  </div>
                  <span className="text-[var(--text-muted)]">
                    {lg.latencyMs}ms · {new Date(lg.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {(['ALL', 'ACTIVE', 'TESTING', 'INACTIVE', 'MAINTENANCE'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setFilter(tab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium ${
              filter === tab
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'bg-[var(--chip)] text-[var(--text-muted)]'
            }`}
          >
            {tab}
          </button>
        ))}
      </div>

      <Card className="p-4">
        {loading ? (
          <TableSkeleton rows={6} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Network</th>
                  <th className="px-2 py-2 font-normal">Chain ID / Type</th>
                  <th className="px-2 py-2 font-normal">Status</th>
                  <th className="px-2 py-2 font-normal">RPC Verification ({networks.reduce((a, b) => a + b.rpcs.length, 0)} nodes)</th>
                  <th className="px-2 py-2 text-right font-normal">Coins / Pools</th>
                  <th className="py-2 pl-3 text-right font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filtered.map((n) => (
                  <tr key={n.id} className="hover:bg-[var(--panel-hover)]">
                    <td className="py-3 pr-3">
                      <div className="flex items-center gap-2 font-semibold">
                        <Network className="h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
                        <span>{n.name}</span>
                        {n.isTestnet ? <Badge tone="warning">Testnet</Badge> : null}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {n.code} · {n.nativeCurrencySymbol} ({n.nativeDecimals} dec) · {n.rpcs.length} RPC(s)
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 tabular-nums">
                      {n.networkType} {n.chainId ? `#${n.chainId}` : n.chainIdentifier ?? ''}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <Badge
                        tone={
                          n.status === 'ACTIVE'
                            ? 'success'
                            : n.status === 'TESTING' || n.status === 'MAINTENANCE'
                              ? 'warning'
                              : 'danger'
                        }
                      >
                        {n.status}
                      </Badge>
                    </td>
                    <td className="px-2 py-3">
                      {n.rpcVerifiedAt ? (
                        <span className="inline-flex items-center gap-1 whitespace-nowrap text-[var(--success)]">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                          {n.rpcs[0]?.lastLatencyMs ? `${n.rpcs[0].lastLatencyMs}ms` : 'Verified'}
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">
                          {n.rpcs[0]?.lastError || 'Unverified'}
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">
                      {n.counts.assets} coins · {n.counts.stakingPools} pools
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button variant="secondary" size="sm" disabled={busyId === n.id} onClick={() => void testRpc(n)}>
                          <RefreshCw className="h-3 w-3" />
                          <span>Test RPC</span>
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => openEdit(n)}>
                          <Edit3 className="h-3 w-3" />
                          <span>Edit</span>
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setLogsNetwork(n)}>
                          <History className="h-3 w-3" />
                          <span>Logs</span>
                        </Button>
                        {n.status !== 'ACTIVE' ? (
                          <Button variant="primary" size="sm" disabled={busyId === n.id} onClick={() => void updateStatus(n, 'ACTIVE')}>
                            Activate
                          </Button>
                        ) : (
                          <Button variant="secondary" size="sm" disabled={busyId === n.id} onClick={() => void updateStatus(n, 'MAINTENANCE')}>
                            <Wrench className="h-3 w-3" />
                            <span>Maintenance</span>
                          </Button>
                        )}
                        <Button variant="danger" size="sm" disabled={busyId === n.id} onClick={() => void deprecateNetwork(n)}>
                          <ShieldAlert className="h-3 w-3" />
                          <span>Deprecate</span>
                        </Button>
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
