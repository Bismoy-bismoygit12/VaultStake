/**
 * Normalizes trading symbols across heterogeneous exchange formats while preserving raw symbols.
 * Canonical format: `BASE/QUOTE`, e.g. `BTC/USDT`, `ETH/USDT`, `SOL/USD`.
 */

const KNOWN_QUOTES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'DAI', 'ZUSD', 'ZEUR', 'ZGBP', 'USD', 'BTC', 'ETH', 'EUR', 'GBP', 'KRW'];

const ASSET_ALIASES_TO_CANONICAL: Record<string, string> = {
  XBT: 'BTC',
  XXBT: 'BTC',
  ZUSD: 'USD',
  XDG: 'DOGE',
  XXDG: 'DOGE',
  XETH: 'ETH',
  ZUSDT: 'USDT',
  UST: 'USDT',
};

export function canonicalAsset(asset: string): string {
  const upper = asset.trim().toUpperCase();
  return ASSET_ALIASES_TO_CANONICAL[upper] ?? upper;
}

export function parseNormalizedSymbol(normalized: string): { base: string; quote: string } | null {
  const clean = normalized.trim().toUpperCase();
  if (clean.includes('/')) {
    const [base, quote] = clean.split('/');
    if (base && quote) {
      return { base: canonicalAsset(base), quote: canonicalAsset(quote) };
    }
  }
  if (clean.includes('-')) {
    const [base, quote] = clean.split('-');
    if (base && quote) {
      return { base: canonicalAsset(base), quote: canonicalAsset(quote) };
    }
  }
  if (clean.includes('_')) {
    const [base, quote] = clean.split('_');
    if (base && quote) {
      return { base: canonicalAsset(base), quote: canonicalAsset(quote) };
    }
  }
  for (const quote of KNOWN_QUOTES) {
    if (clean.endsWith(quote) && clean.length > quote.length) {
      const base = clean.slice(0, clean.length - quote.length);
      return { base: canonicalAsset(base), quote: canonicalAsset(quote) };
    }
  }
  return null;
}

export type SymbolConvention =
  | 'CONCAT_UPPER' // BTCUSDT (Binance, Bybit, Bitget, MEXC, CoinEx, HitBTC)
  | 'DASH_UPPER' // BTC-USDT (Coinbase, OKX, KuCoin, BingX)
  | 'UNDERSCORE_UPPER' // BTC_USDT (Gate.io, Crypto.com, WhiteBIT, Poloniex, BitMart)
  | 'UNDERSCORE_LOWER' // btc_usdt (LBank)
  | 'CONCAT_LOWER' // btcusdt (HTX, Bitstamp, Gemini)
  | 'SLASH_UPPER' // BTC/USDT (Kraken WS v2, AscendEX)
  | 'BITFINEX_T' // tBTCUST / tBTCUSD
  | 'PHEMEX_S' // sBTCUSDT
  | 'UPBIT_REVERSED' // USDT-BTC
  | 'WOOX_SPOT'; // SPOT_BTC_USDT

export function formatRawSymbol(normalizedSymbol: string, convention: SymbolConvention): string {
  const parsed = parseNormalizedSymbol(normalizedSymbol);
  if (!parsed) return normalizedSymbol;
  const { base, quote } = parsed;

  switch (convention) {
    case 'CONCAT_UPPER':
      return `${base}${quote}`;
    case 'CONCAT_LOWER':
      return `${base}${quote}`.toLowerCase();
    case 'DASH_UPPER':
      return `${base}-${quote}`;
    case 'UNDERSCORE_UPPER':
      return `${base}_${quote}`;
    case 'UNDERSCORE_LOWER':
      return `${base}_${quote}`.toLowerCase();
    case 'SLASH_UPPER':
      return `${base}/${quote}`;
    case 'BITFINEX_T': {
      const b = base.length > 3 ? `${base}:` : base;
      const q = quote === 'USDT' ? 'UST' : quote;
      return `t${b}${q}`;
    }
    case 'PHEMEX_S':
      return `s${base}${quote}`;
    case 'UPBIT_REVERSED':
      return `${quote}-${base}`;
    case 'WOOX_SPOT':
      return `SPOT_${base}_${quote}`;
  }
}

export function normalizeRawSymbol(rawSymbol: string, convention?: SymbolConvention): string | null {
  const raw = rawSymbol.trim();
  if (!raw) return null;

  if (convention === 'UPBIT_REVERSED' && raw.includes('-')) {
    const [quote, base] = raw.toUpperCase().split('-');
    if (base && quote) return `${canonicalAsset(base)}/${canonicalAsset(quote)}`;
  }
  if (convention === 'WOOX_SPOT' && raw.startsWith('SPOT_')) {
    return normalizeRawSymbol(raw.slice(5));
  }
  if (convention === 'PHEMEX_S' && raw.startsWith('s')) {
    return normalizeRawSymbol(raw.slice(1));
  }
  if (convention === 'BITFINEX_T' && raw.startsWith('t')) {
    const body = raw.slice(1);
    if (body.includes(':')) {
      const [b, q] = body.split(':');
      if (b && q) return `${canonicalAsset(b)}/${canonicalAsset(q)}`;
    }
    if (body.endsWith('UST')) {
      return `${canonicalAsset(body.slice(0, -3))}/USDT`;
    }
    return normalizeRawSymbol(body);
  }

  const parsed = parseNormalizedSymbol(raw);
  if (!parsed) return null;
  return `${parsed.base}/${parsed.quote}`;
}
