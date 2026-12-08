'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface AdminTxRow {
  id: string;
  txHash: string;
  walletAddress: string;
  actionType: string;
  amount: string;
  status: string;
  confirmations: number;
  blockNumber: string | null;
  feePaid: string | null;
  errorReason: string | null;
  submittedAt: string;
  network: { name: string; code: string; explorerTxUrlTemplate: string };
  asset: { ticker: string };
  pool: { poolName: string } | null;
}

export default function AdminTransactionsPage() {
  const { notify } = useAdmin();
  const [rows, setRows] = useState<AdminTxRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const data = await apiFetch<AdminTxRow[]>(`/admin/web3/transactions${qs}`);
      setRows(data);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load transaction monitoring');
    } finally {
      setLoading(false);
    }
  }, [notify, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  async function reverify(id: string) {
    try {
      await apiFetch(`/admin/web3/transactions/${id}/verify`, { method: 'POST' });
      notify('success', 'Receipt checked against live RPC.');
      await load();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Verification check failed');
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">On-Chain Transaction Monitoring</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Every transaction status is confirmed exclusively by backend RPC receipt & log verification.
          </p>
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-md border border-[var(--border)] bg-[var(--panel)] px-3 text-xs"
        >
          <option value="">All Statuses</option>
          <option value="SUBMITTED">SUBMITTED</option>
          <option value="PENDING">PENDING</option>
          <option value="CONFIRMED">CONFIRMED</option>
          <option value="FAILED">FAILED</option>
          <option value="EXPIRED">EXPIRED</option>
        </select>
      </div>

      <Card className="p-4">
        {loading ? (
          <TableSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-xs text-[var(--text-muted)]">No monitored on-chain transactions yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Time</th>
                  <th className="px-2 py-2 font-normal">Network / Action</th>
                  <th className="px-2 py-2 font-normal">Wallet</th>
                  <th className="px-2 py-2 text-right font-normal">Amount</th>
                  <th className="px-2 py-2 font-normal">Status / Block</th>
                  <th className="py-2 pl-3 text-right font-normal">Tx Hash / Verify</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {rows.map((r) => {
                  const explorerUrl = r.network.explorerTxUrlTemplate.replace('{txHash}', r.txHash);
                  return (
                    <tr key={r.id} className="hover:bg-[var(--panel-hover)]">
                      <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-[var(--text-muted)]">
                        {new Date(r.submittedAt).toLocaleString()}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        <div className="font-semibold">{r.network.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {r.actionType} {r.pool ? `· ${r.pool.poolName}` : ''}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 font-mono text-[11px]">
                        {r.walletAddress.slice(0, 6)}...{r.walletAddress.slice(-4)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5 text-right font-semibold tabular-nums">
                        {r.amount} {r.asset.ticker}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2.5">
                        <Badge tone={r.status === 'CONFIRMED' ? 'success' : r.status === 'FAILED' ? 'danger' : 'warning'}>
                          {r.status} ({r.confirmations} conf)
                        </Badge>
                        {r.blockNumber ? (
                          <div className="text-[10px] text-[var(--text-muted)]">Block #{r.blockNumber}</div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <a
                            href={explorerUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--primary)] hover:underline"
                          >
                            <span>{r.txHash.slice(0, 8)}...</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <Button variant="secondary" size="sm" onClick={() => void reverify(r.id)}>
                            <RefreshCw className="h-3 w-3" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
