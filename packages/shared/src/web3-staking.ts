export type ChainEcosystemType = 'EVM' | 'SOLANA' | 'COSMOS' | 'BITCOIN' | 'CARDANO' | 'POLKADOT';

export type ChainNetworkStatusType =
  | 'ACTIVE'
  | 'INACTIVE'
  | 'MAINTENANCE'
  | 'DEPRECATED'
  | 'TESTING';

export type TokenAssetTypeEnum = 'NATIVE' | 'CONTRACT';
export type TokenRegistryStatusType =
  | 'DRAFT'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'ACTIVE'
  | 'INACTIVE'
  | 'VERIFICATION_FAILED'
  | 'ARCHIVED';
export type PoolContractVerificationStatusType = 'PENDING_REVIEW' | 'COMPATIBLE' | 'UNSUPPORTED';
export type OnChainTxActionType = 'APPROVE' | 'STAKE' | 'UNSTAKE' | 'CLAIM';
export type OnChainTxStatusType =
  | 'AWAITING_WALLET'
  | 'SUBMITTED'
  | 'PENDING'
  | 'CONFIRMED'
  | 'FAILED'
  | 'REPLACED'
  | 'EXPIRED';

export interface WalletConnectorId {
  id:
    | 'metamask'
    | 'trustwallet'
    | 'safepal'
    | 'okx'
    | 'coinbase'
    | 'rabby'
    | 'walletconnect'
    | 'injected'
    | 'phantom'
    | 'solflare'
    | 'keplr'
    | 'leap'
    | 'unisat'
    | 'xverse'
    | 'lace'
    | 'eternl'
    | 'polkadotjs'
    | 'talisman';
  label: string;
  ecosystem: ChainEcosystemType;
}

export interface ConnectedWalletProfile {
  id: string;
  chainType: ChainEcosystemType;
  address: string;
  checksumAddress: string;
  walletProvider: string;
  label: string | null;
  isPrimary: boolean;
  verifiedAt: string;
  lastUsedAt: string | null;
}

export interface BlockchainNetworkView {
  id: string;
  code: string;
  name: string;
  chainId: number | null;
  chainIdentifier?: string | null;
  bech32Prefix?: string | null;
  networkType: ChainEcosystemType;
  nativeCurrencyName: string;
  nativeCurrencySymbol: string;
  nativeDecimals: number;
  logoUrl: string | null;
  explorerTxUrlTemplate: string;
  explorerAddressUrlTemplate?: string | null;
  confirmationsRequired: number;
  isTestnet: boolean;
  status: ChainNetworkStatusType;
  isUnderMaintenance: boolean;
  maintenanceMessage: string | null;
  supportedWallets: string[];
  rpcVerifiedAt: string | null;
  rpcUrlPublicFallback?: string | null;
}

export interface StakingPoolTier {
  name: string;
  minAmount: string;
  maxAmount: string | null;
  rewardRateBps: number;
  lockDurationSec: number;
  eligibilityNote?: string | null;
}

export interface StakingContractCapabilities {
  canReadPoolInfo: boolean;
  canReadBalance: boolean;
  canReadRewards: boolean;
  canReadLockDuration: boolean;
  canReadMinMax: boolean;
  canStake: boolean;
  canUnstake: boolean;
  canClaim: boolean;
  canReadEvents: boolean;
}

export interface TokenDetectionResult {
  validFormat: boolean;
  isContract: boolean;
  isStandardCompliant: boolean;
  duplicateAssetId: string | null;
  networkId: string;
  networkCode: string;
  networkName: string;
  chainId: number | null;
  normalizedIdentifier: string;
  contractAddress: string | null;
  tokenStandard: 'NATIVE' | 'ERC20' | 'SPL' | 'IBC';
  detectedName: string | null;
  detectedSymbol: string | null;
  detectedDecimals: number | null;
  detectedTotalSupply: string | null;
  bytecodeHash: string | null;
  contractVerifiedSource: string | null;
  explorerContractUrl: string | null;
  checks: Record<string, boolean | string | null>;
  error: string | null;
}

