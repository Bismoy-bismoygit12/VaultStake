import { AdminRoleType, ApprovalStatus, CmsStatus, OperationState } from '@prisma/client';
import { addDecimals, cmpDecimals, Decimal, formatUsd, SOCKET_EVENTS } from '@staking/shared';
import { exchangeAdapter } from '../../adapters/exchange';
import { stakingProviderAdapter } from '../../adapters/staking-provider';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { emitToAdminRoles, emitToAssetSubscribers } from '../../sockets';

export async function recordAdminAudit(params: {
  adminUserId: string;
  action: string;
  targetType: string;
  targetId: string;
  previousValue?: unknown;
  newValue?: unknown;
  ipAddress?: string;
}) {
  await prisma.adminAuditLog.create({
    data: {
      adminUserId: params.adminUserId,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      previousValue: params.previousValue ? (params.previousValue as object) : undefined,
      newValue: params.newValue ? (params.newValue as object) : undefined,
      ipAddress: params.ipAddress ?? null,
    },
  });
}

export async function getAdminDashboardStats(period: string) {
  const daysMap: Record<string, number> = {
    daily: 1,
    weekly: 7,
    monthly: 30,
    yearly: 365,
  };
  const days = daysMap[period] ?? 30;
  const since = new Date(Date.now() - days * 86400 * 1000);

  const [
    activeStakers,
    stakedGroups,
    rewardsAgg,
    feeUsdRows,
    pendingStakes,
    pendingUnstakes,
    failedOps,
    reconcileAlerts,
    assets,
  ] = await Promise.all([
    prisma.stakingPosition.groupBy({
      by: ['userRefId'],
      where: { status: { in: ['ACTIVE', 'PENDING'] } },
    }),
    prisma.stakingPosition.groupBy({
      by: ['assetId'],
      where: { status: { in: ['ACTIVE', 'PENDING'] } },
      _sum: { stakedAmount: true },
    }),
    prisma.rewardAllocation.aggregate({
      where: { paidAt: { gte: since }, payoutStatus: 'PAID' },
      _sum: { usdValueAtPay: true },
    }),
    prisma.$queryRaw<Array<{ total_fee_usd: string }>>`
      SELECT COALESCE(SUM(ra.fee_amount * sa.reference_usd_price), 0)::text AS total_fee_usd
      FROM reward_allocations ra
      JOIN staking_positions sp ON sp.id = ra.position_id
      JOIN staking_assets sa ON sa.id = sp.asset_id
      WHERE ra.paid_at >= ${since} AND ra."payoutStatus" = 'PAID'
    `,
    prisma.stakingRequest.count({
      where: { state: { in: ['REQUESTED', 'VALIDATING', 'SUBMITTED', 'PENDING'] } },
    }),
    prisma.unstakingRequest.count({
      where: { state: { in: ['REQUESTED', 'VALIDATING', 'SUBMITTED', 'PENDING'] } },
    }),
    prisma.stakingRequest.count({
      where: { state: { in: ['FAILED', 'REQUIRES_RECONCILIATION'] } },
    }),
    prisma.ledgerReconciliationRecord.count({ where: { status: 'ALERT' } }),
    prisma.stakingAsset.findMany({ where: { isActive: true } }),
  ]);

  const assetById = new Map(assets.map((a) => [a.id, a]));
  const stakedPerAsset = new Map<string, string>();
  for (const g of stakedGroups) {
    const asset = assetById.get(g.assetId);
    if (!asset) continue;
    stakedPerAsset.set(
      asset.ticker,
      addDecimals(stakedPerAsset.get(asset.ticker) ?? '0', g._sum.stakedAmount?.toString() ?? '0')
    );
  }

  const totalRewardsUsd = new Decimal(rewardsAgg._sum.usdValueAtPay?.toString() ?? '0');
  const totalPlatformFeeUsd = new Decimal(feeUsdRows[0]?.total_fee_usd ?? '0');

  return {
    period,
    totalUsersStaking: activeStakers.length,
    totalStakedPerAsset: assets.map((a) => ({
      ticker: a.ticker,
      name: a.name,
      totalStaked: stakedPerAsset.get(a.ticker) ?? '0',
    })),
    totalRewardsPaidUsd: formatUsd(totalRewardsUsd),
    platformFeeRevenueUsd: formatUsd(totalPlatformFeeUsd),
    pendingStakes,
    pendingUnstakes,
    failedTransactions: failedOps,
    systemAlertsCount: reconcileAlerts + failedOps,
  };
}

