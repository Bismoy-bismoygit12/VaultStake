import Decimal from 'decimal.js';
import { prisma } from '../../config/prisma';
import { exchangeManager } from '../market-data/exchange-manager';
import type { IndexedAssetHolding } from './wallet-indexer.types';

export interface ResolvedTokenUsdPrice {
  usdPrice: string | null;
  usdValue: string | null;
  change24hPct: string | null;
  priceSource: string | null;
}

interface PriceEntry {
  price: string;
  change24hPct: string | null;
  source: string;
}

const SYMBOL_ALIASES: Record<string, string> = {
  MATIC: 'POL',
  WPOL: 'POL',
};

const COINGECKO_NATIVE_ID_BY_SYMBOL: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  BNB: 'binancecoin',
  POL: 'polygon-ecosystem-token',
  MATIC: 'polygon-ecosystem-token',
  AVAX: 'avalanche-2',
  SOL: 'solana',
  ATOM: 'cosmos',
  OSMO: 'osmosis',
  TIA: 'celestia',
  INJ: 'injective-protocol',
  ADA: 'cardano',
  DOT: 'polkadot',
};

const COINGECKO_PLATFORM_BY_CHAIN_ID: Record<number, string> = {
  1: 'ethereum',
  56: 'binance-smart-chain',
  137: 'polygon-pos',
  42161: 'arbitrum-one',
  10: 'optimistic-ethereum',
  43114: 'avalanche',
  8453: 'base',
};

const DEXSCREENER_CHAIN_BY_ID: Record<number, string> = {
  1: 'ethereum',
  56: 'bsc',
  137: 'polygon',
  42161: 'arbitrum',
  10: 'optimism',
  43114: 'avalanche',
  8453: 'base',
};

const DEFILLAMA_CHAIN_BY_ID: Record<number, string> = {
  1: 'ethereum',
  56: 'bsc',
  137: 'polygon',
  42161: 'arbitrum',
  10: 'optimism',
  43114: 'avax',
  8453: 'base',
};

const PRICE_CACHE_TTL_MS = 3 * 60 * 1000;
const contractPriceCache = new Map<string, { fetchedAt: number; entry: PriceEntry | null }>();
const nativePriceCache = new Map<string, { fetchedAt: number; entry: PriceEntry | null }>();

