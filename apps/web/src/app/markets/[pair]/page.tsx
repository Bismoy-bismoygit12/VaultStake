'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { ArrowLeft, BarChart3, Radio, RefreshCw, Sparkles } from 'lucide-react';
import { LazyCandlestickChart } from '@/components/charts/LazyCharts';
import {
  mergeNormalizedTickers,
  type AggregatedPriceSummary,
  type CandlesResponsePayload,
  type NormalizedMarketTicker,
  type NormalizedOHLCV,
  type NormalizedOrderBook,
  type NormalizedTrade,
  type SupportedCandleInterval,
} from '@staking/shared';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';
import { useMarketStream } from '@/lib/useMarketStream';

interface MarketDetailPayload {
  normalizedSymbol: string;
  primaryTicker: NormalizedMarketTicker | null;
  activeSourceSlug: string | null;
  comparisonTickers: NormalizedMarketTicker[];
  aggregated: AggregatedPriceSummary | null;
  orderBook: NormalizedOrderBook | null;
  recentTrades: NormalizedTrade[];
  supportedIntervals: SupportedCandleInterval[];
  stakingAsset: { id: string; ticker: string; name: string; aprMax: string } | null;
}

function fmtPrice(v: string | number | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return n >= 1000
    ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

export default function MarketPairDetailPage() {
  const params = useParams<{ pair: string }>();
  const searchParams = useSearchParams();
  const rawPair = params.pair ?? 'BTC-USDT';
  const normalizedSymbol = rawPair.toUpperCase().replace('-', '/');

  const [selectedProvider, setSelectedProvider] = useState<string>(
    searchParams.get('provider') ?? '',
  );
  const [interval, setIntervalState] = useState<SupportedCandleInterval>('1h');
  const [detail, setDetail] = useState<MarketDetailPayload | null>(null);
  const [candles, setCandles] = useState<NormalizedOHLCV[]>([]);
  const [candleMeta, setCandleMeta] = useState<Omit<CandlesResponsePayload, 'candles'> | null>(null);
  const [candleError, setCandleError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingCandles, setLoadingCandles] = useState(false);

  const { connected, latestTickers } = useMarketStream(normalizedSymbol);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    try {
      const query = selectedProvider ? `?provider=${encodeURIComponent(selectedProvider)}` : '';
      const d = await apiFetch<MarketDetailPayload>(`/markets/${encodeURIComponent(rawPair)}${query}`);
      setDetail(d);
      if (!selectedProvider && d.activeSourceSlug) {
        setSelectedProvider(d.activeSourceSlug);
      }
      if (d.supportedIntervals.length > 0 && !d.supportedIntervals.includes(interval)) {
        setIntervalState(d.supportedIntervals[0]!);
      }
    } catch {
      // handled cleanly by fallback state
    } finally {
      setLoading(false);
    }
  }, [rawPair, selectedProvider, interval]);

  const loadCandles = useCallback(async () => {
    setLoadingCandles(true);
    setCandleError(null);
    try {
      const qs = new URLSearchParams({ interval, limit: '80' });
      if (selectedProvider) qs.set('provider', selectedProvider);
      const res = await apiFetch<CandlesResponsePayload>(
        `/markets/${encodeURIComponent(rawPair)}/candles?${qs.toString()}`,
      );
      setCandleMeta({
        requestedProviderSlug: res.requestedProviderSlug,
        providerSlug: res.providerSlug,
        supported: res.supported,
        reason: res.reason ?? null,
        fallbackAvailableProviders: res.fallbackAvailableProviders ?? [],
      });
      setCandles(res.candles ?? []);
    } catch (err) {
      setCandles([]);
      setCandleError(err instanceof Error ? err.message : 'Failed to load exchange OHLCV data.');
    } finally {
      setLoadingCandles(false);
    }
  }, [rawPair, interval, selectedProvider]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    void loadCandles();
  }, [loadCandles]);

  const activeTicker = useMemo(() => {
    const slug = selectedProvider || detail?.activeSourceSlug || '';
    const live = slug ? latestTickers.get(`${slug}:${normalizedSymbol}`) : undefined;
    const base =
      detail?.comparisonTickers.find((t) => t.providerSlug === slug) ?? detail?.primaryTicker ?? null;
    if (live) return mergeNormalizedTickers(base, live);
    return base;
  }, [selectedProvider, detail, latestTickers, normalizedSymbol]);

  const chartData = useMemo(() => {
    const mapped = candles.map((c) => ({
      time: new Date(c.openTime).toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
      openTimeIso: c.openTime,
      open: Number(c.open),
      high: Number(c.high),
      low: Number(c.low),
      close: Number(c.close),
      volume: Number(c.volumeBase),
      volumeQuote: c.volumeQuote ? Number(c.volumeQuote) : null,
    }));

    // Update only the latest real candle cleanly from live WS price without creating artificial candles
    if (
      mapped.length > 0 &&
      activeTicker &&
      candleMeta?.supported &&
      activeTicker.providerSlug === candleMeta.providerSlug
    ) {
      const livePx = Number(activeTicker.lastPrice);
      const liveSrcMs = Date.parse(activeTicker.sourceTimestamp);
      const last = mapped[mapped.length - 1]!;
      const lastOpenMs = Date.parse(last.openTimeIso);
      if (Number.isFinite(livePx) && livePx > 0 && Number.isFinite(liveSrcMs) && liveSrcMs >= lastOpenMs) {
        mapped[mapped.length - 1] = {
          ...last,
          close: livePx,
          high: Math.max(last.high, livePx),
          low: Math.min(last.low, livePx),
        };
      }
    }
    return mapped;
  }, [candles, activeTicker, candleMeta]);

  const [baseAsset] = normalizedSymbol.split('/');
  const pct = activeTicker?.change24hPct ? Number(activeTicker.change24hPct) : null;
  const isUp = pct !== null && pct >= 0;

  return (
    <div className="min-h-full bg-[var(--bg)] pb-14 text-[var(--text)]">
      <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 lg:px-6">
        {/* Top Breadcrumb + Header */}
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <Link
              href="/markets"
              className="inline-flex items-center gap-1.5 text-xs text-[var(--text-muted)] hover:text-[var(--primary)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Multi-Exchange Markets</span>
            </Link>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <CoinIcon ticker={baseAsset ?? 'BTC'} size={38} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-[clamp(1.375rem,3.5vw,1.875rem)] font-bold tracking-tight">{normalizedSymbol}</h1>
                  <Badge tone={connected ? 'success' : 'warning'} dot>
                    {connected ? 'LIVE WS' : 'REST SYNC'}
                  </Badge>
                </div>
                <p className="text-xs text-[var(--text-muted)]">
                  Source:{' '}
                  <strong className="text-[var(--text)]">
                    {(selectedProvider || detail?.activeSourceSlug || 'binance').toUpperCase()}
                  </strong>
                  {activeTicker?.rawSymbol ? ` · Upstream Symbol: ${activeTicker.rawSymbol}` : ''}
                  {activeTicker?.sourceTimestamp ? (
                    <span
                      className="ml-2"
                      title={`Server synced: ${activeTicker.receivedAt}`}
                    >
                      · Exchange Time:{' '}
                      <strong className="text-[var(--text)]">
                        {new Date(activeTicker.sourceTimestamp).toLocaleTimeString()}
                      </strong>{' '}
                      ({activeTicker.freshnessStatus})
                    </span>
                  ) : null}
                </p>
                {activeTicker ? (
                  <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                    <span>24h High: {activeTicker.high24h ? `$${fmtPrice(activeTicker.high24h)}` : '—'}</span>
                    <span>24h Low: {activeTicker.low24h ? `$${fmtPrice(activeTicker.low24h)}` : '—'}</span>
                    <span>
                      24h Vol ({baseAsset}):{' '}
                      {activeTicker.volume24hBase ? Number(activeTicker.volume24hBase).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}
                    </span>
                    <span>
                      24h Vol (Quote):{' '}
                      {activeTicker.volume24hQuote ? `$${Number(activeTicker.volume24hQuote).toLocaleString('en-US', { maximumFractionDigits: 0 })}` : '—'}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="text-left sm:text-right">
              <div className="text-2xl font-bold tabular-nums sm:text-3xl">
                ${fmtPrice(activeTicker?.lastPrice)}
              </div>
              <div
                className={`text-xs font-semibold tabular-nums ${
                  pct === null
                    ? 'text-[var(--text-muted)]'
                    : isUp
                      ? 'text-[var(--success)]'
                      : 'text-[var(--danger)]'
                }`}
              >
                {pct === null ? '24h N/A' : `${isUp ? '+' : ''}${pct.toFixed(2)}% (24h)`}
              </div>
            </div>

            {detail?.stakingAsset ? (
              <Link href={`/explore/${detail.stakingAsset.id}`}>
                <Button variant="primary" size="md">
                  <Sparkles className="h-4 w-4" />
                  <span>
                    Stake {detail.stakingAsset.ticker} ({detail.stakingAsset.aprMax}% APY)
                  </span>
                </Button>
              </Link>
            ) : null}
          </div>
        </div>

        {/* Chart + Multi-Exchange Selector */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="min-w-0 p-4 lg:col-span-2">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <BarChart3 className="h-4 w-4 shrink-0 text-[var(--primary)]" />
                  <span className="whitespace-nowrap text-sm font-semibold">OHLCV Price Chart</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {(detail?.supportedIntervals ?? ['1m', '5m', '15m', '1h', '4h', '1d', '1w']).map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setIntervalState(tf)}
                      className={`rounded px-2 py-1 text-xs font-medium transition ${
                        interval === tf
                          ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                          : 'bg-[var(--chip)] text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {detail?.comparisonTickers && detail.comparisonTickers.length > 0 ? (
                  <select
                    aria-label="Chart source exchange"
                    value={selectedProvider}
                    onChange={(e) => setSelectedProvider(e.target.value)}
                    className="min-h-[38px] sm:min-h-[34px] rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 text-xs text-[var(--text)]"
                  >
                    {detail.comparisonTickers.map((t) => (
                      <option key={t.providerSlug} value={t.providerSlug}>
                        {t.providerName}
                      </option>
                    ))}
                  </select>
                ) : null}
                <Button variant="secondary" size="sm" onClick={() => void loadCandles()}>
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingCandles ? 'animate-spin' : ''}`} />
                </Button>
              </div>
            </div>

            {loadingCandles && chartData.length === 0 ? (
              <TableSkeleton rows={6} />
            ) : candleError ? (
              <div className="flex h-72 flex-col items-center justify-center gap-3 text-center text-sm text-[var(--text-muted)]">
                <p>{candleError}</p>
                <Button variant="secondary" size="sm" onClick={() => void loadCandles()}>
                  Retry OHLCV Fetch
                </Button>
              </div>
            ) : candleMeta && !candleMeta.supported ? (
              <div className="flex h-72 flex-col items-center justify-center gap-3 px-4 text-center">
                <p className="text-sm font-medium text-[var(--text)]">
                  {candleMeta.reason ?? `${candleMeta.requestedProviderSlug.toUpperCase()} does not provide candlestick data.`}
                </p>
                {candleMeta.fallbackAvailableProviders && candleMeta.fallbackAvailableProviders.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <span className="text-xs text-[var(--text-muted)]">Switch chart source to:</span>
                    {candleMeta.fallbackAvailableProviders.slice(0, 4).map((p) => (
                      <Button
                        key={p.slug}
                        variant="secondary"
                        size="sm"
                        onClick={() => setSelectedProvider(p.slug)}
                      >
                        {p.name}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : chartData.length === 0 ? (
              <div className="flex h-72 items-center justify-center text-sm text-[var(--text-muted)]">
                No historical OHLCV candles returned for interval {interval} on{' '}
                {(candleMeta?.providerSlug || selectedProvider || 'selected exchange').toUpperCase()}.
              </div>
            ) : (
              <div className="h-72 w-full min-w-0 overflow-hidden sm:h-96">
                <LazyCandlestickChart
                  data={chartData}
                  baseSymbol={baseAsset ?? 'BTC'}
                  formatPrice={fmtPrice}
                />
              </div>
            )}
          </Card>

          {/* Order Book Snapshot */}
          <Card className="min-w-0 p-4">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h2 className="text-sm font-semibold">Order Book Snapshot</h2>
              <span className="text-[11px] text-[var(--text-muted)]">
                {(detail?.orderBook?.providerSlug ?? selectedProvider ?? 'feed').toUpperCase()}
              </span>
            </div>

            {loading ? (
              <TableSkeleton rows={8} />
            ) : !detail?.orderBook ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                Order book unavailable for selected pair.
              </p>
            ) : (
              <div className="space-y-2 text-xs tabular-nums">
                <div className="grid grid-cols-2 text-[11px] text-[var(--text-muted)]">
                  <span>Ask Price</span>
                  <span className="text-right">Size</span>
                </div>
                <div className="space-y-1">
                  {detail.orderBook.asks
                    .slice(0, 6)
                    .reverse()
                    .map((a, idx) => (
                      <div key={idx} className="grid grid-cols-2 text-[var(--danger)]">
                        <span>${fmtPrice(a.price)}</span>
                        <span className="text-right text-[var(--text)]">{Number(a.quantity).toFixed(4)}</span>
                      </div>
                    ))}
                </div>

                <div className="my-2 border-y border-[var(--border)] py-1.5 text-center text-sm font-bold text-[var(--primary)]">
                  ${fmtPrice(activeTicker?.lastPrice)}
                </div>

                <div className="space-y-1">
                  {detail.orderBook.bids.slice(0, 6).map((b, idx) => (
                    <div key={idx} className="grid grid-cols-2 text-[var(--success)]">
                      <span>${fmtPrice(b.price)}</span>
                      <span className="text-right text-[var(--text)]">{Number(b.quantity).toFixed(4)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Cross-Exchange Comparison + Recent Trades */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="min-w-0 p-4 lg:col-span-2">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-[var(--primary)]" />
                <h2 className="text-sm font-semibold">Cross-Exchange Price Comparison</h2>
              </div>
              {detail?.aggregated ? (
                <span className="text-xs text-[var(--text-muted)]">
                  Aggregated Reference: <strong className="text-[var(--text)]">${fmtPrice(detail.aggregated.referencePrice)}</strong> (Spread {detail.aggregated.spreadPct}%)
                </span>
              ) : null}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3 font-normal">Exchange</th>
                    <th className="px-2 py-2 text-right font-normal">Last</th>
                    <th className="px-2 py-2 text-right font-normal">Bid / Ask</th>
                    <th className="px-2 py-2 text-right font-normal">24h Vol</th>
                    <th className="px-2 py-2 text-right font-normal">Latency</th>
                    <th className="py-2 pl-3 text-right font-normal">Inspect</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {(detail?.comparisonTickers ?? []).map((t) => {
                    const wsUpdate = latestTickers.get(`${t.providerSlug}:${normalizedSymbol}`);
                    const live = wsUpdate ? mergeNormalizedTickers(t, wsUpdate) : t;
                    return (
                      <tr key={live.providerSlug} className="hover:bg-[var(--panel-hover)]">
                        <td className="whitespace-nowrap py-2.5 pr-3 font-semibold">{live.providerName}</td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right font-bold tabular-nums">
                          ${fmtPrice(live.lastPrice)}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-[var(--text-muted)]">
                          {live.bidPrice ? `$${fmtPrice(live.bidPrice)}` : '—'} /{' '}
                          {live.askPrice ? `$${fmtPrice(live.askPrice)}` : '—'}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">
                          {live.volume24hBase ? `${Number(live.volume24hBase).toFixed(1)} ${baseAsset}` : '—'}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-[var(--text-muted)]">
                          {live.latencyMs ? `${live.latencyMs}ms` : live.freshnessStatus}
                        </td>
                        <td className="whitespace-nowrap py-2.5 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedProvider(live.providerSlug)}
                            className={`rounded px-2 py-1 text-[11px] font-medium ${
                              selectedProvider === live.providerSlug
                                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                                : 'bg-[var(--chip)] text-[var(--text)]'
                            }`}
                          >
                            {selectedProvider === live.providerSlug ? 'Active' : 'Use Source'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="min-w-0 p-4">
            <div className="mb-3 border-b border-[var(--border)] pb-2.5">
              <h2 className="text-sm font-semibold">Recent Public Trades</h2>
            </div>
            {!detail?.recentTrades || detail.recentTrades.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                No recent trade snapshot provided by selected source.
              </p>
            ) : (
              <div className="space-y-1.5 text-xs tabular-nums">
                {detail.recentTrades.slice(0, 12).map((tr) => (
                  <div key={tr.tradeId} className="grid grid-cols-3 gap-1">
                    <span className={`truncate ${tr.side === 'SELL' ? 'text-[var(--danger)]' : 'text-[var(--success)]'}`}>
                      ${fmtPrice(tr.price)}
                    </span>
                    <span className="truncate text-right text-[var(--text)]">{Number(tr.quantity).toFixed(5)}</span>
                    <span className="whitespace-nowrap text-right text-[var(--text-muted)]">
                      {new Date(tr.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
