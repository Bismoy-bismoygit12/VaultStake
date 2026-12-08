import { describe, expect, it, vi, beforeEach } from 'vitest';
import { OperationState } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  stakingRequest: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  stakingAsset: {
    findUnique: vi.fn(),
  },
  validator: {
    findFirst: vi.fn(),
  },
  internalTransfer: {
    create: vi.fn(),
  },
  financialLedgerEntry: {
    create: vi.fn(),
  },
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
import { executeStake } from '../src/modules/staking/staking.service';

describe('Staking Service Financial State Machine', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns idempotent replay without re-executing exchange or provider calls', async () => {
    mockPrisma.stakingRequest.findUnique.mockResolvedValue({
      id: 'req-1',
      userRefId: 'user-1',
      state: OperationState.CONFIRMED,
      position: { id: 'pos-1' },
    });

    const spy2fa = vi.spyOn(exchangeAdapter, 'verifyTwoFactor');
    const res = await executeStake({
      idempotencyKey: 'idem_replay_key_123456',
      userRefId: 'user-1',
      exchangeUserId: 'usr_verified_001',
      email: 'alex@example.com',
      assetId: 'asset-eth',
      amount: '1.0',
      twoFaCode: '123456',
    });

    expect(res.idempotentReplay).toBe(true);
    expect(spy2fa).not.toHaveBeenCalled();
  });

  it('rejects stake when 2FA fails', async () => {
    mockPrisma.stakingRequest.findUnique.mockResolvedValue(null);

    await expect(
      executeStake({
        idempotencyKey: 'idem_bad2fa_key_123456',
        userRefId: 'user-1',
        exchangeUserId: 'usr_verified_001',
        email: 'alex@example.com',
        assetId: 'asset-eth',
        amount: '1.0',
        twoFaCode: '000000',
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'INVALID_2FA' });
  });

  it('marks REQUIRES_RECONCILIATION if provider times out after exchange transfer', async () => {
    mockPrisma.stakingRequest.findUnique.mockResolvedValue(null);
    mockPrisma.stakingAsset.findUnique.mockResolvedValue({
      id: 'asset-eth',
      ticker: 'ETH',
      isActive: true,
      isPaused: false,
      minStake: { toString: () => '0.05' },
      maxStake: { toString: () => '500' },
      platformFeeBps: 500,
      networkId: 'net-eth',
      providerId: 'prov-1',
      network: { code: 'ETHEREUM', isUnderMaintenance: false },
      provider: { id: 'prov-1' },
    });
    mockPrisma.validator.findFirst.mockResolvedValue({
      id: 'val-1',
      name: 'Val 1',
      operatorAddress: '0xval',
      healthStatus: 'HEALTHY',
    });
    mockPrisma.stakingRequest.create.mockResolvedValue({ id: 'req-timeout-1' });
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof mockPrisma) => Promise<unknown>) =>
      cb(mockPrisma)
    );
    mockPrisma.internalTransfer.create.mockResolvedValue({});
    mockPrisma.financialLedgerEntry.create.mockResolvedValue({});
    mockPrisma.stakingRequest.update.mockResolvedValue({});

    vi.spyOn(stakingProviderAdapter, 'submitStake').mockRejectedValue(new Error('ETIMEDOUT'));

    await expect(
      executeStake({
        idempotencyKey: 'idem_timeout_key_123456',
        userRefId: 'user-1',
        exchangeUserId: 'usr_verified_001',
        email: 'alex@example.com',
        assetId: 'asset-eth',
        amount: '0.5',
        twoFaCode: '123456',
      })
    ).rejects.toMatchObject({
      statusCode: 504,
      code: 'PROVIDER_TIMEOUT_RECONCILING',
      details: expect.objectContaining({
        fundsMoved: true,
        operationPending: true,
      }),
    });

    expect(mockPrisma.stakingRequest.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'req-timeout-1' },
        data: expect.objectContaining({ state: OperationState.REQUIRES_RECONCILIATION }),
      })
    );
  });
});
