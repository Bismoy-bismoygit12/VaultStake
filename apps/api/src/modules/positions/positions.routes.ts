import { Router } from 'express';
import { formatUsd, mulDecimals, POSITION_STATUS_EXPLANATIONS, PositionStatus } from '@staking/shared';
import { prisma } from '../../config/prisma';
import { exchangeManager } from '../market-data/exchange-manager';
import { requireUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr } from '../../middleware/validate';

export const positionsRouter = Router();

positionsRouter.get('/', requireUserAuth, async (req, res, next) => {
  try {
    const tab = req.query.tab === 'history' ? 'history' : 'active';
    const statuses =
      tab === 'history'
        ? [PositionStatus.COMPLETED, PositionStatus.FAILED]
        : [PositionStatus.PENDING, PositionStatus.ACTIVE, PositionStatus.UNBONDING];

    const positions = await prisma.stakingPosition.findMany({
      where: {
        userRefId: req.userAuth!.userRefId,
        status: { in: statuses },
      },
      include: {
        asset: { include: { network: true } },
        validator: true,
        unbondingRecords: {
          where: { status: 'UNBONDING' },
          orderBy: { estimatedReturnAt: 'asc' },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    res.json({
      success: true,
      data: positions.map((p) => {
        const priceMeta = exchangeManager.resolveAssetPriceMeta(p.asset);
        return {
          id: p.id,
          assetId: p.assetId,
          ticker: p.asset.ticker,
          assetName: p.asset.name,
          networkName: p.asset.network.name,
          stakedAmount: p.stakedAmount.toString(),
          unbondingAmount: p.unbondingAmount.toString(),
          usdValue: formatUsd(
            mulDecimals(p.stakedAmount.toString(), priceMeta.referenceUsdPrice)
          ),
          priceStatus: priceMeta.priceStatus,
          priceSource: priceMeta.priceSource,
          priceSyncedAt: priceMeta.priceSyncedAt,
          rewardsEarned: p.totalRewardsEarned.toString(),
          pendingRewards: p.pendingRewards.toString(),
          currentApyBps: p.asset.netApyBps,
          unbondingHours: p.asset.unbondingHours,
          partialUnstakeAllowed: p.asset.partialUnstakeAllowed,
          rewardAccrualDuringUnbonding: p.asset.rewardAccrualUnbonding,
          startDate: (p.startedAt ?? p.createdAt).toISOString(),
          status: p.status,
          statusExplanation: POSITION_STATUS_EXPLANATIONS[p.status as PositionStatus],
          unbondingQueue: p.unbondingRecords.map((u) => ({
            id: u.id,
            amount: u.amount.toString(),
            startedAt: u.startedAt.toISOString(),
            estimatedReturnAt: u.estimatedReturnAt.toISOString(),
            status: u.status,
          })),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

positionsRouter.get('/:id', requireUserAuth, async (req, res, next) => {
  try {
    const position = await prisma.stakingPosition.findUnique({
      where: { id: paramStr(req.params.id) },
      include: {
        asset: { include: { network: true, provider: true } },
        validator: true,
        stakingRequests: { orderBy: { createdAt: 'desc' } },
        unstakingRequests: { orderBy: { createdAt: 'desc' } },
        unbondingRecords: { orderBy: { startedAt: 'desc' } },
        rewardAllocations: { orderBy: { paidAt: 'desc' }, take: 50 },
        statusHistory: { orderBy: { recordedAt: 'asc' } },
        transactions: { orderBy: { createdAt: 'desc' } },
      },
    });

    if (!position || position.userRefId !== req.userAuth!.userRefId) {
      throw new AppError(404, 'POSITION_NOT_FOUND', 'Staking position not found.');
    }

    const priceMeta = exchangeManager.resolveAssetPriceMeta(position.asset);

    res.json({
      success: true,
      data: {
        id: position.id,
        asset: {
          id: position.asset.id,
          ticker: position.asset.ticker,
          name: position.asset.name,
          networkName: position.asset.network.name,
          explorerTxUrlTemplate: position.asset.network.explorerTxUrlTemplate,
          unbondingHours: position.asset.unbondingHours,
          partialUnstakeAllowed: position.asset.partialUnstakeAllowed,
          rewardAccrualDuringUnbonding: position.asset.rewardAccrualUnbonding,
          platformFeeBps: position.asset.platformFeeBps,
          netApyBps: position.asset.netApyBps,
        },
        validator: {
          name: position.validator.name,
          uptimePct: position.validator.uptimePct.toString(),
          commissionBps: position.validator.commissionBps,
          healthStatus: position.validator.healthStatus,
        },
        stakedAmount: position.stakedAmount.toString(),
        unbondingAmount: position.unbondingAmount.toString(),
        usdValue: formatUsd(
          mulDecimals(
            position.stakedAmount.toString(),
            priceMeta.referenceUsdPrice
          )
        ),
        priceStatus: priceMeta.priceStatus,
        priceSource: priceMeta.priceSource,
        priceSyncedAt: priceMeta.priceSyncedAt,
        totalRewardsEarned: position.totalRewardsEarned.toString(),
        pendingRewards: position.pendingRewards.toString(),
        status: position.status,
        statusExplanation: POSITION_STATUS_EXPLANATIONS[position.status as PositionStatus],
        startedAt: (position.startedAt ?? position.createdAt).toISOString(),
        completedAt: position.completedAt?.toISOString() ?? null,
        stakingRequests: position.stakingRequests,
        unstakingRequests: position.unstakingRequests,
        unbondingRecords: position.unbondingRecords.map((u) => {
          const totalMs = Math.max(1, u.estimatedReturnAt.getTime() - u.startedAt.getTime());
          const elapsedMs = Math.min(totalMs, Math.max(0, Date.now() - u.startedAt.getTime()));
          return {
            ...u,
            progressPct: u.status === 'COMPLETED' ? 100 : Math.round((elapsedMs / totalMs) * 100),
          };
        }),
        rewardAllocations: position.rewardAllocations,
        statusHistory: position.statusHistory,
        transactions: position.transactions,
      },
    });
  } catch (err) {
    next(err);
  }
});
