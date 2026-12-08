import { Router } from 'express';
import {
  calculateEstimatedRewards,
  cmpDecimals,
  rewardCalculatorSchema,
} from '@staking/shared';
import { exchangeAdapter } from '../../adapters/exchange';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { exchangeManager } from '../market-data/exchange-manager';
import { optionalUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';

export const assetsRouter = Router();

assetsRouter.get('/', optionalUserAuth, async (req, res, next) => {
  try {
    await exchangeManager.ensureStakingPricesSynchronized();
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const network = typeof req.query.network === 'string' ? req.query.network.trim().toUpperCase() : '';
    const stakingType = typeof req.query.type === 'string' ? req.query.type.trim().toUpperCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'apy_desc';

    const assets = await prisma.stakingAsset.findMany({
      where: { isActive: true, isPublished: true },
      include: {
        network: true,
        provider: true,
        _count: {
          select: {
            positions: { where: { status: 'ACTIVE' } },
            stakingPools: { where: { status: 'ACTIVE', isVisible: true } },
          },
        },
      },
    });

    // Determine top 2-3 most-staked assets based on genuine active positions count
    const rankedByPopularity = [...assets]
      .sort((a, b) => b._count.positions - a._count.positions)
      .slice(0, 2)
      .filter((a) => a._count.positions > 0)
      .map((a) => a.id);
    const popularSet = new Set(rankedByPopularity);

    let exchangeBalancesMap = new Map<string, string>();
    if (req.userAuth) {
      try {
        const balances = await exchangeAdapter.getEligibleBalances(
          req.userAuth.exchangeUserId,
          assets.map((a) => a.ticker)
        );
        exchangeBalancesMap = new Map(balances.map((b) => [b.ticker, b.availableBalance]));
      } catch (err) {
        logger.warn({ err, userRefId: req.userAuth.userRefId }, 'Exchange balance fetch failed on assets listing');
      }
    }

    let filtered = assets.filter((asset) => {
      if (search) {
        const matches =
          asset.name.toLowerCase().includes(search) ||
          asset.ticker.toLowerCase().includes(search);
        if (!matches) return false;
      }
      if (network && asset.network.code !== network) return false;
      if (stakingType && asset.stakingType !== stakingType) return false;
      return true;
    });

    filtered.sort((a, b) => {
      if (sort === 'min_asc') return cmpDecimals(a.minStake.toString(), b.minStake.toString());
      if (sort === 'unbonding_asc') return a.unbondingHours - b.unbondingHours;
      return b.netApyBps - a.netApyBps;
    });

    const result = filtered.map((a) => {
      const avail = exchangeBalancesMap.get(a.ticker) ?? '0';
      const youHoldThis =
        req.userAuth != null && cmpDecimals(avail, a.minStake.toString()) >= 0;
      const priceMeta = exchangeManager.resolveAssetPriceMeta(a);

      return {
        id: a.id,
        ticker: a.ticker,
        name: a.name,
        logoUrl: a.logoUrl,
        networkCode: a.network.code,
        networkName: a.network.name,
        networkUnderMaintenance: a.network.isUnderMaintenance,
        maintenanceMessage: a.network.maintenanceMessage,
        stakingType: a.stakingType,
        grossApyBps: a.grossApyBps,
        netApyBps: a.netApyBps,
        platformFeeBps: a.platformFeeBps,
        minStake: a.minStake.toString(),
        maxStake: a.maxStake.toString(),
        unbondingHours: a.unbondingHours,
        rewardPayoutFrequency: a.rewardPayoutFrequency,
        referenceUsdPrice: priceMeta.referenceUsdPrice,
        priceSource: priceMeta.priceSource,
        priceSyncedAt: priceMeta.priceSyncedAt,
        priceStatus: priceMeta.priceStatus,
        change24hPct: a.change24hPct?.toString() ?? null,
        volume24hUsd: a.volume24hUsd?.toString() ?? null,
        marketCapUsd: a.marketCapUsd?.toString() ?? null,
        marketDataSource: a.marketDataSource ?? priceMeta.priceSource,
        tokenType: a.tokenType,
        tokenStandard: a.tokenStandard,
        contractAddress: a.contractAddress,
        explorerContractUrl: a.explorerContractUrl,
        allowNewStaking: a.allowNewStaking,
        activePoolCount: a._count.stakingPools,
        adapterMode: exchangeAdapter.mode,
        isPaused: a.isPaused,
        pauseReason: a.pauseReason,
        youHoldThis,
        isPopular: popularSet.has(a.id),
      };
    });

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

assetsRouter.get('/:id', optionalUserAuth, async (req, res, next) => {
  try {
    await exchangeManager.ensureStakingPricesSynchronized();
    const asset = await prisma.stakingAsset.findUnique({
      where: { id: paramStr(req.params.id) },
      include: {
        network: true,
        provider: true,
        stakingPools: {
          where: { isVisible: true, status: { in: ['ACTIVE', 'PAUSED', 'TESTING'] } },
          orderBy: { estimatedApyBps: 'desc' },
        },
        apyHistory: {
          orderBy: { recordedAt: 'asc' },
          take: 90,
        },
      },
    });

    if (!asset || !asset.isActive || !asset.isPublished) {
      throw new AppError(404, 'ASSET_NOT_FOUND', 'Staking asset not found.');
    }

    const defaultValidator = await prisma.validator.findFirst({
      where: {
        networkId: asset.networkId,
        providerId: asset.providerId,
        isDefault: true,
      },
    });

    let availableBalance = '0';
    if (req.userAuth) {
      try {
        const balances = await exchangeAdapter.getEligibleBalances(
          req.userAuth.exchangeUserId,
          [asset.ticker]
        );
        availableBalance = balances[0]?.availableBalance ?? '0';
      } catch {
        availableBalance = '0';
      }
    }

    const priceMeta = exchangeManager.resolveAssetPriceMeta(asset);

    res.json({
      success: true,
      data: {
        id: asset.id,
        ticker: asset.ticker,
        name: asset.name,
        logoUrl: asset.logoUrl,
        description: asset.description,
        network: {
          code: asset.network.code,
          name: asset.network.name,
          isUnderMaintenance: asset.network.isUnderMaintenance,
          maintenanceMessage: asset.network.maintenanceMessage,
        },
        provider: {
          name: asset.provider.name,
          custodyModel: asset.provider.custodyModel,
          custodyNotes: asset.provider.custodyNotes,
        },
        validator: defaultValidator
          ? {
              id: defaultValidator.id,
              name: defaultValidator.name,
              uptimePct: defaultValidator.uptimePct.toString(),
              commissionBps: defaultValidator.commissionBps,
              healthStatus: defaultValidator.healthStatus,
            }
          : null,
        summary: {
          stakingType: asset.stakingType,
          grossApyBps: asset.grossApyBps,
          netApyBps: asset.netApyBps,
          minStake: asset.minStake.toString(),
          maxStake: asset.maxStake.toString(),
          referenceUsdPrice: priceMeta.referenceUsdPrice,
          priceSource: priceMeta.priceSource,
          priceSyncedAt: priceMeta.priceSyncedAt,
          priceStatus: priceMeta.priceStatus,
          change24hPct: asset.change24hPct?.toString() ?? null,
          volume24hUsd: asset.volume24hUsd?.toString() ?? null,
          marketCapUsd: asset.marketCapUsd?.toString() ?? null,
          marketDataSource: asset.marketDataSource ?? priceMeta.priceSource,
          contractAddress: asset.contractAddress,
          tokenStandard: asset.tokenStandard,
          tokenDecimals: asset.tokenDecimals,
          explorerContractUrl: asset.explorerContractUrl,
          websiteUrl: asset.websiteUrl,
          allowNewStaking: asset.allowNewStaking,
          isPaused: asset.isPaused,
          pauseReason: asset.pauseReason,
        },
        stakingPools: asset.stakingPools.map((p) => ({
          id: p.id,
          poolName: p.poolName,
          poolDescription: p.poolDescription,
          stakingModel: p.stakingModel,
          contractAddress: p.contractAddress,
          adapterKey: p.adapterKey,
          lockDurationSec: p.lockDurationSec,
          unbondingDurationSec: p.unbondingDurationSec,
          minAmount: p.minAmount.toString(),
          maxAmount: p.maxAmount?.toString() ?? null,
          estimatedApyBps: p.estimatedApyBps,
          tvlAmount: p.tvlAmount.toString(),
          rewardTokenSymbol: p.rewardTokenSymbol ?? asset.ticker,
          status: p.status,
          contractVerificationStatus: p.contractVerificationStatus,
          isVerified: p.isVerified,
          tiers: Array.isArray(p.tiersJson) ? p.tiersJson : [],
        })),
        earningsAndFees: {
          platformFeeBps: asset.platformFeeBps,
          providerCommissionBps: defaultValidator?.commissionBps ?? 0,
          rewardPayoutFrequency: asset.rewardPayoutFrequency,
          rewardDestination: asset.rewardDestination,
          apyHistory: asset.apyHistory.map((h) => ({
            grossApyBps: h.grossApyBps,
            netApyBps: h.netApyBps,
            source: h.source,
            dataOrigin: h.source === 'SEEDED_BASELINE' ? 'SEEDED_BASELINE' : 'RECORDED',
            recordedAt: h.recordedAt.toISOString(),
          })),
        },
        conditions: {
          lockupPeriodHours: 0,
          unbondingHours: asset.unbondingHours,
          partialUnstakeAllowed: asset.partialUnstakeAllowed,
          rewardAccrualDuringUnbonding: asset.rewardAccrualUnbonding,
        },
        risks: {
          slashingRisk: asset.slashingRiskSummary,
          priceRisk: asset.priceRiskSummary,
          liquidityRisk: asset.liquidityRiskSummary,
        },
        availableBalance,
        adapterMode: exchangeAdapter.mode,
      },
    });
  } catch (err) {
    next(err);
  }
});

assetsRouter.post(
  '/:id/calculate',
  validateBody(rewardCalculatorSchema),
  async (req, res, next) => {
    try {
      const asset = await prisma.stakingAsset.findUnique({
        where: { id: paramStr(req.params.id) },
      });
      if (!asset || !asset.isActive) {
        throw new AppError(404, 'ASSET_NOT_FOUND', 'Staking asset not found.');
      }

      const validator = await prisma.validator.findFirst({
        where: { networkId: asset.networkId, providerId: asset.providerId, isDefault: true },
      });

      const { amount, durationDays } = req.body as {
        amount: string;
        durationDays: 30 | 180 | 365;
      };

      const priceMeta = exchangeManager.resolveAssetPriceMeta(asset);
      const estimate = calculateEstimatedRewards({
        principal: amount,
        grossApyBps: asset.grossApyBps,
        providerCommissionBps: validator?.commissionBps ?? 0,
        platformFeeBps: asset.platformFeeBps,
        durationDays,
        usdPrice: priceMeta.referenceUsdPrice,
      });

      res.json({
        success: true,
        data: {
          ticker: asset.ticker,
          durationDays,
          ...estimate,
          priceSource: priceMeta.priceSource,
          priceSyncedAt: priceMeta.priceSyncedAt,
          priceStatus: priceMeta.priceStatus,
          disclaimer: 'Estimate, not guaranteed.',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);
