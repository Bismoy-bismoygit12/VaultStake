import Decimal from 'decimal.js';
import type {
  MarketFeedStatus,
  NormalizedMarketTicker,
  NormalizedOHLCV,
  NormalizedOrderBook,
  NormalizedOrderBookLevel,
  NormalizedTrade,
  SupportedCandleInterval,
} from '@staking/shared';
import { parseNormalizedSymbol } from './symbol-mapper';

export function toDecimalString(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined || value === '') return null;
  try {
    const d = new Decimal(value);
    if (!d.isFinite()) return null;
    return d.toFixed();
  } catch {
    return null;
  }
}

export function toPositiveDecimalString(value: string | number | null | undefined): string | null {
  const s = toDecimalString(value);
  if (!s) return null;
  try {
    return new Decimal(s).gt(0) ? s : null;
  } catch {
    return null;
  }
}

export function computeFreshness(
  receivedAtMs: number,
  staleThresholdSec = 45,
  isWsConnected = true,
): MarketFeedStatus {
  if (!isWsConnected && Date.now() - receivedAtMs > staleThresholdSec * 1000) {
    return 'STALE';
  }
  const ageSec = (Date.now() - receivedAtMs) / 1000;
  if (ageSec <= 15) return 'LIVE';
  if (ageSec <= staleThresholdSec) return 'DELAYED';
  return 'STALE';
}

export interface RawTickerInput {
  providerSlug: string;
  providerName: string;
  normalizedSymbol: string;
  rawSymbol: string;
  lastPrice: string | number;
  bidPrice?: string | number | null;
  askPrice?: string | number | null;
  open24h?: string | number | null;
  high24h?: string | number | null;
  low24h?: string | number | null;
  change24hAbs?: string | number | null;
  change24hPct?: string | number | null;
  volume24hBase?: string | number | null;
  volume24hQuote?: string | number | null;
  sourceTimestampMs?: number | null;
  latencyMs?: number | null;
  freshnessStatus?: MarketFeedStatus;
}

export function normalizeTicker(input: RawTickerInput): NormalizedMarketTicker | null {
  const parsed = parseNormalizedSymbol(input.normalizedSymbol);
  const lastPrice = toPositiveDecimalString(input.lastPrice);
  if (!parsed || !lastPrice) return null;

  const last = new Decimal(lastPrice);
  const bidPrice = toPositiveDecimalString(input.bidPrice);
  const askPrice = toPositiveDecimalString(input.askPrice);
  const open24h = toPositiveDecimalString(input.open24h);
  let high24h = toPositiveDecimalString(input.high24h);
  let low24h = toPositiveDecimalString(input.low24h);

  // Sanity guard: if an upstream glitch has high < low, drop inverted bounds rather than corrupting UI
  if (high24h && low24h && new Decimal(high24h).lt(low24h)) {
    high24h = null;
    low24h = null;
  }

  let change24hAbs = toDecimalString(input.change24hAbs);
  let change24hPct = toDecimalString(input.change24hPct);

  if (!change24hAbs && open24h) {
    change24hAbs = last.minus(open24h).toDecimalPlaces(8).toFixed();
  }
  if (!change24hPct && open24h && new Decimal(open24h).gt(0)) {
    change24hPct = last
      .minus(open24h)
      .div(open24h)
      .times(100)
      .toDecimalPlaces(4)
      .toFixed();
  }

  const nowMs = Date.now();
  const srcMs =
    input.sourceTimestampMs && input.sourceTimestampMs > 1_000_000_000_000
      ? input.sourceTimestampMs
      : input.sourceTimestampMs && input.sourceTimestampMs > 1_000_000_000
        ? input.sourceTimestampMs * 1000
        : nowMs;

  return {
    providerSlug: input.providerSlug,
    providerName: input.providerName,
    normalizedSymbol: `${parsed.base}/${parsed.quote}`,
    rawSymbol: input.rawSymbol,
    baseAsset: parsed.base,
    quoteAsset: parsed.quote,
    lastPrice,
    bidPrice,
    askPrice,
    open24h,
    high24h,
    low24h,
    change24hAbs,
    change24hPct,
    volume24hBase: toDecimalString(input.volume24hBase),
    volume24hQuote: toDecimalString(input.volume24hQuote),
    sourceTimestamp: new Date(srcMs).toISOString(),
    receivedAt: new Date(nowMs).toISOString(),
    freshnessStatus: input.freshnessStatus ?? 'LIVE',
    latencyMs: input.latencyMs ?? null,
  };
}

export function normalizeCandle(params: {
  providerSlug: string;
  normalizedSymbol: string;
  timeframe: SupportedCandleInterval;
  openTimeMs: number;
  open: string | number;
  high: string | number;
  low: string | number;
  close: string | number;
  volumeBase: string | number;
  volumeQuote?: string | number | null;
}): NormalizedOHLCV | null {
  const open = toPositiveDecimalString(params.open);
  const high = toPositiveDecimalString(params.high);
  const low = toPositiveDecimalString(params.low);
  const close = toPositiveDecimalString(params.close);
  const volumeBase = toDecimalString(params.volumeBase) ?? '0';
  if (!open || !high || !low || !close) return null;

  const ts = params.openTimeMs > 1_000_000_000_000 ? params.openTimeMs : params.openTimeMs * 1000;
  return {
    providerSlug: params.providerSlug,
    normalizedSymbol: params.normalizedSymbol,
    timeframe: params.timeframe,
    openTime: new Date(ts).toISOString(),
    open,
    high,
    low,
    close,
    volumeBase,
    volumeQuote: toDecimalString(params.volumeQuote),
  };
}

export function normalizeOrderBookLevels(
  rows: Array<[string | number, string | number]>,
  limit: number,
): NormalizedOrderBookLevel[] {
  const out: NormalizedOrderBookLevel[] = [];
  for (const row of rows.slice(0, limit)) {
    const price = toPositiveDecimalString(row[0]);
    const quantity = toPositiveDecimalString(row[1]);
    if (price && quantity) {
      out.push({ price, quantity });
    }
  }
  return out;
}

export function buildNormalizedOrderBook(params: {
  providerSlug: string;
  normalizedSymbol: string;
  rawSymbol: string;
  bids: Array<[string | number, string | number]>;
  asks: Array<[string | number, string | number]>;
  limit?: number;
  timestampMs?: number;
}): NormalizedOrderBook {
  const limit = params.limit ?? 15;
  return {
    providerSlug: params.providerSlug,
    normalizedSymbol: params.normalizedSymbol,
    rawSymbol: params.rawSymbol,
    bids: normalizeOrderBookLevels(params.bids, limit),
    asks: normalizeOrderBookLevels(params.asks, limit),
    timestamp: new Date(params.timestampMs ?? Date.now()).toISOString(),
  };
}

export function normalizeTrade(params: {
  providerSlug: string;
  normalizedSymbol: string;
  tradeId: string;
  price: string | number;
  quantity: string | number;
  side: 'BUY' | 'SELL' | 'UNKNOWN';
  timestampMs: number;
}): NormalizedTrade | null {
  const price = toPositiveDecimalString(params.price);
  const quantity = toPositiveDecimalString(params.quantity);
  if (!price || !quantity) return null;
  const ts = params.timestampMs > 1_000_000_000_000 ? params.timestampMs : params.timestampMs * 1000;
  return {
    providerSlug: params.providerSlug,
    normalizedSymbol: params.normalizedSymbol,
    tradeId: params.tradeId,
    price,
    quantity,
    side: params.side,
    timestamp: new Date(ts).toISOString(),
  };
}
