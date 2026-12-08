import { ChainEcosystem } from '@prisma/client';
import type {
  PoolContractCompatibilityReport,
  StakingContractCapabilities,
} from '@staking/shared';
import {
  createPublicClient,
  getAddress,
  http,
  isAddress,
  parseAbi,
  toFunctionSelector,
  type Abi,
  type Address,
} from 'viem';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address;

export interface ApprovedAdapterDefinition {
  key: string;
  label: string;
  ecosystem: ChainEcosystem;
  stakingModel: 'FLEXIBLE' | 'FIXED';
  defaultStakeMethod: string;
  defaultUnstakeMethod: string;
  defaultClaimMethod: string | null;
  abi: Abi;
}

const ABI_FLEXIBLE = parseAbi([
  'function stake(uint256 amount) external',
  'function unstake(uint256 amount) external',
  'function withdraw(uint256 amount) external',
  'function claimRewards() external',
  'function getReward() external',
  'function balanceOf(address account) external view returns (uint256)',
  'function earned(address account) external view returns (uint256)',
  'function totalSupply() external view returns (uint256)',
  'function stakingToken() external view returns (address)',
  'function rewardsToken() external view returns (address)',
  'function minStake() external view returns (uint256)',
  'function paused() external view returns (bool)',
]);

const ABI_FIXED_LOCK = parseAbi([
  'function stake(uint256 amount) external',
  'function unstake(uint256 amount) external',
  'function withdraw(uint256 amount) external',
  'function claimRewards() external',
  'function balanceOf(address account) external view returns (uint256)',
  'function earned(address account) external view returns (uint256)',
  'function totalSupply() external view returns (uint256)',
  'function stakingToken() external view returns (address)',
  'function rewardsToken() external view returns (address)',
  'function lockDuration() external view returns (uint256)',
  'function unlockTime(address account) external view returns (uint256)',
  'function paused() external view returns (bool)',
]);

const ABI_SYNTHETIX = parseAbi([
  'function stake(uint256 amount) external',
  'function withdraw(uint256 amount) external',
  'function getReward() external',
  'function exit() external',
  'function balanceOf(address account) external view returns (uint256)',
  'function earned(address account) external view returns (uint256)',
  'function totalSupply() external view returns (uint256)',
  'function stakingToken() external view returns (address)',
  'function rewardsToken() external view returns (address)',
  'function rewardsDuration() external view returns (uint256)',
  'function periodFinish() external view returns (uint256)',
  'function paused() external view returns (bool)',
]);

const ABI_ERC4626 = parseAbi([
  'function deposit(uint256 assets, address receiver) external returns (uint256)',
  'function withdraw(uint256 assets, address receiver, address owner) external returns (uint256)',
  'function redeem(uint256 shares, address receiver, address owner) external returns (uint256)',
  'function asset() external view returns (address)',
  'function totalAssets() external view returns (uint256)',
  'function balanceOf(address owner) external view returns (uint256)',
  'function convertToAssets(uint256 shares) external view returns (uint256)',
  'function paused() external view returns (bool)',
]);

const ABI_NATIVE_PAYABLE = parseAbi([
  'function stake(uint256 amount) external payable',
  'function unstake(uint256 amount) external',
  'function claimRewards() external',
  'function balanceOf(address account) external view returns (uint256)',
  'function earned(address account) external view returns (uint256)',
  'function totalSupply() external view returns (uint256)',
  'function paused() external view returns (bool)',
]);