export interface PoolContractCompatibilityReport {
  status: PoolContractVerificationStatusType;
  adapterKey: string;
  contractExists: boolean;
  bytecodeSize: number;
  isPaused: boolean | null;
  detectedStakingToken: string | null;
  detectedRewardToken: string | null;
  stakingTokenMatchesAsset: boolean | null;
  rewardTokenMatchesConfig: boolean | null;
  detectedTotalStakedRaw: string | null;
  detectedLockDurationSec: number | null;
  capabilities: StakingContractCapabilities;
  reasons: string[];
}

export function validateStakingTiers(tiers: StakingPoolTier[]): { valid: boolean; error?: string } {
  if (tiers.length === 0) return { valid: true };
  const parsed = tiers.map((t) => ({
    name: t.name.trim(),
    min: Number(t.minAmount),
    max: t.maxAmount !== null && t.maxAmount !== '' ? Number(t.maxAmount) : null,
    rate: t.rewardRateBps,
  }));

  for (const p of parsed) {
    if (!p.name) return { valid: false, error: 'Each staking tier requires a name.' };
    if (!Number.isFinite(p.min) || p.min < 0) {
      return { valid: false, error: `Tier "${p.name}" has an invalid minimum amount.` };
    }
    if (p.max !== null && (!Number.isFinite(p.max) || p.max <= p.min)) {
      return { valid: false, error: `Tier "${p.name}" maxAmount must exceed minAmount.` };
    }
    if (!Number.isFinite(p.rate) || p.rate < 0) {
      return { valid: false, error: `Tier "${p.name}" has a negative reward rate.` };
    }
  }

  const sorted = [...parsed].sort((a, b) => a.min - b.min);
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const cur = sorted[i]!;
    const next = sorted[i + 1]!;
    if (cur.max === null) {
      return {
        valid: false,
        error: `Tier "${cur.name}" has unbounded maxAmount and overlaps with "${next.name}".`,
      };
    }
    if (cur.max > next.min) {
      return {
        valid: false,
        error: `Tier "${cur.name}" range (${cur.min}..${cur.max}) overlaps with "${next.name}" starting at ${next.min}.`,
      };
    }
  }
  return { valid: true };
}

export interface SupportedTokenView {
  id: string;
  networkId: string;
  networkCode: string;
  networkName: string;
  chainId: number | null;
  chainIdentifier?: string | null;
  bech32Prefix?: string | null;
  networkType: ChainEcosystemType;
  ticker: string;
  name: string;
  logoUrl: string;
  contractAddress: string | null;
  tokenDecimals: number;
  tokenType: TokenAssetTypeEnum;
  tokenStandard: string;
  explorerContractUrl: string | null;
  tokenStatus: TokenRegistryStatusType;
  isVerified: boolean;
  isPublished: boolean;
  allowNewStaking: boolean;
  allowUnstaking: boolean;
  allowRewardClaim: boolean;
  minStake: string;
  maxStake: string;
  referenceUsdPrice: string;
  priceStatus?: string;
  priceSource?: string | null;
  priceSyncedAt?: string | null;
  change24hPct?: string | null;
  volume24hUsd?: string | null;
  marketCapUsd?: string | null;
  marketDataSource?: string | null;
  websiteUrl?: string | null;
  activePoolCount?: number;
}

export interface StakingPoolPublicView {
  id: string;
  networkId: string;
  networkCode: string;
  networkName: string;
  chainId: number | null;
  chainIdentifier?: string | null;
  bech32Prefix?: string | null;
  networkType: ChainEcosystemType;
  nativeCurrencySymbol?: string;
  nativeDecimals?: number;
  explorerTxUrlTemplate?: string;
  isTestnet: boolean;
  networkStatus: ChainNetworkStatusType;
  assetId: string;
  tokenSymbol: string;
  tokenName: string;
  tokenLogoUrl: string;
  tokenType: TokenAssetTypeEnum;
  tokenStandard: string;
  tokenDecimals: number;
  tokenContractAddress: string | null;
  allowNewStaking: boolean;
  allowUnstaking: boolean;
  allowRewardClaim: boolean;
  poolName: string;
  poolDescription: string | null;
  poolLogoUrl: string | null;
  stakingModel: 'FLEXIBLE' | 'FIXED';
  contractAddress: string;
  adapterKey: string;
  stakeMethod: string;
  unstakeMethod: string;
  claimMethod: string | null;
  supportedDurationsSec: number[];
  earlyWithdrawalRules: string | null;
  abiJson: unknown;
  lockDurationSec: number;
  unbondingDurationSec: number;
  minAmount: string;
  maxAmount: string | null;
  maxCapacity: string | null;
  estimatedApyBps: number;
  tvlAmount: string;
  rewardCalcMethod: string;
  rewardDistributionMethod: string;
  rewardTokenSymbol: string | null;
  rewardTokenAddress: string | null;
  rewardTokenDecimals: number | null;
  rewardContractAddress: string | null;
  rewardFundingInfo: string | null;
  rewardPoolBalance: string | null;
  startsAt: string | null;
  endsAt: string | null;
  maxParticipants: number | null;
  tiers: StakingPoolTier[];
  capabilities: StakingContractCapabilities | null;
  contractVerificationStatus: PoolContractVerificationStatusType;
  securityReviewStatus: string;
  riskCategory: string;
  contractVersion: string;
  isVerified: boolean;
  status: string;
}

