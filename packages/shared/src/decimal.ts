import Decimal from 'decimal.js';

// Configure high-precision decimal arithmetic for crypto up to 18 decimal places.
Decimal.set({
  precision: 40,
  rounding: Decimal.ROUND_DOWN,
  toExpNeg: -30,
  toExpPos: 30,
});

export { Decimal };

export type NumericInput = string | Decimal;

export function toDecimal(value: NumericInput): Decimal {
  if (value instanceof Decimal) {
    return value;
  }
  const trimmed = value.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    throw new Error(`Invalid decimal string: "${value}"`);
  }
  return new Decimal(trimmed);
}

export function isPositiveDecimal(value: NumericInput): boolean {
  try {
    return toDecimal(value).gt(0);
  } catch {
    return false;
  }
}

export function addDecimals(a: NumericInput, b: NumericInput): string {
  return toDecimal(a).plus(toDecimal(b)).toFixed(18);
}

export function subDecimals(a: NumericInput, b: NumericInput): string {
  return toDecimal(a).minus(toDecimal(b)).toFixed(18);
}

export function mulDecimals(a: NumericInput, b: NumericInput): string {
  return toDecimal(a).times(toDecimal(b)).toFixed(18);
}

export function cmpDecimals(a: NumericInput, b: NumericInput): -1 | 0 | 1 {
  return toDecimal(a).comparedTo(toDecimal(b)) as -1 | 0 | 1;
}

/**
 * Calculates estimated staking rewards over a duration in days.
 * Always labeled as an estimate — never guaranteed.
 */
export function calculateEstimatedRewards(params: {
  principal: NumericInput;
  grossApyBps: number;
  providerCommissionBps: number;
  platformFeeBps: number;
  durationDays: number;
  usdPrice: NumericInput;
}): {
  grossCoin: string;
  providerCommissionCoin: string;
  platformFeeCoin: string;
  totalFeeCoin: string;
  netCoin: string;
  netUsd: string;
  netApyBps: number;
} {
  const principal = toDecimal(params.principal);
  const price = toDecimal(params.usdPrice);

  if (principal.lte(0) || params.durationDays <= 0) {
    return {
      grossCoin: '0',
      providerCommissionCoin: '0',
      platformFeeCoin: '0',
      totalFeeCoin: '0',
      netCoin: '0',
      netUsd: '0.00',
      netApyBps: 0,
    };
  }

  const yearFraction = new Decimal(params.durationDays).div(365);
  const grossRate = new Decimal(params.grossApyBps).div(10000);
  const grossReward = principal.times(grossRate).times(yearFraction);

  const commissionRatio = new Decimal(params.providerCommissionBps).div(10000);
  const platformFeeRatio = new Decimal(params.platformFeeBps).div(10000);

  const providerCommission = grossReward.times(commissionRatio);
  const afterCommission = grossReward.minus(providerCommission);
  const platformFee = afterCommission.times(platformFeeRatio);
  const totalFee = providerCommission.plus(platformFee);
  const netReward = grossReward.minus(totalFee);
  const netUsd = netReward.times(price);

  const effectiveNetFactor = new Decimal(1)
    .minus(commissionRatio)
    .times(new Decimal(1).minus(platformFeeRatio));
  const netApyBps = Math.max(
    0,
    Math.round(new Decimal(params.grossApyBps).times(effectiveNetFactor).toNumber())
  );

  return {
    grossCoin: grossReward.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    providerCommissionCoin: providerCommission.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    platformFeeCoin: platformFee.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    totalFeeCoin: totalFee.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    netCoin: netReward.toDecimalPlaces(8, Decimal.ROUND_DOWN).toFixed(),
    netUsd: netUsd.toDecimalPlaces(2, Decimal.ROUND_DOWN).toFixed(2),
    netApyBps,
  };
}

export function formatCoinAmount(value: NumericInput, maxDecimals = 6): string {
  const d = toDecimal(value);
  return d.toDecimalPlaces(maxDecimals, Decimal.ROUND_DOWN).toFixed();
}

export function formatUsd(value: NumericInput): string {
  const d = toDecimal(value);
  return d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
}

export function bpsToPercent(bps: number): string {
  return new Decimal(bps).div(100).toFixed(2);
}
