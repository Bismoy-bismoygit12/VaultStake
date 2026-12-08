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
// 9. HTX (Huobi Global)
// ---------------------------------------------------------------------------
export class HtxAdapter extends BaseExchangeAdapter {
  readonly slug = 'htx';
  readonly name = 'HTX';
  readonly docsUrl = 'https://www.htx.com/en-us/opend/newApiPages/?id=7ec4aa2c-7773-11ed-9966-0242ac110003';
  readonly restBaseUrl = 'https://api.huobi.pro';
  readonly wsBaseUrl = 'wss://api.huobi.pro/ws';
  override readonly defaultPriority = 45;
  readonly symbolConvention = 'CONCAT_LOWER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ status: string; ts: number; tick: any }>(
      `/market/detail/merged?symbol=${raw}`,
    );
    const d = res.ok && res.data?.status === 'ok' ? res.data.tick : null;
    if (!d?.close) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.close,
      bidPrice: d.bid?.[0],
      askPrice: d.ask?.[0],
      open24h: d.open,
      high24h: d.high,
      low24h: d.low,
      volume24hBase: d.amount,
      volume24hQuote: d.vol,
      sourceTimestampMs: Number(res.data?.ts),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: any[] }>('/v1/common/symbols');
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .filter((s) => s.state === 'online' && ['usdt', 'usdc', 'btc'].includes(s['quote-currency']))
      .slice(0, 500)
      .map((s) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${String(s['base-currency']).toUpperCase()}/${String(s['quote-currency']).toUpperCase()}`,
        rawSymbol: s.symbol,
        baseAsset: String(s['base-currency']).toUpperCase(),
        quoteAsset: String(s['quote-currency']).toUpperCase(),
        pricePrecision: s['price-precision'] ?? 8,
        qtyPrecision: s['amount-precision'] ?? 8,
        minNotional: s['min-order-value'] ? String(s['min-order-value']) : null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const map: Record<SupportedCandleInterval, string> = {
      '1m': '1min',
      '5m': '5min',
      '15m': '15min',
      '1h': '60min',
      '4h': '4hour',
      '1d': '1day',
      '1w': '1week',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/market/history/kline?period=${map[interval]}&size=${limit}&symbol=${raw}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k.id) * 1000,
          open: k.open,
          high: k.high,
          low: k.low,
          close: k.close,
          volumeBase: k.amount,
          volumeQuote: k.vol,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ tick: any }>(`/market/depth?symbol=${raw}&type=step0&depth=${Math.min(limit, 20)}`);
    const tick = res.ok ? res.data?.tick : null;
    if (!tick?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: tick.bids,
      asks: tick.asks,
      limit,
      timestampMs: Number(tick.ts),
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: normalizedSymbols.slice(0, 20).map((s, i) =>
        JSON.stringify({ sub: `market.${this.toRawSymbol(s)}.ticker`, id: `htx_${i}` }),
      ),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.ping) {
        return { pongReply: JSON.stringify({ pong: msg.ping }), isControl: true };
      }
      if (!msg.ch?.startsWith('market.') || !msg.tick?.close) return null;
      const parts = msg.ch.split('.');
      const rawSymbol = parts[1];
      const norm = this.toNormalizedSymbol(rawSymbol);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol,
        lastPrice: msg.tick.close,
        bidPrice: msg.tick.bid,
        askPrice: msg.tick.ask,
        open24h: msg.tick.open,
        high24h: msg.tick.high,
        low24h: msg.tick.low,
        volume24hBase: msg.tick.amount,
        volume24hQuote: msg.tick.vol,
        sourceTimestampMs: Number(msg.ts),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 10. BITFINEX
// ---------------------------------------------------------------------------
export class BitfinexAdapter extends BaseExchangeAdapter {
  readonly slug = 'bitfinex';
  readonly name = 'Bitfinex';
  readonly docsUrl = 'https://docs.bitfinex.com/reference/rest-public-ticker';
  readonly restBaseUrl = 'https://api-pub.bitfinex.com';
  readonly wsBaseUrl = 'wss://api-pub.bitfinex.com/ws/2';
  override readonly defaultPriority = 50;
  readonly symbolConvention = 'BITFINEX_T' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  private chanIdToSymbol = new Map<number, string>();

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    let raw = this.toRawSymbol(normalizedSymbol);
    let actualNormalized = normalizedSymbol;
    let res = await this.fetchJson<number[]>(`/v2/ticker/${encodeURIComponent(raw)}`);
    if (!res.ok && raw.endsWith('UST')) {
      raw = raw.replace('UST', 'USD');
      actualNormalized = normalizedSymbol.replace('/USDT', '/USD');
      res = await this.fetchJson<number[]>(`/v2/ticker/${encodeURIComponent(raw)}`);
    }
    if (!res.ok || !Array.isArray(res.data) || res.data.length < 10) return null;
    const d = res.data;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol: actualNormalized,
      rawSymbol: raw,
      bidPrice: d[0],
      askPrice: d[2],
      change24hAbs: d[4],
      change24hPct: d[5] !== undefined ? new Decimal(d[5]).times(100).toFixed() : null,
      lastPrice: d[6] ?? 0,
      volume24hBase: d[7],
      high24h: d[8],
      low24h: d[9],
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<string[][]>('/v2/conf/pub:list:pair:exchange');
    const rawList = res.ok && Array.isArray(res.data?.[0]) ? res.data[0] : [];
    return rawList
      .slice(0, 300)
      .map((pair) => {
        const raw = `t${pair}`;
        const norm = this.toNormalizedSymbol(raw);
        if (!norm) return null;
        const [baseAsset = '', quoteAsset = ''] = norm.split('/');
        if (!baseAsset || !quoteAsset) return null;
        return {
          providerSlug: this.slug,
          normalizedSymbol: norm,
          rawSymbol: raw,
          baseAsset,
          quoteAsset,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: null as string | null,
        };
      })
      .filter((x): x is NormalizedTradingPair => Boolean(x));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const tfMap: Record<SupportedCandleInterval, string> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '1h': '1h',
      '4h': '4h',
      '1d': '1D',
      '1w': '7D',
    };
    let raw = this.toRawSymbol(normalizedSymbol);
    let res = await this.fetchJson<number[][]>(
      `/v2/candles/trade:${tfMap[interval]}:${encodeURIComponent(raw)}/hist?limit=${limit}`,
    );
    if (!res.ok && raw.endsWith('UST')) {
      raw = raw.replace('UST', 'USD');
      res = await this.fetchJson<number[][]>(
        `/v2/candles/trade:${tfMap[interval]}:${encodeURIComponent(raw)}/hist?limit=${limit}`,
      );
    }
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: k[0] ?? 0,
          open: k[1] ?? 0,
          close: k[2] ?? 0,
          high: k[3] ?? 0,
          low: k[4] ?? 0,
          volumeBase: k[5] ?? 0,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    let raw = this.toRawSymbol(normalizedSymbol);
    let res = await this.fetchJson<number[][]>(`/v2/book/${encodeURIComponent(raw)}/P0?len=25`);
    if (!res.ok && raw.endsWith('UST')) {
      raw = raw.replace('UST', 'USD');
      res = await this.fetchJson<number[][]>(`/v2/book/${encodeURIComponent(raw)}/P0?len=25`);
    }
    if (!res.ok || !Array.isArray(res.data)) return null;
    const bids: Array<[number, number]> = [];
    const asks: Array<[number, number]> = [];
    for (const row of res.data) {
      const p = row[0] ?? 0;
      const amt = row[2] ?? 0;
      if (amt > 0) bids.push([p, amt]);
      else asks.push([p, Math.abs(amt)]);
    }
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids,
      asks,
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    this.chanIdToSymbol.clear();
    return {
      url: this.wsBaseUrl,
      subscribeMessages: normalizedSymbols.slice(0, 15).map((s) =>
        JSON.stringify({ event: 'subscribe', channel: 'ticker', symbol: this.toRawSymbol(s) }),
      ),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.event === 'subscribed' && msg.channel === 'ticker' && msg.chanId && msg.symbol) {
        this.chanIdToSymbol.set(msg.chanId, msg.symbol);
        return { isControl: true };
      }
      if (Array.isArray(msg) && Array.isArray(msg[1]) && msg[1].length >= 10) {
        const rawSym = this.chanIdToSymbol.get(msg[0]);
        if (!rawSym) return null;
        const norm = this.toNormalizedSymbol(rawSym);
        if (!norm) return null;
        const d = msg[1];
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: rawSym,
          bidPrice: d[0],
          askPrice: d[2],
          change24hAbs: d[4],
          change24hPct: d[5] !== undefined ? new Decimal(d[5]).times(100).toFixed() : null,
          lastPrice: d[6] ?? 0,
          volume24hBase: d[7],
          high24h: d[8],
          low24h: d[9],
        });
        return t ? { tickers: [t] } : null;
      }
      return null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 11. GEMINI
// ---------------------------------------------------------------------------
export class GeminiAdapter extends BaseExchangeAdapter {
  readonly slug = 'gemini';
  readonly name = 'Gemini';
  readonly docsUrl = 'https://docs.gemini.com/rest-api/#ticker-v2';
  readonly restBaseUrl = 'https://api.gemini.com';
  readonly wsBaseUrl = 'wss://api.gemini.com/v2/marketdata';
  override readonly defaultPriority = 55;
  readonly symbolConvention = 'CONCAT_LOWER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '1d'],
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    let raw = super.toRawSymbol(normalizedSymbol);
    let actualNormalized = normalizedSymbol;
    let res = await this.fetchJson<any>(`/v2/ticker/${raw}`);
    if (!res.ok && raw.endsWith('usdt')) {
      raw = raw.slice(0, -4) + 'usd';
      actualNormalized = normalizedSymbol.replace('/USDT', '/USD');
      res = await this.fetchJson<any>(`/v2/ticker/${raw}`);
    }
    if (!res.ok || !res.data?.close) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol: actualNormalized,
      rawSymbol: raw,
      lastPrice: res.data.close,
      bidPrice: res.data.bid,
      askPrice: res.data.ask,
      open24h: res.data.open,
      high24h: res.data.high,
      low24h: res.data.low,
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<string[]>('/v1/symbols');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((s) => {
        const norm = this.toNormalizedSymbol(s);
        if (!norm) return null;
        const [baseAsset = '', quoteAsset = ''] = norm.split('/');
        if (!baseAsset || !quoteAsset) return null;
        return {
          providerSlug: this.slug,
          normalizedSymbol: norm,
          rawSymbol: s,
          baseAsset,
          quoteAsset,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: null as string | null,
        };
      })
      .filter((x): x is NormalizedTradingPair => Boolean(x))
      .slice(0, 200);
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const map: Partial<Record<SupportedCandleInterval, string>> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '1h': '1hr',
      '1d': '1day',
    };
    const tf = map[interval];
    if (!tf) return [];
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<number[][]>(`/v2/candles/${raw}/${tf}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .slice(0, limit)
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: k[0] ?? 0,
          open: k[1] ?? 0,
          high: k[2] ?? 0,
          low: k[3] ?? 0,
          close: k[4] ?? 0,
          volumeBase: k[5] ?? 0,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ bids: any[]; asks: any[] }>(
      `/v1/book/${raw}?limit_bids=${limit}&limit_asks=${limit}`,
    );
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids.map((b) => [b.price, b.amount]),
      asks: res.data.asks.map((a) => [a.price, a.amount]),
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    const syms = Array.from(
      new Set(
        normalizedSymbols.slice(0, 15).flatMap((s) => {
          const r = this.toRawSymbol(s).toUpperCase();
          return r.endsWith('USDT') ? [r, r.replace('USDT', 'USD')] : [r];
        }),
      ),
    );
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          type: 'subscribe',
          subscriptions: [{ name: 'candles_1m', symbols: syms }],
        }),
      ],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.type === 'candles_1m_updates' && msg.symbol && Array.isArray(msg.changes) && msg.changes[0]) {
        const norm = this.toNormalizedSymbol(msg.symbol);
        if (!norm) return null;
        const latest = msg.changes[0];
        // Update live lastPrice & timestamp only; do NOT overwrite 24h high/low/volume from 1m candle
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: msg.symbol,
          lastPrice: latest[4],
          sourceTimestampMs: Number(latest[0]),
        });
        return t ? { tickers: [t] } : null;
      }
      return null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 12. WHITEBIT