export async function runDailyLedgerReconciliation(adminId: string, dateIso: string) {
  const dayStart = new Date(`${dateIso}T00:00:00.000Z`);
  const dayEnd = new Date(`${dateIso}T23:59:59.999Z`);

  const [internalTransfers, exchangeLedger] = await Promise.all([
    prisma.internalTransfer.findMany({
      where: { createdAt: { gte: dayStart, lte: dayEnd } },
      include: { asset: true, user: true },
    }),
    exchangeAdapter.fetchDailyLedgerEntries(dateIso),
  ]);

  const exMap = new Map(exchangeLedger.map((e) => [e.exchangeRef, e]));
  let matchedCount = 0;
  let missingCount = 0;
  let mismatchCount = 0;
  let pendingCount = 0;
  const discrepancies: Array<Record<string, string>> = [];

  for (const xfer of internalTransfers) {
    if (xfer.status === 'PENDING') {
      pendingCount++;
      continue;
    }
    if (!xfer.exchangeRef || !exMap.has(xfer.exchangeRef)) {
      missingCount++;
      discrepancies.push({
        type: 'MISSING_IN_EXCHANGE',
        transferId: xfer.id,
        exchangeRef: xfer.exchangeRef ?? 'NONE',
      });
      continue;
    }
    const exEntry = exMap.get(xfer.exchangeRef)!;
    if (cmpDecimals(exEntry.amount, xfer.amount.toString()) !== 0) {
      mismatchCount++;
      discrepancies.push({
        type: 'AMOUNT_MISMATCH',
        transferId: xfer.id,
        stakingAmount: xfer.amount.toString(),
        exchangeAmount: exEntry.amount,
      });
    } else {
      matchedCount++;
    }
  }

  const status = missingCount > 0 || mismatchCount > 0 ? 'ALERT' : 'MATCHED';
  const record = await prisma.ledgerReconciliationRecord.upsert({
    where: { reconcileDate: dayStart },
    update: {
      matchedCount,
      missingCount,
      mismatchCount,
      pendingCount,
      status,
      detailsJson: { discrepancies },
    },
    create: {
      reconcileDate: dayStart,
      matchedCount,
      missingCount,
      mismatchCount,
      pendingCount,
      status,
      detailsJson: { discrepancies },
    },
  });

  await recordAdminAudit({
    adminUserId: adminId,
    action: 'RUN_LEDGER_RECONCILIATION',
    targetType: 'LedgerReconciliationRecord',
    targetId: record.id,
    newValue: { dateIso, status, matchedCount, missingCount, mismatchCount },
  });

  if (status === 'ALERT') {
    emitToAdminRoles(
      [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
      SOCKET_EVENTS.ADMIN_RECONCILIATION_ALERT,
      { reconcileDate: dateIso, missingCount, mismatchCount }
    );
  }

  return record;
}

export async function runRewardReconciliation(adminId: string, dateIso: string) {
  const dayStart = new Date(`${dateIso}T00:00:00.000Z`);
  const dayEnd = new Date(`${dateIso}T23:59:59.999Z`);
  const assets = await prisma.stakingAsset.findMany({ where: { isActive: true } });

  const results = [];
  for (const asset of assets) {
    const [recordsAgg, allocationsAgg] = await Promise.all([
      prisma.rewardRecord.aggregate({
        where: { assetId: asset.id, recordedAt: { gte: dayStart, lte: dayEnd } },
        _sum: { netDistributed: true },
      }),
      prisma.rewardAllocation.aggregate({
        where: {
          position: { assetId: asset.id },
          paidAt: { gte: dayStart, lte: dayEnd },
        },
        _sum: { netAmount: true },
      }),
    ]);

    const providerTotal = new Decimal(recordsAgg._sum.netDistributed?.toString() ?? '0').toFixed(18);
    const allocatedTotal = new Decimal(allocationsAgg._sum.netAmount?.toString() ?? '0').toFixed(18);

    const discrepancy = new Decimal(providerTotal).minus(new Decimal(allocatedTotal)).toFixed(18);
    const status = cmpDecimals(discrepancy, '0') === 0 ? 'MATCHED' : 'MISMATCH';

    const row = await prisma.rewardReconciliationRecord.upsert({
      where: { reconcileDate_assetId: { reconcileDate: dayStart, assetId: asset.id } },
      update: { providerTotal, allocatedTotal, discrepancy, status },
      create: {
        reconcileDate: dayStart,
        assetId: asset.id,
        providerTotal,
        allocatedTotal,
        discrepancy,
        status,
      },
    });
    results.push({ ...row, ticker: asset.ticker });
  }

  await recordAdminAudit({
    adminUserId: adminId,
    action: 'RUN_REWARD_RECONCILIATION',
    targetType: 'RewardReconciliationRecord',
    targetId: dateIso,
    newValue: { count: results.length },
  });

  return results;
}

export async function approveApyOverrideRequest(params: {
  requestId: string;
  reviewerAdminId: string;
  approve: boolean;
  reviewNote?: string;
}) {
  const approval = await prisma.approvalRequest.findUnique({
    where: { id: params.requestId },
  });
  if (!approval) {
    throw new AppError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found.');
  }
  if (approval.status !== ApprovalStatus.PENDING) {
    throw new AppError(400, 'ALREADY_REVIEWED', 'Approval request is already finalized.');
  }
  if (approval.requestedById === params.reviewerAdminId) {
    throw new AppError(
      403,
      'DUAL_APPROVAL_REQUIRED',
      'A second administrator must approve this APY override.'
    );
  }

  const nextStatus = params.approve ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED;
  const payload = approval.payloadJson as {
    grossApyBps: number;
    netApyBps: number;
    providerCommissionBps: number;
    platformFeeBps: number;
  };

  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.approvalRequest.updateMany({
      where: { id: approval.id, status: ApprovalStatus.PENDING },
      data: {
        status: nextStatus,
        reviewedById: params.reviewerAdminId,
        reviewNote: params.reviewNote ?? null,
        reviewedAt: new Date(),
      },
    });
    if (claimed.count === 0) {
      throw new AppError(400, 'ALREADY_REVIEWED', 'Approval request is already finalized.');
    }
    const updatedApproval = await tx.approvalRequest.findUniqueOrThrow({
      where: { id: approval.id },
    });

    if (params.approve && approval.actionType === 'APY_OVERRIDE') {
      const asset = await tx.stakingAsset.findUniqueOrThrow({
        where: { id: approval.targetId },
      });

      await tx.stakingAsset.update({
        where: { id: asset.id },
        data: {
          grossApyBps: payload.grossApyBps,
          netApyBps: payload.netApyBps,
        },
      });

      await tx.apyHistory.create({
        data: {
          assetId: asset.id,
          grossApyBps: payload.grossApyBps,
          providerCommissionBps: payload.providerCommissionBps,
          platformFeeBps: payload.platformFeeBps,
          netApyBps: payload.netApyBps,
          source: 'OVERRIDE',
          overrideReason: approval.reason,
          requestedByAdminId: approval.requestedById,
          approvedByAdminId: params.reviewerAdminId,
        },
      });

      emitToAssetSubscribers(asset.id, SOCKET_EVENTS.ASSET_AVAILABILITY_CHANGED, {
        assetId: asset.id,
        netApyBps: payload.netApyBps,
      });
    }

    return updatedApproval;
  });

  await recordAdminAudit({
    adminUserId: params.reviewerAdminId,
    action: params.approve ? 'APPROVE_APY_OVERRIDE' : 'REJECT_APY_OVERRIDE',
    targetType: approval.targetEntity,
    targetId: approval.targetId,
    newValue: { status: nextStatus, reviewNote: params.reviewNote },
  });

  return result;
}

