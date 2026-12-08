'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownUp, ExternalLink, History, RefreshCw } from 'lucide-react';
import type { WalletOnChainTxView, WalletPortfolioSummaryView, WalletTxCategoryType } from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CopyableText } from '@/components/ui/CopyableText';
import { SearchInput } from '@/components/ui/SearchInput';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';
import { WalletTxDetailModal, type WalletTxDetailData } from './WalletTxDetailModal';

const CATEGORY_LABELS: Record<'ALL' | 'SENT' | 'RECEIVED' | WalletTxCategoryType, string> = {
  ALL: 'All Transactions',
  SENT: 'Sent',
  RECEIVED: 'Received',
  TOKEN_TRANSFER: 'Token Transfers',
  NATIVE_TRANSFER: 'Native Transfers',
  CONTRACT_INTERACTION: 'Contract Interactions',
  NFT_TRANSFER: 'NFT Transfers',
  STAKING: 'Staking Activities',
  IBC_TRANSFER: 'IBC Transfers',
  FAILED: 'Failed Transactions',
  OTHER: 'Other',
};

export function WalletTransactionHistory({
  walletId,
  portfolio,
  selectedNetwork,
  onSyncMore,
  syncing,
}: {
  walletId: string;
  portfolio: WalletPortfolioSummaryView | null;
  selectedNetwork: string;
  onSyncMore: (networkCode?: string) => void;
  syncing: boolean;
}) {
  const [items, setItems] = useState<WalletOnChainTxView[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState<string>('ALL');
  const [status, setStatus] = useState<string>('');
  const [asset, setAsset] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [sort, setSort] = useState<'desc' | 'asc'>('desc');
  const [detail, setDetail] = useState<WalletTxDetailData | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Reset pagination cleanly when switching wallets or filters
  useEffect(() => {
    setPage(1);
    setDetail(null);
  }, [walletId, selectedNetwork, category, status, asset, search, fromDate, toDate, sort]);

  const fetchTransactions = useCallback(async () => {
    if (!walletId) {
      setItems([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        limit: '20',
        sort,
      });
      if (selectedNetwork && selectedNetwork !== 'ALL') qs.set('networkCode', selectedNetwork);
      if (category && category !== 'ALL') qs.set('category', category);
      if (status) qs.set('status', status);
      if (asset.trim()) qs.set('asset', asset.trim());
      if (search.trim()) qs.set('search', search.trim());
      if (fromDate) qs.set('from', fromDate);
      if (toDate) qs.set('to', `${toDate}T23:59:59Z`);

      const res = await apiFetch<{
        items: WalletOnChainTxView[];
        pagination: { page: number; limit: number; total: number; totalPages: number };
      }>(`/wallets/${walletId}/transactions?${qs.toString()}`);

      setItems(res.items ?? []);
      setTotal(res.pagination?.total ?? 0);
      setTotalPages(Math.max(1, res.pagination?.totalPages ?? 1));
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [walletId, page, sort, selectedNetwork, category, status, asset, search, fromDate, toDate]);

  useEffect(() => {
    void fetchTransactions();
  }, [fetchTransactions, portfolio?.totalSyncedTransactions]);

  async function handleOpenDetail(tx: WalletOnChainTxView) {
    setLoadingDetail(true);
    try {
      const qs = tx.networkCode ? `?networkCode=${encodeURIComponent(tx.networkCode)}` : '';
      const d = await apiFetch<WalletTxDetailData>(
        `/wallets/${walletId}/transactions/${encodeURIComponent(tx.txHash)}${qs}`
      );
      setDetail(d);
    } catch {
      setDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  }

  const supportedCategories = portfolio?.supportedTxCategories ?? ['ALL', 'SENT', 'RECEIVED', 'NATIVE_TRANSFER', 'FAILED'];
  const networksWithMore = (portfolio?.syncStates ?? []).filter(
    (s) => s.hasMoreHistory && (selectedNetwork === 'ALL' || s.networkCode === selectedNetwork)
  );

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-[var(--primary)]" />
          <div>
            <h2 className="text-sm font-semibold">On-Chain Transaction History ({total})</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Click any row to inspect gas, fees, decoded events, and blockchain explorer link
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setSort((s) => (s === 'desc' ? 'asc' : 'desc'))}
          >
            <ArrowDownUp className="h-3.5 w-3.5" />
            <span>{sort === 'desc' ? 'Newest First' : 'Oldest First'}</span>
          </Button>

          {networksWithMore.length > 0 ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={syncing}
              onClick={() =>
                onSyncMore(
                  selectedNetwork !== 'ALL' ? selectedNetwork : networksWithMore[0]?.networkCode
                )
              }
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>
                {syncing
                  ? 'Fetching Older History...'
                  : `Load Older (${selectedNetwork !== 'ALL' ? selectedNetwork : networksWithMore[0]?.networkName})`}
              </span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Ecosystem-Specific Transaction Category Filters */}
      <div className="flex flex-wrap gap-1.5">
        {supportedCategories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCategory(cat)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition ${
              category === cat
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {CATEGORY_LABELS[cat] ?? cat}
          </button>
        ))}
      </div>

      {/* Search & Attribute Filters */}
      <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search tx hash, from/to address, or contract..."
          />
        </div>
        <input
          type="text"
          value={asset}
          onChange={(e) => setAsset(e.target.value)}
          placeholder="Asset (e.g. ETH, USDC, SOL)"
          aria-label="Filter by asset symbol"
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
        />
        <select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
        >
          <option value="">All Statuses</option>
          <option value="SUCCESS">Success</option>
          <option value="FAILED">Failed</option>
          <option value="PENDING">Pending</option>
        </select>
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-[11px] text-[var(--text)]"
          />
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2 py-2 text-[11px] text-[var(--text)]"
          />
        </div>
      </div>

      {loading ? (
        <TableSkeleton rows={5} />
      ) : items.length === 0 ? (
        <div className="py-8 text-center text-xs text-[var(--text-muted)]">
          No on-chain transactions match your filters for this wallet.
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-normal">Type</th>
                <th className="px-2 py-2 font-normal">Asset</th>
                <th className="px-2 py-2 text-right font-normal">Amount</th>
                <th className="px-2 py-2 font-normal">From</th>
                <th className="px-2 py-2 font-normal">To</th>
                <th className="px-2 py-2 font-normal">Network</th>
                <th className="px-2 py-2 text-right font-normal">Network Fee</th>
                <th className="px-2 py-2 font-normal">Status</th>
                <th className="px-2 py-2 font-normal">Date</th>
                <th className="py-2 pl-2 font-normal">Transaction ID</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {items.map((tx) => (
                <tr
                  key={tx.id}
                  onClick={() => void handleOpenDetail(tx)}
                  className="cursor-pointer hover:bg-[var(--panel-hover)]/50"
                >
                  <td className="py-2.5 pr-3 font-medium text-[var(--text)]">{tx.txTypeLabel}</td>
                  <td className="px-2 py-2.5">
                    <span className="font-semibold">{tx.assetSymbol ?? '—'}</span>
                    {tx.tokenStandard ? (
                      <span className="ml-1 text-[10px] text-[var(--text-muted)]">{tx.tokenStandard}</span>
                    ) : null}
                  </td>
                  <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                    {tx.amountFormatted ?? '—'}
                  </td>
                  <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                    {tx.fromAddress ? <CopyableText value={tx.fromAddress} /> : <span>—</span>}
                  </td>
                  <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                    {tx.toAddress ? <CopyableText value={tx.toAddress} /> : <span>—</span>}
                  </td>
                  <td className="px-2 py-2.5 text-[var(--text-muted)]">{tx.networkName}</td>
                  <td className="px-2 py-2.5 text-right font-mono text-[var(--text-muted)] tabular-nums">
                    {tx.feeFormatted ? `${Number(tx.feeFormatted).toFixed(6)} ${tx.feeSymbol ?? ''}` : '—'}
                  </td>
                  <td className="px-2 py-2.5">
                    <Badge
                      tone={
                        tx.status === 'SUCCESS'
                          ? 'success'
                          : tx.status === 'FAILED'
                            ? 'danger'
                            : 'warning'
                      }
                    >
                      {tx.status}
                    </Badge>
                  </td>
                  <td className="px-2 py-2.5 whitespace-nowrap text-[var(--text-muted)]">
                    {tx.blockTimestamp ? new Date(tx.blockTimestamp).toLocaleString() : '—'}
                  </td>
                  <td className="py-2.5 pl-2" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center gap-1.5">
                      <CopyableText value={tx.txHash} />
                      {tx.explorerUrl ? (
                        <a
                          href={tx.explorerUrl}
                          target="_blank"
                          rel="noreferrer"
                          title={`Open on ${tx.networkName} Explorer`}
                          className="text-[var(--primary)] hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Server-side Pagination */}
      {totalPages > 1 ? (
        <div className="flex items-center justify-between border-t border-[var(--border)] pt-3 text-xs text-[var(--text-muted)]">
          <span>
            Page {page} of {totalPages} ({total} synced transactions)
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}

      {loadingDetail ? (
        <div className="text-center text-xs text-[var(--text-muted)]">Loading transaction details...</div>
      ) : null}

      <WalletTxDetailModal detail={detail} onClose={() => setDetail(null)} />
    </Card>
  );
}
