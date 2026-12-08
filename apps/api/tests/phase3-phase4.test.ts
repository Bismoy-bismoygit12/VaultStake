import { describe, expect, it, vi, beforeEach } from 'vitest';
import { ApprovalStatus } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  blockchainRpcConfig: {
    findMany: vi.fn(),
    update: vi.fn(),
  },
  approvalRequest: {
    findUnique: vi.fn(),
    updateMany: vi.fn(),
    findUniqueOrThrow: vi.fn(),
  },
  walletAuthNonce: {
    deleteMany: vi.fn(),
  },
  ssoSession: {
    deleteMany: vi.fn(),
  },
  adminSession: {
    deleteMany: vi.fn(),
  },
  adminPasswordReset: {
    deleteMany: vi.fn(),
  },
  stakingPosition: {
    groupBy: vi.fn(),
  },
  rewardAllocation: {
    aggregate: vi.fn(),
  },
  stakingRequest: {
    count: vi.fn(),
  },
  unstakingRequest: {
    count: vi.fn(),
  },
  ledgerReconciliationRecord: {
    count: vi.fn(),
  },
  stakingAsset: {
    findMany: vi.fn(),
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

import { encryptSensitiveValue } from '../src/config/crypto';
import { cleanupExpiredSessionsAndNonces } from '../src/jobs';
import { approveApyOverrideRequest, getAdminDashboardStats } from '../src/modules/admin/admin.service';
import { withRpcFailover } from '../src/modules/web3/chain-bootstrap.service';

describe('Phase 3 & Phase 4 Reliability & DB Concurrency Controls', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$transaction.mockImplementation(
      async (cb: (tx: typeof mockPrisma) => Promise<unknown>) => cb(mockPrisma)
    );
  });

  it('Phase 3: fails over from unhealthy primary RPC to secondary RPC', async () => {
    mockPrisma.blockchainRpcConfig.findMany.mockResolvedValue([
      { id: 'rpc-1', rpcUrlEnc: encryptSensitiveValue('https://rpc-1.example.com'), priority: 1 },
      { id: 'rpc-2', rpcUrlEnc: encryptSensitiveValue('https://rpc-2.example.com'), priority: 2 },
    ]);
    mockPrisma.blockchainRpcConfig.update.mockResolvedValue({});

    const calledUrls: string[] = [];
    const result = await withRpcFailover('net-1', async (url) => {
      calledUrls.push(url);
      if (url.includes('rpc-1')) {
        throw new Error('ECONNRESET');
      }
      return { block: 12345 };
    });

    expect(result).toEqual({ block: 12345 });
    expect(calledUrls).toEqual(['https://rpc-1.example.com', 'https://rpc-2.example.com']);
  });

  it('Phase 4: prevents concurrent double-approval of APY overrides via conditional updateMany', async () => {
    mockPrisma.approvalRequest.findUnique.mockResolvedValue({
      id: 'app-1',
      status: ApprovalStatus.PENDING,
      requestedById: 'adm-requester',
      targetId: 'asset-1',
      targetEntity: 'StakingAsset',
      actionType: 'APY_OVERRIDE',
      reason: 'Market update',
      payloadJson: {
        grossApyBps: 800,
        netApyBps: 720,
        providerCommissionBps: 50,
        platformFeeBps: 500,
      },
    });
    // Simulate concurrent thread winning the race first -> count = 0
    mockPrisma.approvalRequest.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      approveApyOverrideRequest({
        requestId: 'app-1',
        reviewerAdminId: 'adm-reviewer',
        approve: true,
      })
    ).rejects.toMatchObject({ statusCode: 400, code: 'ALREADY_REVIEWED' });
  });

  it('Phase 4: purges expired WalletAuthNonce, SsoSession, AdminSession, and AdminPasswordReset records', async () => {
    mockPrisma.walletAuthNonce.deleteMany.mockResolvedValue({ count: 4 });
    mockPrisma.ssoSession.deleteMany.mockResolvedValue({ count: 2 });
    mockPrisma.adminSession.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.adminPasswordReset.deleteMany.mockResolvedValue({ count: 3 });

    await cleanupExpiredSessionsAndNonces();

    expect(mockPrisma.walletAuthNonce.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.ssoSession.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.adminSession.deleteMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.adminPasswordReset.deleteMany).toHaveBeenCalledTimes(1);
  });

  it('Phase 4: computes admin dashboard stats using SQL aggregates & groupBy without full-table scans', async () => {
    mockPrisma.stakingPosition.groupBy
      .mockResolvedValueOnce([{ userRefId: 'u1' }, { userRefId: 'u2' }])
      .mockResolvedValueOnce([{ assetId: 'asset-eth', _sum: { stakedAmount: '15.5' } }]);
    mockPrisma.rewardAllocation.aggregate.mockResolvedValue({ _sum: { usdValueAtPay: '420.50' } });
    mockPrisma.$queryRaw.mockResolvedValue([{ total_fee_usd: '21.02' }]);
    mockPrisma.stakingRequest.count.mockResolvedValue(1);
    mockPrisma.unstakingRequest.count.mockResolvedValue(0);
    mockPrisma.ledgerReconciliationRecord.count.mockResolvedValue(0);
    mockPrisma.stakingAsset.findMany.mockResolvedValue([
      { id: 'asset-eth', ticker: 'ETH', name: 'Ethereum' },
    ]);

    const stats = await getAdminDashboardStats('monthly');
    expect(stats.totalUsersStaking).toBe(2);
    expect(stats.totalRewardsPaidUsd).toBe('420.50');
    expect(stats.platformFeeRevenueUsd).toBe('21.02');
    expect(stats.totalStakedPerAsset).toEqual([
      { ticker: 'ETH', name: 'Ethereum', totalStaked: '15.500000000000000000' },
    ]);
  });
});
