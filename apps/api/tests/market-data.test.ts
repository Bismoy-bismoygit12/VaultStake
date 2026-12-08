import { describe, expect, it } from 'vitest';
import { computeAggregatedReferencePrice } from '../src/modules/market-data/market-aggregator';
import { normalizeCandle, normalizeTicker } from '../src/modules/market-data/market-normalizer';
import { RateLimitManager } from '../src/modules/market-data/rate-limit-manager';
import { exchangeRegistry } from '../src/modules/market-data/exchange-registry';
import { formatRawSymbol, normalizeRawSymbol } from '../src/modules/market-data/symbol-mapper';

describe('Multi-Exchange Market Data Architecture', () => {
  it('normalizes and formats exchange symbol conventions while preserving upstream formats', () => {
    expect(formatRawSymbol('BTC/USDT', 'CONCAT_UPPER')).toBe('BTCUSDT');
    expect(formatRawSymbol('BTC/USDT', 'DASH_UPPER')).toBe('BTC-USDT');
    expect(formatRawSymbol('BTC/USDT', 'UNDERSCORE_UPPER')).toBe('BTC_USDT');
    expect(formatRawSymbol('BTC/USDT', 'UPBIT_REVERSED')).toBe('USDT-BTC');
    expect(formatRawSymbol('BTC/USDT', 'PHEMEX_S')).toBe('sBTCUSDT');
    expect(formatRawSymbol('BTC/USDT', 'WOOX_SPOT')).toBe('SPOT_BTC_USDT');
    expect(formatRawSymbol('BTC/USDT', 'BITFINEX_T')).toBe('tBTCUST');

    expect(normalizeRawSymbol('XXBTZUSD')).toBe('BTC/USD');
    expect(normalizeRawSymbol('USDT-BTC', 'UPBIT_REVERSED')).toBe('BTC/USDT');
    expect(normalizeRawSymbol('SPOT_ETH_USDT', 'WOOX_SPOT')).toBe('ETH/USDT');
    expect(normalizeRawSymbol('tBTCUST', 'BITFINEX_T')).toBe('BTC/USDT');
  });

  it('normalizes raw ticker strings with decimal precision and computes derived 24h deltas', () => {
    const ticker = normalizeTicker({
      providerSlug: 'binance',
      providerName: 'Binance',
      normalizedSymbol: 'ETH/USDT',
      rawSymbol: 'ETHUSDT',
      lastPrice: '3250.50000000',
      open24h: '3100.00',
      high24h: '3300.00',
      low24h: '3050.00',
      volume24hBase: '12500.5',
      volume24hQuote: '40500000',
    });

    expect(ticker).not.toBeNull();
    expect(ticker!.lastPrice).toBe('3250.5');
    expect(ticker!.change24hAbs).toBe('150.5');
    expect(Number(ticker!.change24hPct)).toBeCloseTo(4.8548, 3);
  });

  it('rejects malformed negative prices and inverted candle anomalies gracefully', () => {
    expect(
      normalizeTicker({
        providerSlug: 'bad',
        providerName: 'BadExchange',
        normalizedSymbol: 'BTC/USDT',
        rawSymbol: 'BTCUSDT',
        lastPrice: '-10',
      }),
    ).toBeNull();

    expect(
      normalizeCandle({
        providerSlug: 'bad',
        normalizedSymbol: 'BTC/USDT',
        timeframe: '1h',
        openTimeMs: Date.now(),
        open: '0',
        high: '100',
        low: '90',
        close: '95',
        volumeBase: '10',
      }),
    ).toBeNull();
  });

  it('filters outliers and computes transparent multi-exchange reference pricing', () => {
    const mk = (slug: string, price: string, volQuote: string) =>
      normalizeTicker({
        providerSlug: slug,
        providerName: slug.toUpperCase(),
        normalizedSymbol: 'BTC/USDT',
        rawSymbol: 'BTCUSDT',
        lastPrice: price,
        volume24hQuote: volQuote,
        freshnessStatus: 'LIVE',
      })!;

    const agg = computeAggregatedReferencePrice(
      'BTC/USDT',
      [
        mk('binance', '43400', '2000000000'),
        mk('okx', '43410', '900000000'),
        mk('bybit', '43395', '850000000'),
        mk('bad_outlier', '75000', '100000'),
      ],
      5,
    );

    expect(agg).not.toBeNull();
    expect(agg!.includedProviders).toHaveLength(3);
    expect(agg!.excludedOutliers).toHaveLength(1);
    expect(agg!.excludedOutliers[0]?.providerSlug).toBe('bad_outlier');
    expect(Number(agg!.referencePrice)).toBeGreaterThan(43390);
    expect(Number(agg!.referencePrice)).toBeLessThan(43415);
  });

  it('opens circuit breaker on repeated upstream failures and respects rate budgets', () => {
    const rl = new RateLimitManager();
    for (let i = 0; i < 5; i += 1) {
      rl.recordFailure('test_ex', 503, 'Service unavailable');
    }
    const status = rl.getStatus('test_ex');
    expect(status.circuitState).toBe('OPEN');
    expect(rl.canExecute('test_ex', 60).allowed).toBe(false);

    rl.recordSuccess('test_ex');
    expect(rl.getStatus('test_ex').circuitState).toBe('CLOSED');
    expect(rl.canExecute('test_ex', 60).allowed).toBe(true);
  });

  it('registers all 21 official exchange adapters cleanly in the central registry', () => {
    const slugs = exchangeRegistry.listSlugs();
    expect(slugs).toEqual(
      expect.arrayContaining([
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
        'gemini',
        'whitebit',
        'bitstamp',
        'bingx',
        'poloniex',
        'upbit',
        'lbank',
        'hitbtc',
        'mexc',
        'phemex',
        'woox',
      ]),
    );
  });
});

// Live Integration Suite against actual public exchange REST & WebSocket APIs
const describeLive = process.env.LIVE_EXCHANGE_TESTS === 'true' ? describe : describe.skip;

describeLive('Live Real-World Exchange Adapter Integration Tests', () => {
  it('fetches live BTC/USDT or BTC/USD tickers, candles, and orderbooks from major Tier-1 exchanges', async () => {
    const targets: Array<{ slug: string; pair: string }> = [
      { slug: 'binance', pair: 'BTC/USDT' },
      { slug: 'coinbase', pair: 'BTC/USD' },
      { slug: 'kraken', pair: 'BTC/USD' },
      { slug: 'okx', pair: 'BTC/USDT' },
      { slug: 'bybit', pair: 'BTC/USDT' },
      { slug: 'gateio', pair: 'BTC/USDT' },
      { slug: 'bitget', pair: 'BTC/USDT' },
    ];

    const settled = await Promise.allSettled(
      targets.map(async ({ slug, pair }) => {
        const adapter = exchangeRegistry.get(slug)!;
        const [ticker, candles, book] = await Promise.all([
          adapter.fetchTicker(pair),
          adapter.fetchCandles(pair, '1h', 5),
          adapter.fetchOrderBook(pair, 5),
        ]);
        expect(ticker, `${slug} ticker missing`).not.toBeNull();
        expect(Number(ticker!.lastPrice)).toBeGreaterThan(1000);
        expect(candles.length, `${slug} candles missing`).toBeGreaterThan(0);
        expect(book, `${slug} book missing`).not.toBeNull();
        return { slug, price: ticker!.lastPrice, candles: candles.length };
      }),
    );

    const passed = settled.filter((s) => s.status === 'fulfilled');
    expect(passed.length).toBeGreaterThanOrEqual(5);
  }, 25_000);
});