export interface OnChainTxMonitorView {
  id: string;
  networkId: string;
  networkName: string;
  networkCode: string;
  explorerTxUrlTemplate: string;
  assetId: string;
  tokenSymbol: string;
  poolId: string | null;
  poolName: string | null;
  walletAddress: string;
  txHash: string;
  actionType: OnChainTxActionType;
  amount: string;
  status: OnChainTxStatusType;
  confirmations: number;
  confirmationsRequired: number;
  blockNumber: string | null;
  feePaid: string | null;
  errorReason: string | null;
  submittedAt: string;
  confirmedAt: string | null;
}

export type WalletSyncCoverageStatus =
  | 'FULL'
  | 'PARTIAL'
  | 'LIMITED'
  | 'SYNCING'
  | 'FAILED'
  | 'UNSUPPORTED'
  | 'UNAVAILABLE';
export type WalletAssetStandardType =
  | 'NATIVE'
  | 'ERC20'
  | 'BEP20'
  | 'SPL'
  | 'TOKEN_2022'
  | 'COSMOS_BANK'
  | 'IBC'
  | 'CW20'
  | 'BTC_UTXO'
  | 'ADA_NATIVE'
  | 'ADA_CNT'
  | 'DOT_NATIVE';
export type WalletTxDirectionType =
  | 'SENT'
  | 'RECEIVED'
  | 'SELF'
  | 'CONTRACT'
  | 'STAKING'
  | 'IBC'
  | 'FAILED'
  | 'OTHER';
export type WalletTxCategoryType =
  | 'NATIVE_TRANSFER'
  | 'TOKEN_TRANSFER'
  | 'NFT_TRANSFER'
  | 'CONTRACT_INTERACTION'
  | 'STAKING'
  | 'IBC_TRANSFER'
  | 'FAILED'
  | 'OTHER';
export type WalletTxStatusType = 'SUCCESS' | 'FAILED' | 'PENDING';

export interface WalletNetworkSyncView {
  networkCode: string;
  networkName: string;
  nativeCurrencySymbol?: string | null;
  chainType: ChainEcosystemType;
  chainId: number | null;
  chainIdentifier: string | null;
  coverageStatus: WalletSyncCoverageStatus;
  tokenDiscoveryStatus?: 'FULL' | 'PARTIAL' | 'UNSUPPORTED' | string;
  detectedAssetCount?: number;
  providerUsed: string | null;
  hasMoreHistory: boolean;
  totalSyncedTxs: number;
  latestTxAt: string | null;
  syncError: string | null;
  lastSyncedAt: string | null;
  coverageNote: string | null;
}

export interface WalletAssetBalanceView {
  id: string;
  walletId: string;
  walletProvider?: string | null;
  accountAddress?: string | null;
  chainType: ChainEcosystemType;
  networkCode: string;
  networkName: string;
  chainId: number | null;
  chainIdentifier: string | null;
  assetKey: string;
  assetType?: 'NATIVE' | 'TOKEN' | 'STAKED';
  symbol: string;
  name: string;
  standard: WalletAssetStandardType;
  contractAddress: string | null;
  decimals: number;
  balanceRaw: string;
  balanceFormatted: string;
  logoUrl: string | null;
  usdPrice: string | null;
  usdValue: string | null;
  change24hPct?: string | null;
  priceSource: string | null;
  discoverySource?: string | null;
  verificationStatus?: 'VERIFIED' | 'DETECTED' | 'UNVERIFIED' | string;
  explorerUrl?: string | null;
  isTestnet?: boolean;
  isSupportedToken: boolean;
  stakingAssetId?: string | null;
  updatedAt: string;
}

