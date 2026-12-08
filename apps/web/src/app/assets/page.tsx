'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpDown,
  Coins,
  Globe2,
  Layers,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Wallet,
} from 'lucide-react';
import { useAccount, useChainId } from 'wagmi';
import type { AggregatedWalletAssetsResponse, WalletAssetBalanceView } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { CopyableText } from '@/components/ui/CopyableText';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { WalletAssetDetailModal } from '@/components/wallet/WalletAssetDetailModal';
import { useKeplrWallet, useSolanaWallet } from '@/components/wallet/Web3Providers';
import { apiFetch } from '@/lib/api';
import {
  computePortfolioDistribution,
  filterAndSortWalletAssets,
  formatAssetAmount,
  formatOptionalUsd,
  isNativeAssetHolding,
  type AssetSortKey,
  type AssetTabFilter,
} from '@/lib/wallet-assets';

function coverageTone(status: string): 'success' | 'warning' | 'danger' | 'muted' {
  if (status === 'FULL') return 'success';
  if (status === 'PARTIAL' || status === 'LIMITED' || status === 'SYNCING') return 'warning';
  if (status === 'FAILED' || status === 'UNAVAILABLE') return 'danger';
  return 'muted';
}

export default function AssetsPage() {
  const { account, loadingAuth, openConnectWallet, refreshAccount, lastSocketTick } = useApp();
  const { address: liveEvmAddr, isConnected: isEvmConnected } = useAccount();
  const liveEvmChainId = useChainId();
  const solana = useSolanaWallet();
  const keplr = useKeplrWallet();

  const [data, setData] = useState<AggregatedWalletAssetsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [tab, setTab] = useState<AssetTabFilter>('ALL');
  const [networkFilter, setNetworkFilter] = useState<string>('ALL');
  const [walletFilter, setWalletFilter] = useState<string>('ALL');
  const [search, setSearch] = useState<string>('');
  const [sortBy, setSortBy] = useState<AssetSortKey>('usd_desc');
  const [showZeroBalances, setShowZeroBalances] = useState<boolean>(false);
  const [selectedAsset, setSelectedAsset] = useState<WalletAssetBalanceView | null>(null);

  const lastVisibilitySyncRef = useRef<number>(0);

  const loadAggregatedAssets = useCallback(async (silent = false) => {
    if (!account) {
      setLoading(false);
      return;
    }
    if (!silent) setLoading(true);
    setErrMsg(null);
    try {
      const res = await apiFetch<AggregatedWalletAssetsResponse>('/wallets/assets/aggregated');
      setData(res);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to load unified wallet assets.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [account]);

  useEffect(() => {
    void loadAggregatedAssets(false);
  }, [loadAggregatedAssets, lastSocketTick]);

  // Auto-refresh quietly when user switches back to tab (throttled >=30s)
  useEffect(() => {
    if (!account) return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - lastVisibilitySyncRef.current < 30_000) return;
      lastVisibilitySyncRef.current = now;
      void loadAggregatedAssets(true);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [account, loadAggregatedAssets]);

  async function handleRefreshAll() {
    setSyncingAll(true);
    setErrMsg(null);
    setMsg(null);
    try {
      const refreshed = await apiFetch<AggregatedWalletAssetsResponse>('/wallets/sync-all', {
        method: 'POST',
      });
      setData(refreshed);
      setMsg('All connected wallets synchronized with live blockchain RPCs and market feeds.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to refresh blockchain assets.');
    } finally {
      setSyncingAll(false);
    }
  }

  async function handleDisconnectWallet(walletId: string) {
    setErrMsg(null);
    setMsg(null);
    try {
      await apiFetch(`/account/wallets/${walletId}`, { method: 'DELETE' });
      if (walletFilter === walletId) setWalletFilter('ALL');
      setMsg('Wallet disconnected cleanly from your portfolio.');
      await refreshAccount();
      await loadAggregatedAssets(true);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to disconnect wallet.');
    }
  }

  const activeBrowserMismatch = useMemo(() => {
    const wallets = data?.wallets ?? [];
    if (!account) return null;
    if (isEvmConnected && liveEvmAddr) {
      const lower = liveEvmAddr.toLowerCase();
      const matched = wallets.find(
        (w) => w.chainType === 'EVM' && w.address.toLowerCase() === lower
      );
      if (!matched) {
        return { ecosystem: 'EVM', activeAddress: liveEvmAddr };
      }
    }
    if (solana.connectedAddress) {
      const matched = wallets.find(
        (w) => w.chainType === 'SOLANA' && w.checksumAddress === solana.connectedAddress
      );
      if (!matched) {
        return { ecosystem: 'Solana', activeAddress: solana.connectedAddress };
      }
    }
    if (keplr.connectedAddress) {
      const matched = wallets.find(
        (w) => w.chainType === 'COSMOS' && w.address.toLowerCase() === keplr.connectedAddress?.toLowerCase()
      );
      if (!matched) {
        return { ecosystem: 'Cosmos', activeAddress: keplr.connectedAddress };
      }
    }
    return null;
  }, [account, data, isEvmConnected, liveEvmAddr, solana.connectedAddress, keplr.connectedAddress]);

  const availableNetworks = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of data?.networkCoverages ?? []) {
      map.set(c.networkCode, c.networkName);
    }
    for (const a of data?.assets ?? []) {
      map.set(a.networkCode, a.networkName);
    }
    return Array.from(map.entries())
      .map(([code, name]) => ({ code, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [data]);

  const filteredAssets = useMemo(() => {
    return filterAndSortWalletAssets(data?.assets ?? [], {
      tab,
      networkCode: networkFilter,
      walletId: walletFilter,
      search,
      sortBy,
      showZeroBalances,
    });
  }, [data, tab, networkFilter, walletFilter, search, sortBy, showZeroBalances]);

  const distribution = useMemo(
    () => computePortfolioDistribution(data?.assets ?? []),
    [data]
  );

  if (loadingAuth || loading) {
    return (
      <div className="space-y-4">
        <TableSkeleton rows={6} />
      </div>
    );
  }

  if (!account) {
    return (
      <Card className="mx-auto max-w-xl p-6">
        <EmptyState
          title="Connect Your Wallet to Discover On-Chain Assets"
          description="MyloraStake automatically discovers native coins and tokens across Ethereum, BSC, Polygon, Arbitrum, Optimism, Avalanche, Base, Sepolia, custom EVM chains, Solana, Cosmos, Bitcoin, Cardano, and Polkadot."
          actionLabel="Connect Wallet"
          onAction={() => openConnectWallet('login')}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Wallet Assets &amp; Multi-Chain Portfolio</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Live read-only asset discovery across all connected wallets and supported blockchain networks.
            {data?.lastSyncedAt
              ? ` Last synced ${new Date(data.lastSyncedAt).toLocaleString()}.`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            disabled={syncingAll || (data?.connectedWalletCount ?? 0) === 0}
            onClick={() => void handleRefreshAll()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
            <span>{syncingAll ? 'Syncing Networks...' : 'Refresh All On-Chain'}</span>
          </Button>
          <Button variant="primary" size="sm" onClick={() => openConnectWallet('link')}>
            <Plus className="h-4 w-4" />
            <span>Connect Wallet</span>
          </Button>
        </div>
      </div>

      {msg ? (
        <div className="rounded-lg border border-[var(--success)]/40 bg-[var(--success)]/10 p-3 text-xs text-[var(--success)]">
          {msg}
        </div>
      ) : null}
      {errMsg ? (
        <div className="rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-xs text-[var(--danger)]">
          {errMsg}
        </div>
      ) : null}

      {/* Browser Account Mismatch Notice */}
      {activeBrowserMismatch ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--warning)]/50 bg-[var(--warning)]/10 p-3.5 text-xs">
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" />
            <div className="min-w-0">
              <div className="font-semibold text-[var(--text)]">
                New {activeBrowserMismatch.ecosystem} account detected in browser:{' '}
                <code className="font-mono">{activeBrowserMismatch.activeAddress}</code>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Link and verify this address to automatically discover its tokens and include them in your Assets view.
              </p>
            </div>
          </div>
          <Button variant="primary" size="sm" onClick={() => openConnectWallet('link')}>
            Link Active Account
          </Button>
        </div>
      ) : null}

      {/* 6 KPI Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        <StatCard
          label="Known Portfolio Value"
          value={data?.totalUsdValue !== null && data?.totalUsdValue !== undefined ? formatOptionalUsd(data.totalUsdValue) : 'Price unavailable'}
          hint={
            data?.hasUnpricedAssets
              ? `${data.unpricedAssetCount} held token(s) without USD feed`
              : 'Contract & exchange verified'
          }
        />
        <StatCard
          label="Held Assets (Non-Zero)"
          value={String(data?.nonZeroAssetCount ?? 0)}
          hint={`${data?.totalDetectedAssets ?? 0} total tracked entries`}
        />
        <StatCard
          label="Connected Wallets"
          value={String(data?.connectedWalletCount ?? 0)}
          hint={isEvmConnected ? `Active EVM Chain #${liveEvmChainId}` : 'Multi-ecosystem'}
        />
        <StatCard
          label="Active Networks"
          value={String(data?.supportedNetworkCount ?? 0)}
          hint={`${data?.networkCoverages.length ?? 0} network sync snapshots`}
        />
        <StatCard
          label="Unpriced / Custom"
          value={String(data?.unpricedAssetCount ?? 0)}
          hint="Real quantities · USD Unavailable"
        />
        <StatCard
          label="Last Sync"
          value={data?.lastSyncedAt ? new Date(data.lastSyncedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Pending'}
          hint={data?.lastSyncedAt ? new Date(data.lastSyncedAt).toLocaleDateString() : 'Click Refresh All'}
        />
      </div>

      {/* Connected Wallets Switcher Strip */}
      {(data?.wallets.length ?? 0) > 0 ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Connected Accounts ({data!.wallets.length})</h2>
            </div>
            <Link href="/wallets" className="text-xs font-medium text-[var(--primary)] hover:underline">
              Manage Wallets &amp; Tx History →
            </Link>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
            {data!.wallets.map((w) => {
              const selected = walletFilter === w.id;
              return (
                <div
                  key={w.id}
                  onClick={() => setWalletFilter(selected ? 'ALL' : w.id)}
                  className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border p-3 text-xs transition ${
                    selected
                      ? 'border-[var(--primary)] bg-[var(--primary)]/5'
                      : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--primary)]/60'
                  }`}
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={selected ? 'primary' : 'muted'}>{w.chainType}</Badge>
                      <span className="text-[11px] font-medium text-[var(--text-muted)]">
                        {w.walletProvider}
                      </span>
                      {w.isPrimary ? <Badge tone="success">Primary</Badge> : null}
                    </div>
                    <div onClick={(e) => e.stopPropagation()}>
                      <CopyableText value={w.checksumAddress} />
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {w.nonZeroAssetCount} held ·{' '}
                      {w.totalUsdValue !== null ? formatOptionalUsd(w.totalUsdValue) : 'Unpriced / Custom'}
                    </div>
                  </div>
                  {data!.wallets.length > 1 ? (
                    <button
                      type="button"
                      aria-label={`Disconnect wallet ${w.checksumAddress}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDisconnectWallet(w.id);
                      }}
                      className="shrink-0 rounded-lg border border-[var(--border)] p-2 text-[var(--text-muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </Card>
      ) : null}

      {/* Portfolio Allocation Distribution */}
      {distribution.length > 0 ? (
        <Card className="p-4">
          <div className="mb-2.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Portfolio USD Allocation</h2>
            <span className="text-[11px] text-[var(--text-muted)]">Priced holdings breakdown</span>
          </div>
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--bg)]">
            {distribution.map((slice) => (
              <div
                key={`${slice.label}-${slice.networkName}`}
                style={{ width: `${Math.max(slice.pct, 2)}%`, backgroundColor: slice.color }}
                title={`${slice.label} (${slice.networkName}): ${slice.pct.toFixed(1)}%`}
              />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-xs">
            {distribution.map((slice) => (
              <div key={`${slice.label}-${slice.networkName}-legend`} className="flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: slice.color }} />
                <span className="font-semibold text-[var(--text)]">{slice.label}</span>
                <span className="text-[var(--text-muted)] tabular-nums">
                  {slice.pct.toFixed(1)}% (${slice.usdValue.toLocaleString(undefined, { maximumFractionDigits: 2 })})
                </span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Assets Filter Bar & Table */}
      <Card className="p-4">
        <div className="mb-4 flex flex-col gap-3 border-b border-[var(--border)] pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1">
              {(['ALL', 'NATIVE', 'TOKENS'] as const).map((tKey) => (
                <button
                  key={tKey}
                  type="button"
                  onClick={() => setTab(tKey)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    tab === tKey
                      ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {tKey === 'ALL' ? 'All Assets' : tKey === 'NATIVE' ? 'Native Coins' : 'Tokens'}
                </button>
              ))}
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-xs text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={showZeroBalances}
                onChange={(e) => setShowZeroBalances(e.target.checked)}
                className="rounded border-[var(--border)]"
              />
              <span>Show zero-balance native coins</span>
            </label>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search symbol, name, contract..."
                aria-label="Search wallet assets"
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] py-2 pl-8 pr-3 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by network"
              value={networkFilter}
              onChange={(e) => setNetworkFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
            >
              <option value="ALL">All Networks ({availableNetworks.length})</option>
              {availableNetworks.map((n) => (
                <option key={n.code} value={n.code}>
                  {n.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by wallet"
              value={walletFilter}
              onChange={(e) => setWalletFilter(e.target.value)}
              className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
            >
              <option value="ALL">All Wallets ({data?.wallets.length ?? 0})</option>
              {(data?.wallets ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.walletProvider} · {w.checksumAddress.slice(0, 6)}...{w.checksumAddress.slice(-4)}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5">
              <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <select
                aria-label="Sort wallet assets"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as AssetSortKey)}
                className="w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]"
              >
                <option value="usd_desc">Sort: Highest USD Value</option>
                <option value="balance_desc">Sort: Highest Balance</option>
                <option value="name_asc">Sort: Symbol (A–Z)</option>
                <option value="network_asc">Sort: Network (A–Z)</option>
              </select>
            </div>
          </div>
        </div>

        {filteredAssets.length === 0 ? (
          <EmptyState
            title="No matching on-chain assets found"
            description={
              (data?.connectedWalletCount ?? 0) === 0
                ? 'Connect MetaMask, Trust Wallet, OKX, Coinbase, Rabby, Phantom, or Keplr to discover your on-chain holdings.'
                : 'Try clearing filters, enabling "Show zero-balance native coins", or clicking "Refresh All On-Chain".'
            }
            actionLabel={(data?.connectedWalletCount ?? 0) === 0 ? 'Connect Wallet' : 'Refresh All On-Chain'}
            onAction={() => {
              if ((data?.connectedWalletCount ?? 0) === 0) {
                openConnectWallet('login');
              } else {
                void handleRefreshAll();
              }
            }}
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th className="py-2.5 pr-3 font-normal">Asset</th>
                    <th className="px-2 py-2.5 font-normal">Network</th>
                    <th className="px-2 py-2.5 font-normal">Standard</th>
                    <th className="px-2 py-2.5 font-normal">Contract / Wallet</th>
                    <th className="px-2 py-2.5 text-right font-normal">Balance</th>
                    <th className="px-2 py-2.5 text-right font-normal">Price (USD)</th>
                    <th className="py-2.5 pl-2 text-right font-normal">Value (USD)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredAssets.map((a) => {
                    const isNative = isNativeAssetHolding(a);
                    return (
                      <tr
                        key={a.id}
                        onClick={() => setSelectedAsset(a)}
                        className="cursor-pointer transition hover:bg-[var(--panel-hover)]/50"
                      >
                        <td className="py-3 pr-3">
                          <div className="flex items-center gap-2.5">
                            {a.logoUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={a.logoUrl} alt={a.symbol} className="h-6 w-6 rounded-full" />
                            ) : (
                              <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[var(--chip)] text-[10px] font-bold text-[var(--primary)]">
                                {a.symbol.slice(0, 2)}
                              </span>
                            )}
                            <div>
                              <div className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
                                <span>{a.symbol}</span>
                                {a.isTestnet ? <Badge tone="warning">Testnet</Badge> : null}
                                {a.stakingAssetId ? (
                                  <Badge tone="success">
                                    <Layers className="h-2.5 w-2.5" />
                                    Stakeable
                                  </Badge>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-[var(--text-muted)]">{a.name}</div>
                            </div>
                          </div>
                        </td>
                        <td className="px-2 py-3 text-[var(--text)]">{a.networkName}</td>
                        <td className="px-2 py-3">
                          <Badge tone={isNative ? 'primary' : 'muted'}>{a.standard}</Badge>
                        </td>
                        <td className="px-2 py-3" onClick={(e) => e.stopPropagation()}>
                          {a.contractAddress ? (
                            <CopyableText value={a.contractAddress} />
                          ) : (
                            <span className="text-[var(--text-muted)]">
                              Native ({a.walletProvider || a.chainType})
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-3 text-right font-mono font-semibold tabular-nums text-[var(--text)]">
                          {formatAssetAmount(a.balanceFormatted)} {a.symbol}
                        </td>
                        <td className="px-2 py-3 text-right tabular-nums text-[var(--text-muted)]">
                          {formatOptionalUsd(a.usdPrice, 2, 6)}
                        </td>
                        <td className="py-3 pl-2 text-right font-semibold tabular-nums text-[var(--text)]">
                          {formatOptionalUsd(a.usdValue)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="space-y-2.5 md:hidden">
              {filteredAssets.map((a) => (
                <div
                  key={`${a.id}-mobile`}
                  onClick={() => setSelectedAsset(a)}
                  className="cursor-pointer rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-xs active:border-[var(--primary)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--chip)] text-[11px] font-bold text-[var(--primary)]">
                        {a.symbol.slice(0, 2)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-bold text-[var(--text)]">
                          {a.symbol} <span className="font-normal text-[var(--text-muted)]">· {a.networkName}</span>
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-muted)]">{a.name}</div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-mono font-bold text-[var(--text)]">
                        {formatAssetAmount(a.balanceFormatted)}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {formatOptionalUsd(a.usdValue)}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </Card>

      {/* Network Sync Coverage Transparency */}
      {(data?.networkCoverages.length ?? 0) > 0 ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div className="flex items-center gap-2">
              <Globe2 className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Network Discovery Coverage</h2>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" />
              <span>Honest indexing status across every connected chain</span>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {data!.networkCoverages.map((c) => (
              <div
                key={`${c.walletId}-${c.networkCode}`}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text)]">{c.networkName}</span>
                  <div className="flex items-center gap-1">
                    {c.tokenDiscoveryStatus ? (
                      <Badge tone={c.tokenDiscoveryStatus === 'FULL' ? 'success' : 'muted'}>
                        {c.tokenDiscoveryStatus}
                      </Badge>
                    ) : null}
                    <Badge tone={coverageTone(c.coverageStatus)}>{c.coverageStatus}</Badge>
                  </div>
                </div>
                <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                  <span>{c.providerUsed || 'rpc'}</span>
                  <span>{c.detectedAssetCount ?? 0} non-zero asset(s)</span>
                </div>
                {c.coverageNote ? (
                  <p className="mt-1.5 line-clamp-2 text-[10px] text-[var(--text-muted)]" title={c.coverageNote}>
                    {c.coverageNote}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      <WalletAssetDetailModal asset={selectedAsset} onClose={() => setSelectedAsset(null)} />
    </div>
  );
}
