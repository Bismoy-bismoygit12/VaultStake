export type MarketCompatibilityClass =
  | 'FULLY_COMPATIBLE'
  | 'PARTIALLY_COMPATIBLE'
  | 'REST_ONLY'
  | 'WEBSOCKET_ONLY'
  | 'UNSUPPORTED'
  | 'TEMPORARILY_UNAVAILABLE';

export type MarketHealthStatus =
  | 'ONLINE'
  | 'DEGRADED'
  | 'OFFLINE'
  | 'RATE_LIMITED'
  | 'GEO_RESTRICTED';

export type MarketSourceMode = 'SINGLE' | 'PREFERRED_FALLBACK' | 'MULTI_COMPARISON';

export type MarketFeedStatus =
  | 'LIVE'
  | 'DELAYED'
  | 'STALE'
  | 'DISCONNECTED'
  | 'RECONNECTING';

export type SupportedCandleInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w';

export const STANDARD_CANDLE_INTERVALS: SupportedCandleInterval[] = [
  '1m',
  '5m',
  '15m',
  '1h',
  '4h',
  '1d',
  '1w',
];

export interface NormalizedTradingPair {
  providerSlug: string;
  normalizedSymbol: string; // e.g. BTC/USDT
  rawSymbol: string; // e.g. BTCUSDT, XBTUSD, BTC-USDT
  baseAsset: string;
  quoteAsset: string;
  pricePrecision: number;
  qtyPrecision: number;
  minNotional: string | null;
}

export interface NormalizedMarketTicker {
  providerSlug: string;
  providerName: string;
  normalizedSymbol: string;
  rawSymbol: string;
  baseAsset: string;
  quoteAsset: string;
  lastPrice: string;
  bidPrice: string | null;
  askPrice: string | null;
  open24h: string | null;
  high24h: string | null;
  low24h: string | null;
  change24hAbs: string | null;
  change24hPct: string | null;
  volume24hBase: string | null;
  volume24hQuote: string | null;
  sourceTimestamp: string;
  receivedAt: string;
  freshnessStatus: MarketFeedStatus;
  latencyMs: number | null;
}

export interface NormalizedOHLCV {
  providerSlug: string;
  normalizedSymbol: string;
  timeframe: SupportedCandleInterval;
  openTime: string;
  open: string;
  high: string;
  low: string;
  close: string;
  volumeBase: string;
  volumeQuote: string | null;
}

export interface NormalizedOrderBookLevel {
  price: string;
  quantity: string;
}

export interface NormalizedOrderBook {
  providerSlug: string;
  normalizedSymbol: string;
  rawSymbol: string;
  bids: NormalizedOrderBookLevel[];
  asks: NormalizedOrderBookLevel[];
  timestamp: string;
}

export interface NormalizedTrade {
  providerSlug: string;
  normalizedSymbol: string;
  tradeId: string;
  price: string;
  quantity: string;
  side: 'BUY' | 'SELL' | 'UNKNOWN';
  timestamp: string;
}

export interface AggregatedPriceSummary {
  normalizedSymbol: string;
  referencePrice: string; // Outlier-filtered weighted/median reference price — labeled transparently
  method: 'MEDIAN_OUTLIER_FILTERED' | 'VOLUME_WEIGHTED_FILTERED';
  includedProviders: string[];
  excludedOutliers: { providerSlug: string; price: string; reason: string }[];
  minPrice: string;
  maxPrice: string;
  spreadPct: string;
  computedAt: string;
}

export interface ExchangeCapabilitySummary {
  supportsTicker: boolean;
  supports24hStats: boolean;
  supportsOrderBook: boolean;
  supportsRecentTrades: boolean;
  supportsCandles: boolean;
  supportsWebSocket: boolean;
  requiresAuth: boolean;
  supportedIntervals: SupportedCandleInterval[];
}