export interface AggregatedWalletAssetsResponse {
  totalUsdValue: string | null;
  hasUnpricedAssets: boolean;
  unpricedAssetCount: number;
  totalDetectedAssets: number;
  nonZeroAssetCount: number;
  connectedWalletCount: number;
  supportedNetworkCount: number;
  lastSyncedAt: string | null;
  wallets: Array<
    ConnectedWalletProfile & {
      totalUsdValue: string | null;
      nonZeroAssetCount: number;
      hasUnpricedAssets: boolean;
      lastSyncedAt: string | null;
    }
  >;
  networkCoverages: Array<
    WalletNetworkSyncView & {
      walletId: string;
      walletProvider: string;
      accountAddress: string;
    }
  >;
  assets: WalletAssetBalanceView[];
}

export interface WalletPortfolioSummaryView {
  wallet: ConnectedWalletProfile;
  totalUsdValue: string | null;
  hasUnpricedAssets: boolean;
  nativeAssetCount: number;
  tokenAssetCount: number;
  unpricedAssetCount: number;
  totalSyncedTransactions: number;
  latestTransactionAt: string | null;
  balances: WalletAssetBalanceView[];
  syncStates: WalletNetworkSyncView[];
  supportedTxCategories: Array<'ALL' | 'SENT' | 'RECEIVED' | WalletTxCategoryType>;
}

export interface WalletOnChainTxView {
  id: string;
  walletId: string;
  chainType: ChainEcosystemType;
  networkCode: string;
  networkName: string;
  chainId: number | null;
  chainIdentifier: string | null;
  txHash: string;
  logKey: string;
  direction: WalletTxDirectionType;
  category: WalletTxCategoryType;
  txTypeLabel: string;
  status: WalletTxStatusType;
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
  blockTimestamp: string | null;
  feeFormatted: string | null;
  feeSymbol: string | null;
  gasUsed: string | null;
  gasPrice: string | null;
  explorerUrl: string | null;
  providerUsed: string | null;
  metadataJson: Record<string, unknown> | null;
}

export function getSupportedTxCategoriesForEcosystem(
  ecosystem: ChainEcosystemType
): Array<'ALL' | 'SENT' | 'RECEIVED' | WalletTxCategoryType> {
  if (ecosystem === 'EVM') {
    return [
      'ALL',
      'SENT',
      'RECEIVED',
      'TOKEN_TRANSFER',
      'NATIVE_TRANSFER',
      'CONTRACT_INTERACTION',
      'NFT_TRANSFER',
      'FAILED',
    ];
  }
  if (ecosystem === 'SOLANA') {
    return [
      'ALL',
      'SENT',
      'RECEIVED',
      'TOKEN_TRANSFER',
      'NATIVE_TRANSFER',
      'STAKING',
      'CONTRACT_INTERACTION',
      'FAILED',
    ];
  }
  return [
    'ALL',
    'SENT',
    'RECEIVED',
    'NATIVE_TRANSFER',
    'IBC_TRANSFER',
    'STAKING',
    'CONTRACT_INTERACTION',
    'FAILED',
  ];
}

const EVM_EXPLORER_BASE_BY_CHAIN_ID: Record<number, string> = {
  1: 'https://etherscan.io',
  11155111: 'https://sepolia.etherscan.io',
  56: 'https://bscscan.com',
  137: 'https://polygonscan.com',
  42161: 'https://arbiscan.io',
  10: 'https://optimistic.etherscan.io',
  43114: 'https://snowtrace.io',
  8453: 'https://basescan.org',
};

const COSMOS_EXPLORER_TX_BY_CHAIN_ID: Record<string, (txHash: string) => string> = {
  'cosmoshub-4': (h) => `https://www.mintscan.io/cosmos/tx/${encodeURIComponent(h)}`,
  'osmosis-1': (h) => `https://www.mintscan.io/osmosis/tx/${encodeURIComponent(h)}`,
  celestia: (h) => `https://www.mintscan.io/celestia/tx/${encodeURIComponent(h)}`,
  'injective-1': (h) => `https://explorer.injective.network/transaction/${encodeURIComponent(h)}`,
  'neutron-1': (h) => `https://www.mintscan.io/neutron/tx/${encodeURIComponent(h)}`,
  'stride-1': (h) => `https://www.mintscan.io/stride/tx/${encodeURIComponent(h)}`,
  'juno-1': (h) => `https://www.mintscan.io/juno/tx/${encodeURIComponent(h)}`,
};

