'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  Globe,
  Layers,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  mergeNormalizedTickers,
  type AggregatedPriceSummary,
  type MarketSourceMode,
  type NormalizedMarketTicker,
} from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { SearchInput } from '@/components/ui/SearchInput';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';
import { useMarketStream } from '@/lib/useMarketStream';

interface MarketOverviewRow {
  normalizedSymbol: string;
  baseAsset: string;
  quoteAsset: string;
  isStakingSupported: boolean;
  stakingAssetId: string | null;
  stakingAprPct: string | null;
  primaryTicker: NormalizedMarketTicker | null;
  activeSourceSlug: string | null;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  comparisonTickers: NormalizedMarketTicker[];
  aggregated: AggregatedPriceSummary | null;
}

interface MarketsResponse {
  mode: MarketSourceMode;
  preferredProviderSlug: string;
  activeProviders: Array<{
    slug: string;
    name: string;
    wsStatus: string;
    healthStatus: string;
  }>;
  rows: MarketOverviewRow[];
}

function formatPrice(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value);
  if (num >= 1000) return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (num >= 1) return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  return num.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

function formatCompactVolume(
  quoteVol: string | null | undefined,
  baseVol: string | null | undefined,
  baseAsset: string,
): string {
  const quoteNum = quoteVol ? Number(quoteVol) : NaN;
  if (Number.isFinite(quoteNum) && quoteNum > 0) {
    if (quoteNum >= 1e9) return `$${(quoteNum / 1e9).toFixed(2)}B`;
    if (quoteNum >= 1e6) return `$${(quoteNum / 1e6).toFixed(2)}M`;
    if (quoteNum >= 1e3) return `$${(quoteNum / 1e3).toFixed(1)}K`;
    return `$${quoteNum.toFixed(0)}`;
  }
  const baseNum = baseVol ? Number(baseVol) : NaN;
  if (Number.isFinite(baseNum) && baseNum > 0) {
    if (baseNum >= 1e6) return `${(baseNum / 1e6).toFixed(2)}M ${baseAsset}`;
    if (baseNum >= 1e3) return `${(baseNum / 1e3).toFixed(1)}K ${baseAsset}`;
    return `${baseNum.toFixed(2)} ${baseAsset}`;
  }
  return '—';
}

function formatLocalTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function freshnessTone(status?: string): 'success' | 'warning' | 'danger' | 'muted' {
  if (status === 'LIVE') return 'success';
  if (status === 'DELAYED' || status === 'RECONNECTING') return 'warning';
  if (status === 'STALE' || status === 'DISCONNECTED' || status === 'OFFLINE') return 'danger';
  return 'muted';
}