export async function retryStakeOperation(adminId: string, stakingRequestId: string) {
  const reqRecord = await prisma.stakingRequest.findUnique({
    where: { id: stakingRequestId },
    include: { asset: { include: { network: true } } },
  });
  if (!reqRecord) {
    throw new AppError(404, 'REQUEST_NOT_FOUND', 'Staking request not found.');
  }
  if (
    reqRecord.state !== OperationState.REQUIRES_RECONCILIATION &&
    reqRecord.state !== OperationState.PENDING
  ) {
    throw new AppError(
      400,
      'NOT_RETRYABLE',
      `Only PENDING or REQUIRES_RECONCILIATION requests can be checked/retried (current: ${reqRecord.state}).`
    );
  }

  if (reqRecord.providerRef) {
    const status = await stakingProviderAdapter.getOperationStatus(reqRecord.providerRef);
    if (status.status === 'CONFIRMED') {
      await prisma.stakingRequest.update({
        where: { id: reqRecord.id },
        data: { state: OperationState.CONFIRMED, txHash: status.txHash ?? reqRecord.txHash },
      });
    }
    await recordAdminAudit({
      adminUserId: adminId,
      action: 'CHECK_PROVIDER_OPERATION_STATUS',
      targetType: 'StakingRequest',
      targetId: reqRecord.id,
      newValue: status,
    });
    return status;
  }

  throw new AppError(
    409,
    'MANUAL_RECONCILIATION_REQUIRED',
    'Request has no providerRef; verify exchange transfer before re-submitting.'
  );
}
