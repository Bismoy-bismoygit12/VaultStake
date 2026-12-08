'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { Coins, History, RefreshCw, Search, ShieldCheck, Wallet } from 'lucide-react';
import type { WalletAssetBalanceView, WalletPortfolioSummaryView } from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { CopyableText } from '@/components/ui/CopyableText';
import { EmptyState } from '@/components/ui/EmptyState';
import { WalletAssetDetailModal } from '@/components/wallet/WalletAssetDetailModal';
import {
  filterAndSortWalletAssets,
  formatAssetAmount,
  formatOptionalUsd,
  isNativeAssetHolding,
  type AssetTabFilter,
} from '@/lib/wallet-assets';

function coverageTone(status: string): 'success' | 'warning' | 'danger' | 'muted' {
  if (status === 'FULL') return 'success';
  if (status === 'PARTIAL' || status === 'LIMITED' || status === 'SYNCING') return 'warning';
  if (status === 'FAILED' || status === 'UNAVAILABLE') return 'danger';
  return 'muted';
}

export function WalletPortfolioPanel({
  portfolio,
  syncing,
  selectedNetwork,
  onSelectNetwork,
  onSyncNow,
}: {
  portfolio: WalletPortfolioSummaryView | null;
  syncing: boolean;
  selectedNetwork: string;
  onSelectNetwork: (networkCode: string) => void;
  onSyncNow: (networkCode?: string) => void;
}) {
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<AssetTabFilter>('ALL');
  const [showZero, setShowZero] = useState(true);
  const [selectedAsset, setSelectedAsset] = useState<WalletAssetBalanceView | null>(null);

  const visibleBalances = useMemo(() => {
    if (!portfolio) return [];
    return filterAndSortWalletAssets(portfolio.balances, {
      tab,
      networkCode: selectedNetwork,
      walletId: 'ALL',
      search,
      sortBy: 'usd_desc',
      showZeroBalances: showZero,
    }).filter((b) => isNativeAssetHolding(b) || Number(b.balanceFormatted || '0') > 0);
  }, [portfolio, tab, selectedNetwork, search, showZero]);

  if (!portfolio) {
    return (
      <Card className="p-6">
        <EmptyState
          title="Select a wallet to view live blockchain holdings"
          description="Connect or choose one of your verified EVM, Solana, Cosmos, Bitcoin, Cardano, or Polkadot wallets to fetch native balances, tokens, and on-chain history."
        />
      </Card>
    );
  }

  const nonZeroBalances = visibleBalances;
  const heldCount = portfolio.balances.filter((b) => Number(b.balanceFormatted || '0') > 0).length;

  return (
    <div className="space-y-4">
      {/* Portfolio KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Known Portfolio Value (USD)"
          value={
            portfolio.totalUsdValue !== null
              ? `$${Number(portfolio.totalUsdValue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
              : 'Price unavailable'
          }
          hint={
            portfolio.hasUnpricedAssets
              ? `${portfolio.unpricedAssetCount} token(s) without reliable USD feed`
              : 'Live exchange pricing'
          }
        />
        <StatCard
          label="Native Assets Tracked"
          value={String(portfolio.nativeAssetCount)}
          hint={`${portfolio.wallet.chainType} · ${portfolio.wallet.walletProvider}`}
        />
        <StatCard
          label="Token Holdings (Non-Zero)"
          value={String(
            portfolio.balances.filter((b) => !isNativeAssetHolding(b) && Number(b.balanceFormatted) > 0).length
          )}
          hint={`${heldCount} total held asset(s)`}
        />
        <StatCard
          label="Synced Transactions"
          value={String(portfolio.totalSyncedTransactions)}
          hint={
            portfolio.latestTransactionAt
              ? `Latest: ${new Date(portfolio.latestTransactionAt).toLocaleDateString()}`
              : 'No transactions synced yet'
          }
        />
      </div>

      {/* Sync Controls & Multi-Network Coverage Transparency */}
      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
          <div className="flex min-w-0 items-center gap-2">
            <Wallet className="h-4 w-4 shrink-0 text-[var(--primary)]" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Network Coverage & Blockchain Sync</h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                Read-only public RPC/indexer queries · Zero gas or signature required to sync balances & history
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter portfolio by network"
              value={selectedNetwork}
              onChange={(e) => onSelectNetwork(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs text-[var(--text)]"
            >
              <option value="ALL">All Networks ({portfolio.syncStates.length})</option>
              {portfolio.syncStates.map((s) => (
                <option key={s.networkCode} value={s.networkCode}>
                  {s.networkName}
                </option>
              ))}
            </select>

            <Button
              variant="secondary"
              size="sm"
              disabled={syncing}
              onClick={() => onSyncNow(selectedNetwork === 'ALL' ? undefined : selectedNetwork)}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing Chain Data...' : 'Refresh On-Chain'}</span>
            </Button>
          </div>
        </div>

        {portfolio.syncStates.length === 0 ? (
          <div className="py-4 text-xs text-[var(--text-muted)]">
            No blockchain sync snapshots stored yet for this wallet. Click &ldquo;Refresh On-Chain&rdquo; to query live networks.
          </div>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {portfolio.syncStates.map((s) => (
              <div
                key={s.networkCode}
                onClick={() => onSelectNetwork(s.networkCode === selectedNetwork ? 'ALL' : s.networkCode)}
                className={`cursor-pointer rounded-xl border p-3 text-xs transition ${
                  selectedNetwork === s.networkCode
                    ? 'border-[var(--primary)] bg-[var(--primary)]/5'
                    : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--primary)]/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text)]">{s.networkName}</span>
                  <div className="flex items-center gap-1">
                    {s.tokenDiscoveryStatus ? (
                      <Badge tone={s.tokenDiscoveryStatus === 'FULL' ? 'success' : 'muted'}>
                        {s.tokenDiscoveryStatus}
                      </Badge>
                    ) : null}
                    <Badge tone={coverageTone(s.coverageStatus)}>{s.coverageStatus}</Badge>
                  </div>
                </div>
                <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>Provider: {s.providerUsed || 'N/A'}</span>
                  <span>{s.totalSyncedTxs} txs</span>
                </div>
                {s.coverageNote ? (
                  <p className="mt-1.5 line-clamp-2 text-[10px] text-[var(--text-muted)]" title={s.coverageNote}>
                    {s.coverageNote}
                  </p>
                ) : null}
                <div className="mt-1 text-[10px] text-[var(--text-muted)]">
                  Synced: {s.lastSyncedAt ? new Date(s.lastSyncedAt).toLocaleString() : 'Never'}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Real Native & Token Balances Table */}
      <Card className="p-4">
        <div className="mb-3 flex flex-col gap-2.5 border-b border-[var(--border)] pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Coins className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">
                Real On-Chain Balances ({nonZeroBalances.length})
              </h2>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
              <span className="hidden items-center gap-1 sm:inline-flex">
                <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" />
                Unpriced tokens report &ldquo;Unavailable&rdquo; USD value
              </span>
              <Link href="/assets" className="font-semibold text-[var(--primary)] hover:underline">
                Open Unified Assets View →
              </Link>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-0.5 text-[11px]">
              {(['ALL', 'NATIVE', 'TOKENS'] as const).map((tKey) => (
                <button
                  key={tKey}
                  type="button"
                  onClick={() => setTab(tKey)}
                  className={`rounded-md px-2.5 py-1 font-semibold transition ${
                    tab === tKey
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {tKey === 'ALL' ? 'All' : tKey === 'NATIVE' ? 'Native' : 'Tokens'}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter symbol or contract..."
                  className="rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1 pl-7 pr-2.5 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={showZero}
                  onChange={(e) => setShowZero(e.target.checked)}
                />
                <span>Show 0 native</span>
              </label>
            </div>
          </div>
        </div>

        {nonZeroBalances.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            <History className="mx-auto mb-2 h-6 w-6 opacity-50" />
            No balances found on the selected network.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Asset</th>
                  <th className="px-2 py-2 font-normal">Network</th>
                  <th className="px-2 py-2 font-normal">Standard</th>
                  <th className="px-2 py-2 font-normal">Contract / Mint / Denom</th>
                  <th className="px-2 py-2 text-right font-normal">Balance</th>
                  <th className="px-2 py-2 text-right font-normal">Price (USD)</th>
                  <th className="py-2 pl-2 text-right font-normal">USD Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {nonZeroBalances.map((b) => (
                  <tr
                    key={b.id}
                    onClick={() => setSelectedAsset(b)}
                    className="cursor-pointer hover:bg-[var(--panel-hover)]/40"
                  >
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        {b.logoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={b.logoUrl} alt={b.symbol} className="h-5 w-5 rounded-full" />
                        ) : (
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[var(--chip)] text-[10px] font-bold">
                            {b.symbol.slice(0, 2)}
                          </span>
                        )}
                        <div>
                          <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
                            <span>{b.symbol}</span>
                            {b.isTestnet ? <Badge tone="warning">Testnet</Badge> : null}
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)]">{b.name}</div>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-[var(--text-muted)]">{b.networkName}</td>
                    <td className="px-2 py-2.5">
                      <Badge tone={isNativeAssetHolding(b) ? 'primary' : 'muted'}>
                        {b.standard}
                      </Badge>
                    </td>
                    <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}>
                      {b.contractAddress ? (
                        <CopyableText value={b.contractAddress} />
                      ) : (
                        <span className="text-[var(--text-muted)]">Native Coin</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 text-right font-mono font-medium tabular-nums">
                      {formatAssetAmount(b.balanceFormatted)}
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-[var(--text-muted)]">
                      {formatOptionalUsd(b.usdPrice, 2, 6)}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-semibold tabular-nums">
                      {formatOptionalUsd(b.usdValue)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <WalletAssetDetailModal asset={selectedAsset} onClose={() => setSelectedAsset(null)} />
    </div>
  );
}
