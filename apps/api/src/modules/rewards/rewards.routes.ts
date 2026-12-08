import { Router } from 'express';
import { addDecimals, Decimal, formatUsd } from '@staking/shared';
import { prisma } from '../../config/prisma';
import { exchangeManager } from '../market-data/exchange-manager';
import { requireUserAuth } from '../../middleware/auth';

export const rewardsRouter = Router();

rewardsRouter.get('/summary', requireUserAuth, async (req, res, next) => {
  try {
    const userRefId = req.userAuth!.userRefId;
    const now = new Date();
    const startOfThisMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const startOfLastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));

    await exchangeManager.ensureStakingPricesSynchronized();
    const [allTimeAgg, thisMonthAgg, lastMonthAgg, byPositionGroups, positions, assets] =
      await Promise.all([
        prisma.rewardAllocation.aggregate({
          where: { userRefId, payoutStatus: 'PAID' },
          _sum: { usdValueAtPay: true },
        }),
        prisma.rewardAllocation.aggregate({
          where: { userRefId, payoutStatus: 'PAID', paidAt: { gte: startOfThisMonth } },
          _sum: { usdValueAtPay: true },
        }),
        prisma.rewardAllocation.aggregate({
          where: {
            userRefId,
            payoutStatus: 'PAID',
            paidAt: { gte: startOfLastMonth, lt: startOfThisMonth },
          },
          _sum: { usdValueAtPay: true },
        }),
        prisma.rewardAllocation.groupBy({
          by: ['positionId'],
          where: { userRefId, payoutStatus: 'PAID' },
          _sum: { netAmount: true, usdValueAtPay: true },
        }),
        prisma.stakingPosition.findMany({
          where: { userRefId },
          include: { asset: true },
        }),
        prisma.stakingAsset.findMany({
          where: { isActive: true },
          select: {
            id: true,
            ticker: true,
            name: true,
            rewardPayoutFrequency: true,
            rewardDestination: true,
          },
        }),
      ]);

    const allTimeUsd = new Decimal(allTimeAgg._sum.usdValueAtPay?.toString() ?? '0');
    const thisMonthUsd = new Decimal(thisMonthAgg._sum.usdValueAtPay?.toString() ?? '0');
    const lastMonthUsd = new Decimal(lastMonthAgg._sum.usdValueAtPay?.toString() ?? '0');
    let pendingUsd = new Decimal(0);

    const posById = new Map(positions.map((p) => [p.id, p]));
    const byAssetMap = new Map<string, { ticker: string; name: string; coin: string; usd: string }>();

    for (const grp of byPositionGroups) {
      const pos = posById.get(grp.positionId);
      if (!pos) continue;
      const ticker = pos.asset.ticker;
      const curr = byAssetMap.get(ticker) ?? {
        ticker,
        name: pos.asset.name,
        coin: '0',
        usd: '0',
      };
      curr.coin = addDecimals(curr.coin, grp._sum.netAmount?.toString() ?? '0');
      curr.usd = addDecimals(curr.usd, grp._sum.usdValueAtPay?.toString() ?? '0');
      byAssetMap.set(ticker, curr);
    }

    for (const pos of positions) {
      const pend = new Decimal(pos.pendingRewards.toString());
      const meta = exchangeManager.resolveAssetPriceMeta(pos.asset);
      pendingUsd = pendingUsd.plus(
        pend.times(new Decimal(meta.referenceUsdPrice))
      );
    }

    res.json({
      success: true,
      data: {
        cards: {
          allTimeUsd: formatUsd(allTimeUsd),
          thisMonthUsd: formatUsd(thisMonthUsd),
          lastMonthUsd: formatUsd(lastMonthUsd),
          pendingUsd: formatUsd(pendingUsd),
        },
        byAsset: Array.from(byAssetMap.values()).map((r) => ({
          ...r,
          usd: formatUsd(r.usd),
        })),
        payoutSchedule: assets.map((a) => ({
          assetId: a.id,
          ticker: a.ticker,
          name: a.name,
          frequency: a.rewardPayoutFrequency,
          destination: a.rewardDestination,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

rewardsRouter.get('/history', requireUserAuth, async (req, res, next) => {
  try {
    const grouping =
      req.query.grouping === 'yearly' || req.query.grouping === 'monthly'
        ? req.query.grouping
        : 'daily';

    const allocations = await prisma.rewardAllocation.findMany({
      where: { userRefId: req.userAuth!.userRefId },
      include: { position: { include: { asset: true } } },
      orderBy: { paidAt: 'desc' },
      take: 200,
    });

    const chartBuckets = new Map<string, string>();
    for (const alloc of [...allocations].reverse()) {
      const iso = alloc.paidAt.toISOString();
      const key =
        grouping === 'yearly'
          ? iso.slice(0, 4)
          : grouping === 'monthly'
            ? iso.slice(0, 7)
            : iso.slice(0, 10);
      chartBuckets.set(key, addDecimals(chartBuckets.get(key) ?? '0', alloc.usdValueAtPay.toString()));
    }

    res.json({
      success: true,
      data: {
        grouping,
        chartSeries: Array.from(chartBuckets.entries()).map(([period, totalUsd]) => ({
          period,
          totalUsd: formatUsd(totalUsd),
        })),
        entries: allocations.map((a) => ({
          id: a.id,
          paidAt: a.paidAt.toISOString(),
          ticker: a.position.asset.ticker,
          assetName: a.position.asset.name,
          netAmount: a.netAmount.toString(),
          feeAmount: a.feeAmount.toString(),
          usdValueAtPay: a.usdValueAtPay.toString(),
          positionId: a.positionId,
          txReference: a.txReference,
          payoutStatus: a.payoutStatus,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});