export const APPROVED_STAKING_ADAPTERS: Record<string, ApprovedAdapterDefinition> = {
  evm_flexible_staking: {
    key: 'evm_flexible_staking',
    label: 'EVM Flexible Staking Pool',
    ecosystem: ChainEcosystem.EVM,
    stakingModel: 'FLEXIBLE',
    defaultStakeMethod: 'stake',
    defaultUnstakeMethod: 'unstake',
    defaultClaimMethod: 'claimRewards',
    abi: ABI_FLEXIBLE,
  },
  evm_fixed_lock_staking: {
    key: 'evm_fixed_lock_staking',
    label: 'EVM Fixed-Term Lock Staking',
    ecosystem: ChainEcosystem.EVM,
    stakingModel: 'FIXED',
    defaultStakeMethod: 'stake',
    defaultUnstakeMethod: 'unstake',
    defaultClaimMethod: 'claimRewards',
    abi: ABI_FIXED_LOCK,
  },
  evm_synthetix_rewards: {
    key: 'evm_synthetix_rewards',
    label: 'Synthetix StakingRewards Adapter',
    ecosystem: ChainEcosystem.EVM,
    stakingModel: 'FLEXIBLE',
    defaultStakeMethod: 'stake',
    defaultUnstakeMethod: 'withdraw',
    defaultClaimMethod: 'getReward',
    abi: ABI_SYNTHETIX,
  },
  evm_erc4626_vault: {
    key: 'evm_erc4626_vault',
    label: 'ERC-4626 Staking Vault',
    ecosystem: ChainEcosystem.EVM,
    stakingModel: 'FLEXIBLE',
    defaultStakeMethod: 'deposit',
    defaultUnstakeMethod: 'withdraw',
    defaultClaimMethod: null,
    abi: ABI_ERC4626,
  },
  evm_native_payable_staking: {
    key: 'evm_native_payable_staking',
    label: 'Native Currency Payable Staking Pool',
    ecosystem: ChainEcosystem.EVM,
    stakingModel: 'FLEXIBLE',
    defaultStakeMethod: 'stake',
    defaultUnstakeMethod: 'unstake',
    defaultClaimMethod: 'claimRewards',
    abi: ABI_NATIVE_PAYABLE,
  },
};

export function getApprovedAdapterDefinition(adapterKey: string): ApprovedAdapterDefinition | null {
  if (adapterKey === 'evm_generic_staking') {
    return APPROVED_STAKING_ADAPTERS.evm_flexible_staking!;
  }
  return APPROVED_STAKING_ADAPTERS[adapterKey] ?? null;
}

function bytecodeContainsMethodSignature(bytecodeHex: string, signature: string): boolean {
  const selector = toFunctionSelector(signature).slice(2).toLowerCase();
  const hex = bytecodeHex.toLowerCase();
  if (hex.includes(selector)) return true;
  // Solidity optimizer encodes selectors starting with 0x00 via PUSH3 (`0x62` + 3 bytes)
  if (selector.startsWith('00')) {
    return hex.includes(`62${selector.slice(2)}`);
  }
  return false;
}

