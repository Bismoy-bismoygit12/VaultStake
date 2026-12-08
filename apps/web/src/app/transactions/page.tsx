'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, ExternalLink } from 'lucide-react';
import type { OnChainTxMonitorView, WalletPortfolioSummaryView } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { CopyableText } from '@/components/ui/CopyableText';
import { DataTable, type ColumnDef } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { SearchInput } from '@/components/ui/SearchInput';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { WalletTransactionHistory } from '@/components/wallet/WalletTransactionHistory';
import { API_BASE_URL, apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface TxRow {
  id: string;
  createdAt: string;
  txType: string;
  assetId: string;
  ticker: string;
  assetName: string;
  amount: string;
  fee: string;
  status: string;
  positionId: string | null;
  blockchainTxHash: string | null;
  explorerUrl: string | null;
  exchangeRef: string | null;
}

interface TxDetail {
  id: string;
  positionId: string | null;
  txType: string;
  ticker: string;
  assetName: string;
  amount: string;
  fee: string;
  status: string;
  blockchainTxHash: string | null;
  explorerUrl: string | null;
  exchangeRef: string | null;
  statusHistory: Array<{ status: string; note: string | null; recordedAt: string }>;
  supportUrl: string;
  createdAt: string;
}

export default function TransactionsPage() {
  const router = useRouter();
  const { account, loadingAuth, t, lastSocketTick } = useApp();
  const [items, setItems] = useState<TxRow[]>([]);
  const [onChainRows, setOnChainRows] = useState<OnChainTxMonitorView[]>([]);
  const [viewMode, setViewMode] = useState<'staking' | 'wallet'>('staking');
  const [walletPortfolios, setWalletPortfolios] = useState<WalletPortfolioSummaryView[]>([]);
  const [activeWalletId, setActiveWalletId] = useState<string>('');
  const [syncingWallet, setSyncingWallet] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedDetail, setSelectedDetail] = useState<TxDetail | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!account) {
      setLoading(false);
      return;
    }
    const q = new URLSearchParams();
    if (debouncedSearch.trim()) q.set('search', debouncedSearch.trim());
    if (typeFilter) q.set('type', typeFilter);
    if (statusFilter) q.set('status', statusFilter);

    setLoading(true);
    Promise.all([
      apiFetch<{ items: TxRow[] }>(`/transactions?${q.toString()}`),
      apiFetch<OnChainTxMonitorView[]>('/web3/transactions').catch(() => []),
      apiFetch<{ wallets: WalletPortfolioSummaryView[] }>('/wallets').catch(() => ({ wallets: [] })),
    ])
      .then(([res, monitored, wp]) => {
        setItems(res.items);
        setOnChainRows(monitored);
        const wList = wp.wallets ?? [];
        setWalletPortfolios(wList);
        setActiveWalletId((prev) => prev || wList[0]?.wallet.id || '');
      })
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [account, debouncedSearch, typeFilter, statusFilter, lastSocketTick]);

  async function openDetail(id: string) {
    try {
      const detail = await apiFetch<TxDetail>(`/transactions/${id}`);
      setSelectedDetail(detail);
    } catch {
      setSelectedDetail(null);
    }
  }

  if (loadingAuth || loading) {
    return (
      <Card>
        <TableSkeleton rows={6} />
      </Card>
    );
  }

  if (!account) {
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState
          title={t.nav.transactions}
          description={`Sign in with your ${EXCHANGE_NAME} account to inspect your staking orders & transactions.`}
          actionLabel={t.nav.loginWithExchange}
          onAction={() => router.push('/sso-sandbox')}
        />
      </Card>
    );
  }

  const exportParams = new URLSearchParams();
  if (debouncedSearch.trim()) exportParams.set('search', debouncedSearch.trim());
  if (typeFilter) exportParams.set('type', typeFilter);
  if (statusFilter) exportParams.set('status', statusFilter);

  const txColumns: Array<ColumnDef<TxRow>> = [
    {
      key: 'id',
      header: 'Transaction ID',
      render: (row) => <CopyableText value={row.id} />,
    },
    {
      key: 'date',
      header: 'Date',
      render: (row) => (
        <span className="text-xs text-[var(--text-muted)]">
          {new Date(row.createdAt).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'type',
      header: 'Type',
      render: (row) => <span className="text-xs font-semibold">{row.txType}</span>,
    },
    {
      key: 'asset',
      header: 'Asset',
      render: (row) => (
        <div className="flex items-center gap-2">
          <CoinIcon ticker={row.ticker} name={row.assetName} size={24} />
          <span className="font-semibold">{row.ticker}</span>
        </div>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      render: (row) => (
        <span className="tabular-nums">
          {row.amount} {row.ticker}
        </span>
      ),
    },
    {
      key: 'fee',
      header: 'Fee',
      render: (row) => (
        <span className="text-[var(--text-muted)] tabular-nums">
          {row.fee} {row.ticker}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <StatusBadge status={row.status} />,
    },
    {
      key: 'action',
      header: 'Details',
      align: 'right',
      render: (row) => (
        <Button variant="ghost" size="sm" onClick={() => void openDetail(row.id)}>
          Inspect
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {t.nav.transactions}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Complete audit history of stakes, unstakes, reward payouts, and internal transfers.
          </p>
        </div>
        <a href={`${API_BASE_URL}/transactions/export.csv?${exportParams.toString()}`}>
          <Button variant="secondary" size="sm">
            <Download className="h-3.5 w-3.5" />
            <span>{t.common.exportCsv}</span>
          </Button>
        </a>
      </div>

      {/* Mode Switch between Staking Ledger and Connected Wallet Blockchain Explorer */}
      {walletPortfolios.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--panel)] p-1 text-xs">
            <button
              type="button"
              onClick={() => setViewMode('staking')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'staking'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Staking & Custody Ledger
            </button>
            <button
              type="button"
              onClick={() => setViewMode('wallet')}
              className={`rounded-md px-3 py-1.5 font-semibold transition ${
                viewMode === 'wallet'
                  ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              Connected Wallet On-Chain History
            </button>
          </div>

          {viewMode === 'wallet' ? (
            <select
              aria-label="Select wallet for transaction history"
              value={activeWalletId}
              onChange={(e) => setActiveWalletId(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs text-[var(--text)]"
            >
              {walletPortfolios.map((wp) => (
                <option key={wp.wallet.id} value={wp.wallet.id}>
                  {wp.wallet.chainType} · {wp.wallet.checksumAddress} ({wp.totalSyncedTransactions} txs)
                </option>
              ))}
            </select>
          ) : null}
        </div>
      ) : null}

      {viewMode === 'wallet' && activeWalletId ? (
        <WalletTransactionHistory
          walletId={activeWalletId}
          portfolio={walletPortfolios.find((wp) => wp.wallet.id === activeWalletId) ?? null}
          selectedNetwork="ALL"
          syncing={syncingWallet}
          onSyncMore={(netCode) => {
            setSyncingWallet(true);
            void apiFetch<WalletPortfolioSummaryView>(`/wallets/${activeWalletId}/sync`, {
              method: 'POST',
              body: JSON.stringify({ ...(netCode ? { networkCode: netCode } : {}), loadMore: true }),
            })
              .then((updated) => {
                setWalletPortfolios((prev) =>
                  prev.map((p) => (p.wallet.id === activeWalletId ? updated : p))
                );
              })
              .finally(() => setSyncingWallet(false));
          }}
        />
      ) : (
        <>

      {/* On-Chain Monitored Transactions */}
      {onChainRows.length > 0 ? (
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold">Live On-Chain Confirmation Monitor</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Network / Action</th>
                  <th className="px-2 py-2 font-normal">Amount</th>
                  <th className="px-2 py-2 font-normal">Status</th>
                  <th className="px-2 py-2 font-normal text-right">Confirmations</th>
                  <th className="py-2 pl-3 font-normal text-right">Tx Hash</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {onChainRows.map((tx) => (
                  <tr key={tx.id}>
                    <td className="whitespace-nowrap py-2.5 pr-3 font-medium">
                      {tx.networkName} · {tx.actionType}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 tabular-nums">{tx.amount} {tx.tokenSymbol}</td>
                    <td className="whitespace-nowrap px-2 py-2.5"><StatusBadge status={tx.status} /></td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">
                      {tx.confirmations} / {tx.confirmationsRequired}
                    </td>
                    <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                      <a
                        href={tx.explorerTxUrlTemplate.replace('{txHash}', tx.txHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="font-mono text-[var(--primary)] hover:underline"
                      >
                        {tx.txHash.slice(0, 10)}...
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* Filters */}
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            onDebouncedChange={setDebouncedSearch}
            placeholder="Search by Transaction ID..."
          />
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="">All Types</option>
          <option value="STAKE">STAKE</option>
          <option value="UNSTAKE">UNSTAKE</option>
          <option value="REWARD_PAID">REWARD_PAID</option>
          <option value="INTERNAL_TRANSFER">INTERNAL_TRANSFER</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="">All Statuses</option>
          <option value="PENDING">PENDING</option>
          <option value="CONFIRMED">CONFIRMED</option>
          <option value="FAILED">FAILED</option>
          <option value="REQUIRES_RECONCILIATION">REQUIRES_RECONCILIATION</option>
        </select>
      </Card>

      {/* Orders Table / Mobile Cards */}
      <Card className="overflow-hidden">
        {items.length === 0 ? (
          <EmptyState title={t.common.noData} />
        ) : (
          <DataTable
            rows={items}
            columns={txColumns}
            getKey={(row) => row.id}
            renderMobileCard={(row) => (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CoinIcon ticker={row.ticker} name={row.assetName} size={30} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--text)]">
                        {row.txType} • {row.ticker}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {new Date(row.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  <StatusBadge status={row.status} />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 tabular-nums">
                  <span className="min-w-0 break-words">
                    Amount: <strong>{row.amount} {row.ticker}</strong>
                  </span>
                  <span className="shrink-0 text-[var(--text-muted)]">Fee: {row.fee}</span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <CopyableText value={row.id} />
                  <Button variant="secondary" size="sm" className="shrink-0" onClick={() => void openDetail(row.id)}>
                    Inspect
                  </Button>
                </div>
              </div>
            )}
          />
        )}
      </Card>

      {/* Transaction Details Modal */}
      <Modal
        open={Boolean(selectedDetail)}
        onClose={() => setSelectedDetail(null)}
        title="Transaction Details"
      >
        {selectedDetail ? (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Transaction ID</span>
              <CopyableText value={selectedDetail.id} />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Type / Status</span>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{selectedDetail.txType}</span>
                <StatusBadge status={selectedDetail.status} />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[var(--text-muted)]">Amount / Fee</span>
              <span className="min-w-0 break-words font-medium tabular-nums">
                {selectedDetail.amount} {selectedDetail.ticker} (Fee: {selectedDetail.fee})
              </span>
            </div>
            {selectedDetail.exchangeRef ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Exchange Ref</span>
                <CopyableText value={selectedDetail.exchangeRef} />
              </div>
            ) : null}
            {selectedDetail.blockchainTxHash ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--text-muted)]">Blockchain Hash</span>
                <div className="flex items-center gap-1">
                  <CopyableText value={selectedDetail.blockchainTxHash} />
                  {selectedDetail.explorerUrl ? (
                    <a
                      href={selectedDetail.explorerUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[var(--primary)]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  ) : null}
                </div>
              </div>
            ) : null}

            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="mb-1.5 font-semibold">Status History</p>
              {selectedDetail.statusHistory.map((h, i) => (
                <p key={i} className="text-[11px] text-[var(--text-muted)]">
                  • {new Date(h.recordedAt).toLocaleString()} — <strong>{h.status}</strong>{' '}
                  {h.note ? `(${h.note})` : ''}
                </p>
              ))}
            </div>

            <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
              <a href={selectedDetail.supportUrl} target="_blank" rel="noreferrer">
                <Button variant="secondary" size="sm" fullWidth>
                  Open Support Ticket
                </Button>
              </a>
              <Button variant="primary" size="sm" onClick={() => setSelectedDetail(null)}>
                Close
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
        </>
      )}
    </div>
  );
}
