import crypto from 'node:crypto';
import type {
  IStakingProviderAdapter,
  ProviderOperationStatus,
  ProviderRewardBatch,
  ProviderStakeRequest,
  ProviderStakeResult,
  ProviderUnstakeRequest,
  ProviderUnstakeResult,
  ProviderValidatorMetrics,
} from './provider.interface';

/**
 * DEVELOPMENT-ONLY SANDBOX STAKING PROVIDER ADAPTER.
 * Simulates provider delegation/unstaking responses for local integration tests.
 * Never enabled in production (blocked by env.ts guard).
 */
export class SandboxStakingProviderAdapter implements IStakingProviderAdapter {
  readonly mode = 'sandbox' as const;

  private readonly ops = new Map<string, ProviderOperationStatus>();

  async submitStake(req: ProviderStakeRequest): Promise<ProviderStakeResult> {
    const existing = this.ops.get(req.idempotencyKey);
    if (existing) {
      return {
        providerRef: existing.providerRef,
        status: existing.status,
        txHash: existing.txHash,
      };
    }

    const providerRef = `sbx_prov_stk_${crypto.randomUUID().slice(0, 12)}`;
    const txHash = `0x${crypto.randomBytes(32).toString('hex')}`;
    const result: ProviderStakeResult = {
      providerRef,
      status: 'CONFIRMED',
      txHash,
    };
    this.ops.set(req.idempotencyKey, {
      providerRef,
      status: 'CONFIRMED',
      txHash,
    });
    this.ops.set(providerRef, {
      providerRef,
      status: 'CONFIRMED',
      txHash,
    });
    return result;
  }

  async submitUnstake(req: ProviderUnstakeRequest): Promise<ProviderUnstakeResult> {
    const existing = this.ops.get(req.idempotencyKey);
    if (existing) {
      return {
        providerRef: existing.providerRef,
        status: existing.status,
        txHash: existing.txHash,
        estimatedUnbondingSeconds: 72 * 3600,
      };
    }

    const providerRef = `sbx_prov_unstk_${crypto.randomUUID().slice(0, 12)}`;
    const txHash = `0x${crypto.randomBytes(32).toString('hex')}`;
    this.ops.set(req.idempotencyKey, {
      providerRef,
      status: 'CONFIRMED',
      txHash,
    });
    this.ops.set(providerRef, {
      providerRef,
      status: 'CONFIRMED',
      txHash,
    });
    return {
      providerRef,
      status: 'CONFIRMED',
      txHash,
      estimatedUnbondingSeconds: 72 * 3600,
    };
  }

  async getOperationStatus(providerRef: string): Promise<ProviderOperationStatus> {
    return (
      this.ops.get(providerRef) ?? {
        providerRef,
        status: 'PENDING',
      }
    );
  }

  async fetchRewardBatches(_ticker: string, _sinceIso: string): Promise<ProviderRewardBatch[]> {
    // In sandbox mode, reward batches are only ingested via explicit admin/webhook or sync triggers,
    // never silently fabricated on read.
    return [];
  }

  async fetchValidatorMetrics(
    operatorAddresses: string[]
  ): Promise<ProviderValidatorMetrics[]> {
    return operatorAddresses.map((operatorAddress) => ({
      operatorAddress,
      uptimePct: '99.96',
      commissionBps: 700,
      grossApyBps: 700,
      slashingEventsCount: 0,
      healthStatus: 'HEALTHY',
    }));
  }
}