export interface ExchangeProviderSummary {
  id: string;
  slug: string;
  name: string;
  docsUrl: string;
  restBaseUrl: string;
  wsBaseUrl: string | null;
  classification: MarketCompatibilityClass;
  healthStatus: MarketHealthStatus;
  wsStatus: MarketFeedStatus;
  adapterKey: string;
  isEnabled: boolean;
  isApproved: boolean;
  isDefault: boolean;
  priority: number;
  latencyMs: number | null;
  rateLimitRpm: number;
  wsMaxSubscriptions: number;
  regionRestrictions: string | null;
  statusReason: string | null;
  lastHealthCheckAt: string | null;
  lastSuccessfulSyncAt: string | null;
  pairsCount: number;
  capabilities: ExchangeCapabilitySummary | null;
}

export interface ExchangeCompatibilityReport {
  slug: string;
  name: string;
  docsUrl: string;
  restBaseUrl: string;
  wsBaseUrl: string | null;
  classification: MarketCompatibilityClass;
  approvalStatus: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
  requiresAuth: boolean;
  rateLimitRpm: number;
  wsMaxSubscriptions: number;
  regionRestrictions: string | null;
  restTested: boolean;
  restStatusCode: number | null;
  restLatencyMs: number | null;
  wsTested: boolean;
  wsConnected: boolean;
  wsReceivedMarketData: boolean;
  wsLatencyMs: number | null;
  candlesSupported: boolean;
  orderBookSupported: boolean;
  recentTradesSupported: boolean;
  pairsDiscovered: number;
  supportedIntervals: SupportedCandleInterval[];
  failureReason: string | null;
  discoveredAt: string;
}

export type AssetPriceStatusType = 'LIVE' | 'STALE' | 'UNSYNCED' | 'UNAVAILABLE';

export interface AssetPriceMetadata {
  referenceUsdPrice: string;
  priceSource: string | null;
  priceSyncedAt: string | null;
  priceStatus: AssetPriceStatusType;
}

export interface CandlesResponsePayload {
  requestedProviderSlug: string;
  providerSlug: string;
  supported: boolean;
  reason?: string | null;
  fallbackAvailableProviders?: Array<{ slug: string; name: string }>;
  candles: NormalizedOHLCV[];
}

/**
 * Safely merges partial incoming WebSocket / REST ticker updates with cached state.
 * - Ignores out-of-order updates whose exchange `sourceTimestamp` precedes the cached tick.
 * - Preserves non-null 24h high, low, open, change, volume, and bid/ask when WS omits them.
 */
export function mergeNormalizedTickers(
  prev: NormalizedMarketTicker | null | undefined,
  incoming: NormalizedMarketTicker,
): NormalizedMarketTicker {
  if (!prev) return incoming;

  const prevSrcMs = Date.parse(prev.sourceTimestamp);
  const nextSrcMs = Date.parse(incoming.sourceTimestamp);
  const incomingIsOlder =
    Number.isFinite(prevSrcMs) && Number.isFinite(nextSrcMs) && nextSrcMs < prevSrcMs;

  if (incomingIsOlder) {
    // Reject stale out-of-order overwrites of newer prices/timestamps
    return {
      ...prev,
      bidPrice: prev.bidPrice ?? incoming.bidPrice,
      askPrice: prev.askPrice ?? incoming.askPrice,
      open24h: prev.open24h ?? incoming.open24h,
      high24h: prev.high24h ?? incoming.high24h,
      low24h: prev.low24h ?? incoming.low24h,
      change24hAbs: prev.change24hAbs ?? incoming.change24hAbs,
      change24hPct: prev.change24hPct ?? incoming.change24hPct,
      volume24hBase: prev.volume24hBase ?? incoming.volume24hBase,
      volume24hQuote: prev.volume24hQuote ?? incoming.volume24hQuote,
    };
  }

  return {
    ...incoming,
    bidPrice: incoming.bidPrice ?? prev.bidPrice,
    askPrice: incoming.askPrice ?? prev.askPrice,
    open24h: incoming.open24h ?? prev.open24h,
    high24h: incoming.high24h ?? prev.high24h,
    low24h: incoming.low24h ?? prev.low24h,
    change24hAbs: incoming.change24hAbs ?? prev.change24hAbs,
    change24hPct: incoming.change24hPct ?? prev.change24hPct,
    volume24hBase: incoming.volume24hBase ?? prev.volume24hBase,
    volume24hQuote: incoming.volume24hQuote ?? prev.volume24hQuote,
    latencyMs: incoming.latencyMs ?? prev.latencyMs,
  };
}

