import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PositionStatus, RewardDestination } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  stakingAsset: {
    findMany: vi.fn(),
  },
  rewardRecord: {
    findUnique: vi.fn(),
    create: vi.fn(),
  },
  stakingPosition: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
  rewardAllocation: {
    create: vi.fn(),
  },
  financialLedgerEntry: {
    createMany: vi.fn(),
  },
  stakingTransaction: {
    create: vi.fn(),
  },
  notification: {
    create: vi.fn(),
  },
  unbondingRecord: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
  positionStatusHistory: {
    create: vi.fn(),
  },
  internalTransfer: {
    create: vi.fn(),
  },
  $queryRaw: vi.fn(),
  $transaction: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));
vi.mock('../src/sockets', () => ({
  emitToUser: vi.fn(),
  emitToAdminRoles: vi.fn(),
  emitToAssetSubscribers: vi.fn(),
}));

import { exchangeAdapter } from '../src/adapters/exchange';
import { stakingProviderAdapter } from '../src/adapters/staking-provider';
import { syncRewardsFromProvider } from '../src/modules/rewards/reward-sync.service';
import { processMatureUnbondings } from '../src/modules/staking/staking.service';

describe('Reward Sync & Automatic Unbonding Integrity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(
      async (cb: (tx: typeof mockPrisma) => Promise<unknown>) => cb(mockPrisma)
    );
  });

  it('allocates verified provider rewards proportionally with exact decimal math and skips duplicates', async () => {
    mockPrisma.stakingAsset.findMany.mockResolvedValue([
      {
        id: 'asset-sol',
        ticker: 'SOL',
        platformFeeBps: 500, // 5%
        referenceUsdPrice: { toString: () => '100' },
        rewardDestination: RewardDestination.PROTOCOL_COMPOUND,
      },
    ]);

    vi.spyOn(stakingProviderAdapter, 'fetchRewardBatches').mockResolvedValue([
      {
        providerRewardRef: 'rew_batch_001',
        ticker: 'SOL',
        grossAmount: '11.000000000000000000',
        providerFeeAmount: '1.000000000000000000',
        periodStart: '2026-12-01T00:00:00Z',
        periodEnd: '2026-12-02T00:00:00Z',
      },
    ]);

    // First run: batch not yet processed
    mockPrisma.rewardRecord.findUnique.mockResolvedValueOnce(null);
    mockPrisma.stakingPosition.findMany.mockResolvedValue([
      {
        id: 'pos-1',
        userRefId: 'user-1',
        stakedAmount: { toString: () => '30.000000000000000000' },
        totalRewardsEarned: { toString: () => '0' },
      },
      {
        id: 'pos-2',
        userRefId: 'user-2',
        stakedAmount: { toString: () => '70.000000000000000000' },
        totalRewardsEarned: { toString: () => '1.000000000000000000' },
      },
    ]);
    mockPrisma.rewardRecord.create.mockResolvedValue({ id: 'rr-1' });
    mockPrisma.rewardAllocation.create.mockResolvedValue({ id: 'alloc-1' });
    mockPrisma.stakingPosition.update.mockResolvedValue({});
    mockPrisma.financialLedgerEntry.createMany.mockResolvedValue({});
    mockPrisma.stakingTransaction.create.mockResolvedValue({});
    mockPrisma.notification.create.mockResolvedValue({});

    const first = await syncRewardsFromProvider('2026-12-01T00:00:00Z');
    expect(first).toEqual({ batchesProcessed: 1, allocationsCreated: 2 });

    // Net distributed = (11 - 1) * 0.95 = 9.5 SOL -> 30% = 2.85 SOL, 70% = 6.65 SOL
    expect(mockPrisma.rewardAllocation.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          positionId: 'pos-1',
          netAmount: '2.850000000000000000',
          usdValueAtPay: '285.00',
        }),
      })
    );
    expect(mockPrisma.rewardAllocation.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          positionId: 'pos-2',
          netAmount: '6.650000000000000000',
          usdValueAtPay: '665.00',
        }),
      })
    );

    // PROTOCOL_COMPOUND updates stakedAmount for pos-1 to 30 + 2.85 = 32.85
    expect(mockPrisma.stakingPosition.update).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { id: 'pos-1' },
        data: {
          totalRewardsEarned: '2.850000000000000000',
          stakedAmount: '32.850000000000000000',
        },
      })
    );

    // Second run: duplicate providerRewardRef is skipped
    mockPrisma.rewardRecord.findUnique.mockResolvedValueOnce({ id: 'rr-1' });
    const second = await syncRewardsFromProvider('2026-12-01T00:00:00Z');
    expect(second).toEqual({ batchesProcessed: 0, allocationsCreated: 0 });
  });

  it('automatically returns mature unbonding principal to exchange wallet and marks position COMPLETED', async () => {
    mockPrisma.unbondingRecord.findMany.mockResolvedValue([
      {
        id: 'unb-1',
        positionId: 'pos-unb-1',
        userRefId: 'user-1',
        amount: { toString: () => '2.000000000000000000' },
        user: { exchangeUserId: 'usr_verified_001', email: 'alex@example.com' },
        position: {
          assetId: 'asset-eth',
          asset: { ticker: 'ETH' },
        },
      },
    ]);

    const spyXfer = vi.spyOn(exchangeAdapter, 'executeInternalTransfer');
    mockPrisma.$queryRaw.mockResolvedValue([
      {
        staked_amount: '0.000000000000000000',
        unbonding_amount: '2.000000000000000000',
        status: PositionStatus.UNBONDING,
      },
    ]);
    mockPrisma.stakingPosition.update.mockResolvedValue({});
    mockPrisma.positionStatusHistory.create.mockResolvedValue({});
    mockPrisma.internalTransfer.create.mockResolvedValue({ id: 'ix-1' });
    mockPrisma.unbondingRecord.update.mockResolvedValue({});
    mockPrisma.financialLedgerEntry.createMany.mockResolvedValue({});
    mockPrisma.stakingTransaction.create.mockResolvedValue({});
    mockPrisma.notification.create.mockResolvedValue({});

    const count = await processMatureUnbondings();
    expect(count).toBe(1);
    expect(spyXfer).toHaveBeenCalledWith(
      expect.objectContaining({
        idempotencyKey: 'return_unb-1',
        ticker: 'ETH',
        amount: '2.000000000000000000',
        direction: 'STAKING_TO_EXCHANGE',
      })
    );
    expect(mockPrisma.stakingPosition.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'pos-unb-1' },
        data: expect.objectContaining({
          unbondingAmount: '0.000000000000000000',
          status: PositionStatus.COMPLETED,
        }),
      })
    );
  });
});
