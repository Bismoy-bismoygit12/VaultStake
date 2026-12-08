import type {
  ChainEcosystem,
  WalletAssetStandard,
  WalletSyncCoverage,
  WalletTxCategory,
  WalletTxDirection,
  WalletTxStatus,
} from '@prisma/client';

export interface IndexedAssetHolding {
  networkCode: string;
  networkName: string;
  chainType: ChainEcosystem;
  chainId: number | null;
  chainIdentifier: string | null;
  assetKey: string;
  symbol: string;
  name: string;
  standard: WalletAssetStandard;
  contractAddress: string | null;
  decimals: number;
  balanceRaw: string;
  balanceFormatted: string;
  logoUrl: string | null;
  isSupportedToken: boolean;
  discoverySource?: string;
  verificationStatus?: 'VERIFIED' | 'DETECTED' | 'UNVERIFIED';
  explorerUrl?: string | null;
  isTestnet?: boolean;
  stakingAssetId?: string | null;
}

export interface IndexedWalletTx {
  networkCode: string;
  networkName: string;
  chainType: ChainEcosystem;
  chainId: number | null;
  chainIdentifier: string | null;
  txHash: string;
  logKey: string;
  direction: WalletTxDirection;
  category: WalletTxCategory;
  txTypeLabel: string;
  status: WalletTxStatus;
  assetSymbol: string | null;
  assetName: string | null;
  tokenStandard: string | null;
  tokenContractAddress: string | null;
  tokenDecimals: number | null;
  amountRaw: string | null;
  amountFormatted: string | null;
  nativeValueFormatted: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  blockNumberOrSlot: string | null;
  blockTimestamp: Date | null;
  feeFormatted: string | null;
  feeSymbol: string | null;
  gasUsed: string | null;
  gasPrice: string | null;
  explorerUrl: string | null;
  providerUsed: string;
  metadataJson: Record<string, unknown> | null;
}

export interface NetworkSyncOutput {
  networkCode: string;
  networkName: string;
  nativeCurrencySymbol?: string | null;
  chainType: ChainEcosystem;
  chainId: number | null;
  chainIdentifier: string | null;
  isTestnet?: boolean;
  coverageStatus: WalletSyncCoverage;
  tokenDiscoveryStatus?: 'FULL' | 'PARTIAL' | 'UNSUPPORTED';
  providerUsed: string | null;
  cursorJson: Record<string, unknown> | null;
  coverageNote?: string | null;
  syncError: string | null;
  holdings: IndexedAssetHolding[];
  transactions: IndexedWalletTx[];
}
