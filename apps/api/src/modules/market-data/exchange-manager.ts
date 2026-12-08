import Decimal from 'decimal.js';
import type {
  AggregatedPriceSummary,
  AssetPriceMetadata,
  AssetPriceStatusType,
  CandlesResponsePayload,
  ExchangeProviderSummary,
  MarketSourceMode,
  NormalizedMarketTicker,
  NormalizedOHLCV,
  NormalizedOrderBook,
  NormalizedTrade,
  SupportedCandleInterval,
} from '@staking/shared';
import { AdminRoleType } from '@prisma/client';
import { mergeNormalizedTickers, SOCKET_EVENTS } from '@staking/shared';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { emitToAdminRoles } from '../../sockets';
import { computeAggregatedReferencePrice } from './market-aggregator';
import { computeFreshness } from './market-normalizer';
import { marketWebSocketManager } from './market-websocket.manager';
import { exchangeRegistry } from './exchange-registry';

export const PRIORITY_MARKET_SYMBOLS = [
  'BTC/USDT',
  'ETH/USDT',
  'SOL/USDT',
  'DOT/USDT',
  'ATOM/USDT',
  'BNB/USDT',
  'XRP/USDT',
  'ADA/USDT',
  'AVAX/USDT',
  'LINK/USDT',
  'DOGE/USDT',
  'SUI/USDT',
] as const;

// Exchanges verified operational during live API discovery & integration testing
const INITIAL_APPROVED_SLUGS = new Set([
  'binance',
  'coinbase',
  'kraken',
  'okx',
  'bybit',
  'kucoin',
  'gateio',
  'bitget',
  'mexc',
  'htx',
  'bitfinex',
  'gemini',
  'whitebit',
  'bitstamp',
  'bingx',
  'poloniex',
  'upbit',
  'lbank',
  'hitbtc',
  'phemex',
  'woox',
]);

// Top live WS exchanges enabled out-of-the-box (others remain approved & toggleable via Admin CMS)
const INITIAL_ENABLED_SLUGS = new Set([
  'binance',
  'coinbase',
  'kraken',
  'okx',
  'bybit',
  'kucoin',
  'gateio',
  'bitget',
  'htx',
  'bitfinex',
  'whitebit',
  'bingx',
]);

class ExchangeManagerService {
  // cacheKey = `${providerSlug}:${normalizedSymbol}`
  private tickerCache = new Map<string, NormalizedMarketTicker>();
  private detailAuxCache = new Map<string, { expiresAt: number; value: unknown }>();
  private cacheExpiryMs = 90_000;
  private initialized = false;
  private lastPriceSyncAt = 0;
  private pendingPriceSync: Promise<void> | null = null;

  constructor() {
    marketWebSocketManager.setTickerTransform((ticker) => this.upsertInMemoryTicker(ticker));
  }

  private upsertInMemoryTicker(ticker: NormalizedMarketTicker): NormalizedMarketTicker {
    const key = `${ticker.providerSlug}:${ticker.normalizedSymbol}`;
    const prev = this.tickerCache.get(key);
    const merged = mergeNormalizedTickers(prev, ticker);
    this.tickerCache.set(key, merged);
    return merged;
  }