async function fetchJsonSafe(url: string): Promise<any | null> {
  try {
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Resolves live USD prices for native symbols from CEX markets + cache + CoinGecko native IDs.
 */
export async function buildLiveUsdPriceLookup(): Promise<Map<string, PriceEntry>> {
  const priceMap = new Map<string, PriceEntry>();

  try {
    const snap = await exchangeManager.getMarketsOverview({});
    for (const row of snap.rows ?? []) {
      const base = row.baseAsset?.toUpperCase();
      const quote = row.quoteAsset?.toUpperCase();
      const px = row.primaryTicker?.lastPrice;
      const chg = row.primaryTicker?.change24hPct ?? null;
      const src = row.primaryTicker?.providerSlug;
      if (!base || !px || (quote !== 'USDT' && quote !== 'USD')) continue;
      if (!priceMap.has(base)) {
        priceMap.set(base, {
          price: px,
          change24hPct: chg,
          source: `market:${src}:${row.normalizedSymbol}`,
        });
      }
    }
  } catch {
    // fallback below
  }

  const cached = await prisma.marketDataCache.findMany({
    where: {
      OR: [
        { normalizedSymbol: { endsWith: '/USDT' } },
        { normalizedSymbol: { endsWith: '/USD' } },
      ],
    },
    select: {
      normalizedSymbol: true,
      lastPrice: true,
      change24hPct: true,
      provider: { select: { slug: true } },
    },
    take: 150,
  });
  for (const c of cached) {
    const [baseRaw] = c.normalizedSymbol.split('/');
    const base = baseRaw?.toUpperCase();
    if (base && !priceMap.has(base)) {
      priceMap.set(base, {
        price: c.lastPrice.toString(),
        change24hPct: c.change24hPct?.toString() ?? null,
        source: `cache:${c.provider.slug}:${c.normalizedSymbol}`,
      });
    }
  }

  return priceMap;
}

async function fetchMissingNativePrices(symbols: string[]): Promise<Map<string, PriceEntry>> {
  const out = new Map<string, PriceEntry>();
  const now = Date.now();
  const idsToFetch = new Set<string>();
  const symById = new Map<string, string[]>();

  for (const sym of symbols) {
    const canonical = SYMBOL_ALIASES[sym] ?? sym;
    const cached = nativePriceCache.get(canonical);
    if (cached && now - cached.fetchedAt < PRICE_CACHE_TTL_MS) {
      if (cached.entry) out.set(canonical, cached.entry);
      continue;
    }
    const cgId = COINGECKO_NATIVE_ID_BY_SYMBOL[canonical];
    if (cgId) {
      idsToFetch.add(cgId);
      const list = symById.get(cgId) ?? [];
      list.push(canonical);
      symById.set(cgId, list);
    }
  }

  if (idsToFetch.size > 0) {
    const json = await fetchJsonSafe(
      `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
        Array.from(idsToFetch).join(',')
      )}&vs_currencies=usd&include_24hr_change=true`
    );
    if (json && typeof json === 'object') {
      for (const [cgId, syms] of symById.entries()) {
        const quote = (json as Record<string, any>)[cgId];
        if (quote && typeof quote.usd === 'number' && quote.usd > 0) {
          const entry: PriceEntry = {
            price: String(quote.usd),
            change24hPct:
              typeof quote.usd_24h_change === 'number' ? quote.usd_24h_change.toFixed(4) : null,
            source: 'CoinGecko API',
          };
          for (const s of syms) {
            nativePriceCache.set(s, { fetchedAt: now, entry });
            out.set(s, entry);
          }
        }
      }
    }
  }
  return out;
}

async function batchFetchContractPrices(
  contracts: Array<{ platformKey: string; chainId: number | null; chainType: string; address: string }>
): Promise<Map<string, PriceEntry>> {
  const resolved = new Map<string, PriceEntry>();
  const now = Date.now();

  // Dedupe & cap at 120 uncached contracts per sync to prevent API storms on wallets with thousands of spam NFTs/SPLs
  const uncached: Array<{ key: string; chainId: number | null; chainType: string; address: string; addrNorm: string }> = [];
  const seenKeys = new Set<string>();

  for (const c of contracts) {
    const addrNorm = c.chainType === 'SOLANA' ? c.address : c.address.toLowerCase();
    const cacheKey = `${c.platformKey}:${addrNorm}`;
    if (seenKeys.has(cacheKey)) continue;
    seenKeys.add(cacheKey);

    const cached = contractPriceCache.get(cacheKey);
    if (cached && now - cached.fetchedAt < PRICE_CACHE_TTL_MS) {
      if (cached.entry) resolved.set(cacheKey, cached.entry);
      continue;
    }
    if (uncached.length < 120) {
      uncached.push({ ...c, key: cacheKey, addrNorm });
    }
  }

  // 1. DefiLlama batch contract lookup (strict chain:address matching, fast, keyless)
  const llamaCoins: Array<{ coinId: string; item: (typeof uncached)[number] }> = [];
  let remaining: typeof uncached = [];

  for (const item of uncached) {
    const llamaChain =
      item.chainType === 'SOLANA'
        ? 'solana'
        : item.chainId
          ? DEFILLAMA_CHAIN_BY_ID[item.chainId]
          : undefined;
    if (llamaChain) {
      llamaCoins.push({ coinId: `${llamaChain}:${item.addrNorm}`, item });
    } else {
      remaining.push(item);
    }
  }

  for (let i = 0; i < llamaCoins.length; i += 60) {
    const batch = llamaCoins.slice(i, i + 60);
    const json = await fetchJsonSafe(
      `https://coins.llama.fi/prices/current/${batch.map((b) => encodeURIComponent(b.coinId)).join(',')}`
    );
    const coinsMap = json?.coins as Record<string, { price?: number }> | undefined;
    for (const b of batch) {
      const q = coinsMap?.[b.coinId] ?? coinsMap?.[b.coinId.toLowerCase()];
      if (q && typeof q.price === 'number' && q.price > 0) {
        const entry: PriceEntry = {
          price: String(q.price),
          change24hPct: null,
          source: 'DefiLlama API',
        };
        contractPriceCache.set(b.item.key, { fetchedAt: now, entry });
        resolved.set(b.item.key, entry);
      } else {
        remaining.push(b.item);
      }
    }
  }

  // 2. CoinGecko batch fallback for remaining contracts (25 per batch max)
  const byCgPlatform = new Map<string, typeof uncached>();
  const needDex: typeof uncached = [];

  for (const item of remaining) {
    const cgPlatform =
      item.chainType === 'SOLANA'
        ? 'solana'
        : item.chainId
          ? COINGECKO_PLATFORM_BY_CHAIN_ID[item.chainId]
          : undefined;

    if (cgPlatform) {
      const arr = byCgPlatform.get(cgPlatform) ?? [];
      arr.push(item);
      byCgPlatform.set(cgPlatform, arr);
    } else {
      needDex.push(item);
    }
  }

  for (const [cgPlatform, items] of byCgPlatform.entries()) {
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      const url = `https://api.coingecko.com/api/v3/simple/token_price/${cgPlatform}?contract_addresses=${encodeURIComponent(
        chunk.map((x) => x.addrNorm).join(',')
      )}&vs_currencies=usd&include_24hr_change=true`;
      const json = await fetchJsonSafe(url);
      for (const item of chunk) {
        const q = json?.[item.addrNorm] ?? json?.[item.addrNorm.toLowerCase()];
        if (q && typeof q.usd === 'number' && q.usd > 0) {
          const entry: PriceEntry = {
            price: String(q.usd),
            change24hPct:
              typeof q.usd_24h_change === 'number' ? q.usd_24h_change.toFixed(4) : null,
            source: 'CoinGecko API',
          };
          contractPriceCache.set(item.key, { fetchedAt: now, entry });
          resolved.set(item.key, entry);
        } else {
          needDex.push(item);
        }
      }
    }
  }

  // 3. DexScreener batch fallback grouped by chain slug (/tokens/v1/{chain}/{addrs}) with >= $5k liquidity filter
  const byDexChain = new Map<string, typeof uncached>();
  for (const item of needDex) {
    const targetChain =
      item.chainType === 'SOLANA'
        ? 'solana'
        : item.chainId
          ? DEXSCREENER_CHAIN_BY_ID[item.chainId]
          : undefined;
    if (!targetChain) continue;
    const arr = byDexChain.get(targetChain) ?? [];
    arr.push(item);
    byDexChain.set(targetChain, arr);
  }

  for (const [targetChain, items] of byDexChain.entries()) {
    for (let i = 0; i < items.length; i += 15) {
      const batch = items.slice(i, i + 15);
      const json = await fetchJsonSafe(
        `https://api.dexscreener.com/tokens/v1/${targetChain}/${batch.map((e) => encodeURIComponent(e.address)).join(',')}`
      );
      if (json === null) {
        // Transient network/rate-limit failure: do not cache null
        continue;
      }
      const pairs: any[] = Array.isArray(json) ? json : Array.isArray(json?.pairs) ? json.pairs : [];

      for (const item of batch) {
        const matching = pairs
          .filter(
            (p) =>
              p?.chainId === targetChain &&
              p?.baseToken?.address?.toLowerCase() === item.address.toLowerCase() &&
              Number(p?.liquidity?.usd ?? 0) >= 5000 &&
              Number(p?.priceUsd ?? 0) > 0
          )
          .sort((a, b) => Number(b?.liquidity?.usd ?? 0) - Number(a?.liquidity?.usd ?? 0));

        const top = matching[0];
        if (top) {
          const entry: PriceEntry = {
            price: String(top.priceUsd),
            change24hPct:
              typeof top.priceChange?.h24 === 'number' ? String(top.priceChange.h24) : null,
            source: 'DexScreener API',
          };
          contractPriceCache.set(item.key, { fetchedAt: now, entry });
          resolved.set(item.key, entry);
        } else {
          contractPriceCache.set(item.key, { fetchedAt: now, entry: null });
        }
      }
    }
  }

  return resolved;
}

function buildValuationResult(balanceFormatted: string, entry: PriceEntry | null | undefined): ResolvedTokenUsdPrice {
  if (!entry) {
    return { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null };
  }
  try {
    const priceDec = new Decimal(entry.price);
    const balDec = new Decimal(balanceFormatted || '0');
    if (!priceDec.isFinite() || priceDec.lte(0)) {
      return { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null };
    }
    return {
      usdPrice: priceDec.toFixed(8),
      usdValue: balDec.times(priceDec).toFixed(8),
      change24hPct: entry.change24hPct,
      priceSource: entry.source,
    };
  } catch {
    return { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null };
  }
}

/**
 * Contract-aware, network-aware, testnet-safe multi-chain valuation resolver.
 * Never fabricates missing prices or matches arbitrary scam tokens by symbol alone.
 */
export async function resolvePortfolioAssetPrices(
  holdings: IndexedAssetHolding[]
): Promise<Map<string, ResolvedTokenUsdPrice>> {
  const results = new Map<string, ResolvedTokenUsdPrice>();
  if (holdings.length === 0) return results;

  const nativePriceMap = await buildLiveUsdPriceLookup();

  // Load persisted StakingAsset contract price registry (matching exact chain + identifier, non-testnet)
  const dbAssets = await prisma.stakingAsset.findMany({
    where: {
      priceStatus: { in: ['LIVE', 'STALE'] },
      network: { isTestnet: false },
    },
    select: {
      ticker: true,
      normalizedIdentifier: true,
      contractAddress: true,
      referenceUsdPrice: true,
      change24hPct: true,
      marketDataSource: true,
      priceSource: true,
      network: { select: { code: true, chainId: true, networkType: true } },
    },
  });

  const dbContractPriceMap = new Map<string, PriceEntry>();
  for (const a of dbAssets) {
    const px = a.referenceUsdPrice.toString();
    if (new Decimal(px).lte(0)) continue;
    const entry: PriceEntry = {
      price: px,
      change24hPct: a.change24hPct?.toString() ?? null,
      source: a.marketDataSource ?? a.priceSource ?? 'platform:staking_asset',
    };
    if (a.contractAddress) {
      const addrNorm =
        a.network.networkType === 'SOLANA' ? a.contractAddress : a.contractAddress.toLowerCase();
      dbContractPriceMap.set(`${a.network.code}:${addrNorm}`, entry);
      if (a.network.chainId) {
        dbContractPriceMap.set(`chain:${a.network.chainId}:${addrNorm}`, entry);
      }
    }
  }

  // Determine missing native symbols & missing contract addresses
  const missingNativeSyms = new Set<string>();
  const contractQueries: Array<{ platformKey: string; chainId: number | null; chainType: string; address: string }> = [];

  // Sort supported/known tokens ahead of long-tail contracts so they never miss external batch lookup caps
  const sortedHoldings = [...holdings].sort(
    (a, b) => Number(Boolean(b.isSupportedToken)) - Number(Boolean(a.isSupportedToken))
  );

  for (const h of sortedHoldings) {
    if (h.isTestnet) continue;
    if (h.standard === 'NATIVE' || h.standard === 'BTC_UTXO' || h.standard === 'ADA_NATIVE' || h.standard === 'DOT_NATIVE' || h.standard === 'COSMOS_BANK') {
      const cleanSym = (SYMBOL_ALIASES[h.symbol.toUpperCase()] ?? h.symbol.toUpperCase()).replace(/\s+\(IBC\)$/i, '');
      if (!nativePriceMap.has(cleanSym)) {
        missingNativeSyms.add(cleanSym);
      }
    } else if (h.contractAddress) {
      const addrNorm = h.chainType === 'SOLANA' ? h.contractAddress : h.contractAddress.toLowerCase();
      const dbHit =
        dbContractPriceMap.get(`${h.networkCode}:${addrNorm}`) ??
        (h.chainId ? dbContractPriceMap.get(`chain:${h.chainId}:${addrNorm}`) : undefined);
      if (!dbHit) {
        const platformKey = h.chainId ? `evm:${h.chainId}` : `${h.chainType}:${h.networkCode}`;
        contractQueries.push({
          platformKey,
          chainId: h.chainId,
          chainType: h.chainType,
          address: h.contractAddress,
        });
      }
    }
  }

  const [fetchedNative, fetchedContracts] = await Promise.all([
    missingNativeSyms.size > 0
      ? fetchMissingNativePrices(Array.from(missingNativeSyms))
      : Promise.resolve(new Map<string, PriceEntry>()),
    contractQueries.length > 0
      ? batchFetchContractPrices(contractQueries)
      : Promise.resolve(new Map<string, PriceEntry>()),
  ]);

  for (const h of holdings) {
    const key = `${h.networkCode}:${h.assetKey}`;
    if (h.isTestnet) {
      results.set(key, { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null });
      continue;
    }

    if (
      h.standard === 'NATIVE' ||
      h.standard === 'BTC_UTXO' ||
      h.standard === 'ADA_NATIVE' ||
      h.standard === 'DOT_NATIVE' ||
      h.standard === 'COSMOS_BANK'
    ) {
      const sym = SYMBOL_ALIASES[h.symbol.toUpperCase()] ?? h.symbol.toUpperCase();
      const entry = nativePriceMap.get(sym) ?? fetchedNative.get(sym);
      results.set(key, buildValuationResult(h.balanceFormatted, entry));
      continue;
    }

    // Verified canonical IBC tokens matched ONLY when contract/denom trace resolved a clean base asset (not random symbols)
    if (h.standard === 'IBC') {
      const baseClean = h.symbol.replace(/\s+\(IBC\)$/i, '').trim().toUpperCase();
      // Only trust IBC valuation when verified or canonical IBC denom mapped by cosmos-indexer
      const entry = h.verificationStatus === 'VERIFIED' ? (nativePriceMap.get(baseClean) ?? fetchedNative.get(baseClean)) : undefined;
      results.set(key, buildValuationResult(h.balanceFormatted, entry));
      continue;
    }

    if (h.contractAddress) {
      const addrNorm = h.chainType === 'SOLANA' ? h.contractAddress : h.contractAddress.toLowerCase();
      const platformKey = h.chainId ? `evm:${h.chainId}` : `${h.chainType}:${h.networkCode}`;
      const entry =
        dbContractPriceMap.get(`${h.networkCode}:${addrNorm}`) ??
        (h.chainId ? dbContractPriceMap.get(`chain:${h.chainId}:${addrNorm}`) : undefined) ??
        fetchedContracts.get(`${platformKey}:${addrNorm}`);
      results.set(key, buildValuationResult(h.balanceFormatted, entry));
      continue;
    }

    results.set(key, { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null });
  }

  return results;
}

/**
 * Legacy helper retained for unit tests checking synchronous valuation.
 */
export function resolveTokenValuation(
  symbol: string,
  balanceFormatted: string,
  priceMap: Map<string, { price: string; source: string; change24hPct?: string | null }>
): ResolvedTokenUsdPrice {
  const cleanSym = symbol.trim().toUpperCase();
  const canonicalSym = SYMBOL_ALIASES[cleanSym] ?? cleanSym;
  const entry = priceMap.get(canonicalSym);
  if (!entry) {
    return { usdPrice: null, usdValue: null, change24hPct: null, priceSource: null };
  }
  return buildValuationResult(balanceFormatted, {
    price: entry.price,
    change24hPct: entry.change24hPct ?? null,
    source: entry.source,
  });
}
