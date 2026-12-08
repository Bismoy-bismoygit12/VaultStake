import { describe, expect, it } from 'vitest';
import {
  addDecimals,
  calculateEstimatedRewards,
  cmpDecimals,
  subDecimals,
} from './decimal';

describe('Financial Decimal Arithmetic', () => {
  it('avoids floating point inaccuracy on 0.1 + 0.2', () => {
    expect(addDecimals('0.1', '0.2')).toBe('0.300000000000000000');
    expect(subDecimals('1.000000000000000005', '0.000000000000000002')).toBe(
      '1.000000000000000003'
    );
  });

  it('compares high-precision balances accurately', () => {
    expect(cmpDecimals('10.000000000000000001', '10')).toBe(1);
    expect(cmpDecimals('10.00', '10')).toBe(0);
    expect(cmpDecimals('9.999999999999999999', '10')).toBe(-1);
  });

  it('calculates net rewards transparently after provider commission and platform fee', () => {
    const res = calculateEstimatedRewards({
      principal: '100',
      grossApyBps: 700, // 7.00%
      providerCommissionBps: 1000, // 10%
      platformFeeBps: 500, // 5%
      durationDays: 365,
      usdPrice: '150',
    });

    // Gross = 7; provider commission = 0.7; after commission = 6.3; platform fee = 0.315; net = 5.985
    expect(res.grossCoin).toBe('7');
    expect(res.providerCommissionCoin).toBe('0.7');
    expect(res.platformFeeCoin).toBe('0.315');
    expect(res.netCoin).toBe('5.985');
    expect(res.netUsd).toBe('897.75');
    expect(res.netApyBps).toBe(599); // 700 * 0.9 * 0.95 = 598.5 -> 599
  });
});
