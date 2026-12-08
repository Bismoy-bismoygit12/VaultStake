import type { WalletAssetBalanceView } from '@staking/shared';

export type AssetTabFilter = 'ALL' | 'NATIVE' | 'TOKENS';
export type AssetSortKey = 'usd_desc' | 'balance_desc' | 'name_asc' | 'network_asc';

export interface WalletAssetFilterOptions {
  tab: AssetTabFilter;
  networkCode: string;
  walletId: string;
  search: string;
  sortBy: AssetSortKey;
  showZeroBalances: boolean;
}

const NATIVE_STANDARDS = new Set(['NATIVE', 'BTC_UTXO', 'ADA_NATIVE', 'DOT_NATIVE', 'COSMOS_BANK']);

export function isNativeAssetHolding(asset: Pick<WalletAssetBalanceView, 'assetType' | 'standard'>): boolean {
  if (asset.assetType) return asset.assetType === 'NATIVE';
  return NATIVE_STANDARDS.has(asset.standard);
}

export function formatAssetAmount(balanceFormatted: string, maxDecimals = 6): string {
  const num = Number(balanceFormatted);
  if (!Number.isFinite(num)) return balanceFormatted;
  if (num === 0) return '0';
  if (Math.abs(num) > 0 && Math.abs(num) < 0.000001) {
    return balanceFormatted;
  }
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: maxDecimals,
  });
}

export function formatOptionalUsd(usd: string | null | undefined, minDecimals = 2, maxDecimals = 2): string {
  if (usd === null || usd === undefined || usd === '') return 'Unavailable';
  const num = Number(usd);
  if (!Number.isFinite(num)) return 'Unavailable';
  return `$${num.toLocaleString(undefined, {
    minimumFractionDigits: minDecimals,
    maximumFractionDigits: maxDecimals,
  })}`;
}

export function filterAndSortWalletAssets(
  assets: WalletAssetBalanceView[],
  opts: WalletAssetFilterOptions
): WalletAssetBalanceView[] {
  const query = opts.search.trim().toLowerCase();

  const filtered = assets.filter((item) => {
    const bal = Number(item.balanceFormatted || '0');
    if (!opts.showZeroBalances && (!Number.isFinite(bal) || bal <= 0)) {
      return false;
    }
    const isNative = isNativeAssetHolding(item);
    if (opts.tab === 'NATIVE' && !isNative) return false;
    if (opts.tab === 'TOKENS' && isNative) return false;
    if (opts.networkCode !== 'ALL' && item.networkCode !== opts.networkCode) return false;
    if (opts.walletId !== 'ALL' && item.walletId !== opts.walletId) return false;
    if (query) {
      const matchesSymbol = item.symbol.toLowerCase().includes(query);
      const matchesName = item.name.toLowerCase().includes(query);
      const matchesNetwork = item.networkName.toLowerCase().includes(query);
      const matchesContract = item.contractAddress?.toLowerCase().includes(query) ?? false;
      if (!matchesSymbol && !matchesName && !matchesNetwork && !matchesContract) {
        return false;
      }
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (opts.sortBy === 'name_asc') {
      return a.symbol.localeCompare(b.symbol) || a.networkName.localeCompare(b.networkName);
    }
    if (opts.sortBy === 'network_asc') {
      return a.networkName.localeCompare(b.networkName) || a.symbol.localeCompare(b.symbol);
    }
    if (opts.sortBy === 'balance_desc') {
      const diff = Number(b.balanceFormatted || '0') - Number(a.balanceFormatted || '0');
      if (diff !== 0) return diff;
      return a.symbol.localeCompare(b.symbol);
    }
    // usd_desc (default)
    const aUsd = a.usdValue !== null ? Number(a.usdValue) : -1;
    const bUsd = b.usdValue !== null ? Number(b.usdValue) : -1;
    if (aUsd !== bUsd) return bUsd - aUsd;
    const balDiff = Number(b.balanceFormatted || '0') - Number(a.balanceFormatted || '0');
    if (balDiff !== 0) return balDiff;
    return a.symbol.localeCompare(b.symbol);
  });
}

export interface PortfolioSlice {
  label: string;
  networkName: string;
  usdValue: number;
  pct: number;
  color: string;
}

const SLICE_COLORS = ['#F0B90B', '#0ECB81', '#3B82F6', '#A855F7', '#EC4899', '#64748B'];

export function computePortfolioDistribution(assets: WalletAssetBalanceView[]): PortfolioSlice[] {
  const priced = assets
    .filter((a) => a.usdValue !== null && Number(a.usdValue) > 0)
    .map((a) => ({
      label: a.symbol,
      networkName: a.networkName,
      usdValue: Number(a.usdValue!),
    }))
    .sort((a, b) => b.usdValue - a.usdValue);

  const total = priced.reduce((acc, item) => acc + item.usdValue, 0);
  if (total <= 0) return [];

  const top = priced.slice(0, 5);
  const remainder = priced.slice(5).reduce((acc, item) => acc + item.usdValue, 0);

  const slices: PortfolioSlice[] = top.map((item, idx) => ({
    label: item.label,
    networkName: item.networkName,
    usdValue: item.usdValue,
    pct: (item.usdValue / total) * 100,
    color: SLICE_COLORS[idx]!,
  }));

  if (remainder > 0) {
    slices.push({
      label: 'Other Assets',
      networkName: 'Multiple Networks',
      usdValue: remainder,
      pct: (remainder / total) * 100,
      color: SLICE_COLORS[5]!,
    });
  }

  return slices;
}
