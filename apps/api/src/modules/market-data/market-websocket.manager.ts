import WebSocket from 'ws';
import type { MarketFeedStatus, NormalizedMarketTicker } from '@staking/shared';
import { logger } from '../../config/logger';
import { emitMarketFeedStatus, emitMarketTickerUpdate } from '../../sockets';
import type { IMarketDataAdapter, WsProviderRuntimeState } from './market-data.types';
import { exchangeRegistry } from './exchange-registry';

interface ActiveWsWorker {
  slug: string;
  ws: WebSocket | null;
  heartbeatTimer: NodeJS.Timeout | null;
  reconnectTimer: NodeJS.Timeout | null;
  reconnectAttempts: number;
  useFallbackUrl: boolean;
  stopped: boolean;
  symbols: string[];
  connectedAt: string | null;
  lastMessageAt: string | null;
  status: MarketFeedStatus;
  lastError: string | null;
}

export type TickerListener = (ticker: NormalizedMarketTicker) => void;
export type TickerTransform = (ticker: NormalizedMarketTicker) => NormalizedMarketTicker;

class MarketWebSocketManager {
  private workers = new Map<string, ActiveWsWorker>();
  private listeners = new Set<TickerListener>();
  private tickerTransform: TickerTransform | null = null;
  private reconnectMaxMs = 30_000;
  private staleThresholdSec = 45;
  private watchdogTimer: NodeJS.Timeout | null = null;