export async function verifyPoolContractCompatibility(params: {
  ecosystem: ChainEcosystem;
  rpcUrl: string;
  contractAddress: string;
  adapterKey: string;
  tokenContractAddress: string | null;
  rewardTokenAddress?: string | null;
  stakeMethod: string;
  unstakeMethod: string;
  claimMethod?: string | null;
}): Promise<PoolContractCompatibilityReport> {
  const emptyCaps: StakingContractCapabilities = {
    canReadPoolInfo: false,
    canReadBalance: false,
    canReadRewards: false,
    canReadLockDuration: false,
    canReadMinMax: false,
    canStake: false,
    canUnstake: false,
    canClaim: false,
    canReadEvents: false,
  };

  if (params.ecosystem !== ChainEcosystem.EVM) {
    return {
      status: 'UNSUPPORTED',
      adapterKey: params.adapterKey,
      contractExists: false,
      bytecodeSize: 0,
      isPaused: null,
      detectedStakingToken: null,
      detectedRewardToken: null,
      stakingTokenMatchesAsset: null,
      rewardTokenMatchesConfig: null,
      detectedTotalStakedRaw: null,
      detectedLockDurationSec: null,
      capabilities: emptyCaps,
      reasons: [
        `${params.ecosystem} smart-contract staking adapters are not yet deployed or verified; non-EVM contract execution remains disabled safely.`,
      ],
    };
  }

  const adapter = getApprovedAdapterDefinition(params.adapterKey);
  if (!adapter) {
    return {
      status: 'UNSUPPORTED',
      adapterKey: params.adapterKey,
      contractExists: false,
      bytecodeSize: 0,
      isPaused: null,
      detectedStakingToken: null,
      detectedRewardToken: null,
      stakingTokenMatchesAsset: null,
      rewardTokenMatchesConfig: null,
      detectedTotalStakedRaw: null,
      detectedLockDurationSec: null,
      capabilities: emptyCaps,
      reasons: [`Unapproved adapter key "${params.adapterKey}". Only vetted adapter interfaces are permitted.`],
    };
  }

  if (!isAddress(params.contractAddress)) {
    return {
      status: 'UNSUPPORTED',
      adapterKey: adapter.key,
      contractExists: false,
      bytecodeSize: 0,
      isPaused: null,
      detectedStakingToken: null,
      detectedRewardToken: null,
      stakingTokenMatchesAsset: null,
      rewardTokenMatchesConfig: null,
      detectedTotalStakedRaw: null,
      detectedLockDurationSec: null,
      capabilities: emptyCaps,
      reasons: ['Invalid EVM staking contract address format.'],
    };
  }

  const client = createPublicClient({ transport: http(params.rpcUrl, { timeout: 8_000, retryCount: 1 }) });
  const addr = getAddress(params.contractAddress) as Address;
  const code = await client.getBytecode({ address: addr }).catch(() => undefined);

  if (!code || code === '0x') {
    return {
      status: 'UNSUPPORTED',
      adapterKey: adapter.key,
      contractExists: false,
      bytecodeSize: 0,
      isPaused: null,
      detectedStakingToken: null,
      detectedRewardToken: null,
      stakingTokenMatchesAsset: null,
      rewardTokenMatchesConfig: null,
      detectedTotalStakedRaw: null,
      detectedLockDurationSec: null,
      capabilities: emptyCaps,
      reasons: ['No deployed bytecode found at pool contract address on selected network.'],
    };
  }

  const bytecodeSize = (code.length - 2) / 2;
  const reasons: string[] = [];

  // Probe standard read methods safely
  const [totalStaked, balOk, earnedOk, pausedState, stakingTok, assetTok, rewardsTok, lockDur, minStakeRes] =
    await Promise.all([
      client.readContract({ address: addr, abi: ABI_SYNTHETIX, functionName: 'totalSupply' })
        .catch(() => client.readContract({ address: addr, abi: ABI_ERC4626, functionName: 'totalAssets' }))
        .catch(() => null),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'balanceOf', args: [ZERO_ADDRESS] })
        .then(() => true)
        .catch(() => false),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'earned', args: [ZERO_ADDRESS] })
        .then(() => true)
        .catch(() => false),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'paused' }).catch(() => null),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'stakingToken' }).catch(() => null),
      client.readContract({ address: addr, abi: ABI_ERC4626, functionName: 'asset' }).catch(() => null),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'rewardsToken' }).catch(() => null),
      client.readContract({ address: addr, abi: ABI_FIXED_LOCK, functionName: 'lockDuration' })
        .catch(() => client.readContract({ address: addr, abi: ABI_SYNTHETIX, functionName: 'rewardsDuration' }))
        .catch(() => null),
      client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'minStake' }).catch(() => null),
    ]);

  const detectedStakingToken = (stakingTok || assetTok) ? String(stakingTok || assetTok) : null;
  const detectedRewardToken = rewardsTok ? String(rewardsTok) : null;

  let stakingTokenMatchesAsset: boolean | null = null;
  if (detectedStakingToken && params.tokenContractAddress && isAddress(params.tokenContractAddress)) {
    stakingTokenMatchesAsset =
      detectedStakingToken.toLowerCase() === params.tokenContractAddress.toLowerCase();
    if (!stakingTokenMatchesAsset) {
      reasons.push(
        `Contract stakingToken (${detectedStakingToken}) does not match configured asset contract (${params.tokenContractAddress}).`
      );
    }
  }

  let rewardTokenMatchesConfig: boolean | null = null;
  if (detectedRewardToken && params.rewardTokenAddress && isAddress(params.rewardTokenAddress)) {
    rewardTokenMatchesConfig =
      detectedRewardToken.toLowerCase() === params.rewardTokenAddress.toLowerCase();
    if (!rewardTokenMatchesConfig) {
      reasons.push(
        `Contract rewardsToken (${detectedRewardToken}) does not match configured rewardToken (${params.rewardTokenAddress}).`
      );
    }
  }

  const stakeSig =
    adapter.key === 'evm_erc4626_vault'
      ? `${params.stakeMethod}(uint256,address)`
      : `${params.stakeMethod}(uint256)`;
  const unstakeSig =
    adapter.key === 'evm_erc4626_vault'
      ? `${params.unstakeMethod}(uint256,address,address)`
      : `${params.unstakeMethod}(uint256)`;
  const claimSig = params.claimMethod ? `${params.claimMethod}()` : null;

  const canStake = bytecodeContainsMethodSignature(code, stakeSig);
  const canUnstake = bytecodeContainsMethodSignature(code, unstakeSig);
  const canClaim = claimSig ? bytecodeContainsMethodSignature(code, claimSig) : false;

  if (!canStake) reasons.push(`Bytecode does not contain expected stake selector "${stakeSig}".`);
  if (!canUnstake) reasons.push(`Bytecode does not contain expected unstake selector "${unstakeSig}".`);
  if (!balOk) reasons.push('Contract failed read probe for balanceOf(address).');

  const capabilities: StakingContractCapabilities = {
    canReadPoolInfo: totalStaked !== null || detectedStakingToken !== null,
    canReadBalance: balOk,
    canReadRewards: earnedOk,
    canReadLockDuration: lockDur !== null,
    canReadMinMax: minStakeRes !== null,
    canStake,
    canUnstake,
    canClaim,
    canReadEvents: true,
  };

  const compatible =
    canStake &&
    canUnstake &&
    balOk &&
    stakingTokenMatchesAsset !== false &&
    rewardTokenMatchesConfig !== false;

  return {
    status: compatible ? 'COMPATIBLE' : 'UNSUPPORTED',
    adapterKey: adapter.key,
    contractExists: true,
    bytecodeSize,
    isPaused: typeof pausedState === 'boolean' ? pausedState : null,
    detectedStakingToken,
    detectedRewardToken,
    stakingTokenMatchesAsset,
    rewardTokenMatchesConfig,
    detectedTotalStakedRaw: totalStaked !== null ? String(totalStaked) : null,
    detectedLockDurationSec: lockDur !== null ? Number(lockDur) : null,
    capabilities,
    reasons,
  };
}

