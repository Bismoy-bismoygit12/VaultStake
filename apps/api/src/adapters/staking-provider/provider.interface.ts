export interface ProviderStakeRequest {
  idempotencyKey: string;
  ticker: string;
  networkCode: string;
  validatorAddress: string;
  amount: string;
  userRefId: string;
}

export interface ProviderStakeResult {
  providerRef: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED';
  txHash?: string;
  failureReason?: string;
}

export interface ProviderUnstakeRequest {
  idempotencyKey: string;
  ticker: string;
  networkCode: string;
  validatorAddress: string;
  amount: string;
  userRefId: string;
}

export interface ProviderUnstakeResult {
  providerRef: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED';
  txHash?: string;
  estimatedUnbondingSeconds: number;
  failureReason?: string;
}

export interface ProviderOperationStatus {
  providerRef: string;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED';
  txHash?: string;
  failureReason?: string;
}

export interface ProviderRewardBatch {
  providerRewardRef: string;
  ticker: string;
  grossAmount: string;
  providerFeeAmount: string;
  periodStart: string;
  periodEnd: string;
}

export interface ProviderValidatorMetrics {
  operatorAddress: string;
  uptimePct: string;
  commissionBps: number;
  grossApyBps: number;
  slashingEventsCount: number;
  healthStatus: 'HEALTHY' | 'DEGRADED' | 'SLASHED' | 'OFFLINE';
}

export interface IStakingProviderAdapter {
  readonly mode: 'sandbox' | 'production';
  submitStake(req: ProviderStakeRequest): Promise<ProviderStakeResult>;
  submitUnstake(req: ProviderUnstakeRequest): Promise<ProviderUnstakeResult>;
  getOperationStatus(providerRef: string): Promise<ProviderOperationStatus>;
  fetchRewardBatches(ticker: string, sinceIso: string): Promise<ProviderRewardBatch[]>;
  fetchValidatorMetrics(operatorAddresses: string[]): Promise<ProviderValidatorMetrics[]>;
}
