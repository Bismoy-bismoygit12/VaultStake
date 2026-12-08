import { describe, expect, it } from 'vitest';
import { mergeNormalizedTickers, type NormalizedMarketTicker } from './market-data';

describe('mergeNormalizedTickers', () => {
  const baseRest: NormalizedMarketTicker = {
    providerSlug: 'kucoin',
    providerName: 'KuCoin',
    normalizedSymbol: 'BTC/USDT',
    rawSymbol: 'BTC-USDT',
    baseAsset: 'BTC',
    quoteAsset: 'USDT',
    lastPrice: '46598.2',
    bidPrice: '46598.0',
    askPrice: '46598.4',
    open24h: '46607.5',
    high24h: '48774.6',
    low24h: '45555.1',
    change24hAbs: '-9.3',
    change24hPct: '-0.02',
    volume24hBase: '8100.5',
    volume24hQuote: '376464033.58',
    sourceTimestamp: '2026-12-07T13:27:15.000Z',
    receivedAt: '2026-12-07T13:27:16.000Z',
    freshnessStatus: 'LIVE',
    latencyMs: 240,
  };

  it('preserves valid 24h REST statistics when partial WS frame sends nulls', () => {
    const partialWs: NormalizedMarketTicker = {
      ...baseRest,
      lastPrice: '46610.5',
      bidPrice: '46610.0',
      askPrice: '46610.9',
      open24h: null,
      high24h: null,
      low24h: null,
      change24hAbs: null,
      change24hPct: null,
      volume24hBase: null,
      volume24hQuote: null,
      sourceTimestamp: '2026-12-07T13:27:20.000Z',
      receivedAt: '2026-12-07T13:27:20.200Z',
      latencyMs: null,
    };

    const merged = mergeNormalizedTickers(baseRest, partialWs);
    expect(merged.lastPrice).toBe('46610.5');
    expect(merged.high24h).toBe('48774.6');
    expect(merged.low24h).toBe('45555.1');
    expect(merged.change24hPct).toBe('-0.02');
    expect(merged.volume24hQuote).toBe('376464033.58');
    expect(merged.latencyMs).toBe(240);
  });

  it('ignores out-of-order ticks older than cached sourceTimestamp', () => {
    const olderWs: NormalizedMarketTicker = {
      ...baseRest,
      lastPrice: '45000.0',
      sourceTimestamp: '2026-12-07T13:27:10.000Z',
      receivedAt: '2026-12-07T13:27:21.000Z',
    };

    const merged = mergeNormalizedTickers(baseRest, olderWs);
    expect(merged.lastPrice).toBe('46598.2');
    expect(merged.sourceTimestamp).toBe('2026-12-07T13:27:15.000Z');
  });
});