export async function readLivePoolAndUserStats(params: {
  rpcUrl: string;
  contractAddress: string;
  adapterKey: string;
  walletAddress?: string | null;
}): Promise<{
  totalStakedRaw: string | null;
  isPaused: boolean | null;
  lockDurationSec: number | null;
  userStakedRaw: string | null;
  userPendingRewardsRaw: string | null;
  userUnlockTimestamp: number | null;
}> {
  if (!isAddress(params.contractAddress)) {
    return {
      totalStakedRaw: null,
      isPaused: null,
      lockDurationSec: null,
      userStakedRaw: null,
      userPendingRewardsRaw: null,
      userUnlockTimestamp: null,
    };
  }
  const client = createPublicClient({ transport: http(params.rpcUrl, { timeout: 6_000 }) });
  const addr = getAddress(params.contractAddress) as Address;
  const user = params.walletAddress && isAddress(params.walletAddress) ? (getAddress(params.walletAddress) as Address) : null;

  const [totalStaked, pausedState, lockDur, userBal, userEarned, userUnlock] = await Promise.all([
    client.readContract({ address: addr, abi: ABI_SYNTHETIX, functionName: 'totalSupply' })
      .catch(() => client.readContract({ address: addr, abi: ABI_ERC4626, functionName: 'totalAssets' }))
      .catch(() => null),
    client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'paused' }).catch(() => null),
    client.readContract({ address: addr, abi: ABI_FIXED_LOCK, functionName: 'lockDuration' }).catch(() => null),
    user
      ? client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'balanceOf', args: [user] }).catch(() => null)
      : Promise.resolve(null),
    user
      ? client.readContract({ address: addr, abi: ABI_FLEXIBLE, functionName: 'earned', args: [user] }).catch(() => null)
      : Promise.resolve(null),
    user
      ? client.readContract({ address: addr, abi: ABI_FIXED_LOCK, functionName: 'unlockTime', args: [user] }).catch(() => null)
      : Promise.resolve(null),
  ]);

  return {
    totalStakedRaw: totalStaked !== null ? String(totalStaked) : null,
    isPaused: typeof pausedState === 'boolean' ? pausedState : null,
    lockDurationSec: lockDur !== null ? Number(lockDur) : null,
    userStakedRaw: userBal !== null ? String(userBal) : null,
    userPendingRewardsRaw: userEarned !== null ? String(userEarned) : null,
    userUnlockTimestamp: userUnlock !== null ? Number(userUnlock) : null,
  };
}
