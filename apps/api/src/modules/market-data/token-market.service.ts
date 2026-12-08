import Decimal from 'decimal.js';
import { prisma } from '../../config/prisma';
import { exchangeManager } from './exchange-manager';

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

export interface TokenMarketSyncResult {
  assetId: string;
  available: boolean;
  priceUsd: string | null;
  change24hPct: string | null;
  volume24hUsd: string | null;
  marketCapUsd: string | null;
  source: string | null;
  fetchedAt: string;
  reason?: string;
}

const MARKET_CACHE_TTL_MS = 3 * 60 * 1000;
const syncCooldownMap = new Map<string, number>();

/**
 * Synchronizes genuine external market data for a token using explicit market mappings
 * or strict `(networkChainId, contractAddress)` matching. Never fabricates prices for
 * testnets or unquoted tokens.
 */
export async function syncSingleTokenMarketData(
  assetId: string,
  opts?: { force?: boolean }
): Promise<TokenMarketSyncResult> {
  const asset = await prisma.stakingAsset.findUnique({
    where: { id: assetId },
    include: { network: true },
  });
  if (!asset) {
    throw new Error('Token not found');
  }

  const nowMs = Date.now();
  const lastAttempt = syncCooldownMap.get(assetId) ?? 0;
  if (!opts?.force && nowMs - lastAttempt < MARKET_CACHE_TTL_MS && asset.priceSyncedAt) {
    return {
      assetId: asset.id,
      available: asset.priceStatus === 'LIVE',
      priceUsd: asset.referenceUsdPrice.toString(),
      change24hPct: asset.change24hPct?.toString() ?? null,
      volume24hUsd: asset.volume24hUsd?.toString() ?? null,
      marketCapUsd: asset.marketCapUsd?.toString() ?? null,
      source: asset.marketDataSource ?? asset.priceSource,
      fetchedAt: asset.priceSyncedAt.toISOString(),
    };
  }
  syncCooldownMap.set(assetId, nowMs);

  // Testnet tokens must never display fabricated mainnet prices
  if (asset.network.isTestnet && !asset.coingeckoId && !asset.marketPairSymbol) {
    await prisma.stakingAsset.update({
      where: { id: asset.id },
      data: {
        referenceUsdPrice: '0',
        priceStatus: 'UNAVAILABLE',
        marketDataSource: null,
        priceSource: null,
        priceSyncedAt: new Date(),
      },
    });
    return {
      assetId: asset.id,
      available: false,
      priceUsd: null,
      change24hPct: null,
      volume24hUsd: null,
      marketCapUsd: null,
      source: null,
      fetchedAt: new Date().toISOString(),
      reason: 'Market Data Unavailable (Testnet token)',
    };
  }

  // 1. Check explicit Admin CEX pair mapping in existing ExchangeManager
  const mappedPair =
    asset.marketPairSymbol ||
    (asset.tokenType === 'NATIVE' ? `${asset.ticker}/USDT` : null);
  if (mappedPair) {
    try {
      const overview = await exchangeManager.getMarketsOverview({});
      const match = overview.rows.find(
        (r) => r.normalizedSymbol.toUpperCase() === mappedPair.toUpperCase()
      );
      if (match?.primaryTicker?.lastPrice) {
        const syncedAt = new Date(match.primaryTicker.sourceTimestamp || Date.now());
        await prisma.stakingAsset.update({
          where: { id: asset.id },
          data: {
            referenceUsdPrice: match.primaryTicker.lastPrice,
            priceSource: `${match.primaryTicker.providerSlug}:${match.normalizedSymbol}`,
            marketDataSource: `exchange:${match.primaryTicker.providerSlug}`,
            priceSyncedAt: syncedAt,
            priceStatus: 'LIVE',
            change24hPct: match.primaryTicker.change24hPct
              ? new Decimal(match.primaryTicker.change24hPct).toDecimalPlaces(4).toFixed()
              : null,
            volume24hUsd: match.primaryTicker.volume24hQuote
              ? new Decimal(match.primaryTicker.volume24hQuote).toDecimalPlaces(2).toFixed()
              : null,
          },
        });
        return {
          assetId: asset.id,
          available: true,
          priceUsd: match.primaryTicker.lastPrice,
          change24hPct: match.primaryTicker.change24hPct ?? null,
          volume24hUsd: match.primaryTicker.volume24hQuote ?? null,
          marketCapUsd: asset.marketCapUsd?.toString() ?? null,
          source: `exchange:${match.primaryTicker.providerSlug}`,
          fetchedAt: syncedAt.toISOString(),
        };
      }
    } catch {
      // Fall through to CoinGecko / DexScreener
    }
  }

  // 2. CoinGecko by explicit Admin coingeckoId OR exact (networkChainId, contractAddress)
  const cgPlatform =
    asset.network.chainId !== null
      ? COINGECKO_PLATFORM_BY_CHAIN_ID[asset.network.chainId]
      : asset.network.networkType === 'SOLANA' && !asset.network.isTestnet
        ? 'solana'
        : undefined;

  if (asset.coingeckoId || (cgPlatform && asset.contractAddress)) {
    try {
      const url = asset.coingeckoId
        ? `https://api.coingecko.com/api/v3/coins/${encodeURIComponent(asset.coingeckoId)}?localization=false&tickers=false&community_data=false&developer_data=false`
        : `https://api.coingecko.com/api/v3/coins/${cgPlatform}/contract/${encodeURIComponent(asset.contractAddress!)}`;
      const res = await fetch(url, { signal: AbortSignal.timeout(7_000) });
      if (res.ok) {
        const json = (await res.json()) as {
          id?: string;
          market_data?: {
            current_price?: { usd?: number };
            price_change_percentage_24h?: number;
            total_volume?: { usd?: number };
            market_cap?: { usd?: number };
            circulating_supply?: number;
            total_supply?: number;
          };
        };
        const md = json.market_data;
        if (md?.current_price?.usd && md.current_price.usd > 0) {
          const priceStr = new Decimal(md.current_price.usd).toDecimalPlaces(8).toFixed();
          const chgStr =
            md.price_change_percentage_24h !== undefined && md.price_change_percentage_24h !== null
              ? new Decimal(md.price_change_percentage_24h).toDecimalPlaces(4).toFixed()
              : null;
          const volStr =
            md.total_volume?.usd !== undefined && md.total_volume.usd !== null
              ? new Decimal(md.total_volume.usd).toDecimalPlaces(2).toFixed()
              : null;
          const capStr =
            md.market_cap?.usd !== undefined && md.market_cap.usd !== null
              ? new Decimal(md.market_cap.usd).toDecimalPlaces(2).toFixed()
              : null;

          const now = new Date();
          await prisma.stakingAsset.update({
            where: { id: asset.id },
            data: {
              coingeckoId: json.id ?? asset.coingeckoId,
              referenceUsdPrice: priceStr,
              priceSource: `coingecko:${json.id || asset.contractAddress}`,
              marketDataSource: 'CoinGecko API',
              priceSyncedAt: now,
              priceStatus: 'LIVE',
              change24hPct: chgStr,
              volume24hUsd: volStr,
              marketCapUsd: capStr,
              circulatingSupplyFormatted: md.circulating_supply
                ? String(md.circulating_supply)
                : asset.circulatingSupplyFormatted,
              totalSupplyFormatted: md.total_supply
                ? String(md.total_supply)
                : asset.totalSupplyFormatted,
            },
          });
          return {
            assetId: asset.id,
            available: true,
            priceUsd: priceStr,
            change24hPct: chgStr,
            volume24hUsd: volStr,
            marketCapUsd: capStr,
            source: 'CoinGecko API',
            fetchedAt: now.toISOString(),
          };
        }
      }
    } catch {
      // Fall through to DexScreener
    }
  }

  // 3. DexScreener strict (network + contractAddress) fallback for on-chain DEX tokens
  const dexChainSlug =
    asset.network.chainId !== null
      ? DEXSCREENER_CHAIN_BY_ID[asset.network.chainId]
      : asset.network.networkType === 'SOLANA' && !asset.network.isTestnet
        ? 'solana'
        : undefined;

  if (dexChainSlug && asset.contractAddress) {
    try {
      const res = await fetch(
        `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(asset.contractAddress)}`,
        { signal: AbortSignal.timeout(6_000) }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          pairs?: Array<{
            chainId?: string;
            dexId?: string;
            priceUsd?: string;
            priceChange?: { h24?: number };
            volume?: { h24?: number };
            liquidity?: { usd?: number };
            fdv?: number;
          }>;
        };
        const matchingPairs = (json.pairs ?? [])
          .filter((p) => p.chainId === dexChainSlug && Number(p.priceUsd || 0) > 0 && Number(p.liquidity?.usd || 0) >= 5_000)
          .sort((a, b) => Number(b.liquidity?.usd ?? 0) - Number(a.liquidity?.usd ?? 0));

        const best = matchingPairs[0];
        if (best?.priceUsd) {
          const priceStr = new Decimal(best.priceUsd).toDecimalPlaces(8).toFixed();
          const chgStr =
            best.priceChange?.h24 !== undefined
              ? new Decimal(best.priceChange.h24).toDecimalPlaces(4).toFixed()
              : null;
          const volStr =
            best.volume?.h24 !== undefined
              ? new Decimal(best.volume.h24).toDecimalPlaces(2).toFixed()
              : null;
          const capStr = best.fdv ? new Decimal(best.fdv).toDecimalPlaces(2).toFixed() : null;
          const now = new Date();
          await prisma.stakingAsset.update({
            where: { id: asset.id },
            data: {
              referenceUsdPrice: priceStr,
              priceSource: `dexscreener:${dexChainSlug}:${best.dexId || 'dex'}`,
              marketDataSource: `DexScreener (${best.dexId || dexChainSlug})`,
              priceSyncedAt: now,
              priceStatus: 'LIVE',
              change24hPct: chgStr,
              volume24hUsd: volStr,
              marketCapUsd: capStr,
            },
          });
          return {
            assetId: asset.id,
            available: true,
            priceUsd: priceStr,
            change24hPct: chgStr,
            volume24hUsd: volStr,
            marketCapUsd: capStr,
            source: `DexScreener (${best.dexId || dexChainSlug})`,
            fetchedAt: now.toISOString(),
          };
        }
      }
    } catch {
      // Honest unavailability fallback
    }
  }

  await prisma.stakingAsset.update({
    where: { id: asset.id },
    data: {
      priceStatus: Number(asset.referenceUsdPrice) > 0 ? 'STALE' : 'UNAVAILABLE',
      priceSyncedAt: asset.priceSyncedAt ?? new Date(),
    },
  });

  return {
    assetId: asset.id,
    available: false,
    priceUsd: null,
    change24hPct: null,
    volume24hUsd: null,
    marketCapUsd: null,
    source: null,
    fetchedAt: new Date().toISOString(),
    reason: 'Market Data Unavailable',
  };
}
