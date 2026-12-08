import type { CatalogCandidateSpec, IMarketDataAdapter } from './market-data.types';
import {
  BinanceAdapter,
  BitgetAdapter,
  BybitAdapter,
  CoinbaseAdapter,
  GateioAdapter,
  KrakenAdapter,
  KucoinAdapter,
  OkxAdapter,
} from './adapters/tier1-adapters';
import {
  BingxAdapter,
  BitfinexAdapter,
  BitstampAdapter,
  GeminiAdapter,
  HitbtcAdapter,
  HtxAdapter,
  LbankAdapter,
  MexcAdapter,
  PhemexAdapter,
  PoloniexAdapter,
  UpbitAdapter,
  WhitebitAdapter,
  WooxAdapter,
} from './adapters/tier2-adapters';

/**
 * Additional documented public exchange candidates that are probed during Discovery
 * even when regional/CDN edge restrictions currently limit connectivity.
 */
export const EXTRA_DISCOVERY_CANDIDATES: CatalogCandidateSpec[] = [
  {
    slug: 'cryptocom',
    name: 'Crypto.com Exchange',
    docsUrl: 'https://exchange-docs.crypto.com/exchange/v1/rest-ws/index.html#public-get-tickers',
    restBaseUrl: 'https://api.crypto.com',
    wsBaseUrl: 'wss://stream.crypto.com/exchange/v1/market',
    adapterKey: 'cryptocom',
    rateLimitRpm: 600,
    wsMaxSubscriptions: 50,
    regionRestrictions: 'Subject to regional/CDN WAF rules in certain server regions',
    testSymbol: 'BTC_USDT',
    probeTickerPath: '/exchange/v1/public/get-tickers?instrument_name=BTC_USDT',
    probeWsSubscribe: JSON.stringify({ id: 1, method: 'subscribe', params: { channels: ['ticker.BTC_USDT'] } }),
  },
  {
    slug: 'ascendex',
    name: 'AscendEX',
    docsUrl: 'https://ascendex.github.io/ascendex-pro-api/#market-data',
    restBaseUrl: 'https://ascendex.com',
    wsBaseUrl: 'wss://ascendex.com/1/api/pro/v1/stream',
    adapterKey: 'ascendex',
    rateLimitRpm: 300,
    wsMaxSubscriptions: 50,
    regionRestrictions: 'Subject to CloudFront geographic edge restrictions in certain jurisdictions',
    testSymbol: 'BTC/USDT',
    probeTickerPath: '/api/pro/v1/spot/ticker?symbol=BTC/USDT',
    probeWsSubscribe: JSON.stringify({ op: 'sub', ch: 'bbo:BTC/USDT' }),
  },
  {
    slug: 'coinex',
    name: 'CoinEx',
    docsUrl: 'https://docs.coinex.com/api/v2/spot/market/http/list-market-ticker',
    restBaseUrl: 'https://api.coinex.com',
    wsBaseUrl: 'wss://socket.coinex.com/v2/spot',
    adapterKey: 'coinex',
    rateLimitRpm: 400,
    wsMaxSubscriptions: 50,
    regionRestrictions: 'REST edge may return HTTP 503 challenge to automated servers',
    testSymbol: 'BTCUSDT',
    probeTickerPath: '/v2/spot/ticker?market=BTCUSDT',
    probeWsSubscribe: JSON.stringify({ method: 'state.subscribe', params: { market_list: ['BTCUSDT'] }, id: 1 }),
  },
  {
    slug: 'bitmart',
    name: 'BitMart',
    docsUrl: 'https://developer-pro.bitmart.com/en/spot/#get-ticker-of-a-trading-pair-v3',
    restBaseUrl: 'https://api-cloud.bitmart.com',
    wsBaseUrl: 'wss://ws-manager-compress.bitmart.com/api?protocol=1.1',
    adapterKey: 'bitmart',
    rateLimitRpm: 300,
    wsMaxSubscriptions: 50,
    regionRestrictions: null,
    testSymbol: 'BTC_USDT',
    probeTickerPath: '/spot/quotation/v3/ticker?symbol=BTC_USDT',
    probeWsSubscribe: JSON.stringify({ op: 'subscribe', args: ['spot/ticker:BTC_USDT'] }),
  },
];

class ExchangeRegistry {
  private adapters = new Map<string, IMarketDataAdapter>();

  constructor() {
    const builtIn: IMarketDataAdapter[] = [
      new BinanceAdapter(),
      new CoinbaseAdapter(),
      new KrakenAdapter(),
      new OkxAdapter(),
      new BybitAdapter(),
      new KucoinAdapter(),
      new GateioAdapter(),
      new BitgetAdapter(),
      new HtxAdapter(),
      new BitfinexAdapter(),
      new GeminiAdapter(),
      new WhitebitAdapter(),
      new BitstampAdapter(),
      new BingxAdapter(),
      new PoloniexAdapter(),
      new UpbitAdapter(),
      new LbankAdapter(),
      new HitbtcAdapter(),
      new MexcAdapter(),
      new PhemexAdapter(),
      new WooxAdapter(),
    ];

    for (const adapter of builtIn) {
      this.register(adapter);
    }
  }

  register(adapter: IMarketDataAdapter): void {
    this.adapters.set(adapter.slug, adapter);
  }

  get(slug: string): IMarketDataAdapter | undefined {
    return this.adapters.get(slug);
  }

  listAll(): IMarketDataAdapter[] {
    return Array.from(this.adapters.values()).sort((a, b) => a.defaultPriority - b.defaultPriority);
  }

  listSlugs(): string[] {
    return this.listAll().map((a) => a.slug);
  }
}

export const exchangeRegistry = new ExchangeRegistry();
