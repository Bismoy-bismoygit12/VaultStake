import { gunzipSync } from 'node:zlib';
import WebSocket from 'ws';
import type {
  ExchangeCapabilitySummary,
  MarketCompatibilityClass,
  MarketHealthStatus,
  NormalizedMarketTicker,
  NormalizedOHLCV,
  NormalizedOrderBook,
  NormalizedTrade,
  NormalizedTradingPair,
  SupportedCandleInterval,
} from '@staking/shared';
import type {
  AdapterHttpResponse,
  IMarketDataAdapter,
  ProviderTestResult,
  WsConnectionConfig,
} from '../market-data.types';
import { sharedRateLimitManager } from '../rate-limit-manager';
import { formatRawSymbol, normalizeRawSymbol, type SymbolConvention } from '../symbol-mapper';

export function decodeWsPayload(raw: Buffer | string): string {
  if (typeof raw === 'string') return raw;
  try {
    // Detect gzip magic header (0x1f 0x8b)
    if (raw.length >= 2 && raw[0] === 0x1f && raw[1] === 0x8b) {
      return gunzipSync(raw).toString('utf8');
    }
    return raw.toString('utf8');
  } catch {
    return raw.toString('utf8');
  }
}

export abstract class BaseExchangeAdapter implements IMarketDataAdapter {
  abstract readonly slug: string;
  abstract readonly name: string;
  abstract readonly docsUrl: string;
  abstract readonly restBaseUrl: string;
  readonly fallbackRestBaseUrl?: string;
  abstract readonly wsBaseUrl: string | null;
  readonly fallbackWsBaseUrl?: string;
  readonly rateLimitRpm: number = 300;
  readonly wsMaxSubscriptions: number = 50;
  readonly defaultPriority: number = 100;
  abstract readonly symbolConvention: SymbolConvention;
  abstract readonly capabilities: ExchangeCapabilitySummary;

  toRawSymbol(normalizedSymbol: string): string {
    return formatRawSymbol(normalizedSymbol, this.symbolConvention);
  }

  toNormalizedSymbol(rawSymbol: string): string | null {
    return normalizeRawSymbol(rawSymbol, this.symbolConvention);
  }

