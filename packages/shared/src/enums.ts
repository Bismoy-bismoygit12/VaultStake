export enum KycStatus {
  VERIFIED = 'VERIFIED',
  PENDING = 'PENDING',
  REJECTED = 'REJECTED',
}

export enum ExchangeAccountStatus {
  ACTIVE = 'ACTIVE',
  RESTRICTED = 'RESTRICTED',
  SUSPENDED = 'SUSPENDED',
}

export enum StakingType {
  FLEXIBLE = 'FLEXIBLE',
}

export enum RewardDestination {
  EXCHANGE_WALLET = 'EXCHANGE_WALLET',
  PROTOCOL_COMPOUND = 'PROTOCOL_COMPOUND',
}

/**
 * Exact user-facing position statuses required by Module 4.12.
 */
export enum PositionStatus {
  PENDING = 'PENDING',
  ACTIVE = 'ACTIVE',
  UNBONDING = 'UNBONDING',
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
}

/**
 * Robust backend operation state machine required by Section 12.
 */
export enum OperationState {
  REQUESTED = 'REQUESTED',
  VALIDATING = 'VALIDATING',
  SUBMITTED = 'SUBMITTED',
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  FAILED = 'FAILED',
  REQUIRES_RECONCILIATION = 'REQUIRES_RECONCILIATION',
}

export enum TransferDirection {
  EXCHANGE_TO_STAKING = 'EXCHANGE_TO_STAKING',
  STAKING_TO_EXCHANGE = 'STAKING_TO_EXCHANGE',
}

export enum TransactionType {
  STAKE = 'STAKE',
  UNSTAKE = 'UNSTAKE',
  REWARD_PAID = 'REWARD_PAID',
  INTERNAL_TRANSFER = 'INTERNAL_TRANSFER',
}

export enum TransactionStatus {
  PENDING = 'PENDING',
  CONFIRMED = 'CONFIRMED',
  FAILED = 'FAILED',
  REQUIRES_RECONCILIATION = 'REQUIRES_RECONCILIATION',
}

export enum LedgerBucket {
  AVAILABLE = 'AVAILABLE',
  STAKED = 'STAKED',
  UNBONDING = 'UNBONDING',
  REWARD = 'REWARD',
  PLATFORM_FEE = 'PLATFORM_FEE',
  RETURNED = 'RETURNED',
}

export enum ValidatorHealth {
  HEALTHY = 'HEALTHY',
  DEGRADED = 'DEGRADED',
  SLASHED = 'SLASHED',
  OFFLINE = 'OFFLINE',
}

export enum AdminRole {
  SUPER_ADMIN = 'SUPER_ADMIN',
  OPS_FINANCE = 'OPS_FINANCE',
  SUPPORT_CONTENT = 'SUPPORT_CONTENT',
}

export enum SupportedLocale {
  EN = 'en',
  BN = 'bn',
}

export enum ThemePreference {
  DARK = 'dark',
  LIGHT = 'light',
  SYSTEM = 'system',
}

export const POSITION_STATUS_EXPLANATIONS: Record<PositionStatus, string> = {
  [PositionStatus.PENDING]: 'Your request is received and is being sent to the network.',
  [PositionStatus.ACTIVE]: 'Your assets are staked and earning rewards.',
  [PositionStatus.UNBONDING]:
    "You requested to unstake. Your assets are waiting for the network's unbonding period.",
  [PositionStatus.COMPLETED]: 'Your assets are back in your exchange wallet.',
  [PositionStatus.FAILED]:
    'The operation did not complete. Check details to see whether funds were moved.',
};
