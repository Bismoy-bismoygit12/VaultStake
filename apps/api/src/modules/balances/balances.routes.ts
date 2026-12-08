import { Router } from 'express';
import { addDecimals, TransferDirection } from '@staking/shared';
import { exchangeAdapter } from '../../adapters/exchange';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';

export const balancesRouter = Router();

balancesRouter.get('/', requireUserAuth, async (req, res, next) => {
  try {
    const userRefId = req.userAuth!.userRefId;
    const [assets, positions, returnedTransfers] = await Promise.all([
      prisma.stakingAsset.findMany({ where: { isActive: true }, orderBy: { ticker: 'asc' } }),
      prisma.stakingPosition.findMany({ where: { userRefId } }),
      prisma.internalTransfer.findMany({
        where: {
          userRefId,
          direction: TransferDirection.STAKING_TO_EXCHANGE,
          status: 'CONFIRMED',
        },
      }),
    ]);

    const exchangeBalances = await exchangeAdapter.getEligibleBalances(
      req.userAuth!.exchangeUserId,
      assets.map((a) => a.ticker)
    );
    const availMap = new Map(exchangeBalances.map((b) => [b.ticker, b.availableBalance]));

    const overview = assets.map((asset) => {
      const assetPositions = positions.filter((p) => p.assetId === asset.id);
      let staked = '0';
      let pendingRewards = '0';
      let unbonding = '0';
      for (const p of assetPositions) {
        staked = addDecimals(staked, p.stakedAmount.toString());
        pendingRewards = addDecimals(pendingRewards, p.pendingRewards.toString());
        unbonding = addDecimals(unbonding, p.unbondingAmount.toString());
      }

      let returned = '0';
      for (const xfer of returnedTransfers.filter((x) => x.assetId === asset.id)) {
        returned = addDecimals(returned, xfer.amount.toString());
      }

      return {
        assetId: asset.id,
        ticker: asset.ticker,
        name: asset.name,
        available: availMap.get(asset.ticker) ?? '0',
        staked,
        pendingRewards,
        unbonding,
        returned,
        depositUrl: exchangeAdapter.getDepositUrl(asset.ticker),
      };
    });

    res.json({ success: true, data: overview, adapterMode: exchangeAdapter.mode });
  } catch (err) {
    next(err);
  }
});
