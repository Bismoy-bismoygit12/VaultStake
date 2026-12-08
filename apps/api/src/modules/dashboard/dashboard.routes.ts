import { Router } from 'express';
import { addDecimals, Decimal, formatUsd, mulDecimals } from '@staking/shared';
import { exchangeAdapter } from '../../adapters/exchange';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { exchangeManager } from '../market-data/exchange-manager';
import { requireUserAuth } from '../../middleware/auth';

export const dashboardRouter = Router();

dashboardRouter.get('/summary', requireUserAuth, async (req, res, next) => {
  try {
    await exchangeManager.ensureStakingPricesSynchronized();
    const userRefId = req.userAuth!.userRefId;

    const [assets, positions, unbondingRecords, recentTxs, unreadNotifications, maintenance] =
      await Promise.all([
        prisma.stakingAsset.findMany({
          where: { isActive: true },
          include: { network: true },
          orderBy: { netApyBps: 'desc' },
        }),
        prisma.stakingPosition.findMany({
          where: { userRefId },
          include: { asset: true },
          orderBy: { updatedAt: 'desc' },
        }),
        prisma.unbondingRecord.findMany({
          where: { userRefId, status: 'UNBONDING' },
          include: { position: { include: { asset: true } } },
          orderBy: { estimatedReturnAt: 'asc' },
        }),
        prisma.stakingTransaction.findMany({
          where: { userRefId },
          include: { asset: true },
          orderBy: { createdAt: 'desc' },
          take: 5,
        }),
        prisma.notification.count({ where: { userRefId, isRead: false } }),
        prisma.maintenanceEvent.findMany({
          where: { isActive: true },
          include: { network: true, asset: true },
          orderBy: { startsAt: 'desc' },
        }),
      ]);

    let exchangeBalances = new Map<string, string>();
    let balancesDegraded = false;
    try {
      const balances = await exchangeAdapter.getEligibleBalances(
        req.userAuth!.exchangeUserId,
        assets.map((a) => a.ticker)
      );
      exchangeBalances = new Map(balances.map((b) => [b.ticker, b.availableBalance]));
    } catch (err) {
      balancesDegraded = true;
      logger.warn({ err, userRefId }, 'Exchange balance fetch failed during dashboard summary');
    }

    let totalStakedUsd = new Decimal(0);
    let totalRewardsUsd = new Decimal(0);
    let pendingRewardsUsd = new Decimal(0);
    let availableUsd = new Decimal(0);

    const rewardsBreakdown: Array<{ ticker: string; coinAmount: string; usdValue: string }> = [];
    const rewardsByAsset = new Map<string, { amount: Decimal; price: Decimal }>();
    const priceMetaByTicker = new Map<string, ReturnType<typeof exchangeManager.resolveAssetPriceMeta>>();
    for (const a of assets) {
      priceMetaByTicker.set(a.ticker, exchangeManager.resolveAssetPriceMeta(a));
    }

    for (const pos of positions) {
      const meta =
        priceMetaByTicker.get(pos.asset.ticker) ??
        exchangeManager.resolveAssetPriceMeta(pos.asset);
      const price = new Decimal(meta.referenceUsdPrice);
      if (pos.status === 'ACTIVE' || pos.status === 'PENDING') {
        totalStakedUsd = totalStakedUsd.plus(new Decimal(pos.stakedAmount.toString()).times(price));
      }
      const earned = new Decimal(pos.totalRewardsEarned.toString());
      const pending = new Decimal(pos.pendingRewards.toString());
      totalRewardsUsd = totalRewardsUsd.plus(earned.times(price));
      pendingRewardsUsd = pendingRewardsUsd.plus(pending.times(price));

      const existing = rewardsByAsset.get(pos.asset.ticker) ?? {
        amount: new Decimal(0),
        price,
      };
      existing.amount = existing.amount.plus(earned);
      rewardsByAsset.set(pos.asset.ticker, existing);
    }

    for (const [ticker, info] of rewardsByAsset.entries()) {
      rewardsBreakdown.push({
        ticker,
        coinAmount: info.amount.toFixed(6),
        usdValue: formatUsd(info.amount.times(info.price)),
      });
    }

    for (const asset of assets) {
      const meta = priceMetaByTicker.get(asset.ticker)!;
      const avail = new Decimal(exchangeBalances.get(asset.ticker) ?? '0');
      availableUsd = availableUsd.plus(avail.times(new Decimal(meta.referenceUsdPrice)));
    }

    let totalUnbondingUsd = new Decimal(0);
    let earliestReturnAt: string | null = null;
    for (const rec of unbondingRecords) {
      const meta =
        priceMetaByTicker.get(rec.position.asset.ticker) ??
        exchangeManager.resolveAssetPriceMeta(rec.position.asset);
      const price = new Decimal(meta.referenceUsdPrice);
      totalUnbondingUsd = totalUnbondingUsd.plus(new Decimal(rec.amount.toString()).times(price));
      if (!earliestReturnAt) earliestReturnAt = rec.estimatedReturnAt.toISOString();
    }

    const activePositions = positions.filter((p) =>
      ['PENDING', 'ACTIVE', 'UNBONDING'].includes(p.status)
    );

    const notices: Array<{ type: string; title: string; message: string }> = [];
    for (const m of maintenance) {
      notices.push({
        type: 'MAINTENANCE',
        title: m.titleEn,
        message: m.messageEn,
      });
    }
    for (const a of assets.filter((x) => x.isPaused)) {
      notices.push({
        type: 'ASSET_PAUSED',
        title: `${a.name} (${a.ticker}) Staking Paused`,
        message: a.pauseReason ?? 'New staking is temporarily paused.',
      });
    }

    res.json({
      success: true,
      data: {
        cards: {
          totalStakedUsd: formatUsd(totalStakedUsd),
          totalRewardsUsd: formatUsd(totalRewardsUsd),
          rewardsBreakdown,
          availableToStakeUsd: formatUsd(availableUsd),
          pendingRewardsUsd: formatUsd(pendingRewardsUsd),
          unstakingInProgress:
            unbondingRecords.length > 0
              ? {
                  totalUsd: formatUsd(totalUnbondingUsd),
                  count: unbondingRecords.length,
                  nextExpectedReturnAt: earliestReturnAt,
                }
              : null,
        },
        positionsPreview: activePositions.slice(0, 5).map((p) => {
          const meta =
            priceMetaByTicker.get(p.asset.ticker) ??
            exchangeManager.resolveAssetPriceMeta(p.asset);
          return {
            id: p.id,
            assetId: p.assetId,
            ticker: p.asset.ticker,
            name: p.asset.name,
            stakedAmount: p.stakedAmount.toString(),
            usdValue: formatUsd(
              mulDecimals(p.stakedAmount.toString(), meta.referenceUsdPrice)
            ),
            priceStatus: meta.priceStatus,
            priceSource: meta.priceSource,
            priceSyncedAt: meta.priceSyncedAt,
            currentApyBps: p.asset.netApyBps,
            status: p.status,
          };
        }),
        recentActivity: recentTxs.map((t) => ({
          id: t.id,
          txType: t.txType,
          ticker: t.asset.ticker,
          amount: t.amount.toString(),
          status: t.status,
          createdAt: t.createdAt.toISOString(),
        })),
        isEmptyFirstTime: positions.length === 0,
        topAssetsForOnboarding: assets.slice(0, 3).map((a) => ({
          id: a.id,
          ticker: a.ticker,
          name: a.name,
          netApyBps: a.netApyBps,
          minStake: a.minStake.toString(),
        })),
        notices,
        unreadNotifications,
        balancesDegraded,
        adapterMode: exchangeAdapter.mode,
        priceMeta: Array.from(priceMetaByTicker.entries()).map(([ticker, m]) => ({
          ticker,
          ...m,
        })),
      },
    });
  } catch (err) {
    next(err);
  }
});