export default function MarketsPage() {
  const [data, setData] = useState<MarketsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [mode, setMode] = useState<MarketSourceMode>('PREFERRED_FALLBACK');
  const [providerSlug, setProviderSlug] = useState<string>('binance');
  const [search, setSearch] = useState('');
  const [stakingOnly, setStakingOnly] = useState(false);
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);

  const { connected: wsConnected, latestTickers, providerFeedStatuses } = useMarketStream();

  const loadMarkets = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      else setRefreshing(true);
      try {
        const params = new URLSearchParams();
        params.set('mode', mode);
        if (providerSlug) params.set('provider', providerSlug);
        if (stakingOnly) params.set('stakingOnly', 'true');
        const res = await apiFetch<MarketsResponse>(`/markets?${params.toString()}`);
        setData(res);
      } catch {
        // Leave last valid data in place if transient network hiccup occurs
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [mode, providerSlug, stakingOnly],
  );

  useEffect(() => {
    void loadMarkets(false);
  }, [loadMarkets]);

  // Periodic background poll fallback every 20s for non-WS exchanges & metadata
  useEffect(() => {
    const timer = setInterval(() => void loadMarkets(true), 20_000);
    return () => clearInterval(timer);
  }, [loadMarkets]);

  const enrichedRows = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toUpperCase();
    const providerHealthMap = new Map(data.activeProviders.map((p) => [p.slug, p]));
    return data.rows
      .filter((row) => !q || row.normalizedSymbol.includes(q) || row.baseAsset.includes(q))
      .map((row) => {
        const liveForPrimary = row.activeSourceSlug
          ? latestTickers.get(`${row.activeSourceSlug}:${row.normalizedSymbol}`)
          : undefined;
        // Safely merge partial WS updates onto cached REST ticker (never wiping 24h high/low/change/vol)
        const primaryTicker = liveForPrimary
          ? mergeNormalizedTickers(row.primaryTicker, liveForPrimary)
          : row.primaryTicker;

        // Also overlay WS live updates safely onto comparison table
        const mergedComparisons = row.comparisonTickers.map((c) => {
          const live = latestTickers.get(`${c.providerSlug}:${row.normalizedSymbol}`);
          return live ? mergeNormalizedTickers(c, live) : c;
        });

        const providerMeta = row.activeSourceSlug ? providerHealthMap.get(row.activeSourceSlug) : undefined;
        let liveWsStatus =
          (row.activeSourceSlug && providerFeedStatuses[row.activeSourceSlug]) ||
          primaryTicker?.freshnessStatus ||
          'DELAYED';
        if (providerMeta?.healthStatus === 'OFFLINE' && liveWsStatus !== 'LIVE') {
          liveWsStatus = 'OFFLINE';
        }
        if (primaryTicker?.receivedAt) {
          const ageSec = (Date.now() - Date.parse(primaryTicker.receivedAt)) / 1000;
          if (ageSec > 90 && liveWsStatus === 'LIVE') liveWsStatus = 'STALE';
        }

        return {
          ...row,
          primaryTicker,
          comparisonTickers: mergedComparisons,
          liveWsStatus,
        };
      });
  }, [data, search, latestTickers, providerFeedStatuses]);

  const liveStreamCount = useMemo(() => {
    if (!data) return 0;
    return data.activeProviders.filter(
      (p) => (providerFeedStatuses[p.slug] ?? p.wsStatus) === 'LIVE' || p.healthStatus === 'ONLINE',
    ).length;
  }, [data, providerFeedStatuses]);

  return (
    <div className="min-h-full bg-[var(--bg)] pb-14 text-[var(--text)]">
      {/* Hero Header Band */}
      <section className="relative overflow-hidden border-b border-[var(--border)] bg-gradient-to-b from-[var(--header-bg)] via-[var(--bg)] to-[var(--bg)]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full opacity-20 blur-3xl"
          style={{ background: 'radial-gradient(circle, var(--primary) 0%, transparent 70%)' }}
        />
        <div className="mx-auto flex max-w-7xl flex-col justify-between gap-6 px-4 py-8 md:flex-row md:items-center lg:px-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-1 text-xs font-medium text-[var(--primary)]">
              <Globe className="h-3.5 w-3.5" />
              <span>Multi-Exchange Market Intelligence</span>
            </div>
            <h1 className="mt-3 text-[clamp(1.5rem,4vw,2.25rem)] font-bold tracking-tight">Live Crypto Markets</h1>
            <p className="mt-1.5 max-w-xl text-sm text-[var(--text-muted)] sm:text-base">
              Normalized real-time prices, spreads, 24h metrics, and order-book liquidity from verified global spot exchanges.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3">
            <StatCard
              transparent
              label="Active Sources"
              value={data ? `${liveStreamCount}/${data.activeProviders.length}` : '—'}
              valueTone="success"
              hint={wsConnected ? 'WS Stream Connected' : 'REST Polling Active'}
            />
            <StatCard
              transparent
              label="Tracked Pairs"
              value={enrichedRows.length || '—'}
              hint="Normalized pairs"
            />
            <StatCard
              transparent
              label="Source Mode"
              value={
                mode === 'SINGLE'
                  ? 'Single'
                  : mode === 'MULTI_COMPARISON'
                    ? 'Compare'
                    : 'Fallback'
              }
              valueTone="primary"
              hint={providerSlug.toUpperCase()}
              className="col-span-2 min-[480px]:col-span-1"
            />
          </div>
        </div>
      </section>

      {/* Main Content Panel */}
      <div className="mx-auto mt-6 max-w-7xl px-3 sm:px-4 lg:px-6">
        <Card className="overflow-hidden">
          {/* Controls Toolbar */}
          <div className="flex flex-col gap-3 border-b border-[var(--border)] p-4 lg:flex-row lg:items-center lg:justify-between">
            {/* Source Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                <Radio className={`h-3.5 w-3.5 ${wsConnected ? 'text-[var(--success)]' : 'text-[var(--primary)]'}`} />
                Source Mode:
              </span>
              {(
                [
                  { id: 'PREFERRED_FALLBACK', label: 'Preferred + Fallback' },
                  { id: 'SINGLE', label: 'Single Exchange' },
                  { id: 'MULTI_COMPARISON', label: 'Multi-Exchange Compare' },
                ] as Array<{ id: MarketSourceMode; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMode(opt.id)}
                  className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition ${
                    mode === opt.id
                      ? 'border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]'
                      : 'border-[var(--border)] bg-[var(--chip)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {/* Exchange Picker + Search + Filter */}
            <div className="flex flex-wrap items-center gap-2">
              {mode !== 'MULTI_COMPARISON' ? (
                <select
                  aria-label="Select primary exchange"
                  value={providerSlug}
                  onChange={(e) => setProviderSlug(e.target.value)}
                  className="min-h-[44px] sm:min-h-[38px] w-full sm:w-auto rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs text-[var(--text)] outline-none focus:border-[var(--primary)]"
                >
                  {(data?.activeProviders ?? [{ slug: 'binance', name: 'Binance' }]).map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name} ({p.slug.toUpperCase()})
                    </option>
                  ))}
                </select>
              ) : null}

              <SearchInput
                value={search}
                onChange={setSearch}
                placeholder="Search BTC, ETH, SOL..."
                className="w-full sm:w-48"
              />

              <button
                type="button"
                onClick={() => setStakingOnly((v) => !v)}
                className={`inline-flex min-h-[44px] sm:min-h-[38px] items-center gap-1.5 rounded-md border px-3 text-xs font-medium transition ${
                  stakingOnly
                    ? 'border-[var(--success)] bg-[var(--success)]/15 text-[var(--success)]'
                    : 'border-[var(--border)] bg-[var(--chip)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Stakable Only
              </button>

              <Button
                variant="secondary"
                size="sm"
                onClick={() => void loadMarkets(true)}
                disabled={refreshing}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </Button>
            </div>
          </div>

          {loading ? (
            <div className="p-4">
              <TableSkeleton rows={6} />
            </div>
          ) : enrichedRows.length === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No matching market pairs"
                description="Try clearing your search filter or enabling additional exchange sources in Admin CMS."
              />
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] text-xs font-normal text-[var(--text-muted)]">
                      <th className="px-4 py-3 font-normal">Market Pair</th>
                      <th className="px-4 py-3 font-normal text-right">Last Price</th>
                      <th className="px-4 py-3 font-normal text-right">24h Change</th>
                      <th className="px-4 py-3 font-normal text-right">24h High / Low</th>
                      <th className="px-4 py-3 font-normal text-right">24h Volume</th>
                      <th className="px-4 py-3 font-normal">Source / Feed</th>
                      <th className="px-4 py-3 font-normal text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {enrichedRows.map((row) => {
                      const pct = row.primaryTicker?.change24hPct
                        ? Number(row.primaryTicker.change24hPct)
                        : null;
                      const isPositive = pct !== null && pct >= 0;
                      const isExpanded = expandedSymbol === row.normalizedSymbol;
                      const pairParam = row.normalizedSymbol.replace('/', '-');

                      return (
                        <React.Fragment key={row.normalizedSymbol}>
                          <tr className="transition hover:bg-[var(--panel-hover)]">
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-3">
                                <CoinIcon ticker={row.baseAsset} size={32} />
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <Link
                                      href={`/markets/${pairParam}`}
                                      className="font-semibold text-[var(--text)] hover:text-[var(--primary)]"
                                    >
                                      {row.normalizedSymbol}
                                    </Link>
                                    {row.isStakingSupported && row.stakingAprPct ? (
                                      <Badge tone="success">Earn {row.stakingAprPct}%</Badge>
                                    ) : null}
                                  </div>
                                  <p className="text-xs text-[var(--text-muted)]">
                                    {row.primaryTicker?.rawSymbol ?? row.baseAsset} • {row.comparisonTickers.length} feeds
                                  </p>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3.5 text-right font-semibold tabular-nums">
                              {row.primaryTicker ? `$${formatPrice(row.primaryTicker.lastPrice)}` : '—'}
                              {row.aggregated ? (
                                <div className="text-[11px] font-normal text-[var(--text-muted)]">
                                  Ref: ${formatPrice(row.aggregated.referencePrice)}
                                </div>
                              ) : null}
                            </td>

                            <td
                              className={`px-4 py-3.5 text-right font-semibold tabular-nums ${
                                pct === null
                                  ? 'text-[var(--text-muted)]'
                                  : isPositive
                                    ? 'text-[var(--success)]'
                                    : 'text-[var(--danger)]'
                              }`}
                            >
                              {pct === null ? '—' : `${isPositive ? '+' : ''}${pct.toFixed(2)}%`}
                            </td>

                            <td className="px-4 py-3.5 text-right text-xs tabular-nums text-[var(--text-muted)]">
                              <div>H: {row.primaryTicker?.high24h ? `$${formatPrice(row.primaryTicker.high24h)}` : '—'}</div>
                              <div>L: {row.primaryTicker?.low24h ? `$${formatPrice(row.primaryTicker.low24h)}` : '—'}</div>
                            </td>

                            <td className="px-4 py-3.5 text-right text-xs font-medium tabular-nums">
                              {formatCompactVolume(
                                row.primaryTicker?.volume24hQuote,
                                row.primaryTicker?.volume24hBase,
                                row.baseAsset,
                              )}
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge tone={freshnessTone(row.liveWsStatus)} dot>
                                  {(row.activeSourceSlug ?? 'none').toUpperCase()} · {row.liveWsStatus}
                                </Badge>
                                {row.fallbackUsed ? (
                                  <Badge tone="warning" title={row.fallbackReason ?? undefined}>
                                    Fallback
                                  </Badge>
                                ) : null}
                              </div>
                              {row.primaryTicker?.sourceTimestamp ? (
                                <div
                                  className="mt-1 text-[10px] text-[var(--text-muted)] tabular-nums"
                                  title={`Exchange source: ${row.primaryTicker.sourceTimestamp} | Server synced: ${row.primaryTicker.receivedAt}`}
                                >
                                  Src: {formatLocalTime(row.primaryTicker.sourceTimestamp)}
                                </div>
                              ) : null}
                            </td>

                            <td className="px-4 py-3.5 text-right">
                              <div className="inline-flex items-center justify-end gap-2">
                                {row.comparisonTickers.length > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedSymbol(isExpanded ? null : row.normalizedSymbol)
                                    }
                                    className="inline-flex h-8 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--chip)] px-2.5 text-xs text-[var(--text)] hover:border-[var(--primary)]"
                                  >
                                    <Layers className="h-3.5 w-3.5" />
                                    <span>{row.comparisonTickers.length}x</span>
                                    <ChevronDown
                                      className={`h-3 w-3 transition ${isExpanded ? 'rotate-180' : ''}`}
                                    />
                                  </button>
                                ) : null}

                                <Link href={`/markets/${pairParam}`}>
                                  <Button variant="secondary" size="sm">
                                    <span>Chart</span>
                                    <ArrowUpRight className="h-3.5 w-3.5" />
                                  </Button>
                                </Link>

                                {row.stakingAssetId ? (
                                  <Link href={`/explore/${row.stakingAssetId}`}>
                                    <Button variant="primary" size="sm">
                                      Stake
                                    </Button>
                                  </Link>
                                ) : null}
                              </div>
                            </td>
                          </tr>

                          {/* Multi-Exchange Side-by-Side Comparison Expansion */}
                          {(isExpanded || mode === 'MULTI_COMPARISON') && row.comparisonTickers.length > 0 ? (
                            <tr className="bg-[var(--bg)]/60">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 text-xs">
                                  <span className="inline-flex items-center gap-1.5 font-medium text-[var(--primary)]">
                                    <Activity className="h-3.5 w-3.5" />
                                    Multi-Exchange Quote Comparison — {row.normalizedSymbol}
                                  </span>
                                  {row.aggregated ? (
                                    <span className="text-[var(--text-muted)]">
                                      Reference ({row.aggregated.method}):{' '}
                                      <strong className="text-[var(--text)]">
                                        ${formatPrice(row.aggregated.referencePrice)}
                                      </strong>{' '}
                                      · Cross-Exchange Spread:{' '}
                                      <strong className="text-[var(--text)]">
                                        {row.aggregated.spreadPct}%
                                      </strong>
                                      {row.aggregated.excludedOutliers.length > 0
                                        ? ` · Excluded ${row.aggregated.excludedOutliers.length} outlier(s)`
                                        : ''}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
                                  {row.comparisonTickers.map((t) => (
                                    <Link
                                      key={t.providerSlug}
                                      href={`/markets/${pairParam}?provider=${t.providerSlug}`}
                                      className="rounded-lg border border-[var(--border)] bg-[var(--panel)] p-2.5 text-xs transition hover:border-[var(--primary)]"
                                    >
                                      <div className="flex items-center justify-between">
                                        <span className="font-semibold text-[var(--text)]">
                                          {t.providerName}
                                        </span>
                                        <span className="text-[10px] text-[var(--text-muted)]">
                                          {t.latencyMs ? `${t.latencyMs}ms` : t.freshnessStatus}
                                        </span>
                                      </div>
                                      <div className="mt-1 font-bold tabular-nums text-[var(--text)]">
                                        ${formatPrice(t.lastPrice)}
                                      </div>
                                      <div className="mt-0.5 text-[10px] tabular-nums text-[var(--text-muted)]">
                                        Vol:{' '}
                                        {formatCompactVolume(
                                          t.volume24hQuote,
                                          t.volume24hBase,
                                          row.baseAsset,
                                        )}
                                      </div>
                                    </Link>
                                  ))}
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card List */}
              <div className="divide-y divide-[var(--border)] md:hidden">
                {enrichedRows.map((row) => {
                  const pct = row.primaryTicker?.change24hPct
                    ? Number(row.primaryTicker.change24hPct)
                    : null;
                  const isPositive = pct !== null && pct >= 0;
                  const pairParam = row.normalizedSymbol.replace('/', '-');
                  return (
                    <div key={row.normalizedSymbol} className="space-y-3 p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <CoinIcon ticker={row.baseAsset} size={32} />
                          <div className="min-w-0">
                            <Link href={`/markets/${pairParam}`} className="truncate font-semibold block">
                              {row.normalizedSymbol}
                            </Link>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {(row.activeSourceSlug ?? 'none').toUpperCase()} · {row.liveWsStatus}
                            </div>
                          </div>
                        </div>
                        <div className="shrink-0 text-right">
                          <div className="font-bold tabular-nums">
                            {row.primaryTicker ? `$${formatPrice(row.primaryTicker.lastPrice)}` : '—'}
                          </div>
                          <div
                            className={`text-xs font-medium tabular-nums ${
                              pct === null
                                ? 'text-[var(--text-muted)]'
                                : isPositive
                                  ? 'text-[var(--success)]'
                                  : 'text-[var(--danger)]'
                            }`}
                          >
                            {pct === null ? '—' : `${isPositive ? '+' : ''}${pct.toFixed(2)}%`}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-col gap-2 min-[380px]:flex-row min-[380px]:items-center">
                        <Link href={`/markets/${pairParam}`} className="min-w-0 flex-1">
                          <Button variant="secondary" size="sm" className="w-full">
                            View Chart & Order Book
                          </Button>
                        </Link>
                        {row.stakingAssetId ? (
                          <Link href={`/explore/${row.stakingAssetId}`} className="shrink-0">
                            <Button variant="primary" size="sm" className="w-full min-[380px]:w-auto whitespace-nowrap">
                              Stake {row.stakingAprPct}%
                            </Button>
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </Card>

        {/* Provenance Notice */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--success)]" />
            All prices originate strictly from verified official public exchange REST & WebSocket endpoints.
          </span>
          <span>Reference aggregates apply median outlier filtering across active feeds.</span>
        </div>
      </div>
    </div>
  );
}