  async bootstrap(): Promise<void> {
    if (this.initialized) return;
    try {
      await prisma.exchangeProviderSettings.upsert({
        where: { id: 'default' },
        update: {},
        create: { id: 'default' },
      });

      const stakingAssets = await prisma.stakingAsset.findMany({
        select: { ticker: true },
      });
      const stakingSet = new Set(stakingAssets.map((a) => a.ticker.toUpperCase()));

      for (const adapter of exchangeRegistry.listAll()) {
        const isApproved = INITIAL_APPROVED_SLUGS.has(adapter.slug);
        const isEnabled = INITIAL_ENABLED_SLUGS.has(adapter.slug);
        const classification =
          adapter.slug === 'mexc' || adapter.slug === 'woox'
            ? 'REST_ONLY'
            : adapter.slug === 'phemex'
              ? 'PARTIALLY_COMPATIBLE'
              : 'FULLY_COMPATIBLE';

        const provider = await prisma.exchangeProvider.upsert({
          where: { slug: adapter.slug },
          update: {},
          create: {
            slug: adapter.slug,
            name: adapter.name,
            docsUrl: adapter.docsUrl,
            restBaseUrl: adapter.restBaseUrl,
            wsBaseUrl: adapter.wsBaseUrl,
            classification,
            healthStatus: 'ONLINE',
            adapterKey: adapter.slug,
            isEnabled,
            isApproved,
            isDefault: adapter.slug === 'binance',
            priority: adapter.defaultPriority,
            rateLimitRpm: adapter.rateLimitRpm,
            wsMaxSubscriptions: adapter.wsMaxSubscriptions,
          },
        });

        await prisma.exchangeCapability.upsert({
          where: { providerId: provider.id },
          update: {
            supportsTicker: adapter.capabilities.supportsTicker,
            supports24hStats: adapter.capabilities.supports24hStats,
            supportsOrderBook: adapter.capabilities.supportsOrderBook,
            supportsRecentTrades: adapter.capabilities.supportsRecentTrades,
            supportsCandles: adapter.capabilities.supportsCandles,
            supportsWebSocket: adapter.capabilities.supportsWebSocket,
            requiresAuth: adapter.capabilities.requiresAuth,
            supportedIntervalsJson: adapter.capabilities.supportedIntervals,
          },
          create: {
            providerId: provider.id,
            supportsTicker: adapter.capabilities.supportsTicker,
            supports24hStats: adapter.capabilities.supports24hStats,
            supportsOrderBook: adapter.capabilities.supportsOrderBook,
            supportsRecentTrades: adapter.capabilities.supportsRecentTrades,
            supportsCandles: adapter.capabilities.supportsCandles,
            supportsWebSocket: adapter.capabilities.supportsWebSocket,
            requiresAuth: adapter.capabilities.requiresAuth,
            supportedIntervalsJson: adapter.capabilities.supportedIntervals,
          },
        });

        // Ensure baseline priority pairs exist for querying without waiting on full pair dump
        await Promise.all(
          PRIORITY_MARKET_SYMBOLS.map((normSym) => {
            const [baseAsset = '', quoteAsset = ''] = normSym.split('/');
            const rawSymbol = adapter.toRawSymbol(normSym);
            return prisma.exchangeTradingPair.upsert({
              where: {
                providerId_normalizedSymbol: {
                  providerId: provider.id,
                  normalizedSymbol: normSym,
                },
              },
              update: {
                isStakingSupported: stakingSet.has(baseAsset),
              },
              create: {
                providerId: provider.id,
                normalizedSymbol: normSym,
                rawSymbol,
                baseAsset,
                quoteAsset,
                isEnabled: true,
                isStakingSupported: stakingSet.has(baseAsset),
              },
            });
          })
        );
      }

      // Warm cache from DB first so requests never wait cold
      const dbCache = await prisma.marketDataCache.findMany({
        include: { provider: { select: { slug: true, name: true, latencyMs: true } } },
      });
      for (const row of dbCache) {
        const [baseAsset, quoteAsset] = row.normalizedSymbol.split('/');
        this.upsertInMemoryTicker({
          providerSlug: row.provider.slug,
          providerName: row.provider.name,
          normalizedSymbol: row.normalizedSymbol,
          rawSymbol: row.rawSymbol,
          baseAsset: baseAsset || row.normalizedSymbol,
          quoteAsset: quoteAsset || 'USDT',
          lastPrice: row.lastPrice.toString(),
          bidPrice: row.bidPrice?.toString() ?? null,
          askPrice: row.askPrice?.toString() ?? null,
          open24h: row.open24h?.toString() ?? null,
          high24h: row.high24h?.toString() ?? null,
          low24h: row.low24h?.toString() ?? null,
          change24hAbs: row.change24hAbs?.toString() ?? null,
          change24hPct: row.change24hPct?.toString() ?? null,
          volume24hBase: row.volume24hBase?.toString() ?? null,
          volume24hQuote: row.volume24hQuote?.toString() ?? null,
          sourceTimestamp: row.sourceTimestamp.toISOString(),
          receivedAt: row.receivedAt.toISOString(),
          freshnessStatus: computeFreshness(row.receivedAt.getTime(), 45, false),
          latencyMs: row.provider.latencyMs,
        });
      }

      await this.refreshWebSocketConnections();
      this.initialized = true;

      // Sync live staking asset USD prices on startup (bounded so boot cannot hang forever)
      await Promise.race([
        this.ensureStakingPricesSynchronized(),
        new Promise<void>((resolve) => setTimeout(resolve, 6_000)),
      ]).catch((err) => {
        logger.warn({ err }, 'Initial staking price warmup deferred');
      });
    } catch (err) {
      logger.error({ err }, 'Failed to bootstrap ExchangeManager');
    }
  }

  async refreshWebSocketConnections(): Promise<void> {
    const settings = await this.getSettings();
    marketWebSocketManager.configure({
      reconnectMaxMs: settings.wsReconnectMaxMs,
      staleThresholdSec: settings.staleThresholdSec,
    });

    const enabledWsProviders = await prisma.exchangeProvider.findMany({
      where: { isEnabled: true, isApproved: true, wsBaseUrl: { not: null } },
      include: { capability: true },
      orderBy: { priority: 'asc' },
    });

    const enabledSlugs = new Set<string>();
    for (const p of enabledWsProviders) {
      if (!p.capability?.supportsWebSocket) continue;
      enabledSlugs.add(p.slug);
      void marketWebSocketManager.connectProvider(p.slug, [...PRIORITY_MARKET_SYMBOLS]);
    }

    for (const active of marketWebSocketManager.getStates()) {
      if (!enabledSlugs.has(active.providerSlug)) {
        marketWebSocketManager.disconnectProvider(active.providerSlug);
      }
    }
  }

  async getSettings() {
    return prisma.exchangeProviderSettings.upsert({
      where: { id: 'default' },
      update: {},
      create: { id: 'default' },
    });
  }