export function resolveChainExplorerTxUrl(params: {
  chainType: ChainEcosystemType;
  txHash: string;
  chainId?: number | null;
  chainIdentifier?: string | null;
  networkCode?: string | null;
  txTemplate?: string | null;
}): string | null {
  const hash = params.txHash.trim();
  if (!hash) return null;
  if (params.txTemplate && params.txTemplate.includes('{txHash}')) {
    return params.txTemplate.replace('{txHash}', encodeURIComponent(hash));
  }
  if (params.chainType === 'EVM') {
    const base = params.chainId ? EVM_EXPLORER_BASE_BY_CHAIN_ID[params.chainId] : undefined;
    return base ? `${base}/tx/${encodeURIComponent(hash)}` : null;
  }
  if (params.chainType === 'SOLANA') {
    const isDevnet = params.networkCode?.toUpperCase().includes('DEVNET');
    return `https://solscan.io/tx/${encodeURIComponent(hash)}${isDevnet ? '?cluster=devnet' : ''}`;
  }
  if (params.chainType === 'BITCOIN') {
    return `https://mempool.space/tx/${encodeURIComponent(hash)}`;
  }
  if (params.chainType === 'CARDANO') {
    return `https://cardanoscan.io/transaction/${encodeURIComponent(hash)}`;
  }
  if (params.chainType === 'POLKADOT') {
    return `https://polkadot.subscan.io/extrinsic/${encodeURIComponent(hash)}`;
  }
  const cid = params.chainIdentifier?.trim();
  if (cid && COSMOS_EXPLORER_TX_BY_CHAIN_ID[cid]) {
    return COSMOS_EXPLORER_TX_BY_CHAIN_ID[cid]!(hash);
  }
  return `https://www.mintscan.io/cosmos/tx/${encodeURIComponent(hash)}`;
}

export function resolveChainExplorerAddressUrl(params: {
  chainType: ChainEcosystemType;
  address: string;
  chainId?: number | null;
  chainIdentifier?: string | null;
  networkCode?: string | null;
  addressTemplate?: string | null;
}): string | null {
  const addr = params.address.trim();
  if (!addr) return null;
  if (params.addressTemplate && params.addressTemplate.includes('{address}')) {
    return params.addressTemplate.replace('{address}', encodeURIComponent(addr));
  }
  if (params.chainType === 'EVM') {
    const base = params.chainId ? EVM_EXPLORER_BASE_BY_CHAIN_ID[params.chainId] : undefined;
    return base ? `${base}/address/${encodeURIComponent(addr)}` : null;
  }
  if (params.chainType === 'SOLANA') {
    const isDevnet = params.networkCode?.toUpperCase().includes('DEVNET');
    return `https://solscan.io/account/${encodeURIComponent(addr)}${isDevnet ? '?cluster=devnet' : ''}`;
  }
  if (params.chainType === 'BITCOIN') {
    return `https://mempool.space/address/${encodeURIComponent(addr)}`;
  }
  if (params.chainType === 'CARDANO') {
    return `https://cardanoscan.io/address/${encodeURIComponent(addr)}`;
  }
  if (params.chainType === 'POLKADOT') {
    return `https://polkadot.subscan.io/account/${encodeURIComponent(addr)}`;
  }
  const cid = params.chainIdentifier?.trim();
  if (cid === 'osmosis-1') return `https://www.mintscan.io/osmosis/address/${encodeURIComponent(addr)}`;
  if (cid === 'celestia') return `https://www.mintscan.io/celestia/address/${encodeURIComponent(addr)}`;
  if (cid === 'injective-1') return `https://explorer.injective.network/account/${encodeURIComponent(addr)}`;
  if (cid === 'neutron-1') return `https://www.mintscan.io/neutron/address/${encodeURIComponent(addr)}`;
  if (cid === 'stride-1') return `https://www.mintscan.io/stride/address/${encodeURIComponent(addr)}`;
  return `https://www.mintscan.io/cosmos/address/${encodeURIComponent(addr)}`;
}
