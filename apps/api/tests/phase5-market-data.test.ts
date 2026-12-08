import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockPrisma = vi.hoisted(() => ({
  exchangeProviderSettings: {
    upsert: vi.fn(),
  },
  exchangeProvider: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
  },
  stakingAsset: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
  },
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));
vi.mock('../src/sockets', () => ({
  emitMarketFeedStatus: vi.fn(),
  emitMarketTickerUpdate: vi.fn(),
  emitToAdminRoles: vi.fn(),
  emitToUser: vi.fn(),
}));

import { BybitAdapter, KucoinAdapter, KrakenAdapter } from '../src/modules/market-data/adapters/tier1-adapters';
import { BitfinexAdapter, GeminiAdapter } from '../src/modules/market-data/adapters/tier2-adapters';
import { exchangeManager } from '../src/modules/market-data/exchange-manager';
import { RateLimitManager } from '../src/modules/market-data/rate-limit-manager';

describe('Phase 5 Real-Time Crypto Market Data Fixes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('RateLimitManager admits only a single HALF_OPEN probe concurrently and honors Retry-After', () => {
    const rl = new RateLimitManager();
    for (let i = 0; i < 5; i += 1) {
      rl.recordFailure('ex', 503, 'Down');
    }
    expect(rl.getStatus('ex').circuitState).toBe('OPEN');

    // Fast-forward openedUntilMs past now
    (rl as any).states.get('ex').openedUntilMs = Date.now() - 1;
    expect(rl.canExecute('ex', 60).allowed).toBe(true);
    // Second concurrent caller while HALF_OPEN probe is in-flight is blocked
    expect(rl.canExecute('ex', 60).allowed).toBe(false);

    rl.recordSuccess('ex');
    expect(rl.getStatus('ex').circuitState).toBe('CLOSED');

    rl.recordFailure('ex', 429, 'Too many requests', 10_000);
    expect(rl.canExecute('ex', 60).allowed).toBe(false);
  });

  it('Kucoin WS reads lowercase `time` accurately and Bybit WS batches all 12 symbols', async () => {
    const kucoin = new KucoinAdapter();
    const ts = 1796619000123;
    const parsed = kucoin.parseWsMessage(
      JSON.stringify({
        topic: '/market/ticker:BTC-USDT',
        data: { price: '95000.5', bestBid: '95000', bestAsk: '95001', time: ts },
      })
    );
    expect(parsed?.tickers?.[0]?.sourceTimestamp).toBe(new Date(ts).toISOString());

    const bybit = new BybitAdapter();
    const syms = Array.from({ length: 12 }, (_, i) => `COIN${i}/USDT`);
    const wsCfg = await bybit.buildWsConnectionConfig(syms);
    expect(wsCfg?.subscribeMessages).toHaveLength(2);
    expect(JSON.parse(wsCfg!.subscribeMessages[0]!).args).toHaveLength(10);
    expect(JSON.parse(wsCfg!.subscribeMessages[1]!).args).toHaveLength(2);
  });

  it('Gemini WS 1m candle updates do not overwrite 24h REST stats and preserve cached 24h high/low', () => {
    const gemini = new GeminiAdapter();
    const wsRes = gemini.parseWsMessage(
      JSON.stringify({
        type: 'candles_1m_updates',
        symbol: 'BTCUSD',
        changes: [[1796619000000, '94990', '95010', '94980', '95005', '1.25']],
      })
    );
    expect(wsRes?.tickers?.[0]?.normalizedSymbol).toBe('BTC/USD');
    expect(wsRes?.tickers?.[0]?.lastPrice).toBe('95005');
    expect(wsRes?.tickers?.[0]?.high24h).toBeNull();
    expect(wsRes?.tickers?.[0]?.volume24hBase).toBeNull();

    // Verify Bitfinex clears chanId mapping across reconnects and Kraken preserves USDT in toRawSymbol
    const kraken = new KrakenAdapter();
    expect(kraken.toRawSymbol('BTC/USDT')).toBe('XBTUSDT');
    const bfx = new BitfinexAdapter();
    (bfx as any).chanIdToSymbol.set(999, 'tBTCUSD');
    void bfx.buildWsConnectionConfig(['BTC/USDT']);
    expect((bfx as any).chanIdToSymbol.size).toBe(0);
  });

  it('ExchangeManager preserves 24h stats on partial WS ticks and skips stale primary cache in PREFERRED_FALLBACK', async () => {
    const staleTs = new Date(Date.now() - 120_000).toISOString();
    const freshTs = new Date().toISOString();

    (exchangeManager as any).tickerCache.clear();
    (exchangeManager as any).upsertInMemoryTicker({
      providerSlug: 'binance',
      providerName: 'Binance',
      normalizedSymbol: 'BTC/USDT',
      rawSymbol: 'BTCUSDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      lastPrice: '94000',
      bidPrice: '93999',
      askPrice: '94001',
      open24h: '92000',
      high24h: '95500',
      low24h: '91500',
      change24hAbs: '2000',
      change24hPct: '2.17',
      volume24hBase: '1234',
      volume24hQuote: '115000000',
      sourceTimestamp: staleTs,
      receivedAt: staleTs,
      freshnessStatus: 'LIVE', // Even if flagged LIVE at write time, age > cacheExpiryMs -> STALE
      latencyMs: 50,
    });

    // Partial WS update on okx merges with previous okx 24h stats
    (exchangeManager as any).upsertInMemoryTicker({
      providerSlug: 'okx',
      providerName: 'OKX',
      normalizedSymbol: 'BTC/USDT',
      rawSymbol: 'BTC-USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      lastPrice: '95000',
      bidPrice: null,
      askPrice: null,
      open24h: '93000',
      high24h: '96000',
      low24h: '92000',
      change24hAbs: '2000',
      change24hPct: '2.15',
      volume24hBase: '500',
      volume24hQuote: '47500000',
      sourceTimestamp: freshTs,
      receivedAt: freshTs,
      freshnessStatus: 'LIVE',
      latencyMs: 40,
    });
    (exchangeManager as any).upsertInMemoryTicker({
      providerSlug: 'okx',
      providerName: 'OKX',
      normalizedSymbol: 'BTC/USDT',
      rawSymbol: 'BTC-USDT',
      baseAsset: 'BTC',
      quoteAsset: 'USDT',
      lastPrice: '95123',
      bidPrice: '95120',
      askPrice: '95125',
      open24h: null,
      high24h: null,
      low24h: null,
      change24hAbs: null,
      change24hPct: null,
      volume24hBase: null,
      volume24hQuote: null,
      sourceTimestamp: freshTs,
      receivedAt: freshTs,
      freshnessStatus: 'LIVE',
      latencyMs: 35,
    });

    mockPrisma.exchangeProviderSettings.upsert.mockResolvedValue({
      activeMode: 'PREFERRED_FALLBACK',
      preferredProviderSlug: 'binance',
      fallbackOrderJson: ['binance', 'okx'],
      aggregateEnabled: false,
      aggregateOutlierPct: '5',
      staleThresholdSec: 45,
    });
    mockPrisma.exchangeProvider.findMany.mockResolvedValue([
      { slug: 'binance', name: 'Binance', healthStatus: 'ONLINE' },
      { slug: 'okx', name: 'OKX', healthStatus: 'ONLINE' },
    ]);
    mockPrisma.stakingAsset.findMany.mockResolvedValue([]);

    const overview = await exchangeManager.getMarketsOverview({ search: 'BTC/USDT' });
    const btcRow = overview.rows.find((r) => r.normalizedSymbol === 'BTC/USDT');
    expect(btcRow).toBeDefined();
    // Stale binance cache skipped; fresh okx chosen with fallbackUsed=true and preserved 24h high
    expect(btcRow!.activeSourceSlug).toBe('okx');
    expect(btcRow!.fallbackUsed).toBe(true);
    expect(btcRow!.primaryTicker?.lastPrice).toBe('95123');
    expect(btcRow!.primaryTicker?.high24h).toBe('96000');
  });
});
