import { describe, expect, it } from 'vitest';
import type { WalletAssetBalanceView } from '@staking/shared';
import {
  computePortfolioDistribution,
  filterAndSortWalletAssets,
  formatOptionalUsd,
} from './wallet-assets';

const SAMPLE_ASSETS: WalletAssetBalanceView[] = [
  {
    id: '1',
    walletId: 'w1',
    chainType: 'EVM',
    networkCode: 'ETHEREUM',
    networkName: 'Ethereum',
    chainId: 1,
    chainIdentifier: null,
    assetKey: 'NATIVE:ETH',
    assetType: 'NATIVE',
    symbol: 'ETH',
    name: 'Ethereum',
    standard: 'NATIVE',
    contractAddress: null,
    decimals: 18,
    balanceRaw: '500000000000000000',
    balanceFormatted: '0.5',
    logoUrl: null,
    usdPrice: '2500.00',
    usdValue: '1250.00',
    priceSource: 'binance',
    isSupportedToken: true,
    updatedAt: '2026-12-08T00:00:00Z',
  },
  {
    id: '2',
    walletId: 'w1',
    chainType: 'EVM',
    networkCode: 'ETHEREUM',
    networkName: 'Ethereum',
    chainId: 1,
    chainIdentifier: null,
    assetKey: 'ERC20:0xusdt',
    assetType: 'TOKEN',
    symbol: 'USDT',
    name: 'Tether USD',
    standard: 'ERC20',
    contractAddress: '0xusdt',
    decimals: 6,
    balanceRaw: '100000000',
    balanceFormatted: '100',
    logoUrl: null,
    usdPrice: '1.00',
    usdValue: '100.00',
    priceSource: 'binance',
    isSupportedToken: true,
    updatedAt: '2026-12-08T00:00:00Z',
  },
  {
    id: '3',
    walletId: 'w2',
    chainType: 'EVM',
    networkCode: 'CUSTOM',
    networkName: 'Custom Chain',
    chainId: 88991,
    chainIdentifier: null,
    assetKey: 'ERC20:0xcustom',
    assetType: 'TOKEN',
    symbol: 'CTK',
    name: 'Custom Token',
    standard: 'ERC20',
    contractAddress: '0xcustom',
    decimals: 18,
    balanceRaw: '10000000000000000000',
    balanceFormatted: '10',
    logoUrl: null,
    usdPrice: null,
    usdValue: null,
    priceSource: null,
    isSupportedToken: false,
    updatedAt: '2026-12-08T00:00:00Z',
  },
  {
    id: '4',
    walletId: 'w1',
    chainType: 'EVM',
    networkCode: 'POLYGON',
    networkName: 'Polygon',
    chainId: 137,
    chainIdentifier: null,
    assetKey: 'NATIVE:POL',
    assetType: 'NATIVE',
    symbol: 'POL',
    name: 'Polygon',
    standard: 'NATIVE',
    contractAddress: null,
    decimals: 18,
    balanceRaw: '0',
    balanceFormatted: '0',
    logoUrl: null,
    usdPrice: '0.50',
    usdValue: '0.00',
    priceSource: 'binance',
    isSupportedToken: true,
    updatedAt: '2026-12-08T00:00:00Z',
  },
];

describe('Wallet Assets Filtering, Sorting, and Valuation Display', () => {
  it('hides zero-balance native entries by default and displays Unavailable for null USD', () => {
    const res = filterAndSortWalletAssets(SAMPLE_ASSETS, {
      tab: 'ALL',
      networkCode: 'ALL',
      walletId: 'ALL',
      search: '',
      sortBy: 'usd_desc',
      showZeroBalances: false,
    });
    expect(res.map((r) => r.symbol)).toEqual(['ETH', 'USDT', 'CTK']);
    expect(formatOptionalUsd(null)).toBe('Unavailable');
    expect(formatOptionalUsd('1250.00')).toBe('$1,250.00');
  });

  it('filters by NATIVE/TOKENS tab, search contract/symbol, and sorts properly', () => {
    const tokensOnly = filterAndSortWalletAssets(SAMPLE_ASSETS, {
      tab: 'TOKENS',
      networkCode: 'ALL',
      walletId: 'ALL',
      search: '0xcustom',
      sortBy: 'name_asc',
      showZeroBalances: true,
    });
    expect(tokensOnly).toHaveLength(1);
    expect(tokensOnly[0]?.symbol).toBe('CTK');

    const sortedByBal = filterAndSortWalletAssets(SAMPLE_ASSETS, {
      tab: 'ALL',
      networkCode: 'ALL',
      walletId: 'ALL',
      search: '',
      sortBy: 'balance_desc',
      showZeroBalances: false,
    });
    expect(sortedByBal.map((s) => s.symbol)).toEqual(['USDT', 'CTK', 'ETH']);
  });

  it('computes portfolio allocation slices from priced holdings only', () => {
    const slices = computePortfolioDistribution(SAMPLE_ASSETS);
    expect(slices).toHaveLength(2);
    expect(slices[0]?.label).toBe('ETH');
    expect(Math.round(slices[0]!.pct + slices[1]!.pct)).toBe(100);
  });
});
