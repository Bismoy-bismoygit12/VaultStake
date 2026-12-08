import Decimal from 'decimal.js';
import type { AggregatedPriceSummary, NormalizedMarketTicker } from '@staking/shared';

/**
 * Computes an outlier-filtered aggregated reference price from multiple verified exchange feeds.
 * Always preserves individual exchange attribution and explicitly lists any excluded outliers.
 */
export function computeAggregatedReferencePrice(
  normalizedSymbol: string,
  tickers: NormalizedMarketTicker[],
  maxOutlierDeviationPct = 5,
): AggregatedPriceSummary | null {
  const valid = tickers.filter((t) => {
    try {
      return t.freshnessStatus !== 'STALE' && new Decimal(t.lastPrice).gt(0);
    } catch {
      return false;
    }
  });

  if (valid.length === 0) return null;

  const sortedByPrice = [...valid].sort((a, b) =>
    new Decimal(a.lastPrice).comparedTo(new Decimal(b.lastPrice)),
  );

  // Compute robust median first
  const mid = Math.floor(sortedByPrice.length / 2);
  const median =
    sortedByPrice.length % 2 === 1
      ? new Decimal(sortedByPrice[mid]!.lastPrice)
      : new Decimal(sortedByPrice[mid - 1]!.lastPrice)
          .plus(sortedByPrice[mid]!.lastPrice)
          .div(2);

  const threshold = new Decimal(maxOutlierDeviationPct);
  const included: NormalizedMarketTicker[] = [];
  const excludedOutliers: { providerSlug: string; price: string; reason: string }[] = [];

  for (const ticker of sortedByPrice) {
    const price = new Decimal(ticker.lastPrice);
    const deviationPct = price.minus(median).abs().div(median).times(100);
    if (sortedByPrice.length >= 3 && deviationPct.gt(threshold)) {
      excludedOutliers.push({
        providerSlug: ticker.providerSlug,
        price: ticker.lastPrice,
        reason: `Deviated ${deviationPct.toDecimalPlaces(2).toFixed()}% from multi-exchange median`,
      });
    } else {
      included.push(ticker);
    }
  }

  const pool = included.length > 0 ? included : sortedByPrice;
  const prices = pool.map((t) => new Decimal(t.lastPrice));
  const minPrice = prices[0]!;
  const maxPrice = prices[prices.length - 1]!;

  // Volume-weighted average if quote volume is available across pool, else median
  const withVolume = pool.filter((t) => t.volume24hQuote && new Decimal(t.volume24hQuote).gt(0));
  let method: AggregatedPriceSummary['method'] = 'MEDIAN_OUTLIER_FILTERED';
  let refPrice = median;

  if (withVolume.length >= 2) {
    let weightedSum = new Decimal(0);
    let totalVol = new Decimal(0);
    for (const t of withVolume) {
      const vol = new Decimal(t.volume24hQuote!);
      weightedSum = weightedSum.plus(new Decimal(t.lastPrice).times(vol));
      totalVol = totalVol.plus(vol);
    }
    if (totalVol.gt(0)) {
      refPrice = weightedSum.div(totalVol);
      method = 'VOLUME_WEIGHTED_FILTERED';
    }
  } else {
    let sum = new Decimal(0);
    for (const p of prices) sum = sum.plus(p);
    refPrice = sum.div(prices.length);
  }

  const spreadPct = minPrice.gt(0)
    ? maxPrice.minus(minPrice).div(minPrice).times(100).toDecimalPlaces(4).toFixed()
    : '0';

  return {
    normalizedSymbol,
    referencePrice: refPrice.toDecimalPlaces(8).toFixed(),
    method,
    includedProviders: pool.map((p) => p.providerSlug),
    excludedOutliers,
    minPrice: minPrice.toFixed(),
    maxPrice: maxPrice.toFixed(),
    spreadPct,
    computedAt: new Date().toISOString(),
  };
}