  protected async fetchJson<T = unknown>(
    pathOrFullUrl: string,
    init?: RequestInit & { timeoutMs?: number },
  ): Promise<AdapterHttpResponse<T>> {
    const budget = sharedRateLimitManager.canExecute(this.slug, this.rateLimitRpm);
    if (!budget.allowed) {
      return {
        ok: false,
        status: 429,
        latencyMs: 0,
        error: budget.reason || 'Rate limit guard active',
      };
    }

    const timeoutMs = init?.timeoutMs ?? 8000;
    const isFull = pathOrFullUrl.startsWith('http://') || pathOrFullUrl.startsWith('https://');
    const primaryUrl = isFull ? pathOrFullUrl : `${this.restBaseUrl}${pathOrFullUrl}`;

    const attempt = async (url: string): Promise<AdapterHttpResponse<T>> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const start = Date.now();
      try {
        const res = await fetch(url, {
          ...init,
          headers: {
            Accept: 'application/json',
            'User-Agent': 'MyloraStake-MarketData/1.0',
            ...(init?.headers ?? {}),
          },
          signal: controller.signal,
        });
        const latencyMs = Date.now() - start;
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          const retryAfterRaw = res.headers.get('retry-after');
          let retryAfterMs: number | undefined;
          if (retryAfterRaw) {
            const sec = Number(retryAfterRaw);
            if (Number.isFinite(sec) && sec > 0) {
              retryAfterMs = sec * 1000;
            } else {
              const dt = Date.parse(retryAfterRaw);
              if (Number.isFinite(dt) && dt > Date.now()) {
                retryAfterMs = dt - Date.now();
              }
            }
          }
          sharedRateLimitManager.recordFailure(
            this.slug,
            res.status,
            `HTTP ${res.status}: ${text.slice(0, 120)}`,
            retryAfterMs
          );
          return {
            ok: false,
            status: res.status,
            latencyMs,
            error: `HTTP ${res.status}`,
          };
        }
        const data = (await res.json()) as T;
        sharedRateLimitManager.recordSuccess(this.slug);
        return { ok: true, status: res.status, latencyMs, data };
      } catch (err) {
        const latencyMs = Date.now() - start;
        const msg = err instanceof Error ? err.message : String(err);
        sharedRateLimitManager.recordFailure(this.slug, 0, msg);
        return { ok: false, status: 0, latencyMs, error: msg };
      } finally {
        clearTimeout(timer);
      }
    };

    const res = await attempt(primaryUrl);
    if (!res.ok && !isFull && this.fallbackRestBaseUrl && (res.status === 0 || res.status === 451 || res.status === 403)) {
      return attempt(`${this.fallbackRestBaseUrl}${pathOrFullUrl}`);
    }
    return res;
  }

  abstract fetchTicker(normalizedSymbol: string): Promise<NormalizedMarketTicker | null>;

  async fetchBatchTickers(normalizedSymbols: string[]): Promise<NormalizedMarketTicker[]> {
    const out: NormalizedMarketTicker[] = [];
    const results = await Promise.allSettled(
      normalizedSymbols.map((sym) => this.fetchTicker(sym)),
    );
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value) {
        out.push(r.value);
      }
    }
    return out;
  }

  abstract fetchTradingPairs(): Promise<NormalizedTradingPair[]>;

  abstract fetchCandles(
    normalizedSymbol: string,
    interval: SupportedCandleInterval,
    limit: number,
  ): Promise<NormalizedOHLCV[]>;

  abstract fetchOrderBook(normalizedSymbol: string, limit?: number): Promise<NormalizedOrderBook | null>;

  async fetchRecentTrades(_normalizedSymbol: string, _limit = 20): Promise<NormalizedTrade[]> {
    return [];
  }

  async buildWsConnectionConfig(_normalizedSymbols: string[]): Promise<WsConnectionConfig | null> {
    return null;
  }

  parseWsMessage(_raw: Buffer | string): {
    tickers?: NormalizedMarketTicker[];
    pongReply?: string;
    isControl?: boolean;
  } | null {
    return null;
  }

  async probeConnectivity(): Promise<ProviderTestResult> {
    const probePair = this.slug === 'coinbase' || this.slug === 'kraken' || this.slug === 'bitfinex' || this.slug === 'gemini' || this.slug === 'bitstamp'
      ? 'BTC/USD'
      : 'BTC/USDT';

    const tickerStart = Date.now();
    let sampleTicker: NormalizedMarketTicker | null = null;
    let restOk = false;
    let restStatusCode: number | null = null;
    let restLatencyMs: number | null = null;
    let failureReason: string | null = null;

    try {
      sampleTicker = await this.fetchTicker(probePair);
      restLatencyMs = Date.now() - tickerStart;
      restOk = Boolean(sampleTicker && Number(sampleTicker.lastPrice) > 0);
      restStatusCode = restOk ? 200 : null;
    } catch (err) {
      failureReason = err instanceof Error ? err.message : String(err);
    }

    let pairsCount = 0;
    try {
      const pairs = await this.fetchTradingPairs();
      pairsCount = pairs.length;
    } catch {}

    let candlesSupported = false;
    if (this.capabilities.supportsCandles) {
      try {
        const candles = await this.fetchCandles(probePair, '1h', 3);
        candlesSupported = candles.length > 0;
      } catch {}
    }

    let orderBookSupported = false;
    if (this.capabilities.supportsOrderBook) {
      try {
        const book = await this.fetchOrderBook(probePair, 5);
        orderBookSupported = Boolean(book && (book.bids.length > 0 || book.asks.length > 0));
      } catch {}
    }

    let recentTradesSupported = false;
    if (this.capabilities.supportsRecentTrades) {
      try {
        const trades = await this.fetchRecentTrades(probePair, 5);
        recentTradesSupported = trades.length > 0;
      } catch {}
    }

    let wsOk = false;
    let wsReceivedData = false;
    let wsLatencyMs: number | null = null;

    if (this.capabilities.supportsWebSocket && this.wsBaseUrl) {
      const wsCheck = await this.probeWs(probePair);
      wsOk = wsCheck.connected;
      wsReceivedData = wsCheck.receivedData;
      wsLatencyMs = wsCheck.latencyMs;
      if (!wsOk && wsCheck.error && !failureReason) {
        failureReason = wsCheck.error;
      }
    }

    let classification: MarketCompatibilityClass = 'UNSUPPORTED';
    let healthStatus: MarketHealthStatus = 'OFFLINE';

    if (restOk && wsOk && candlesSupported && pairsCount > 0) {
      classification = 'FULLY_COMPATIBLE';
      healthStatus = 'ONLINE';
    } else if (restOk && wsOk) {
      classification = 'PARTIALLY_COMPATIBLE';
      healthStatus = 'ONLINE';
    } else if (restOk) {
      classification = 'REST_ONLY';
      healthStatus = 'ONLINE';
    } else if (wsOk) {
      classification = 'WEBSOCKET_ONLY';
      healthStatus = 'DEGRADED';
    } else {
      const circuit = sharedRateLimitManager.getStatus(this.slug);
      classification = 'TEMPORARILY_UNAVAILABLE';
      healthStatus =
        circuit.lastError?.includes('403') || circuit.lastError?.includes('451')
          ? 'GEO_RESTRICTED'
          : 'OFFLINE';
      failureReason = circuit.lastError || failureReason || 'Unable to fetch ticker over REST or WS';
    }

    return {
      slug: this.slug,
      restOk,
      restStatusCode,
      restLatencyMs,
      candlesSupported,
      orderBookSupported,
      recentTradesSupported,
      pairsCount,
      wsOk,
      wsReceivedData,
      wsLatencyMs,
      classification,
      healthStatus,
      regionRestrictions: healthStatus === 'GEO_RESTRICTED' ? 'Cloud/WAF or regional edge restriction observed' : null,
      failureReason,
      sampleTicker,
    };
  }

  private async probeWs(
    probePair: string,
  ): Promise<{ connected: boolean; receivedData: boolean; latencyMs: number | null; error?: string }> {
    const cfg = await this.buildWsConnectionConfig([probePair]);
    if (!cfg) {
      return { connected: false, receivedData: false, latencyMs: null, error: 'No WS config' };
    }

    const start = Date.now();
    return new Promise((resolve) => {
      let settled = false;
      let connected = false;
      const ws = new WebSocket(cfg.url, { handshakeTimeout: 6000 });

      const finish = (res: { connected: boolean; receivedData: boolean; latencyMs: number | null; error?: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          ws.terminate();
        } catch {}
        resolve(res);
      };

      const timer = setTimeout(() => {
        finish({
          connected,
          receivedData: false,
          latencyMs: Date.now() - start,
          error: connected ? 'Timed out waiting for ticker event' : 'WS connect timeout',
        });
      }, 6000);

      ws.on('open', () => {
        connected = true;
        for (const msg of cfg.subscribeMessages) {
          ws.send(msg);
        }
      });

      ws.on('message', (data) => {
        const parsed = this.parseWsMessage(data as Buffer);
        if (parsed?.pongReply) {
          ws.send(parsed.pongReply);
        }
        if (parsed?.tickers && parsed.tickers.length > 0) {
          finish({ connected: true, receivedData: true, latencyMs: Date.now() - start });
          return;
        }
        // Subscription ACK also proves live WS bidirectional communication if ticker lags briefly
        const decoded = decodeWsPayload(data as Buffer);
        if (decoded && !parsed?.pongReply && (decoded.includes('sub') || decoded.includes('ticker') || decoded.includes('tick'))) {
          finish({ connected: true, receivedData: true, latencyMs: Date.now() - start });
        }
      });

      ws.on('error', (err) => {
        finish({ connected, receivedData: false, latencyMs: Date.now() - start, error: err.message });
      });
    });
  }
}
