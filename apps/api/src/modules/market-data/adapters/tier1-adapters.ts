import Decimal from 'decimal.js';
import type {
  ExchangeCapabilitySummary,
  NormalizedMarketTicker,
  NormalizedOHLCV,
  NormalizedOrderBook,
  NormalizedTrade,
  NormalizedTradingPair,
  SupportedCandleInterval,
} from '@staking/shared';
import type { WsConnectionConfig } from '../market-data.types';
import {
  buildNormalizedOrderBook,
  normalizeCandle,
  normalizeTicker,
  normalizeTrade,
} from '../market-normalizer';
import { BaseExchangeAdapter, decodeWsPayload } from './base-adapter';

const STANDARD_INTERVALS: SupportedCandleInterval[] = ['1m', '5m', '15m', '1h', '4h', '1d', '1w'];

// ---------------------------------------------------------------------------
// 1. BINANCE
// ---------------------------------------------------------------------------
export class BinanceAdapter extends BaseExchangeAdapter {
  readonly slug = 'binance';
  readonly name = 'Binance';
  readonly docsUrl = 'https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints';
  readonly restBaseUrl = 'https://data-api.binance.vision';
  override readonly fallbackRestBaseUrl = 'https://api.binance.com';
  readonly wsBaseUrl = 'wss://data-stream.binance.vision/ws';
  override readonly fallbackWsBaseUrl = 'wss://stream.binance.com:9443/ws';
  override readonly rateLimitRpm = 1200;
  override readonly defaultPriority = 10;
  readonly symbolConvention = 'CONCAT_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/v3/ticker/24hr?symbol=${encodeURIComponent(raw)}`);
    if (!res.ok || !res.data?.lastPrice) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: res.data.lastPrice,
      bidPrice: res.data.bidPrice,
      askPrice: res.data.askPrice,
      open24h: res.data.openPrice,
      high24h: res.data.highPrice,
      low24h: res.data.lowPrice,
      change24hAbs: res.data.priceChange,
      change24hPct: res.data.priceChangePercent,
      volume24hBase: res.data.volume,
      volume24hQuote: res.data.quoteVolume,
      sourceTimestampMs: Number(res.data.closeTime),
      latencyMs: res.latencyMs,
    });
  }

  override async fetchBatchTickers(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]> {
    const rawSymbols = normalizedSymbols.map((s) => this.toRawSymbol(s));
    const encoded = encodeURIComponent(JSON.stringify(rawSymbols));
    const res = await this.fetchJson<any[]>(`/api/v3/ticker/24hr?symbols=${encoded}`);
    if (!res.ok || !Array.isArray(res.data)) {
      return super.fetchBatchTickers(normalizedSymbols);
    }
    const rawToNorm = new Map(rawSymbols.map((r, i) => [r, normalizedSymbols[i]]));
    const out: NormalizedMarketTicker[] = [];
    for (const item of res.data) {
      const norm = rawToNorm.get(item.symbol) ?? this.toNormalizedSymbol(item.symbol);
      if (!norm) continue;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: item.symbol,
        lastPrice: item.lastPrice,
        bidPrice: item.bidPrice,
        askPrice: item.askPrice,
        open24h: item.openPrice,
        high24h: item.highPrice,
        low24h: item.lowPrice,
        change24hAbs: item.priceChange,
        change24hPct: item.priceChangePercent,
        volume24hBase: item.volume,
        volume24hQuote: item.quoteVolume,
        sourceTimestampMs: Number(item.closeTime),
        latencyMs: res.latencyMs,
      });
      if (t) out.push(t);
    }
    return out;
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ symbols: any[] }>('/api/v3/exchangeInfo?permissions=SPOT');
    if (!res.ok || !Array.isArray(res.data?.symbols)) return [];
    const pairs: NormalizedTradingPair[] = [];
    for (const s of res.data.symbols) {
      if (s.status !== 'TRADING') continue;
      if (!['USDT', 'USDC', 'USD', 'BTC'].includes(s.quoteAsset)) continue;
      pairs.push({
        providerSlug: this.slug,
        normalizedSymbol: `${s.baseAsset}/${s.quoteAsset}`,
        rawSymbol: s.symbol,
        baseAsset: s.baseAsset,
        quoteAsset: s.quoteAsset,
        pricePrecision: s.quotePrecision ?? 8,
        qtyPrecision: s.baseAssetPrecision ?? 8,
        minNotional: null,
      });
    }
    return pairs.slice(0, 500);
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/v3/klines?symbol=${raw}&interval=${interval}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]),
          open: k[1],
          high: k[2],
          low: k[3],
          close: k[4],
          volumeBase: k[5],
          volumeQuote: k[7],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/v3/depth?symbol=${raw}&limit=${Math.min(limit, 50)}`);
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids,
      asks: res.data.asks,
      limit,
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/v3/trades?symbol=${raw}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.id),
          price: t.price,
          quantity: t.qty,
          side: t.isBuyerMaker ? 'SELL' : 'BUY',
          timestampMs: Number(t.time),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    const streams = normalizedSymbols
      .slice(0, this.wsMaxSubscriptions)
      .map((s) => `${this.toRawSymbol(s).toLowerCase()}@ticker`);
    return {
      url: `wss://data-stream.binance.vision/stream?streams=${streams.join('/')}`,
      subscribeMessages: [],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const parsed = JSON.parse(decodeWsPayload(raw));
      const payload = parsed.data ?? parsed;
      if (payload.e !== '24hrTicker' || !payload.s) return null;
      const normalized = this.toNormalizedSymbol(payload.s);
      if (!normalized) return null;
      const ticker = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: normalized,
        rawSymbol: payload.s,
        lastPrice: payload.c,
        bidPrice: payload.b,
        askPrice: payload.a,
        open24h: payload.o,
        high24h: payload.h,
        low24h: payload.l,
        change24hAbs: payload.p,
        change24hPct: payload.P,
        volume24hBase: payload.v,
        volume24hQuote: payload.q,
        sourceTimestampMs: Number(payload.E),
      });
      return ticker ? { tickers: [ticker] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 2. COINBASE EXCHANGE
// ---------------------------------------------------------------------------
export class CoinbaseAdapter extends BaseExchangeAdapter {
  readonly slug = 'coinbase';
  readonly name = 'Coinbase Exchange';
  readonly docsUrl = 'https://docs.cdp.coinbase.com/exchange/reference/exchangerestapi_getproductticker';
  readonly restBaseUrl = 'https://api.exchange.coinbase.com';
  readonly wsBaseUrl = 'wss://ws-feed.exchange.coinbase.com';
  override readonly rateLimitRpm = 600;
  override readonly defaultPriority = 20;
  readonly symbolConvention = 'DASH_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '1d'],
  };

  private mapSymbol(normalized: string): string {
    return this.toRawSymbol(normalized);
  }

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    let raw = this.mapSymbol(normalizedSymbol);
    let actualNormalized = normalizedSymbol;
    let [tickerRes, statsRes] = await Promise.all([
      this.fetchJson<any>(`/products/${raw}/ticker`),
      this.fetchJson<any>(`/products/${raw}/stats`),
    ]);
    if (!tickerRes.ok && raw.endsWith('-USDT')) {
      raw = raw.replace('-USDT', '-USD');
      actualNormalized = normalizedSymbol.replace('/USDT', '/USD');
      [tickerRes, statsRes] = await Promise.all([
        this.fetchJson<any>(`/products/${raw}/ticker`),
        this.fetchJson<any>(`/products/${raw}/stats`),
      ]);
    }
    if (!tickerRes.ok || !tickerRes.data?.price) return null;
    const stats = statsRes.ok ? statsRes.data : {};
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol: actualNormalized,
      rawSymbol: raw,
      lastPrice: tickerRes.data.price,
      bidPrice: tickerRes.data.bid,
      askPrice: tickerRes.data.ask,
      open24h: stats?.open,
      high24h: stats?.high,
      low24h: stats?.low,
      volume24hBase: stats?.volume ?? tickerRes.data.volume,
      sourceTimestampMs: tickerRes.data.time ? Date.parse(tickerRes.data.time) : Date.now(),
      latencyMs: tickerRes.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/products');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((p) => p.status === 'online' && ['USD', 'USDT', 'USDC'].includes(p.quote_currency))
      .slice(0, 400)
      .map((p) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${p.base_currency}/${p.quote_currency}`,
        rawSymbol: p.id,
        baseAsset: p.base_currency,
        quoteAsset: p.quote_currency,
        pricePrecision: 8,
        qtyPrecision: 8,
        minNotional: p.min_market_funds ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const granularityMap: Partial<Record<SupportedCandleInterval, number>> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '1d': 86400,
    };
    const gran = granularityMap[interval];
    if (!gran) return [];
    let raw = this.mapSymbol(normalizedSymbol);
    let res = await this.fetchJson<any[]>(`/products/${raw}/candles?granularity=${gran}`);
    if (!res.ok && raw.endsWith('-USDT')) {
      raw = raw.replace('-USDT', '-USD');
      res = await this.fetchJson<any[]>(`/products/${raw}/candles?granularity=${gran}`);
    }
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .slice(0, limit)
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]) * 1000,
          low: k[1],
          high: k[2],
          open: k[3],
          close: k[4],
          volumeBase: k[5],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    let raw = this.mapSymbol(normalizedSymbol);
    let res = await this.fetchJson<any>(`/products/${raw}/book?level=2`);
    if (!res.ok && raw.endsWith('-USDT')) {
      raw = raw.replace('-USDT', '-USD');
      res = await this.fetchJson<any>(`/products/${raw}/book?level=2`);
    }
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids,
      asks: res.data.asks,
      limit,
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    let raw = this.mapSymbol(normalizedSymbol);
    let res = await this.fetchJson<any[]>(`/products/${raw}/trades?limit=${limit}`);
    if (!res.ok && raw.endsWith('-USDT')) {
      raw = raw.replace('-USDT', '-USD');
      res = await this.fetchJson<any[]>(`/products/${raw}/trades?limit=${limit}`);
    }
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.trade_id),
          price: t.price,
          quantity: t.size,
          side: t.side === 'buy' ? 'BUY' : 'SELL',
          timestampMs: Date.parse(t.time),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    const productIds = Array.from(
      new Set(
        normalizedSymbols.flatMap((s) => {
          const r = this.toRawSymbol(s);
          return r.endsWith('-USDT') ? [r, r.replace('-USDT', '-USD')] : [r];
        }),
      ),
    ).slice(0, this.wsMaxSubscriptions);

    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          type: 'subscribe',
          product_ids: productIds,
          channels: ['ticker'],
        }),
      ],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.type !== 'ticker' || !msg.price || !msg.product_id) return null;
      const norm = this.toNormalizedSymbol(msg.product_id);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: msg.product_id,
        lastPrice: msg.price,
        bidPrice: msg.best_bid,
        askPrice: msg.best_ask,
        open24h: msg.open_24h,
        high24h: msg.high_24h,
        low24h: msg.low_24h,
        volume24hBase: msg.volume_24h,
        sourceTimestampMs: msg.time ? Date.parse(msg.time) : Date.now(),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 3. KRAKEN
// ---------------------------------------------------------------------------
export class KrakenAdapter extends BaseExchangeAdapter {
  readonly slug = 'kraken';
  readonly name = 'Kraken';
  readonly docsUrl = 'https://docs.kraken.com/api/docs/rest-api/get-ticker-information/';
  readonly restBaseUrl = 'https://api.kraken.com';
  readonly wsBaseUrl = 'wss://ws.kraken.com/v2';
  override readonly rateLimitRpm = 300;
  override readonly defaultPriority = 30;
  readonly symbolConvention = 'SLASH_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'],
  };

  override toRawSymbol(normalizedSymbol: string): string {
    return normalizedSymbol.trim().toUpperCase().replace(/^BTC\//, 'XBT/').replace('/', '');
  }

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    let queryPair = this.toRawSymbol(normalizedSymbol);
    let actualNormalized = normalizedSymbol;
    let res = await this.fetchJson<{ error: string[]; result: Record<string, any> }>(
      `/0/public/Ticker?pair=${encodeURIComponent(queryPair)}`,
    );
    if ((!res.ok || !res.data?.result || Object.keys(res.data.result).length === 0) && normalizedSymbol.endsWith('/USDT')) {
      actualNormalized = normalizedSymbol.replace('/USDT', '/USD');
      queryPair = this.toRawSymbol(actualNormalized);
      res = await this.fetchJson<{ error: string[]; result: Record<string, any> }>(
        `/0/public/Ticker?pair=${encodeURIComponent(queryPair)}`,
      );
    }
    const firstKey = res.ok && res.data?.result ? Object.keys(res.data.result)[0] : undefined;
    if (!firstKey) return null;
    const item = res.data!.result[firstKey];
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol: actualNormalized,
      rawSymbol: firstKey,
      lastPrice: item.c?.[0],
      bidPrice: item.b?.[0],
      askPrice: item.a?.[0],
      open24h: item.o,
      high24h: item.h?.[1],
      low24h: item.l?.[1],
      volume24hBase: item.v?.[1],
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ result: Record<string, any> }>('/0/public/AssetPairs');
    if (!res.ok || !res.data?.result) return [];
    const pairs: NormalizedTradingPair[] = [];
    for (const [raw, info] of Object.entries(res.data.result)) {
      if (!info.wsname || info.status !== 'online') continue;
      const norm = this.toNormalizedSymbol(info.wsname);
      if (!norm) continue;
      const [baseAsset = '', quoteAsset = ''] = norm.split('/');
      if (!baseAsset || !['USDT', 'USDC', 'USD', 'EUR'].includes(quoteAsset)) continue;
      pairs.push({
        providerSlug: this.slug,
        normalizedSymbol: norm,
        rawSymbol: raw,
        baseAsset,
        quoteAsset,
        pricePrecision: info.pair_decimals ?? 5,
        qtyPrecision: info.lot_decimals ?? 8,
        minNotional: info.ordermin ?? null,
      });
    }
    return pairs.slice(0, 400);
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const mins: Record<SupportedCandleInterval, number> = {
      '1m': 1,
      '5m': 5,
      '15m': 15,
      '1h': 60,
      '4h': 240,
      '1d': 1440,
      '1w': 10080,
    };
    const queryPair = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: Record<string, any> }>(
      `/0/public/OHLC?pair=${encodeURIComponent(queryPair)}&interval=${mins[interval]}`,
    );
    const key = res.ok && res.data?.result ? Object.keys(res.data.result).find((k) => k !== 'last') : undefined;
    if (!key || !Array.isArray(res.data!.result[key])) return [];
    const rows = res.data!.result[key].slice(-limit);
    return rows
      .map((k: any[]) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]) * 1000,
          open: k[1],
          high: k[2],
          low: k[3],
          close: k[4],
          volumeBase: k[6],
        }),
      )
      .filter((x: NormalizedOHLCV | null): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const queryPair = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: Record<string, any> }>(
      `/0/public/Depth?pair=${encodeURIComponent(queryPair)}&count=${limit}`,
    );
    const key = res.ok && res.data?.result ? Object.keys(res.data.result)[0] : undefined;
    if (!key) return null;
    const book = res.data!.result[key];
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: key,
      bids: book.bids ?? [],
      asks: book.asks ?? [],
      limit,
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const queryPair = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: Record<string, any> }>(
      `/0/public/Trades?pair=${encodeURIComponent(queryPair)}&count=${limit}`,
    );
    const key = res.ok && res.data?.result ? Object.keys(res.data.result).find((k) => k !== 'last') : undefined;
    if (!key || !Array.isArray(res.data!.result[key])) return [];
    return res.data!.result[key]
      .slice(-limit)
      .reverse()
      .map((t: any[], idx: number) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t[6] ?? `${t[2]}_${idx}`),
          price: t[0],
          quantity: t[1],
          side: t[3] === 'b' ? 'BUY' : 'SELL',
          timestampMs: Number(t[2]) * 1000,
        }),
      )
      .filter((x: NormalizedTrade | null): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          method: 'subscribe',
          params: { channel: 'ticker', symbol: normalizedSymbols.slice(0, 30) },
        }),
      ],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.channel !== 'ticker' || !Array.isArray(msg.data)) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const item of msg.data) {
        const norm = this.toNormalizedSymbol(item.symbol);
        if (!norm) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: item.symbol,
          lastPrice: item.last,
          bidPrice: item.bid,
          askPrice: item.ask,
          high24h: item.high,
          low24h: item.low,
          change24hAbs: item.change,
          change24hPct: item.change_pct,
          volume24hBase: item.volume,
        });
        if (t) tickers.push(t);
      }
      return tickers.length > 0 ? { tickers } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 4. OKX
// ---------------------------------------------------------------------------
export class OkxAdapter extends BaseExchangeAdapter {
  readonly slug = 'okx';
  readonly name = 'OKX';
  readonly docsUrl = 'https://www.okx.com/docs-v5/en/#order-book-trading-market-data-get-ticker';
  readonly restBaseUrl = 'https://www.okx.com';
  readonly wsBaseUrl = 'wss://ws.okx.com/ws/v5/public';
  override readonly rateLimitRpm = 600;
  override readonly defaultPriority = 15;
  readonly symbolConvention = 'DASH_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ code: string; data: any[] }>(
      `/api/v5/market/ticker?instId=${encodeURIComponent(raw)}`,
    );
    const d = res.ok ? res.data?.data?.[0] : null;
    if (!d?.last) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.last,
      bidPrice: d.bidPx,
      askPrice: d.askPx,
      open24h: d.open24h,
      high24h: d.high24h,
      low24h: d.low24h,
      volume24hBase: d.vol24h,
      volume24hQuote: d.volCcy24h,
      sourceTimestampMs: Number(d.ts),
      latencyMs: res.latencyMs,
    });
  }

  override async fetchBatchTickers(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]> {
    const res = await this.fetchJson<{ code: string; data: any[] }>('/api/v5/market/tickers?instType=SPOT');
    if (!res.ok || !Array.isArray(res.data?.data)) return super.fetchBatchTickers(normalizedSymbols);
    const wanted = new Map(normalizedSymbols.map((s) => [this.toRawSymbol(s), s]));
    const out: NormalizedMarketTicker[] = [];
    for (const d of res.data.data) {
      const norm = wanted.get(d.instId);
      if (!norm) continue;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: d.instId,
        lastPrice: d.last,
        bidPrice: d.bidPx,
        askPrice: d.askPx,
        open24h: d.open24h,
        high24h: d.high24h,
        low24h: d.low24h,
        volume24hBase: d.vol24h,
        volume24hQuote: d.volCcy24h,
        sourceTimestampMs: Number(d.ts),
        latencyMs: res.latencyMs,
      });
      if (t) out.push(t);
    }
    return out;
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: any[] }>('/api/v5/public/instruments?instType=SPOT');
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .filter((i) => i.state === 'live' && ['USDT', 'USDC', 'USD', 'BTC'].includes(i.quoteCcy))
      .slice(0, 500)
      .map((i) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${i.baseCcy}/${i.quoteCcy}`,
        rawSymbol: i.instId,
        baseAsset: i.baseCcy,
        quoteAsset: i.quoteCcy,
        pricePrecision: 8,
        qtyPrecision: 8,
        minNotional: i.minSz ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const barMap: Record<SupportedCandleInterval, string> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '1h': '1H',
      '4h': '4H',
      '1d': '1Dutc',
      '1w': '1Wutc',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/api/v5/market/candles?instId=${raw}&bar=${barMap[interval]}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]),
          open: k[1],
          high: k[2],
          low: k[3],
          close: k[4],
          volumeBase: k[5],
          volumeQuote: k[7],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/api/v5/market/books?instId=${raw}&sz=${limit}`);
    const book = res.ok ? res.data?.data?.[0] : null;
    if (!book) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: book.bids ?? [],
      asks: book.asks ?? [],
      limit,
      timestampMs: Number(book.ts),
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/api/v5/market/trades?instId=${raw}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.tradeId),
          price: t.px,
          quantity: t.sz,
          side: t.side === 'buy' ? 'BUY' : 'SELL',
          timestampMs: Number(t.ts),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          op: 'subscribe',
          args: normalizedSymbols.slice(0, this.wsMaxSubscriptions).map((s) => ({
            channel: 'tickers',
            instId: this.toRawSymbol(s),
          })),
        }),
      ],
      heartbeatIntervalMs: 25_000,
      buildHeartbeatMessage: () => 'ping',
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    const txt = decodeWsPayload(raw);
    if (txt === 'pong') return { isControl: true };
    try {
      const msg = JSON.parse(txt);
      if (msg.arg?.channel !== 'tickers' || !Array.isArray(msg.data)) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const d of msg.data) {
        const norm = this.toNormalizedSymbol(d.instId);
        if (!norm) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: d.instId,
          lastPrice: d.last,
          bidPrice: d.bidPx,
          askPrice: d.askPx,
          open24h: d.open24h,
          high24h: d.high24h,
          low24h: d.low24h,
          volume24hBase: d.vol24h,
          volume24hQuote: d.volCcy24h,
          sourceTimestampMs: Number(d.ts),
        });
        if (t) tickers.push(t);
      }
      return tickers.length > 0 ? { tickers } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 5. BYBIT
// ---------------------------------------------------------------------------
export class BybitAdapter extends BaseExchangeAdapter {
  readonly slug = 'bybit';
  readonly name = 'Bybit';
  readonly docsUrl = 'https://bybit-exchange.github.io/docs/v5/market/tickers';
  readonly restBaseUrl = 'https://api.bybit.com';
  readonly wsBaseUrl = 'wss://stream.bybit.com/v5/public/spot';
  override readonly rateLimitRpm = 600;
  override readonly defaultPriority = 18;
  readonly symbolConvention = 'CONCAT_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/v5/market/tickers?category=spot&symbol=${raw}`);
    const d = res.ok ? res.data?.result?.list?.[0] : null;
    if (!d?.lastPrice) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.lastPrice,
      bidPrice: d.bid1Price,
      askPrice: d.ask1Price,
      open24h: d.prevPrice24h,
      high24h: d.highPrice24h,
      low24h: d.lowPrice24h,
      change24hPct: d.price24hPcnt ? new Decimal(d.price24hPcnt).times(100).toFixed() : null,
      volume24hBase: d.volume24h,
      volume24hQuote: d.turnover24h,
      sourceTimestampMs: Number(res.data?.time),
      latencyMs: res.latencyMs,
    });
  }

  override async fetchBatchTickers(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]> {
    const res = await this.fetchJson<any>('/v5/market/tickers?category=spot');
    const list = res.ok ? res.data?.result?.list : null;
    if (!Array.isArray(list)) return super.fetchBatchTickers(normalizedSymbols);
    const wanted = new Map(normalizedSymbols.map((s) => [this.toRawSymbol(s), s]));
    const out: NormalizedMarketTicker[] = [];
    for (const d of list) {
      const norm = wanted.get(d.symbol);
      if (!norm) continue;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: d.symbol,
        lastPrice: d.lastPrice,
        bidPrice: d.bid1Price,
        askPrice: d.ask1Price,
        open24h: d.prevPrice24h,
        high24h: d.highPrice24h,
        low24h: d.lowPrice24h,
        change24hPct: d.price24hPcnt ? new Decimal(d.price24hPcnt).times(100).toFixed() : null,
        volume24hBase: d.volume24h,
        volume24hQuote: d.turnover24h,
        sourceTimestampMs: Number(res.data?.time),
        latencyMs: res.latencyMs,
      });
      if (t) out.push(t);
    }
    return out;
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any>('/v5/market/instruments-info?category=spot&limit=500');
    const list = res.ok ? res.data?.result?.list : null;
    if (!Array.isArray(list)) return [];
    return list
      .filter((i: any) => i.status === 'Trading' && ['USDT', 'USDC', 'BTC'].includes(i.quoteCoin))
      .map((i: any) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${i.baseCoin}/${i.quoteCoin}`,
        rawSymbol: i.symbol,
        baseAsset: i.baseCoin,
        quoteAsset: i.quoteCoin,
        pricePrecision: 8,
        qtyPrecision: 8,
        minNotional: i.lotSizeFilter?.minOrderAmt ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const intMap: Record<SupportedCandleInterval, string> = {
      '1m': '1',
      '5m': '5',
      '15m': '15',
      '1h': '60',
      '4h': '240',
      '1d': 'D',
      '1w': 'W',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(
      `/v5/market/kline?category=spot&symbol=${raw}&interval=${intMap[interval]}&limit=${limit}`,
    );
    const list = res.ok ? res.data?.result?.list : null;
    if (!Array.isArray(list)) return [];
    return list
      .reverse()
      .map((k: any[]) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]),
          open: k[1],
          high: k[2],
          low: k[3],
          close: k[4],
          volumeBase: k[5],
          volumeQuote: k[6],
        }),
      )
      .filter((x: NormalizedOHLCV | null): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/v5/market/orderbook?category=spot&symbol=${raw}&limit=${limit}`);
    const book = res.ok ? res.data?.result : null;
    if (!book?.b) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: book.b,
      asks: book.a,
      limit,
      timestampMs: Number(book.ts),
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: { list: any[] } }>(
      `/v5/market/recent-trade?category=spot&symbol=${raw}&limit=${Math.min(60, limit)}`,
    );
    const list = res.ok ? res.data?.result?.list : null;
    if (!Array.isArray(list)) return [];
    return list
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.execId),
          price: t.price,
          quantity: t.size,
          side: t.side === 'Buy' ? 'BUY' : 'SELL',
          timestampMs: Number(t.time),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    const topics = normalizedSymbols.slice(0, this.wsMaxSubscriptions).map((s) => `tickers.${this.toRawSymbol(s)}`);
    // Bybit spot v5 allows max 10 args per subscribe message
    const subscribeMessages: string[] = [];
    for (let i = 0; i < topics.length; i += 10) {
      subscribeMessages.push(
        JSON.stringify({
          op: 'subscribe',
          args: topics.slice(i, i + 10),
        }),
      );
    }
    return {
      url: this.wsBaseUrl,
      subscribeMessages,
      heartbeatIntervalMs: 20_000,
      buildHeartbeatMessage: () => JSON.stringify({ op: 'ping' }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (!msg.topic?.startsWith('tickers.') || !msg.data?.lastPrice) return null;
      const d = msg.data;
      const norm = this.toNormalizedSymbol(d.symbol);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: d.symbol,
        lastPrice: d.lastPrice,
        high24h: d.highPrice24h,
        low24h: d.lowPrice24h,
        open24h: d.prevPrice24h,
        change24hPct: d.price24hPcnt ? new Decimal(d.price24hPcnt).times(100).toFixed() : null,
        volume24hBase: d.volume24h,
        volume24hQuote: d.turnover24h,
        sourceTimestampMs: Number(msg.ts),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 6. KUCOIN
// ---------------------------------------------------------------------------
export class KucoinAdapter extends BaseExchangeAdapter {
  readonly slug = 'kucoin';
  readonly name = 'KuCoin';
  readonly docsUrl = 'https://www.kucoin.com/docs/rest/spot-trading/market-data/get-24hr-stats';
  readonly restBaseUrl = 'https://api.kucoin.com';
  readonly wsBaseUrl = 'wss://ws-api-spot.kucoin.com/';
  override readonly rateLimitRpm = 300;
  override readonly defaultPriority = 40;
  readonly symbolConvention = 'DASH_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any }>(`/api/v1/market/stats?symbol=${raw}`);
    const d = res.ok ? res.data?.data : null;
    if (!d?.last) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.last,
      bidPrice: d.buy,
      askPrice: d.sell,
      high24h: d.high,
      low24h: d.low,
      change24hAbs: d.changePrice,
      change24hPct: d.changeRate ? new Decimal(d.changeRate).times(100).toFixed() : null,
      volume24hBase: d.vol,
      volume24hQuote: d.volValue,
      sourceTimestampMs: Number(d.time),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: any[] }>('/api/v2/symbols');
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .filter((s) => s.enableTrading && ['USDT', 'USDC', 'BTC'].includes(s.quoteCurrency))
      .slice(0, 500)
      .map((s) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${s.baseCurrency}/${s.quoteCurrency}`,
        rawSymbol: s.symbol,
        baseAsset: s.baseCurrency,
        quoteAsset: s.quoteCurrency,
        pricePrecision: 8,
        qtyPrecision: 8,
        minNotional: s.minFunds ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const typeMap: Record<SupportedCandleInterval, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '1h': '1hour',
      '4h': '4hour',
      '1d': '1day',
      '1w': '1week',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/api/v1/market/candles?type=${typeMap[interval]}&symbol=${raw}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .slice(0, limit)
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]) * 1000,
          open: k[1],
          close: k[2],
          high: k[3],
          low: k[4],
          volumeBase: k[5],
          volumeQuote: k[6],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any }>(`/api/v1/market/orderbook/level2_20?symbol=${raw}`);
    const d = res.ok ? res.data?.data : null;
    if (!d?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: d.bids,
      asks: d.asks,
      limit,
      timestampMs: Number(d.time),
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/api/v1/market/histories?symbol=${raw}`);
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .slice(-limit)
      .reverse()
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.sequence),
          price: t.price,
          quantity: t.size,
          side: t.side === 'buy' ? 'BUY' : 'SELL',
          timestampMs: Math.floor(Number(t.time) / 1_000_000),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    const bullet = await this.fetchJson<{ data: { token: string; instanceServers: Array<{ endpoint: string; pingInterval: number }> } }>(
      '/api/v1/bullet-public',
      { method: 'POST' },
    );
    const server = bullet.ok ? bullet.data?.data?.instanceServers?.[0] : null;
    const token = bullet.ok ? bullet.data?.data?.token : null;
    if (!server || !token) return null;

    const topics = normalizedSymbols.slice(0, 30).map((s) => this.toRawSymbol(s)).join(',');
    return {
      url: `${server.endpoint}?token=${token}`,
      subscribeMessages: [
        JSON.stringify({
          id: Date.now(),
          type: 'subscribe',
          topic: `/market/ticker:${topics}`,
          response: true,
        }),
      ],
      heartbeatIntervalMs: server.pingInterval || 18_000,
      buildHeartbeatMessage: () => JSON.stringify({ id: Date.now(), type: 'ping' }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (!msg.topic?.startsWith('/market/ticker:') || !msg.data?.price) return null;
      const rawSymbol = msg.topic.replace('/market/ticker:', '');
      const norm = this.toNormalizedSymbol(rawSymbol);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol,
        lastPrice: msg.data.price,
        bidPrice: msg.data.bestBid,
        askPrice: msg.data.bestAsk,
        sourceTimestampMs: Number(msg.data.time ?? msg.data.Time ?? Date.now()),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 7. GATE.IO
// ---------------------------------------------------------------------------
export class GateioAdapter extends BaseExchangeAdapter {
  readonly slug = 'gateio';
  readonly name = 'Gate.io';
  readonly docsUrl = 'https://www.gate.io/docs/developers/apiv4/en/#retrieve-ticker-information';
  readonly restBaseUrl = 'https://api.gateio.ws';
  readonly wsBaseUrl = 'wss://api.gateio.ws/ws/v4/';
  override readonly rateLimitRpm = 600;
  override readonly defaultPriority = 35;
  readonly symbolConvention = 'UNDERSCORE_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/v4/spot/tickers?currency_pair=${raw}`);
    const d = res.ok && Array.isArray(res.data) ? res.data[0] : null;
    if (!d?.last) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.last,
      bidPrice: d.highest_bid,
      askPrice: d.lowest_ask,
      high24h: d.high_24h,
      low24h: d.low_24h,
      change24hPct: d.change_percentage,
      volume24hBase: d.base_volume,
      volume24hQuote: d.quote_volume,
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/api/v4/spot/currency_pairs');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((p) => p.trade_status === 'tradable' && ['USDT', 'USDC', 'BTC'].includes(p.quote))
      .slice(0, 500)
      .map((p) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${p.base}/${p.quote}`,
        rawSymbol: p.id,
        baseAsset: p.base,
        quoteAsset: p.quote,
        pricePrecision: p.precision ?? 8,
        qtyPrecision: p.amount_precision ?? 8,
        minNotional: p.min_quote_amount ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(
      `/api/v4/spot/candlesticks?currency_pair=${raw}&interval=${interval}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]) * 1000,
          volumeQuote: k[1],
          close: k[2],
          high: k[3],
          low: k[4],
          open: k[5],
          volumeBase: k[6],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/v4/spot/order_book?currency_pair=${raw}&limit=${limit}`);
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids,
      asks: res.data.asks,
      limit,
      timestampMs: Number(res.data.current),
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/v4/spot/trades?currency_pair=${raw}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.id),
          price: t.price,
          quantity: t.amount,
          side: t.side === 'buy' ? 'BUY' : 'SELL',
          timestampMs: Number(t.create_time_ms ?? Number(t.create_time) * 1000),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          time: Math.floor(Date.now() / 1000),
          channel: 'spot.tickers',
          event: 'subscribe',
          payload: normalizedSymbols.slice(0, this.wsMaxSubscriptions).map((s) => this.toRawSymbol(s)),
        }),
      ],
      heartbeatIntervalMs: 25_000,
      buildHeartbeatMessage: () =>
        JSON.stringify({ time: Math.floor(Date.now() / 1000), channel: 'spot.ping' }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.channel !== 'spot.tickers' || msg.event !== 'update' || !msg.result?.last) return null;
      const d = msg.result;
      const norm = this.toNormalizedSymbol(d.currency_pair);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: d.currency_pair,
        lastPrice: d.last,
        bidPrice: d.highest_bid,
        askPrice: d.lowest_ask,
        high24h: d.high_24h,
        low24h: d.low_24h,
        change24hPct: d.change_percentage,
        volume24hBase: d.base_volume,
        volume24hQuote: d.quote_volume,
        sourceTimestampMs: Number(msg.time_ms ?? msg.time * 1000),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 8. BITGET
// ---------------------------------------------------------------------------
export class BitgetAdapter extends BaseExchangeAdapter {
  readonly slug = 'bitget';
  readonly name = 'Bitget';
  readonly docsUrl = 'https://www.bitget.com/api-doc/spot/market/Get-Tickers';
  readonly restBaseUrl = 'https://api.bitget.com';
  readonly wsBaseUrl = 'wss://ws.bitget.com/v2/ws/public';
  override readonly rateLimitRpm = 600;
  override readonly defaultPriority = 25;
  readonly symbolConvention = 'CONCAT_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/api/v2/spot/market/tickers?symbol=${raw}`);
    const d = res.ok ? res.data?.data?.[0] : null;
    if (!d?.lastPr) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.lastPr,
      bidPrice: d.bidPr,
      askPrice: d.askPr,
      open24h: d.open,
      high24h: d.high24h,
      low24h: d.low24h,
      change24hPct: d.change24h ? new Decimal(d.change24h).times(100).toFixed() : null,
      volume24hBase: d.baseVolume,
      volume24hQuote: d.quoteVolume,
      sourceTimestampMs: Number(d.ts),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: any[] }>('/api/v2/spot/public/symbols');
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .filter((s) => s.status === 'online' && ['USDT', 'USDC', 'BTC'].includes(s.quoteCoin))
      .slice(0, 500)
      .map((s) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${s.baseCoin}/${s.quoteCoin}`,
        rawSymbol: s.symbol,
        baseAsset: s.baseCoin,
        quoteAsset: s.quoteCoin,
        pricePrecision: Number(s.pricePrecision ?? 8),
        qtyPrecision: Number(s.quantityPrecision ?? 8),
        minNotional: s.minTradeUSDT ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const granMap: Record<SupportedCandleInterval, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '1h': '1h',
      '4h': '4h',
      '1d': '1day',
      '1w': '1week',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/api/v2/spot/market/candles?symbol=${raw}&granularity=${granMap[interval]}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[0]),
          open: k[1],
          high: k[2],
          low: k[3],
          close: k[4],
          volumeBase: k[5],
          volumeQuote: k[6],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any }>(
      `/api/v2/spot/market/orderbook?symbol=${raw}&type=step0&limit=${limit}`,
    );
    const book = res.ok ? res.data?.data : null;
    if (!book?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: book.bids,
      asks: book.asks,
      limit,
      timestampMs: Number(book.ts),
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/api/v2/spot/market/fills?symbol=${raw}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .map((t) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.tradeId),
          price: t.price,
          quantity: t.size,
          side: t.side === 'Buy' || t.side === 'buy' ? 'BUY' : 'SELL',
          timestampMs: Number(t.ts),
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          op: 'subscribe',
          args: normalizedSymbols.slice(0, this.wsMaxSubscriptions).map((s) => ({
            instType: 'SPOT',
            channel: 'ticker',
            instId: this.toRawSymbol(s),
          })),
        }),
      ],
      heartbeatIntervalMs: 25_000,
      buildHeartbeatMessage: () => 'ping',
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    const txt = decodeWsPayload(raw);
    if (txt === 'pong') return { isControl: true };
    try {
      const msg = JSON.parse(txt);
      if (msg.arg?.channel !== 'ticker' || !Array.isArray(msg.data)) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const d of msg.data) {
        const norm = this.toNormalizedSymbol(d.instId);
        if (!norm) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: d.instId,
          lastPrice: d.lastPr,
          bidPrice: d.bidPr,
          askPrice: d.askPr,
          open24h: d.open24h,
          high24h: d.high24h,
          low24h: d.low24h,
          change24hPct: d.change24h ? new Decimal(d.change24h).times(100).toFixed() : null,
          volume24hBase: d.baseVolume,
          volume24hQuote: d.quoteVolume,
          sourceTimestampMs: Number(d.ts),
        });
        if (t) tickers.push(t);
      }
      return tickers.length > 0 ? { tickers } : null;
    } catch {
      return null;
    }
  }
}