  async listProviders(onlyEnabled = false): Promise<ExchangeProviderSummary[]> {
    const rows = await prisma.exchangeProvider.findMany({
      where: onlyEnabled ? { isEnabled: true, isApproved: true } : undefined,
      include: {
        capability: true,
        _count: { select: { tradingPairs: true } },
      },
      orderBy: [{ priority: 'asc' }, { name: 'asc' }],
    });

    return rows.map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      docsUrl: p.docsUrl,
      restBaseUrl: p.restBaseUrl,
      wsBaseUrl: p.wsBaseUrl,
      classification: p.classification,
      healthStatus: p.healthStatus,
      wsStatus: marketWebSocketManager.getProviderStatus(p.slug),
      adapterKey: p.adapterKey,
      isEnabled: p.isEnabled,
      isApproved: p.isApproved,
      isDefault: p.isDefault,
      priority: p.priority,
      latencyMs: p.latencyMs,
      rateLimitRpm: p.rateLimitRpm,
      wsMaxSubscriptions: p.wsMaxSubscriptions,
      regionRestrictions: p.regionRestrictions,
      statusReason: p.statusReason,
      lastHealthCheckAt: p.lastHealthCheckAt?.toISOString() ?? null,
      lastSuccessfulSyncAt: p.lastSuccessfulSyncAt?.toISOString() ?? null,
      pairsCount: p._count.tradingPairs,
      capabilities: p.capability
        ? {
            supportsTicker: p.capability.supportsTicker,
            supports24hStats: p.capability.supports24hStats,
            supportsOrderBook: p.capability.supportsOrderBook,
            supportsRecentTrades: p.capability.supportsRecentTrades,
            supportsCandles: p.capability.supportsCandles,
            supportsWebSocket: p.capability.supportsWebSocket,
            requiresAuth: p.capability.requiresAuth,
            supportedIntervals: (p.capability.supportedIntervalsJson as SupportedCandleInterval[]) ?? [],
          }
        : null,
    }));
  }

  async ensureStakingPricesSynchronized(): Promise<void> {
    if (process.env.VITEST || process.env.NODE_ENV === 'test') return;
    if (Date.now() - this.lastPriceSyncAt < 30_000) return;
    if (this.pendingPriceSync) return this.pendingPriceSync;

    this.pendingPriceSync = (async () => {
      try {
        const unsyncedCount = await prisma.stakingAsset.count({
          where: {
            isActive: true,
            OR: [{ priceSyncedAt: null }, { priceStatus: { not: 'LIVE' } }],
          },
        });
        if (unsyncedCount > 0 || Date.now() - this.lastPriceSyncAt > 45_000) {
          await this.syncTickersNow();
        }
      } catch (err) {
        logger.warn({ err }, 'On-demand staking price sync failed cleanly');
      } finally {
        this.pendingPriceSync = null;
      }
    })();

    return this.pendingPriceSync;
  }

  /**
   * Computes a consistent normalized AssetPriceMetadata view across Markets, Assets, Dashboard, Rewards & StakeModal.
   * Prefers live in-memory WebSocket/REST cache in preferred fallback order over older DB snapshot, while
   * surfacing transparent priceStatus (LIVE | STALE | UNSYNCED | UNAVAILABLE) and source attribution.
   */
  resolveAssetPriceMeta(asset: {
    ticker: string;
    referenceUsdPrice: { toString(): string } | string;
    priceSource?: string | null;
    priceSyncedAt?: Date | string | null;
    priceStatus?: string | null;
  }): AssetPriceMetadata {
    const tickerUpper = asset.ticker.toUpperCase();
    const candidates = [
      this.tickerCache.get(`binance:${tickerUpper}/USD`),
      this.tickerCache.get(`binance:${tickerUpper}/USDT`),
      this.tickerCache.get(`coinbase:${tickerUpper}/USD`),
      this.tickerCache.get(`coinbase:${tickerUpper}/USDT`),
      this.tickerCache.get(`okx:${tickerUpper}/USDT`),
      this.tickerCache.get(`bybit:${tickerUpper}/USDT`),
      this.tickerCache.get(`kraken:${tickerUpper}/USDT`),
    ].filter((t): t is NormalizedMarketTicker => Boolean(t && new Decimal(t.lastPrice).gt(0)));

    // Sort by newest valid exchange receivedAt/freshness, prioritizing non-stale
    const now = Date.now();
    const freshLive = candidates.find(
      (t) => now - Date.parse(t.receivedAt) <= 120_000 && t.freshnessStatus !== 'STALE'
    );

    if (freshLive) {
      let priceStr = freshLive.lastPrice;
      if (freshLive.quoteAsset === 'USDT') {
        const usdtUsd =
          this.tickerCache.get('coinbase:USDT/USD') ?? this.tickerCache.get('kraken:USDT/USD');
        const rate = usdtUsd ? new Decimal(usdtUsd.lastPrice) : new Decimal(1);
        const clamped = rate.gte('0.95') && rate.lte('1.05') ? rate : new Decimal(1);
        priceStr = new Decimal(freshLive.lastPrice).times(clamped).toDecimalPlaces(8).toFixed();
      }
      return {
        referenceUsdPrice: priceStr,
        priceSource: `${freshLive.providerSlug}:${freshLive.normalizedSymbol}`,
        priceSyncedAt: freshLive.sourceTimestamp || freshLive.receivedAt,
        priceStatus: 'LIVE',
      };
    }

    const dbSyncedAt = asset.priceSyncedAt
      ? new Date(asset.priceSyncedAt).toISOString()
      : null;
    const dbSyncedMs = dbSyncedAt ? Date.parse(dbSyncedAt) : 0;
    let status: AssetPriceStatusType = 'UNSYNCED';
    if (new Decimal(asset.referenceUsdPrice.toString()).lte(0)) {
      status = 'UNAVAILABLE';
    } else if (dbSyncedAt) {
      status = now - dbSyncedMs <= 180_000 ? 'LIVE' : 'STALE';
    } else if (asset.priceStatus === 'UNAVAILABLE') {
      status = 'UNAVAILABLE';
    } else {
      status = 'UNSYNCED';
    }

    return {
      referenceUsdPrice: asset.referenceUsdPrice.toString(),
      priceSource: asset.priceSource ?? null,
      priceSyncedAt: dbSyncedAt,
      priceStatus: status,
    };
  }

  async syncTickersNow(providerSlug?: string): Promise<{ providersSynced: number; tickersUpdated: number }> {
    const start = Date.now();
    const [settings, providers] = await Promise.all([
      this.getSettings(),
      prisma.exchangeProvider.findMany({
        where: {
          isEnabled: true,
          isApproved: true,
          ...(providerSlug ? { slug: providerSlug } : {}),
        },
        orderBy: { priority: 'asc' },
      }),
    ]);

    const fallbackOrder = Array.isArray(settings.fallbackOrderJson)
      ? (settings.fallbackOrderJson as string[])
      : ['binance', 'coinbase', 'okx', 'bybit', 'kraken'];
    const orderedProviderPriority = [
      settings.preferredProviderSlug,
      ...fallbackOrder,
      ...providers.map((p) => p.slug),
    ];

    let providersSynced = 0;
    let tickersUpdated = 0;
    // Collect all candidate quotes per baseAsset so priority selection is deterministic (no async race)
    const priceCandidatesByAsset = new Map<
      string,
      Array<{ providerSlug: string; symbol: string; quoteAsset: string; price: string; timestamp: Date }>
    >();

    await Promise.allSettled(
      providers.map(async (provider) => {
        const adapter = exchangeRegistry.get(provider.slug);
        if (!adapter) return;
        const tStart = Date.now();
        try {
          const tickers = adapter.fetchBatchTickers
            ? await adapter.fetchBatchTickers([...PRIORITY_MARKET_SYMBOLS])
            : await Promise.all(PRIORITY_MARKET_SYMBOLS.map((s) => adapter.fetchTicker(s))).then((arr) =>
                arr.filter((x): x is NormalizedMarketTicker => Boolean(x)),
              );

          if (tickers.length === 0) {
            await prisma.exchangeSyncLog.create({
              data: {
                providerId: provider.id,
                syncType: 'TICKERS',
                status: 'FAILED',
                pairsSynced: 0,
                durationMs: Date.now() - tStart,
                endpointCalled: adapter.restBaseUrl,
                errorMessage: 'Zero tickers returned',
              },
            });
            return;
          }

          providersSynced += 1;
          await Promise.all(
            tickers.map(async (rawT) => {
              tickersUpdated += 1;
              const t = this.upsertInMemoryTicker(rawT);

              if (t.quoteAsset === 'USD' || t.quoteAsset === 'USDT') {
                let usdPrice = t.lastPrice;
                if (t.quoteAsset === 'USDT') {
                  const usdtUsdTicker =
                    this.tickerCache.get('coinbase:USDT/USD') ?? this.tickerCache.get('kraken:USDT/USD');
                  const usdtRate = usdtUsdTicker ? new Decimal(usdtUsdTicker.lastPrice) : new Decimal(1);
                  const clampedRate =
                    usdtRate.gte('0.95') && usdtRate.lte('1.05') ? usdtRate : new Decimal(1);
                  usdPrice = new Decimal(t.lastPrice).times(clampedRate).toDecimalPlaces(8).toFixed();
                }
                const list = priceCandidatesByAsset.get(t.baseAsset) ?? [];
                list.push({
                  providerSlug: provider.slug,
                  symbol: t.normalizedSymbol,
                  quoteAsset: t.quoteAsset,
                  price: usdPrice,
                  timestamp: new Date(t.sourceTimestamp),
                });
                priceCandidatesByAsset.set(t.baseAsset, list);
              }

              return prisma.marketDataCache.upsert({
                where: {
                  providerId_normalizedSymbol: {
                    providerId: provider.id,
                    normalizedSymbol: t.normalizedSymbol,
                  },
                },
                update: {
                  rawSymbol: t.rawSymbol,
                  lastPrice: new Decimal(t.lastPrice).toFixed(),
                  bidPrice: t.bidPrice,
                  askPrice: t.askPrice,
                  open24h: t.open24h,
                  high24h: t.high24h,
                  low24h: t.low24h,
                  change24hAbs: t.change24hAbs,
                  change24hPct: t.change24hPct,
                  volume24hBase: t.volume24hBase,
                  volume24hQuote: t.volume24hQuote,
                  sourceTimestamp: new Date(t.sourceTimestamp),
                  receivedAt: new Date(t.receivedAt),
                  freshnessStatus: t.freshnessStatus,
                },
                create: {
                  providerId: provider.id,
                  normalizedSymbol: t.normalizedSymbol,
                  rawSymbol: t.rawSymbol,
                  lastPrice: new Decimal(t.lastPrice).toFixed(),
                  bidPrice: t.bidPrice,
                  askPrice: t.askPrice,
                  open24h: t.open24h,
                  high24h: t.high24h,
                  low24h: t.low24h,
                  change24hAbs: t.change24hAbs,
                  change24hPct: t.change24hPct,
                  volume24hBase: t.volume24hBase,
                  volume24hQuote: t.volume24hQuote,
                  sourceTimestamp: new Date(t.sourceTimestamp),
                  receivedAt: new Date(t.receivedAt),
                  freshnessStatus: t.freshnessStatus,
                },
              });
            })
          );

          await prisma.exchangeProvider.update({
            where: { id: provider.id },
            data: {
              healthStatus: 'ONLINE',
              latencyMs: Date.now() - tStart,
              lastSuccessfulSyncAt: new Date(),
              statusReason: null,
            },
          });

          await prisma.exchangeSyncLog.create({
            data: {
              providerId: provider.id,
              syncType: 'TICKERS',
              status: 'SUCCESS',
              pairsSynced: tickers.length,
              durationMs: Date.now() - tStart,
              endpointCalled: adapter.restBaseUrl,
            },
          });
        } catch (err) {
          const errMessage = err instanceof Error ? err.message : String(err);
          await prisma.exchangeProvider
            .update({
              where: { id: provider.id },
              data: {
                healthStatus: 'OFFLINE',
                statusReason: errMessage.slice(0, 250),
                lastHealthCheckAt: new Date(),
              },
            })
            .catch(() => undefined);

          await prisma.exchangeSyncLog.create({
            data: {
              providerId: provider.id,
              syncType: 'TICKERS',
              status: 'FAILED',
              pairsSynced: 0,
              durationMs: Date.now() - tStart,
              endpointCalled: adapter.restBaseUrl,
              errorMessage: errMessage,
            },
          });
        }
      }),
    );

    // Sync real live reference USD prices deterministically onto StakingAsset records
    const allStakingAssets = await prisma.stakingAsset.findMany({
      select: { id: true, ticker: true, referenceUsdPrice: true, priceStatus: true, priceSyncedAt: true, priceSource: true },
    });

    await Promise.all(
      allStakingAssets.map(async (asset) => {
        const list = priceCandidatesByAsset.get(asset.ticker.toUpperCase()) ?? [];
        if (list.length === 0) {
          // Do not clobber CoinGecko/DexScreener-sourced custom contract prices during CEX-only sweep
          const isExternalContractFeed =
            asset.priceSource === 'CoinGecko API' || asset.priceSource === 'DexScreener API';
          const freshThresholdMs = 15 * 60 * 1000;
          const isFreshExternal =
            isExternalContractFeed &&
            asset.priceSyncedAt &&
            Date.now() - asset.priceSyncedAt.getTime() < freshThresholdMs;

          if (!providerSlug && asset.priceStatus === 'LIVE' && !isFreshExternal) {
            const nextStatus = asset.priceSyncedAt ? 'STALE' : 'UNAVAILABLE';
            await prisma.stakingAsset.update({
              where: { id: asset.id },
              data: { priceStatus: nextStatus },
            });
          }
          return;
        }

        // Rank by provider preference, preferring USDT/USD consistently
        list.sort((a, b) => {
          const idxA = orderedProviderPriority.indexOf(a.providerSlug);
          const idxB = orderedProviderPriority.indexOf(b.providerSlug);
          const rankA = idxA === -1 ? 999 : idxA;
          const rankB = idxB === -1 ? 999 : idxB;
          if (rankA !== rankB) return rankA - rankB;
          return a.quoteAsset === 'USD' ? -1 : 1;
        });

        const winner = list[0]!;
        const existingDec = new Decimal(asset.referenceUsdPrice.toString());
        const nextDec = new Decimal(winner.price);
        const samePrice = existingDec.eq(nextDec);
        const nextSource = `${winner.providerSlug}:${winner.symbol}`;
        const syncAgeMs = asset.priceSyncedAt ? Date.now() - asset.priceSyncedAt.getTime() : Infinity;

        // Avoid redundant DB writes if price, source, and status didn't change and sync timestamp is < 60s old
        if (samePrice && asset.priceStatus === 'LIVE' && asset.priceSource === nextSource && syncAgeMs < 60_000) {
          return;
        }

        await prisma.stakingAsset.update({
          where: { id: asset.id },
          data: {
            referenceUsdPrice: nextDec.toDecimalPlaces(8).toFixed(),
            priceSource: nextSource,
            priceSyncedAt: winner.timestamp,
            priceStatus: 'LIVE',
          },
        });
      })
    );
    this.lastPriceSyncAt = Date.now();

    logger.debug(
      { providersSynced, tickersUpdated, durationMs: Date.now() - start },
      'Market ticker sync cycle finished',
    );
    return { providersSynced, tickersUpdated };
  }

  async syncPairsForProvider(providerSlug: string): Promise<number> {
    const provider = await prisma.exchangeProvider.findUnique({ where: { slug: providerSlug } });
    const adapter = exchangeRegistry.get(providerSlug);
    if (!provider || !adapter) {
      throw new Error(`Unknown exchange provider: ${providerSlug}`);
    }
    const stakingAssets = await prisma.stakingAsset.findMany({ select: { ticker: true } });
    const stakingSet = new Set(stakingAssets.map((a) => a.ticker.toUpperCase()));

    const start = Date.now();
    const pairs = await adapter.fetchTradingPairs();
    let count = 0;

    const CHUNK_SIZE = 25;
    for (let i = 0; i < pairs.length; i += CHUNK_SIZE) {
      const chunk = pairs.slice(i, i + CHUNK_SIZE);
      await Promise.all(
        chunk.map((pair) =>
          prisma.exchangeTradingPair.upsert({
            where: {
              providerId_normalizedSymbol: {
                providerId: provider.id,
                normalizedSymbol: pair.normalizedSymbol,
              },
            },
            update: {
              rawSymbol: pair.rawSymbol,
              pricePrecision: pair.pricePrecision,
              qtyPrecision: pair.qtyPrecision,
              minNotional: pair.minNotional,
              isStakingSupported: stakingSet.has(pair.baseAsset),
              lastSeenAt: new Date(),
            },
            create: {
              providerId: provider.id,
              normalizedSymbol: pair.normalizedSymbol,
              rawSymbol: pair.rawSymbol,
              baseAsset: pair.baseAsset,
              quoteAsset: pair.quoteAsset,
              pricePrecision: pair.pricePrecision,
              qtyPrecision: pair.qtyPrecision,
              minNotional: pair.minNotional,
              isStakingSupported: stakingSet.has(pair.baseAsset),
            },
          })
        )
      );
      count += chunk.length;
    }

    await prisma.exchangeSyncLog.create({
      data: {
        providerId: provider.id,
        syncType: 'PAIRS',
        status: count > 0 ? 'SUCCESS' : 'FAILED',
        pairsSynced: count,
        durationMs: Date.now() - start,
        endpointCalled: adapter.restBaseUrl,
      },
    });
    return count;
  }

  async runHealthChecksNow(providerSlug?: string): Promise<void> {
    const providers = await prisma.exchangeProvider.findMany({
      where: providerSlug ? { slug: providerSlug } : { isApproved: true },
    });

    await Promise.allSettled(
      providers.map(async (p) => {
        const adapter = exchangeRegistry.get(p.slug);
        if (!adapter) return;
        const start = Date.now();
        const ticker = await adapter.fetchTicker('BTC/USDT').catch(() => null);
        const latencyMs = Date.now() - start;
        const ok = Boolean(ticker && Number(ticker.lastPrice) > 0);
        const healthStatus = ok ? 'ONLINE' : 'OFFLINE';
        const wsStatus = marketWebSocketManager.getProviderStatus(p.slug);

        await prisma.exchangeProvider.update({
          where: { id: p.id },
          data: {
            healthStatus,
            latencyMs,
            lastHealthCheckAt: new Date(),
            statusReason: ok ? null : 'Health check failed for BTC/USDT ticker',
          },
        });

        await prisma.exchangeHealthLog.create({
          data: {
            providerId: p.id,
            healthStatus,
            wsStatus,
            restStatusCode: ok ? 200 : 0,
            latencyMs,
            errorRatePct: ok ? '0' : '100',
            details: ok ? `BTC/USDT ${ticker!.lastPrice}` : 'Ticker unreachable',
          },
        });
      }),
    );

    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_EXCHANGE_HEALTH_UPDATED,
      { timestamp: new Date().toISOString() },
    );
  }

  async getMarketsOverview(params: {
    mode?: MarketSourceMode;
    providerSlug?: string;
    search?: string;
    onlyStakingSupported?: boolean;
  }): Promise<{
    mode: MarketSourceMode;
    preferredProviderSlug: string;
    activeProviders: { slug: string; name: string; wsStatus: string; healthStatus: string }[];
    rows: Array<{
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
    }>;
  }> {
    const settings = await this.getSettings();
    const mode = params.mode ?? settings.activeMode;
    const preferredSlug = params.providerSlug || settings.preferredProviderSlug;
    const fallbackOrder = Array.isArray(settings.fallbackOrderJson)
      ? (settings.fallbackOrderJson as string[])
      : ['binance', 'coinbase', 'okx', 'bybit', 'kraken'];

    const [enabledProviders, stakingAssets] = await Promise.all([
      prisma.exchangeProvider.findMany({
        where: { isEnabled: true, isApproved: true },
        orderBy: { priority: 'asc' },
      }),
      prisma.stakingAsset.findMany({
        where: { isActive: true },
        select: { id: true, ticker: true, netApyBps: true },
      }),
    ]);

    const stakingMap = new Map(
      stakingAssets.map((a) => [a.ticker.toUpperCase(), { id: a.id, apr: (a.netApyBps / 100).toFixed(2) }]),
    );
    const enabledMap = new Map(enabledProviders.map((p) => [p.slug, p]));

    const searchUpper = params.search?.trim().toUpperCase() ?? '';
    const candidateSymbols = PRIORITY_MARKET_SYMBOLS.filter((sym) => {
      const base = sym.split('/')[0] ?? '';
      if (params.onlyStakingSupported && !stakingMap.has(base)) return false;
      if (searchUpper && !sym.includes(searchUpper)) return false;
      return true;
    });

    // If memory cache has missing symbols for single/preferred provider, refresh lazily on demand
    const rows = await Promise.all(
      candidateSymbols.map(async (normSym) => {
        const [baseAsset = '', quoteAsset = ''] = normSym.split('/');
        const stakingInfo = stakingMap.get(baseAsset);

        const allCachedForSymbol: NormalizedMarketTicker[] = [];
        for (const p of enabledProviders) {
          const cached = this.tickerCache.get(`${p.slug}:${normSym}`);
          if (cached) {
            allCachedForSymbol.push({
              ...cached,
              freshnessStatus: computeFreshness(
                Date.parse(cached.receivedAt),
                settings.staleThresholdSec,
                marketWebSocketManager.getProviderStatus(p.slug) === 'LIVE',
              ),
            });
          }
        }

        let primaryTicker: NormalizedMarketTicker | null = null;
        let activeSourceSlug: string | null = null;
        let fallbackUsed = false;
        let fallbackReason: string | null = null;
        const now = Date.now();
        const isFreshCached = (t: NormalizedMarketTicker | undefined): t is NormalizedMarketTicker =>
          Boolean(
            t &&
              new Decimal(t.lastPrice).gt(0) &&
              now - Date.parse(t.receivedAt) <= this.cacheExpiryMs &&
              t.freshnessStatus !== 'STALE'
          );

        const cachedBySlug = new Map(allCachedForSymbol.map((t) => [t.providerSlug, t]));

        if (mode === 'SINGLE') {
          let t: NormalizedMarketTicker | null = cachedBySlug.get(preferredSlug) ?? null;
          if (!isFreshCached(t ?? undefined)) {
            const adapter = exchangeRegistry.get(preferredSlug);
            if (adapter && enabledMap.has(preferredSlug)) {
              const live = await adapter.fetchTicker(normSym).catch(() => null);
              if (live) {
                this.upsertInMemoryTicker(live);
                t = live;
              }
            }
          }
          primaryTicker = t;
          activeSourceSlug = t ? t.providerSlug : preferredSlug;
        } else {
          // PREFERRED_FALLBACK or MULTI_COMPARISON picks best fresh available along fallback order
          const orderedSlugs = Array.from(
            new Set([preferredSlug, ...fallbackOrder, ...enabledProviders.map((p) => p.slug)]),
          ).filter((s) => enabledMap.has(s));

          for (const slug of orderedSlugs) {
            const candidate = cachedBySlug.get(slug);
            if (isFreshCached(candidate)) {
              primaryTicker = candidate;
              activeSourceSlug = slug;
              if (slug !== preferredSlug) {
                fallbackUsed = true;
                fallbackReason = `Primary source ${preferredSlug} unavailable or stale for ${normSym}; using ${slug}`;
              }
              break;
            }
          }

          if (!primaryTicker) {
            for (const slug of orderedSlugs) {
              const adapter = exchangeRegistry.get(slug);
              if (!adapter) continue;
              const live = await adapter.fetchTicker(normSym).catch(() => null);
              if (live && new Decimal(live.lastPrice).gt(0)) {
                this.upsertInMemoryTicker(live);
                primaryTicker = live;
                activeSourceSlug = live.providerSlug;
                allCachedForSymbol.push(live);
                if (slug !== preferredSlug) {
                  fallbackUsed = true;
                  fallbackReason = `Primary source ${preferredSlug} unavailable for ${normSym}; using live ${slug}`;
                }
                break;
              }
            }
          }

          // Final fallback to most recent stale cache if all live fetches failed
          if (!primaryTicker) {
            for (const slug of orderedSlugs) {
              const staleCandidate = cachedBySlug.get(slug);
              if (staleCandidate && new Decimal(staleCandidate.lastPrice).gt(0)) {
                primaryTicker = staleCandidate;
                activeSourceSlug = slug;
                fallbackUsed = true;
                fallbackReason = `Live feeds unreachable; serving last known ${slug} quote`;
                break;
              }
            }
          }
        }

        const aggregated =
          settings.aggregateEnabled && allCachedForSymbol.length >= 2
            ? computeAggregatedReferencePrice(
                normSym,
                allCachedForSymbol,
                Number(settings.aggregateOutlierPct),
              )
            : null;

        return {
          normalizedSymbol: normSym,
          baseAsset,
          quoteAsset,
          isStakingSupported: Boolean(stakingInfo),
          stakingAssetId: stakingInfo?.id ?? null,
          stakingAprPct: stakingInfo?.apr ?? null,
          primaryTicker,
          activeSourceSlug,
          fallbackUsed,
          fallbackReason,
          comparisonTickers: allCachedForSymbol.sort((a, b) =>
            new Decimal(a.lastPrice).comparedTo(new Decimal(b.lastPrice))
          ),
          aggregated,
        };
      }),
    );

    return {
      mode,
      preferredProviderSlug: preferredSlug,
      activeProviders: enabledProviders.map((p) => ({
        slug: p.slug,
        name: p.name,
        wsStatus: marketWebSocketManager.getProviderStatus(p.slug),
        healthStatus: p.healthStatus,
      })),
      rows,
    };
  }

  async getMarketDetail(params: {
    normalizedSymbol: string;
    providerSlug?: string;
    mode?: MarketSourceMode;
  }): Promise<{
    normalizedSymbol: string;
    primaryTicker: NormalizedMarketTicker | null;
    activeSourceSlug: string | null;
    comparisonTickers: NormalizedMarketTicker[];
    aggregated: AggregatedPriceSummary | null;
    orderBook: NormalizedOrderBook | null;
    recentTrades: NormalizedTrade[];
    supportedIntervals: SupportedCandleInterval[];
    stakingAsset: { id: string; ticker: string; name: string; aprMax: string } | null;
  }> {
    const overview = await this.getMarketsOverview({
      mode: params.mode ?? 'MULTI_COMPARISON',
      providerSlug: params.providerSlug,
    });
    const norm = params.normalizedSymbol.trim().toUpperCase();
    const row = overview.rows.find((r) => r.normalizedSymbol === norm);

    const targetSlug = params.providerSlug || row?.activeSourceSlug || overview.preferredProviderSlug;
    const adapter = exchangeRegistry.get(targetSlug);

    const obKey = `ob:${targetSlug}:${norm}`;
    const trKey = `tr:${targetSlug}:${norm}`;
    const cachedOb = this.detailAuxCache.get(obKey);
    const cachedTr = this.detailAuxCache.get(trKey);
    const nowTs = Date.now();

    const [orderBook, recentTrades, stakingRow] = await Promise.all([
      cachedOb && cachedOb.expiresAt > nowTs
        ? Promise.resolve(cachedOb.value as NormalizedOrderBook | null)
        : adapter
          ? adapter.fetchOrderBook(norm, 12).then((v) => {
              this.detailAuxCache.set(obKey, { expiresAt: nowTs + 5_000, value: v });
              return v;
            }).catch(() => null)
          : Promise.resolve(null),
      cachedTr && cachedTr.expiresAt > nowTs
        ? Promise.resolve(cachedTr.value as NormalizedTrade[])
        : adapter?.fetchRecentTrades
          ? adapter.fetchRecentTrades(norm, 20).then((v) => {
              this.detailAuxCache.set(trKey, { expiresAt: nowTs + 5_000, value: v });
              return v;
            }).catch(() => [])
          : Promise.resolve([]),
      prisma.stakingAsset.findFirst({
        where: { ticker: norm.split('/')[0] ?? '', isActive: true },
        select: { id: true, ticker: true, name: true, netApyBps: true },
      }),
    ]);

    return {
      normalizedSymbol: norm,
      primaryTicker: row?.primaryTicker ?? (adapter ? await adapter.fetchTicker(norm).catch(() => null) : null),
      activeSourceSlug: targetSlug,
      comparisonTickers: row?.comparisonTickers ?? [],
      aggregated: row?.aggregated ?? null,
      orderBook,
      recentTrades,
      supportedIntervals: adapter?.capabilities.supportedIntervals ?? ['1h', '1d'],
      stakingAsset: stakingRow
        ? {
            id: stakingRow.id,
            ticker: stakingRow.ticker,
            name: stakingRow.name,
            aprMax: (stakingRow.netApyBps / 100).toFixed(2),
          }
        : null,
    };
  }

  async getCandles(params: {
    normalizedSymbol: string;
    interval: SupportedCandleInterval;
    limit?: number;
    providerSlug?: string;
  }): Promise<CandlesResponsePayload> {
    const settings = await this.getSettings();
    const slug = params.providerSlug || settings.preferredProviderSlug;
    const adapter = exchangeRegistry.get(slug);
    const limit = Math.min(200, Math.max(10, params.limit ?? 80));

    const enabledProviders = await prisma.exchangeProvider.findMany({
      where: { isEnabled: true, isApproved: true },
      include: { capability: true },
      orderBy: { priority: 'asc' },
    });
    const fallbackAvailableProviders = enabledProviders
      .filter((p) => {
        if (p.slug === slug) return false;
        const a = exchangeRegistry.get(p.slug);
        return Boolean(
          a?.capabilities.supportsCandles &&
            a.capabilities.supportedIntervals.includes(params.interval)
        );
      })
      .map((p) => ({ slug: p.slug, name: p.name }));

    if (!adapter || !adapter.capabilities.supportsCandles) {
      return {
        requestedProviderSlug: slug,
        providerSlug: slug,
        supported: false,
        reason: `${adapter?.name ?? slug} does not provide public spot OHLCV candlestick endpoints.`,
        fallbackAvailableProviders,
        candles: [],
      };
    }
    if (!adapter.capabilities.supportedIntervals.includes(params.interval)) {
      return {
        requestedProviderSlug: slug,
        providerSlug: slug,
        supported: false,
        reason: `${adapter.name} does not support the ${params.interval} timeframe.`,
        fallbackAvailableProviders,
        candles: [],
      };
    }

    const candles = await adapter
      .fetchCandles(params.normalizedSymbol, params.interval, limit)
      .catch(() => []);
    const providerRow = await prisma.exchangeProvider.findUnique({ where: { slug }, select: { id: true } });

    if (providerRow && candles.length > 0) {
      await Promise.allSettled(
        candles.slice(-24).map((c) =>
          prisma.marketDataHistory.upsert({
            where: {
              providerId_normalizedSymbol_timeframe_openTime: {
                providerId: providerRow.id,
                normalizedSymbol: c.normalizedSymbol,
                timeframe: c.timeframe,
                openTime: new Date(c.openTime),
              },
            },
            update: {
              openPrice: c.open,
              highPrice: c.high,
              lowPrice: c.low,
              closePrice: c.close,
              volumeBase: c.volumeBase,
              volumeQuote: c.volumeQuote,
            },
            create: {
              providerId: providerRow.id,
              normalizedSymbol: c.normalizedSymbol,
              timeframe: c.timeframe,
              openTime: new Date(c.openTime),
              openPrice: c.open,
              highPrice: c.high,
              lowPrice: c.low,
              closePrice: c.close,
              volumeBase: c.volumeBase,
              volumeQuote: c.volumeQuote,
            },
          }),
        ),
      );
    }

    return {
      requestedProviderSlug: slug,
      providerSlug: slug,
      supported: true,
      fallbackAvailableProviders,
      candles,
    };
  }

  async cleanupExpiredHistory(): Promise<number> {
    const settings = await this.getSettings();
    const cutoff = new Date(Date.now() - settings.retentionDays * 24 * 60 * 60 * 1000);
    const [hist, sync, health] = await Promise.all([
      prisma.marketDataHistory.deleteMany({ where: { createdAt: { lt: cutoff } } }),
      prisma.exchangeSyncLog.deleteMany({ where: { createdAt: { lt: cutoff } } }),
      prisma.exchangeHealthLog.deleteMany({ where: { checkedAt: { lt: cutoff } } }),
    ]);
    return hist.count + sync.count + health.count;
  }
}

export const exchangeManager = new ExchangeManagerService();