dashboardRouter.get('/rewards-chart', requireUserAuth, async (req, res, next) => {
  try {
    const range = typeof req.query.range === 'string' ? req.query.range : '1m';
    const now = Date.now();
    const rangeDaysMap: Record<string, number | null> = {
      '7d': 7,
      '1m': 30,
      '1y': 365,
      all: null,
    };
    const days = rangeDaysMap[range] ?? 30;
    const sinceDate = days ? new Date(now - days * 86400 * 1000) : undefined;

    const allocations = await prisma.rewardAllocation.findMany({
      where: {
        userRefId: req.userAuth!.userRefId,
        payoutStatus: 'PAID',
        ...(sinceDate ? { paidAt: { gte: sinceDate } } : {}),
      },
      select: {
        paidAt: true,
        usdValueAtPay: true,
      },
      orderBy: { paidAt: 'asc' },
    });

    const dailyBuckets = new Map<string, string>();
    for (const alloc of allocations) {
      const dateKey = alloc.paidAt.toISOString().slice(0, 10);
      const prev = dailyBuckets.get(dateKey) ?? '0';
      dailyBuckets.set(dateKey, addDecimals(prev, alloc.usdValueAtPay.toString()));
    }

    const series = Array.from(dailyBuckets.entries()).map(([date, rewardsUsd]) => ({
      date,
      rewardsUsd: formatUsd(rewardsUsd),
    }));

    res.json({
      success: true,
      data: {
        range,
        metricNote: 'Actual staking rewards distributed (USD value at payout time).',
        series,
      },
    });
  } catch (err) {
    next(err);
  }
});