// ---------------------------------------------------------------------------
export class WhitebitAdapter extends BaseExchangeAdapter {
  readonly slug = 'whitebit';
  readonly name = 'WhiteBIT';
  readonly docsUrl = 'https://docs.whitebit.com/public/http-v4/#ticker';
  readonly restBaseUrl = 'https://whitebit.com';
  readonly wsBaseUrl = 'wss://api.whitebit.com/ws';
  override readonly defaultPriority = 60;
  readonly symbolConvention = 'UNDERSCORE_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const all = await this.fetchBatchTickers([normalizedSymbol]);
    return all[0] ?? null;
  }

  override async fetchBatchTickers(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]> {
    const res = await this.fetchJson<Record<string, any>>('/api/v4/public/ticker');
    if (!res.ok || !res.data) return [];
    const out: NormalizedMarketTicker[] = [];
    for (const norm of normalizedSymbols) {
      const raw = this.toRawSymbol(norm);
      const item = res.data[raw];
      if (!item?.last_price) continue;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: raw,
        lastPrice: item.last_price,
        change24hPct: item.change,
        volume24hBase: item.base_volume,
        volume24hQuote: item.quote_volume,
        latencyMs: res.latencyMs,
      });
      if (t) out.push(t);
    }
    return out;
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/api/v4/public/markets');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((m) => m.type === 'spot' && ['USDT', 'USDC', 'USD', 'BTC'].includes(m.money))
      .slice(0, 500)
      .map((m) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${m.stock}/${m.money}`,
        rawSymbol: m.name,
        baseAsset: m.stock,
        quoteAsset: m.money,
        pricePrecision: Number(m.moneyPrec ?? 8),
        qtyPrecision: Number(m.stockPrec ?? 8),
        minNotional: m.minTotal ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: any[] }>(
      `/api/v1/public/kline?market=${raw}&interval=${interval}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data?.result)) return [];
    return res.data.result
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
    const res = await this.fetchJson<{ bids: any[]; asks: any[]; timestamp: number }>(
      `/api/v4/public/orderbook/${raw}?limit=${limit}&level=0`,
    );
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids,
      asks: res.data.asks,
      limit,
      timestampMs: Number(res.data.timestamp) * 1000,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          id: 1,
          method: 'market_subscribe',
          params: normalizedSymbols.slice(0, 30).map((s) => this.toRawSymbol(s)),
        }),
      ],
      heartbeatIntervalMs: 30_000,
      buildHeartbeatMessage: () => JSON.stringify({ id: 99, method: 'ping', params: [] }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.method !== 'market_update' || !Array.isArray(msg.params)) return null;
      const [rawSym, d] = msg.params;
      if (!rawSym || !d?.last) return null;
      const norm = this.toNormalizedSymbol(rawSym);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: rawSym,
        lastPrice: d.last,
        open24h: d.open,
        high24h: d.high,
        low24h: d.low,
        volume24hBase: d.volume,
        volume24hQuote: d.deal,
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 13. BITSTAMP
// ---------------------------------------------------------------------------
export class BitstampAdapter extends BaseExchangeAdapter {
  readonly slug = 'bitstamp';
  readonly name = 'Bitstamp';
  readonly docsUrl = 'https://www.bitstamp.net/api/#tag/Tickers/operation/GetCurrencyPairTicker';
  readonly restBaseUrl = 'https://www.bitstamp.net';
  readonly wsBaseUrl = 'wss://ws.bitstamp.net';
  override readonly defaultPriority = 65;
  readonly symbolConvention = 'CONCAT_LOWER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '4h', '1d'],
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    let raw = super.toRawSymbol(normalizedSymbol);
    let actualNormalized = normalizedSymbol;
    let res = await this.fetchJson<any>(`/api/v2/ticker/${raw}/`);
    if (!res.ok && raw.endsWith('usdt')) {
      raw = raw.slice(0, -4) + 'usd';
      actualNormalized = normalizedSymbol.replace('/USDT', '/USD');
      res = await this.fetchJson<any>(`/api/v2/ticker/${raw}/`);
    }
    if (!res.ok || !res.data?.last) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol: actualNormalized,
      rawSymbol: raw,
      lastPrice: res.data.last,
      bidPrice: res.data.bid,
      askPrice: res.data.ask,
      open24h: res.data.open_24 ?? res.data.open,
      high24h: res.data.high,
      low24h: res.data.low,
      change24hPct: res.data.percent_change_24,
      volume24hBase: res.data.volume,
      sourceTimestampMs: Number(res.data.timestamp) * 1000,
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/api/v2/trading-pairs-info/');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((p) => p.trading === 'Enabled')
      .map((p) => {
        const norm = p.name;
        const [baseAsset, quoteAsset] = norm.split('/');
        return {
          providerSlug: this.slug,
          normalizedSymbol: norm,
          rawSymbol: p.url_symbol,
          baseAsset,
          quoteAsset,
          pricePrecision: p.counter_decimals ?? 2,
          qtyPrecision: p.base_decimals ?? 8,
          minNotional: null,
        };
      });
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const stepMap: Partial<Record<SupportedCandleInterval, number>> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '4h': 14400,
      '1d': 86400,
    };
    const step = stepMap[interval];
    if (!step) return [];
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: { ohlc: any[] } }>(
      `/api/v2/ohlc/${raw}/?step=${step}&limit=${limit}`,
    );
    const rows = res.ok ? res.data?.data?.ohlc : null;
    if (!Array.isArray(rows)) return [];
    return rows
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k.timestamp) * 1000,
          open: k.open,
          high: k.high,
          low: k.low,
          close: k.close,
          volumeBase: k.volume,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/v2/order_book/${raw}/`);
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

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: normalizedSymbols.slice(0, 15).map((s) =>
        JSON.stringify({ event: 'bts:subscribe', data: { channel: `live_trades_${this.toRawSymbol(s)}` } }),
      ),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.event !== 'trade' || !msg.data?.price || !msg.channel) return null;
      const rawSym = msg.channel.replace('live_trades_', '');
      const norm = this.toNormalizedSymbol(rawSym);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: rawSym,
        lastPrice: msg.data.price,
        sourceTimestampMs: Number(msg.data.microtimestamp ?? Date.now() * 1000) / 1000,
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 14. BINGX
// ---------------------------------------------------------------------------
export class BingxAdapter extends BaseExchangeAdapter {
  readonly slug = 'bingx';
  readonly name = 'BingX';
  readonly docsUrl = 'https://bingx-api.github.io/docs/#/en-us/spot/market-api.html';
  readonly restBaseUrl = 'https://open-api.bingx.com';
  readonly wsBaseUrl = 'wss://open-api-ws.bingx.com/market';
  override readonly defaultPriority = 70;
  readonly symbolConvention = 'DASH_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/openApi/spot/v1/ticker/24hr?symbol=${raw}`);
    const d = res.ok ? res.data?.data?.[0] : null;
    if (!d?.lastPrice) return null;
    const pct = typeof d.priceChangePercent === 'string' ? d.priceChangePercent.replace('%', '') : d.priceChangePercent;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.lastPrice,
      bidPrice: d.bidPrice,
      askPrice: d.askPrice,
      open24h: d.openPrice,
      high24h: d.highPrice,
      low24h: d.lowPrice,
      change24hAbs: d.priceChange,
      change24hPct: pct,
      volume24hBase: d.volume,
      volume24hQuote: d.quoteVolume,
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: { symbols: any[] } }>('/openApi/spot/v1/common/symbols');
    const list = res.ok ? res.data?.data?.symbols : null;
    if (!Array.isArray(list)) return [];
    return list
      .filter((s) => s.status === 1)
      .slice(0, 500)
      .map((s) => {
        const [baseAsset = '', quoteAsset = ''] = String(s.symbol).split('-');
        return {
          providerSlug: this.slug,
          normalizedSymbol: `${baseAsset}/${quoteAsset}`,
          rawSymbol: s.symbol,
          baseAsset,
          quoteAsset,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: s.minNotional ? String(s.minNotional) : null,
        };
      });
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(
      `/openApi/spot/v2/market/kline?symbol=${raw}&interval=${interval}&limit=${limit}`,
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
    const res = await this.fetchJson<{ data: any }>(`/openApi/spot/v1/market/depth?symbol=${raw}&limit=${limit}`);
    const d = res.ok ? res.data?.data : null;
    if (!d?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: d.bids,
      asks: d.asks,
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: normalizedSymbols.slice(0, 20).map((s, i) =>
        JSON.stringify({ id: `bingx_${i}`, reqType: 'sub', dataType: `${this.toRawSymbol(s)}@ticker` }),
      ),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    const txt = decodeWsPayload(raw);
    if (txt === 'Ping') return { pongReply: 'Pong', isControl: true };
    try {
      const msg = JSON.parse(txt);
      if (!msg.data?.c || !msg.dataType?.endsWith('@ticker')) return null;
      const rawSym = msg.dataType.replace('@ticker', '');
      const norm = this.toNormalizedSymbol(rawSym);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: rawSym,
        lastPrice: msg.data.c,
        open24h: msg.data.o,
        high24h: msg.data.h,
        low24h: msg.data.l,
        volume24hBase: msg.data.v,
        volume24hQuote: msg.data.q,
        sourceTimestampMs: Number(msg.data.E),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 15. POLONIEX
// ---------------------------------------------------------------------------
export class PoloniexAdapter extends BaseExchangeAdapter {
  readonly slug = 'poloniex';
  readonly name = 'Poloniex';
  readonly docsUrl = 'https://api-docs.poloniex.com/spot/api/public/market-data';
  readonly restBaseUrl = 'https://api.poloniex.com';
  readonly wsBaseUrl = 'wss://ws.poloniex.com/ws/public';
  override readonly defaultPriority = 75;
  readonly symbolConvention = 'UNDERSCORE_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/markets/${raw}/ticker24h`);
    if (!res.ok || !res.data?.close) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: res.data.close,
      bidPrice: res.data.bid,
      askPrice: res.data.ask,
      open24h: res.data.open,
      high24h: res.data.high,
      low24h: res.data.low,
      change24hPct: res.data.dailyChange ? new Decimal(res.data.dailyChange).times(100).toFixed() : null,
      volume24hBase: res.data.quantity,
      volume24hQuote: res.data.amount,
      sourceTimestampMs: Number(res.data.closeTime),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/markets');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((m) => m.state === 'NORMAL')
      .slice(0, 400)
      .map((m) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${m.baseCurrencyName}/${m.quoteCurrencyName}`,
        rawSymbol: m.symbol,
        baseAsset: m.baseCurrencyName,
        quoteAsset: m.quoteCurrencyName,
        pricePrecision: m.symbolTradeLimit?.priceScale ?? 8,
        qtyPrecision: m.symbolTradeLimit?.quantityScale ?? 8,
        minNotional: m.symbolTradeLimit?.minAmount ?? null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const map: Record<SupportedCandleInterval, string> = {
      '1m': 'MINUTE_1',
      '5m': 'MINUTE_5',
      '15m': 'MINUTE_15',
      '1h': 'HOUR_1',
      '4h': 'HOUR_4',
      '1d': 'DAY_1',
      '1w': 'WEEK_1',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/markets/${raw}/candles?interval=${map[interval]}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k[12]),
          low: k[0],
          high: k[1],
          open: k[2],
          close: k[3],
          volumeQuote: k[4],
          volumeBase: k[5],
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/markets/${raw}/orderBook?limit=${limit}`);
    if (!res.ok || !res.data?.bids) return null;
    const bids: Array<[string, string]> = [];
    const asks: Array<[string, string]> = [];
    for (let i = 0; i < res.data.bids.length; i += 2) {
      bids.push([res.data.bids[i], res.data.bids[i + 1]]);
    }
    for (let i = 0; i < res.data.asks.length; i += 2) {
      asks.push([res.data.asks[i], res.data.asks[i + 1]]);
    }
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids,
      asks,
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          event: 'subscribe',
          channel: ['ticker'],
          symbols: normalizedSymbols.slice(0, 20).map((s) => this.toRawSymbol(s)),
        }),
      ],
      heartbeatIntervalMs: 25_000,
      buildHeartbeatMessage: () => JSON.stringify({ event: 'ping' }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.channel !== 'ticker' || !Array.isArray(msg.data)) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const d of msg.data) {
        const norm = this.toNormalizedSymbol(d.symbol);
        if (!norm || !d.close) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: d.symbol,
          lastPrice: d.close,
          open24h: d.open,
          high24h: d.high,
          low24h: d.low,
          volume24hBase: d.quantity,
          volume24hQuote: d.amount,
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
// 16. UPBIT
// ---------------------------------------------------------------------------
export class UpbitAdapter extends BaseExchangeAdapter {
  readonly slug = 'upbit';
  readonly name = 'Upbit';
  readonly docsUrl = 'https://global-docs.upbit.com/reference/ticker';
  readonly restBaseUrl = 'https://api.upbit.com';
  readonly wsBaseUrl = 'wss://api.upbit.com/websocket/v1';
  override readonly defaultPriority = 80;
  readonly symbolConvention = 'UPBIT_REVERSED' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'],
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/v1/ticker?markets=${raw}`);
    const d = res.ok && Array.isArray(res.data) ? res.data[0] : null;
    if (!d?.trade_price) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.trade_price,
      open24h: d.opening_price,
      high24h: d.high_price,
      low24h: d.low_price,
      change24hAbs: d.signed_change_price,
      change24hPct: d.signed_change_rate ? new Decimal(d.signed_change_rate).times(100).toFixed() : null,
      volume24hBase: d.acc_trade_volume_24h,
      volume24hQuote: d.acc_trade_price_24h,
      sourceTimestampMs: Number(d.trade_timestamp),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<any[]>('/v1/market/all');
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .filter((m) => m.market.startsWith('USDT-') || m.market.startsWith('BTC-'))
      .map((m) => {
        const [quoteAsset, baseAsset] = m.market.split('-');
        return {
          providerSlug: this.slug,
          normalizedSymbol: `${baseAsset}/${quoteAsset}`,
          rawSymbol: m.market,
          baseAsset,
          quoteAsset,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: null,
        };
      });
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const pathMap: Record<SupportedCandleInterval, string> = {
      '1m': '/v1/candles/minutes/1',
      '5m': '/v1/candles/minutes/5',
      '15m': '/v1/candles/minutes/15',
      '1h': '/v1/candles/minutes/60',
      '4h': '/v1/candles/minutes/240',
      '1d': '/v1/candles/days',
      '1w': '/v1/candles/weeks',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`${pathMap[interval]}?market=${raw}&count=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Date.parse(k.candle_date_time_utc + 'Z'),
          open: k.opening_price,
          high: k.high_price,
          low: k.low_price,
          close: k.trade_price,
          volumeBase: k.candle_acc_trade_volume,
          volumeQuote: k.candle_acc_trade_price,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/v1/orderbook?markets=${raw}`);
    const ob = res.ok && Array.isArray(res.data) ? res.data[0] : null;
    if (!ob?.orderbook_units) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: ob.orderbook_units.map((u: any) => [u.bid_price, u.bid_size]),
      asks: ob.orderbook_units.map((u: any) => [u.ask_price, u.ask_size]),
      limit,
      timestampMs: Number(ob.timestamp),
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify([
          { ticket: 'mylorastake' },
          { type: 'ticker', codes: normalizedSymbols.slice(0, 20).map((s) => this.toRawSymbol(s)) },
        ]),
      ],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const d = JSON.parse(decodeWsPayload(raw));
      if (d.type !== 'ticker' || !d.code || !d.trade_price) return null;
      const norm = this.toNormalizedSymbol(d.code);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: d.code,
        lastPrice: d.trade_price,
        open24h: d.opening_price,
        high24h: d.high_price,
        low24h: d.low_price,
        change24hPct: d.signed_change_rate ? new Decimal(d.signed_change_rate).times(100).toFixed() : null,
        volume24hBase: d.acc_trade_volume_24h,
        volume24hQuote: d.acc_trade_price_24h,
        sourceTimestampMs: Number(d.trade_timestamp),
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 17. LBANK
// ---------------------------------------------------------------------------
export class LbankAdapter extends BaseExchangeAdapter {
  readonly slug = 'lbank';
  readonly name = 'LBank';
  readonly docsUrl = 'https://www.lbank.com/docs/index.html#24hr-ticker-price-change-statistics';
  readonly restBaseUrl = 'https://api.lbkex.com';
  readonly wsBaseUrl = 'wss://www.lbkex.net/ws/V2/';
  override readonly defaultPriority = 85;
  readonly symbolConvention = 'UNDERSCORE_LOWER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: any[] }>(`/v2/ticker/24hr.do?symbol=${raw}`);
    const d = res.ok ? res.data?.data?.[0]?.ticker : null;
    if (!d?.latest) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: d.latest,
      high24h: d.high,
      low24h: d.low,
      change24hPct: d.change,
      volume24hBase: d.vol,
      volume24hQuote: d.turnover,
      sourceTimestampMs: Number(res.data?.data?.[0]?.timestamp),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: string[] }>('/v2/currencyPairs.do');
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .filter((s) => s.endsWith('_usdt') || s.endsWith('_usdc'))
      .slice(0, 400)
      .map((s) => {
        const [b = '', q = ''] = s.toUpperCase().split('_');
        return {
          providerSlug: this.slug,
          normalizedSymbol: `${b}/${q}`,
          rawSymbol: s,
          baseAsset: b,
          quoteAsset: q,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: null,
        };
      });
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const typeMap: Record<SupportedCandleInterval, string> = {
      '1m': 'minute1',
      '5m': 'minute5',
      '15m': 'minute15',
      '1h': 'hour1',
      '4h': 'hour4',
      '1d': 'day1',
      '1w': 'week1',
    };
    const secMap: Record<SupportedCandleInterval, number> = {
      '1m': 60,
      '5m': 300,
      '15m': 900,
      '1h': 3600,
      '4h': 14400,
      '1d': 86400,
      '1w': 604800,
    };
    const since = Math.floor(Date.now() / 1000) - secMap[interval] * (limit + 2);
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: number[][] }>(
      `/v2/kline.do?symbol=${raw}&size=${limit}&type=${typeMap[interval]}&time=${since}`,
    );
    if (!res.ok || !Array.isArray(res.data?.data)) return [];
    return res.data.data
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: (k[0] ?? 0) * 1000,
          open: k[1] ?? 0,
          high: k[2] ?? 0,
          low: k[3] ?? 0,
          close: k[4] ?? 0,
          volumeBase: k[5] ?? 0,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ data: { bids: any[]; asks: any[] } }>(`/v2/depth.do?symbol=${raw}&size=${limit}`);
    if (!res.ok || !res.data?.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.data.bids,
      asks: res.data.data.asks,
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: normalizedSymbols.slice(0, 15).map((s) =>
        JSON.stringify({ action: 'subscribe', subscribe: 'tick', pair: this.toRawSymbol(s) }),
      ),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.ping) return { pongReply: JSON.stringify({ action: 'pong', pong: msg.ping }), isControl: true };
      if (!msg.tick?.latest || !msg.pair) return null;
      const norm = this.toNormalizedSymbol(msg.pair);
      if (!norm) return null;
      const t = normalizeTicker({
        providerSlug: this.slug,
        providerName: this.name,
        normalizedSymbol: norm,
        rawSymbol: msg.pair,
        lastPrice: msg.tick.latest,
        high24h: msg.tick.high,
        low24h: msg.tick.low,
        change24hPct: msg.tick.change,
        volume24hBase: msg.tick.vol,
        volume24hQuote: msg.tick.turnover,
      });
      return t ? { tickers: [t] } : null;
    } catch {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 18. HITBTC
// ---------------------------------------------------------------------------
export class HitbtcAdapter extends BaseExchangeAdapter {
  readonly slug = 'hitbtc';
  readonly name = 'HitBTC';
  readonly docsUrl = 'https://api.hitbtc.com/#tickers';
  readonly restBaseUrl = 'https://api.hitbtc.com';
  readonly wsBaseUrl = 'wss://api.hitbtc.com/api/3/ws/public';
  override readonly defaultPriority = 90;
  readonly symbolConvention = 'CONCAT_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/3/public/ticker/${raw}`);
    if (!res.ok || !res.data?.last) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: res.data.last,
      bidPrice: res.data.bid,
      askPrice: res.data.ask,
      open24h: res.data.open,
      high24h: res.data.high,
      low24h: res.data.low,
      volume24hBase: res.data.volume,
      volume24hQuote: res.data.volume_quote,
      sourceTimestampMs: res.data.timestamp ? Date.parse(res.data.timestamp) : Date.now(),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<Record<string, any>>('/api/3/public/symbol');
    if (!res.ok || !res.data) return [];
    return Object.entries(res.data)
      .filter(([, v]) => v.status === 'working' && ['USDT', 'USDC', 'BTC'].includes(v.quote_currency))
      .slice(0, 400)
      .map(([raw, v]) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${v.base_currency}/${v.quote_currency}`,
        rawSymbol: raw,
        baseAsset: v.base_currency,
        quoteAsset: v.quote_currency,
        pricePrecision: 8,
        qtyPrecision: 8,
        minNotional: null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const map: Record<SupportedCandleInterval, string> = {
      '1m': 'M1',
      '5m': 'M5',
      '15m': 'M15',
      '1h': 'H1',
      '4h': 'H4',
      '1d': 'D1',
      '1w': 'D7',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/3/public/candles/${raw}?period=${map[interval]}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Date.parse(k.timestamp),
          open: k.open,
          high: k.max,
          low: k.min,
          close: k.close,
          volumeBase: k.volume,
          volumeQuote: k.volume_quote,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/3/public/orderbook/${raw}?depth=${limit}`);
    if (!res.ok || !res.data?.bid) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bid,
      asks: res.data.ask,
      limit,
    });
  }

  override async buildWsConnectionConfig(normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [
        JSON.stringify({
          method: 'subscribe',
          ch: 'ticker/1s',
          params: { symbols: normalizedSymbols.slice(0, 20).map((s) => this.toRawSymbol(s)) },
          id: 1,
        }),
      ],
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (msg.ch !== 'ticker/1s' || !msg.data) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const [rawSym, d] of Object.entries<any>(msg.data)) {
        const norm = this.toNormalizedSymbol(rawSym);
        if (!norm || !d.c) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: rawSym,
          lastPrice: d.c,
          open24h: d.o,
          high24h: d.h,
          low24h: d.l,
          volume24hBase: d.v,
          volume24hQuote: d.q,
          sourceTimestampMs: Number(d.t),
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
// 19. MEXC (REST-Verified; Spot v3 WS migrated to protobuf)
// ---------------------------------------------------------------------------
export class MexcAdapter extends BaseExchangeAdapter {
  readonly slug = 'mexc';
  readonly name = 'MEXC';
  readonly docsUrl = 'https://mexcdevelop.github.io/apidocs/spot_v3_en/#24hr-ticker-price-change-statistics';
  readonly restBaseUrl = 'https://api.mexc.com';
  readonly wsBaseUrl = null; // Plaintext JSON Spot v3 miniTicker blocked; REST v3 verified & operational
  override readonly defaultPriority = 42;
  readonly symbolConvention = 'CONCAT_UPPER' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: true,
    supportsWebSocket: false,
    requiresAuth: false,
    supportedIntervals: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'],
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any>(`/api/v3/ticker/24hr?symbol=${raw}`);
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
      change24hPct: res.data.priceChangePercent ? new Decimal(res.data.priceChangePercent).times(100).toFixed() : null,
      volume24hBase: res.data.volume,
      volume24hQuote: res.data.quoteVolume,
      sourceTimestampMs: Number(res.data.closeTime),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ symbols: any[] }>('/api/v3/exchangeInfo');
    if (!res.ok || !Array.isArray(res.data?.symbols)) return [];
    return res.data.symbols
      .filter((s) => s.isSpotTradingAllowed && ['USDT', 'USDC', 'BTC'].includes(s.quoteAsset))
      .slice(0, 500)
      .map((s) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${s.baseAsset}/${s.quoteAsset}`,
        rawSymbol: s.symbol,
        baseAsset: s.baseAsset,
        quoteAsset: s.quoteAsset,
        pricePrecision: s.quotePrecision ?? 8,
        qtyPrecision: s.baseAssetPrecision ?? 8,
        minNotional: null,
      }));
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const map: Record<SupportedCandleInterval, string> = {
      '1m': '1m',
      '5m': '5m',
      '15m': '15m',
      '1h': '60m',
      '4h': '4h',
      '1d': '1d',
      '1w': '1W',
    };
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<any[]>(`/api/v3/klines?symbol=${raw}&interval=${map[interval]}&limit=${limit}`);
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
    const res = await this.fetchJson<any>(`/api/v3/depth?symbol=${raw}&limit=${limit}`);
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
}

// ---------------------------------------------------------------------------
// 20. PHEMEX (Partially Compatible — Spot Ticker + Book + WS)
// ---------------------------------------------------------------------------
export class PhemexAdapter extends BaseExchangeAdapter {
  readonly slug = 'phemex';
  readonly name = 'Phemex';
  readonly docsUrl = 'https://phemex-docs.github.io/#query-24hr-ticker-for-spot';
  readonly restBaseUrl = 'https://api.phemex.com';
  readonly wsBaseUrl = 'wss://ws.phemex.com';
  override readonly defaultPriority = 95;
  readonly symbolConvention = 'PHEMEX_S' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: true,
    supportsOrderBook: true,
    supportsRecentTrades: false,
    supportsCandles: false, // Spot kline endpoint requires institutional pagination params
    supportsWebSocket: true,
    requiresAuth: false,
    supportedIntervals: [],
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: any }>(`/md/spot/ticker/24hr?symbol=${raw}`);
    const d = res.ok ? res.data?.result : null;
    if (!d?.lastEp) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: new Decimal(d.lastEp).div(1e8).toFixed(),
      bidPrice: d.bidEp ? new Decimal(d.bidEp).div(1e8).toFixed() : null,
      askPrice: d.askEp ? new Decimal(d.askEp).div(1e8).toFixed() : null,
      open24h: d.openEp ? new Decimal(d.openEp).div(1e8).toFixed() : null,
      high24h: d.highEp ? new Decimal(d.highEp).div(1e8).toFixed() : null,
      low24h: d.lowEp ? new Decimal(d.lowEp).div(1e8).toFixed() : null,
      sourceTimestampMs: Number(d.timestamp) ? Math.floor(Number(d.timestamp) / 1e6) : Date.now(),
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ data: { products: any[] } }>('/public/products');
    const list = res.ok ? res.data?.data?.products : null;
    if (!Array.isArray(list)) return [];
    return list
      .filter((p) => p.type === 'Spot' && p.status === 'Listed')
      .map((p) => ({
        providerSlug: this.slug,
        normalizedSymbol: `${p.baseCurrency}/${p.quoteCurrency}`,
        rawSymbol: p.symbol,
        baseAsset: p.baseCurrency,
        quoteAsset: p.quoteCurrency,
        pricePrecision: p.pricePrecision ?? 8,
        qtyPrecision: p.qtyPrecision ?? 8,
        minNotional: null,
      }));
  }

  async fetchCandles(): Promise<NormalizedOHLCV[]> {
    return [];
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ result: { book: { bids: any[]; asks: any[] } } }>(
      `/md/orderbook?symbol=${raw}`,
    );
    const book = res.ok ? res.data?.result?.book : null;
    if (!book?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: book.bids.map((b) => [new Decimal(b[0]).div(1e8).toFixed(), new Decimal(b[1]).div(1e8).toFixed()]),
      asks: book.asks.map((a) => [new Decimal(a[0]).div(1e8).toFixed(), new Decimal(a[1]).div(1e8).toFixed()]),
      limit,
    });
  }

  override async buildWsConnectionConfig(_normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return {
      url: this.wsBaseUrl,
      subscribeMessages: [JSON.stringify({ id: 1, method: 'spot_market24h_pack_p.subscribe', params: [] })],
      heartbeatIntervalMs: 15_000,
      buildHeartbeatMessage: () => JSON.stringify({ id: 99, method: 'server.ping', params: [] }),
    };
  }

  override parseWsMessage(raw: Buffer | string) {
    try {
      const msg = JSON.parse(decodeWsPayload(raw));
      if (!msg.spot_market24h_pack_p || !Array.isArray(msg.spot_market24h_pack_p.data)) return null;
      const tickers: NormalizedMarketTicker[] = [];
      for (const d of msg.spot_market24h_pack_p.data) {
        const norm = this.toNormalizedSymbol(d.symbol);
        if (!norm || !d.lastEp) continue;
        const t = normalizeTicker({
          providerSlug: this.slug,
          providerName: this.name,
          normalizedSymbol: norm,
          rawSymbol: d.symbol,
          lastPrice: new Decimal(d.lastEp).div(1e8).toFixed(),
          open24h: d.openEp ? new Decimal(d.openEp).div(1e8).toFixed() : null,
          high24h: d.highEp ? new Decimal(d.highEp).div(1e8).toFixed() : null,
          low24h: d.lowEp ? new Decimal(d.lowEp).div(1e8).toFixed() : null,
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
// 21. WOO X (REST Only)
// ---------------------------------------------------------------------------
export class WooxAdapter extends BaseExchangeAdapter {
  readonly slug = 'woox';
  readonly name = 'WOO X';
  readonly docsUrl = 'https://docs.woo.org/#public-market-trades';
  readonly restBaseUrl = 'https://api.woo.org';
  readonly wsBaseUrl = null;
  override readonly defaultPriority = 100;
  readonly symbolConvention = 'WOOX_SPOT' as const;
  readonly capabilities: ExchangeCapabilitySummary = {
    supportsTicker: true,
    supports24hStats: false,
    supportsOrderBook: true,
    supportsRecentTrades: true,
    supportsCandles: true,
    supportsWebSocket: false,
    requiresAuth: false,
    supportedIntervals: STANDARD_INTERVALS,
  };

  async fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ rows: any[] }>(`/v1/public/market_trades?symbol=${raw}&limit=1`);
    const trade = res.ok ? res.data?.rows?.[0] : null;
    if (!trade?.executed_price) return null;
    return normalizeTicker({
      providerSlug: this.slug,
      providerName: this.name,
      normalizedSymbol,
      rawSymbol: raw,
      lastPrice: trade.executed_price,
      sourceTimestampMs: Number(trade.executed_timestamp) * 1000,
      latencyMs: res.latencyMs,
    });
  }

  async fetchTradingPairs(): Promise<NormalizedTradingPair[]> {
    const res = await this.fetchJson<{ rows: any[] }>('/v1/public/info');
    if (!res.ok || !Array.isArray(res.data?.rows)) return [];
    return res.data.rows
      .filter((r) => String(r.symbol).startsWith('SPOT_'))
      .map((r) => {
        const [, baseAsset = '', quoteAsset = ''] = String(r.symbol).split('_');
        return {
          providerSlug: this.slug,
          normalizedSymbol: `${baseAsset}/${quoteAsset}`,
          rawSymbol: r.symbol,
          baseAsset,
          quoteAsset,
          pricePrecision: 8,
          qtyPrecision: 8,
          minNotional: r.min_notional ? String(r.min_notional) : null,
        };
      });
  }

  async fetchCandles(normalizedSymbol: string, interval: SupportedCandleInterval, limit: number): Promise<NormalizedOHLCV[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ rows: any[] }>(`/v1/public/kline?symbol=${raw}&type=${interval}&limit=${limit}`);
    if (!res.ok || !Array.isArray(res.data?.rows)) return [];
    return res.data.rows
      .reverse()
      .map((k) =>
        normalizeCandle({
          providerSlug: this.slug,
          normalizedSymbol,
          timeframe: interval,
          openTimeMs: Number(k.start_timestamp),
          open: k.open,
          high: k.high,
          low: k.low,
          close: k.close,
          volumeBase: k.volume,
          volumeQuote: k.amount,
        }),
      )
      .filter((x): x is NormalizedOHLCV => Boolean(x));
  }

  async fetchOrderBook(normalizedSymbol: string, limit = 15): Promise<NormalizedOrderBook | null> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ bids: any[]; asks: any[] }>(
      `/v1/public/orderbook/${raw}?max_level=${limit}`,
    );
    if (!res.ok || !res.data?.bids) return null;
    return buildNormalizedOrderBook({
      providerSlug: this.slug,
      normalizedSymbol,
      rawSymbol: raw,
      bids: res.data.bids.map((b) => [b.price, b.quantity]),
      asks: res.data.asks.map((a) => [a.price, a.quantity]),
      limit,
    });
  }

  override async fetchRecentTrades(normalizedSymbol: string, limit = 20): Promise<NormalizedTrade[]> {
    const raw = this.toRawSymbol(normalizedSymbol);
    const res = await this.fetchJson<{ rows: any[] }>(
      `/v1/public/market_trades?symbol=${raw}&limit=${limit}`,
    );
    if (!res.ok || !Array.isArray(res.data?.rows)) return [];
    return res.data.rows
      .map((t, idx) =>
        normalizeTrade({
          providerSlug: this.slug,
          normalizedSymbol,
          tradeId: String(t.executed_timestamp ?? idx),
          price: t.executed_price,
          quantity: t.executed_quantity,
          side: t.side === 'BUY' ? 'BUY' : 'SELL',
          timestampMs: Number(t.executed_timestamp) * 1000,
        }),
      )
      .filter((x): x is NormalizedTrade => Boolean(x));
  }
}
