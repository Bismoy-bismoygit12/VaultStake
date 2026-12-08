import type {
  ExchangeCapabilitySummary,
  MarketCompatibilityClass,
  MarketFeedStatus,
  MarketHealthStatus,
  NormalizedMarketTicker,
  NormalizedOHLCV,
  NormalizedOrderBook,
  NormalizedTrade,
  NormalizedTradingPair,
  SupportedCandleInterval,
} from '@staking/shared';

export interface AdapterHttpResponse<T = unknown> {
  ok: boolean;
  status: number;
  latencyMs: number;
  data?: T;
  error?: string;
}

export interface WsConnectionConfig {
  url: string;
  subscribeMessages: string[];
  heartbeatIntervalMs?: number;
  buildHeartbeatMessage?: () => string | null;
}

export interface ProviderTestResult {
  slug: string;
  restOk: boolean;
  restStatusCode: number | null;
  restLatencyMs: number | null;
  candlesSupported: boolean;
  orderBookSupported: boolean;
  recentTradesSupported: boolean;
  pairsCount: number;
  wsOk: boolean;
  wsReceivedData: boolean;
  wsLatencyMs: number | null;
  classification: MarketCompatibilityClass;
  healthStatus: MarketHealthStatus;
  regionRestrictions: string | null;
  failureReason: string | null;
  sampleTicker: NormalizedMarketTicker | null;
}

export interface IMarketDataAdapter {
  readonly slug: string;
  readonly name: string;
  readonly docsUrl: string;
  readonly restBaseUrl: string;
  readonly fallbackRestBaseUrl?: string;
  readonly wsBaseUrl: string | null;
  readonly fallbackWsBaseUrl?: string;
  readonly rateLimitRpm: number;
  readonly wsMaxSubscriptions: number;
  readonly defaultPriority: number;
  readonly capabilities: ExchangeCapabilitySummary;

  toRawSymbol(normalizedSymbol: string): string;
  toNormalizedSymbol(rawSymbol: string): string | null;

  fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null>;
  fetchBatchTickers?(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]>;
  fetchTradingPairs(): Promise<NormalizedTradingPair[]>;
  fetchCandles(
    normalizedSymbol: string,
    interval: SupportedCandleInterval,
    limit: number,
  ): Promise<NormalizedOHLCV[]>;
  fetchOrderBook(normalizedSymbol: string, limit?: number): Promise<NormalizedOrderBook | null>;
  fetchRecentTrades?(normalizedSymbol: string, limit?: number): Promise<NormalizedTrade[]>;

  buildWsConnectionConfig?(normalizedSymbols: string[]): Promise<WsConnectionConfig | null>;
  parseWsMessage?(raw: Buffer | string): {
    tickers?: NormalizedMarketTicker[];
    pongReply?: string;
    isControl?: boolean;
  } | null;

  probeConnectivity(): Promise<ProviderTestResult>;
}

export interface CatalogCandidateSpec {
  slug: string;
  name: string;
  docsUrl: string;
  restBaseUrl: string;
  wsBaseUrl: string | null;
  adapterKey: string;
  rateLimitRpm: number;
  wsMaxSubscriptions: number;
  regionRestrictions: string | null;
  testSymbol: string;
  probeTickerPath: string;
  probeWsSubscribe?: string;
  knownNotes?: string;
}

export interface WsProviderRuntimeState {
  providerSlug: string;
  status: MarketFeedStatus;
  connectedAt: string | null;
  lastMessageAt: string | null;
  reconnectAttempts: number;
  subscribedSymbols: string[];
  lastError: string | null;
}