  onTicker(listener: TickerListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setTickerTransform(transform: TickerTransform): void {
    this.tickerTransform = transform;
  }

  configure(options: { reconnectMaxMs?: number; staleThresholdSec?: number }): void {
    if (options.reconnectMaxMs) this.reconnectMaxMs = options.reconnectMaxMs;
    if (options.staleThresholdSec) this.staleThresholdSec = options.staleThresholdSec;
  }

  startWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      const now = Date.now();
      for (const worker of this.workers.values()) {
        if (worker.stopped || worker.status === 'DISCONNECTED' || worker.status === 'RECONNECTING') {
          continue;
        }
        const referenceTs = worker.lastMessageAt
          ? Date.parse(worker.lastMessageAt)
          : worker.connectedAt
            ? Date.parse(worker.connectedAt)
            : 0;
        const ageSec = referenceTs ? (now - referenceTs) / 1000 : 999;
        const nextStatus: MarketFeedStatus =
          ageSec <= 15 ? 'LIVE' : ageSec <= this.staleThresholdSec ? 'DELAYED' : 'STALE';

        if (nextStatus !== worker.status) {
          worker.status = nextStatus;
          emitMarketFeedStatus({
            providerSlug: worker.slug,
            status: nextStatus,
            lastMessageAt: worker.lastMessageAt,
          });
        }

        // Force-recycle zombie connections that exceed staleThresholdSec without data/pong
        if (nextStatus === 'STALE' && worker.ws && worker.ws.readyState === WebSocket.OPEN) {
          worker.lastError = `WS watchdog reset after ${Math.round(ageSec)}s of silence`;
          worker.status = 'RECONNECTING';
          try {
            worker.ws.terminate();
          } catch {}
        }
      }
    }, 5000);
  }

  stopAll(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    for (const slug of Array.from(this.workers.keys())) {
      this.disconnectProvider(slug);
    }
  }

  disconnectProvider(slug: string): void {
    const worker = this.workers.get(slug);
    if (!worker) return;
    worker.stopped = true;
    if (worker.heartbeatTimer) clearInterval(worker.heartbeatTimer);
    if (worker.reconnectTimer) clearTimeout(worker.reconnectTimer);
    try {
      worker.ws?.terminate();
    } catch {}
    worker.status = 'DISCONNECTED';
    this.workers.delete(slug);
    emitMarketFeedStatus({ providerSlug: slug, status: 'DISCONNECTED', lastMessageAt: worker.lastMessageAt });
  }

  async connectProvider(slug: string, symbols: string[]): Promise<void> {
    const adapter = exchangeRegistry.get(slug);
    if (!adapter || !adapter.capabilities.supportsWebSocket || !adapter.buildWsConnectionConfig) {
      return;
    }

    const existing = this.workers.get(slug);
    if (existing && !existing.stopped && existing.symbols.join(',') === symbols.join(',')) {
      return;
    }
    if (existing) {
      this.disconnectProvider(slug);
    }

    this.startWatchdog();

    const worker: ActiveWsWorker = {
      slug,
      ws: null,
      heartbeatTimer: null,
      reconnectTimer: null,
      reconnectAttempts: 0,
      useFallbackUrl: false,
      stopped: false,
      symbols: [...symbols],
      connectedAt: null,
      lastMessageAt: null,
      status: 'RECONNECTING',
      lastError: null,
    };
    this.workers.set(slug, worker);
    await this.openWorkerSocket(adapter, worker);
  }

  private async openWorkerSocket(adapter: IMarketDataAdapter, worker: ActiveWsWorker): Promise<void> {
    if (worker.stopped) return;

    try {
      const cfg = await adapter.buildWsConnectionConfig!(worker.symbols);
      if (!cfg) {
        worker.status = 'DISCONNECTED';
        worker.lastError = 'No WS configuration returned';
        return;
      }

      let wsUrl = cfg.url;
      if (worker.useFallbackUrl && adapter.fallbackWsBaseUrl && adapter.wsBaseUrl) {
        const primaryOrigin = new URL(adapter.wsBaseUrl);
        const fallbackOrigin = new URL(adapter.fallbackWsBaseUrl);
        wsUrl = wsUrl.replace(primaryOrigin.origin, fallbackOrigin.origin);
      }

      const ws = new WebSocket(wsUrl, { handshakeTimeout: 10_000 });
      worker.ws = ws;

      ws.on('open', () => {
        if (worker.stopped) {
          ws.terminate();
          return;
        }
        worker.reconnectAttempts = 0;
        worker.connectedAt = new Date().toISOString();
        worker.status = 'LIVE';
        worker.lastError = null;
        emitMarketFeedStatus({
          providerSlug: worker.slug,
          status: 'LIVE',
          connectedAt: worker.connectedAt,
        });

        for (const msg of cfg.subscribeMessages) {
          try {
            ws.send(msg);
          } catch {}
        }

        const pingInterval = cfg.heartbeatIntervalMs ?? 20_000;
        worker.heartbeatTimer = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            if (cfg.buildHeartbeatMessage) {
              const ping = cfg.buildHeartbeatMessage();
              if (ping) ws.send(ping);
            } else {
              ws.ping();
            }
          }
        }, pingInterval);
      });

      ws.on('pong', () => {
        worker.lastMessageAt = new Date().toISOString();
        if (worker.status !== 'LIVE') {
          worker.status = 'LIVE';
          emitMarketFeedStatus({
            providerSlug: worker.slug,
            status: 'LIVE',
            lastMessageAt: worker.lastMessageAt,
          });
        }
      });

      ws.on('message', (data) => {
        const parsed = adapter.parseWsMessage?.(data as Buffer);
        if (!parsed) return;
        if (parsed.pongReply && ws.readyState === WebSocket.OPEN) {
          ws.send(parsed.pongReply);
        }
        if (parsed.tickers && parsed.tickers.length > 0) {
          worker.lastMessageAt = new Date().toISOString();
          worker.status = 'LIVE';
          for (const rawTicker of parsed.tickers) {
            const merged = this.tickerTransform ? this.tickerTransform(rawTicker) : rawTicker;
            for (const listener of this.listeners) {
              listener(merged);
            }
            emitMarketTickerUpdate(merged.normalizedSymbol, merged);
          }
        }
      });

      ws.on('error', (err) => {
        worker.lastError = err.message;
        logger.debug({ provider: worker.slug, err: err.message }, 'Exchange WS socket error');
      });

      ws.on('close', (code) => {
        if (worker.heartbeatTimer) {
          clearInterval(worker.heartbeatTimer);
          worker.heartbeatTimer = null;
        }
        if (worker.stopped) return;

        worker.status = 'RECONNECTING';
        worker.reconnectAttempts += 1;
        if (adapter.fallbackWsBaseUrl) {
          worker.useFallbackUrl = !worker.useFallbackUrl;
        }
        emitMarketFeedStatus({
          providerSlug: worker.slug,
          status: 'RECONNECTING',
          closeCode: code,
        });

        const baseDelay = Math.min(this.reconnectMaxMs, 1000 * 2 ** Math.min(worker.reconnectAttempts, 5));
        const jitter = Math.floor(Math.random() * 750);
        worker.reconnectTimer = setTimeout(() => {
          void this.openWorkerSocket(adapter, worker);
        }, baseDelay + jitter);
      });
    } catch (err) {
      worker.lastError = err instanceof Error ? err.message : String(err);
      worker.status = 'RECONNECTING';
      worker.reconnectAttempts += 1;
      const delay = Math.min(this.reconnectMaxMs, 2000 * worker.reconnectAttempts);
      worker.reconnectTimer = setTimeout(() => {
        void this.openWorkerSocket(adapter, worker);
      }, delay);
    }
  }

  getStates(): WsProviderRuntimeState[] {
    return Array.from(this.workers.values()).map((w) => ({
      providerSlug: w.slug,
      status: w.status,
      connectedAt: w.connectedAt,
      lastMessageAt: w.lastMessageAt,
      reconnectAttempts: w.reconnectAttempts,
      subscribedSymbols: w.symbols,
      lastError: w.lastError,
    }));
  }

  getProviderStatus(slug: string): MarketFeedStatus {
    return this.workers.get(slug)?.status ?? 'DISCONNECTED';
  }
}

export const marketWebSocketManager = new MarketWebSocketManager();
