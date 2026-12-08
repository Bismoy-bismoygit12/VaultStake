import { describe, expect, it, vi, beforeEach } from 'vitest';

const mockPrisma = vi.hoisted(() => ({
  exchangeProviderSettings: {
    upsert: vi.fn(async () => ({
      id: 'default',
      activeMode: 'PREFERRED_FALLBACK',
      preferredProviderSlug: 'binance',
      fallbackOrderJson: ['binance', 'coinbase', 'okx'],
      aggregateEnabled: true,
      aggregateOutlierPct: '5',
      staleThresholdSec: 45,
    })),
  },
  exchangeProvider: {
    findMany: vi.fn(async () => [
      { id: 'p-1', slug: 'binance', name: 'Binance', isEnabled: true, isApproved: true, priority: 10 },
      { id: 'p-2', slug: 'phemex', name: 'Phemex', isEnabled: true, isApproved: true, priority: 95 },
    ]),
  },
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { exchangeManager } from '../src/modules/market-data/exchange-manager';

describe('Market Data Audit Fixes — Price Sync, WS Merge & Candle Capability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('distinguishes UNSYNCED, UNAVAILABLE, STALE, and LIVE asset prices cleanly', () => {
    const unsynced = exchangeManager.resolveAssetPriceMeta({
      ticker: 'DOT',
      referenceUsdPrice: '7.40',
      priceSource: null,
      priceSyncedAt: null,
      priceStatus: 'UNSYNCED',
    });
    expect(unsynced.priceStatus).toBe('UNSYNCED');

    const unavailable = exchangeManager.resolveAssetPriceMeta({
      ticker: 'XYZ',
      referenceUsdPrice: '0',
      priceSource: null,
      priceSyncedAt: null,
      priceStatus: 'UNSYNCED',
    });
    expect(unavailable.priceStatus).toBe('UNAVAILABLE');

    const stale = exchangeManager.resolveAssetPriceMeta({
      ticker: 'ATOM',
      referenceUsdPrice: '1.062',
      priceSource: 'binance:ATOM/USDT',
      priceSyncedAt: new Date(Date.now() - 600_000),
      priceStatus: 'LIVE',
    });
    expect(stale.priceStatus).toBe('STALE');
    expect(stale.priceSource).toBe('binance:ATOM/USDT');

    const freshDb = exchangeManager.resolveAssetPriceMeta({
      ticker: 'ETH',
      referenceUsdPrice: '1459.38',
      priceSource: 'binance:ETH/USDT',
      priceSyncedAt: new Date(Date.now() - 10_000),
      priceStatus: 'LIVE',
    });
    expect(freshDb.priceStatus).toBe('LIVE');
    expect(freshDb.referenceUsdPrice).toBe('1459.38');
  });

  it('returns supported=false with fallback options when Phemex candles are requested', async () => {
    const res = await exchangeManager.getCandles({
      normalizedSymbol: 'BTC/USDT',
      interval: '1h',
      limit: 50,
      providerSlug: 'phemex',
    });
    expect(res.requestedProviderSlug).toBe('phemex');
    expect(res.providerSlug).toBe('phemex');
    expect(res.supported).toBe(false);
    expect(res.candles).toEqual([]);
    expect(res.reason).toContain('Phemex');
    expect(res.fallbackAvailableProviders?.some((p) => p.slug === 'binance')).toBe(true);
  });
});
