import { Router } from 'express';
import { ChainEcosystem, OnChainTxAction } from '@prisma/client';
import type { StakingContractCapabilities, StakingPoolTier } from '@staking/shared';
import { z } from 'zod';
import { decryptSensitiveValue } from '../../config/crypto';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { getChainAdapter } from './chain-adapter';
import { getActiveRpcUrlForNetwork } from './chain-bootstrap.service';
import { recordSubmittedOnChainTx, verifySingleTransaction } from './onchain-monitor.service';
import {
  getApprovedAdapterDefinition,
  readLivePoolAndUserStats,
} from './staking-contract-adapter.service';

export const web3Router = Router();

function sanitizePublicRpcUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    // Never expose RPC endpoints carrying private API keys in query/path
    if (
      parsed.search.toLowerCase().includes('key') ||
      parsed.pathname.includes('/v2/') ||
      parsed.pathname.includes('/v3/')
    ) {
      return null;
    }
    return parsed.origin + parsed.pathname;
  } catch {
    return null;
  }
}

web3Router.get('/networks', async (_req, res, next) => {
  try {
    const networks = await prisma.stakingNetwork.findMany({
      where: { status: { not: 'DEPRECATED' } },
      include: {
        rpcConfigs: {
          where: { isActive: true },
          orderBy: { priority: 'asc' },
          take: 1,
        },
      },
      orderBy: [{ isTestnet: 'asc' }, { name: 'asc' }],
    });
    res.json({
      success: true,
      data: networks.map((n) => {
        const rawRpc = n.rpcConfigs[0] ? decryptSensitiveValue(n.rpcConfigs[0].rpcUrlEnc) : undefined;
        return {
          id: n.id,
          code: n.code,
          name: n.name,
          chainId: n.chainId,
          chainIdentifier: n.chainIdentifier,
          bech32Prefix: n.bech32Prefix,
          networkType: n.networkType,
          nativeCurrencyName: n.nativeCurrencyName,
          nativeCurrencySymbol: n.nativeCurrencySymbol,
          nativeDecimals: n.nativeDecimals,
          logoUrl: n.logoUrl,
          explorerTxUrlTemplate: n.explorerTxUrlTemplate,
          explorerAddressUrlTemplate: n.explorerAddressUrlTemplate,
          confirmationsRequired: n.confirmationsRequired,
          isTestnet: n.isTestnet,
          status: n.status,
          isUnderMaintenance: n.isUnderMaintenance,
          maintenanceMessage: n.maintenanceMessage,
          supportedWallets: Array.isArray(n.supportedWalletsJson)
            ? (n.supportedWalletsJson as string[])
            : ['metamask'],
          rpcVerifiedAt: n.rpcVerifiedAt?.toISOString() ?? null,
          rpcUrlPublicFallback: sanitizePublicRpcUrl(rawRpc),
        };
      }),
    });
  } catch (err) {
    next(err);
  }
});

web3Router.get('/tokens', async (req, res, next) => {
  try {
    const networkId = typeof req.query.networkId === 'string' ? req.query.networkId : undefined;
    const tokens = await prisma.stakingAsset.findMany({
      where: {
        isPublished: true,
        tokenStatus: 'ACTIVE',
        ...(networkId ? { networkId } : {}),
      },
      include: {
        network: true,
        _count: {
          select: { stakingPools: { where: { status: 'ACTIVE', isVisible: true } } },
        },
      },
      orderBy: [{ ticker: 'asc' }],
    });

    res.json({
      success: true,
      data: tokens.map((t) => ({
        id: t.id,
        networkId: t.networkId,
        networkCode: t.network.code,
        networkName: t.network.name,
        chainId: t.network.chainId,
        chainIdentifier: t.network.chainIdentifier,
        bech32Prefix: t.network.bech32Prefix,
        networkType: t.network.networkType,
        ticker: t.ticker,
        name: t.name,
        logoUrl: t.logoUrl,
        contractAddress: t.contractAddress,
        tokenDecimals: t.tokenDecimals,
        tokenType: t.tokenType,
        tokenStandard: t.tokenStandard,
        explorerContractUrl: t.explorerContractUrl,
        tokenStatus: t.tokenStatus,
        isVerified: t.isVerified,
        isPublished: t.isPublished,
        allowNewStaking: t.allowNewStaking,
        allowUnstaking: t.allowUnstaking,
        allowRewardClaim: t.allowRewardClaim,
        minStake: t.minStake.toString(),
        maxStake: t.maxStake.toString(),
        referenceUsdPrice: t.referenceUsdPrice.toString(),
        priceStatus: t.priceStatus,
        priceSource: t.priceSource,
        priceSyncedAt: t.priceSyncedAt?.toISOString() ?? null,
        change24hPct: t.change24hPct?.toString() ?? null,
        volume24hUsd: t.volume24hUsd?.toString() ?? null,
        marketCapUsd: t.marketCapUsd?.toString() ?? null,
        marketDataSource: t.marketDataSource,
        websiteUrl: t.websiteUrl,
        activePoolCount: t._count.stakingPools,
      })),
    });
  } catch (err) {
    next(err);
  }
});

function formatPoolView(p: any) {
  const approvedAdapter = getApprovedAdapterDefinition(p.adapterKey);
  const safeAbi = approvedAdapter ? approvedAdapter.abi : p.abiJson;
  return {
    id: p.id,
    networkId: p.networkId,
    networkCode: p.network.code,
    networkName: p.network.name,
    chainId: p.network.chainId,
    chainIdentifier: p.network.chainIdentifier,
    bech32Prefix: p.network.bech32Prefix,
    networkType: p.network.networkType,
    nativeCurrencySymbol: p.network.nativeCurrencySymbol,
    nativeDecimals: p.network.nativeDecimals,
    explorerTxUrlTemplate: p.network.explorerTxUrlTemplate,
    isTestnet: p.network.isTestnet,
    networkStatus: p.network.status,
    assetId: p.assetId,
    tokenSymbol: p.asset.ticker,
    tokenName: p.asset.name,
    tokenLogoUrl: p.asset.logoUrl,
    tokenType: p.asset.tokenType,
    tokenStandard: p.asset.tokenStandard,
    tokenDecimals: p.asset.tokenDecimals,
    tokenContractAddress: p.asset.contractAddress,
    allowNewStaking: p.asset.allowNewStaking,
    allowUnstaking: p.asset.allowUnstaking,
    allowRewardClaim: p.asset.allowRewardClaim,
    poolName: p.poolName,
    poolDescription: p.poolDescription,
    poolLogoUrl: p.poolLogoUrl,
    stakingModel: p.stakingModel,
    contractAddress: p.contractAddress,
    adapterKey: p.adapterKey,
    stakeMethod: p.stakeMethod,
    unstakeMethod: p.unstakeMethod,
    claimMethod: p.claimMethod,
    supportedDurationsSec: Array.isArray(p.supportedDurationsJson)
      ? (p.supportedDurationsJson as number[])
      : [p.lockDurationSec],
    earlyWithdrawalRules: p.earlyWithdrawalRules,
    abiJson: safeAbi,
    lockDurationSec: p.lockDurationSec,
    unbondingDurationSec: p.unbondingDurationSec,
    minAmount: p.minAmount.toString(),
    maxAmount: p.maxAmount?.toString() ?? null,
    maxCapacity: p.maxCapacity?.toString() ?? null,
    estimatedApyBps: p.estimatedApyBps,
    tvlAmount: p.tvlAmount.toString(),
    rewardCalcMethod: p.rewardCalcMethod,
    rewardDistributionMethod: p.rewardDistributionMethod,
    rewardTokenSymbol: p.rewardTokenSymbol ?? p.asset.ticker,
    rewardTokenAddress: p.rewardTokenAddress,
    rewardTokenDecimals: p.rewardTokenDecimals ?? p.asset.tokenDecimals,
    rewardContractAddress: p.rewardContractAddress,
    rewardFundingInfo: p.rewardFundingInfo,
    rewardPoolBalance: p.rewardPoolBalance?.toString() ?? null,
    startsAt: p.startsAt?.toISOString() ?? null,
    endsAt: p.endsAt?.toISOString() ?? null,
    maxParticipants: p.maxParticipants,
    tiers: Array.isArray(p.tiersJson) ? (p.tiersJson as StakingPoolTier[]) : [],
    capabilities: (p.capabilitiesJson as StakingContractCapabilities | null) ?? null,
    contractVerificationStatus: p.contractVerificationStatus,
    securityReviewStatus: p.securityReviewStatus,
    riskCategory: p.riskCategory,
    contractVersion: p.contractVersion,
    isVerified: p.isVerified,
    status: p.status,
  };
}

web3Router.get('/pools', async (req, res, next) => {
  try {
    const networkCode = typeof req.query.network === 'string' ? req.query.network.toUpperCase() : undefined;
    const assetId = typeof req.query.assetId === 'string' ? req.query.assetId : undefined;
    const risk = typeof req.query.risk === 'string' ? req.query.risk.toUpperCase() : undefined;
    const lockType = typeof req.query.lock === 'string' ? req.query.lock.toLowerCase() : undefined;
    const durationDays = req.query.durationDays ? Number(req.query.durationDays) : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const sort = typeof req.query.sort === 'string' ? req.query.sort : 'balanced';

    const pools = await prisma.stakingPool.findMany({
      where: {
        isVisible: true,
        status: { in: ['ACTIVE', 'PAUSED', 'TESTING'] },
        asset: { isPublished: true, tokenStatus: 'ACTIVE' },
        ...(assetId ? { assetId } : {}),
        ...(risk ? { riskCategory: risk } : {}),
      },
      include: { network: true, asset: true },
    });

    const mapped = pools
      .filter((p) => {
        if (networkCode && p.network.code !== networkCode) return false;
        if (lockType === 'flexible' && p.stakingModel !== 'FLEXIBLE' && p.lockDurationSec > 0) return false;
        if (lockType === 'fixed' && p.stakingModel !== 'FIXED' && p.lockDurationSec === 0) return false;
        if (durationDays !== undefined && Number.isFinite(durationDays)) {
          const targetSec = durationDays * 86400;
          if (Math.abs(p.lockDurationSec - targetSec) > 3600) return false;
        }
        if (
          search &&
          !p.poolName.toLowerCase().includes(search) &&
          !p.asset.ticker.toLowerCase().includes(search) &&
          !p.asset.name.toLowerCase().includes(search) &&
          !p.network.name.toLowerCase().includes(search)
        ) {
          return false;
        }
        return true;
      })
      .map(formatPoolView);

    if (sort === 'tvl') {
      mapped.sort((a, b) => Number(b.tvlAmount) - Number(a.tvlAmount));
    } else if (sort === 'apy') {
      mapped.sort((a, b) => b.estimatedApyBps - a.estimatedApyBps);
    } else if (sort === 'lock') {
      mapped.sort((a, b) => a.lockDurationSec - b.lockDurationSec);
    } else if (sort === 'network') {
      mapped.sort((a, b) => a.networkName.localeCompare(b.networkName));
    } else {
      mapped.sort(
        (a, b) =>
          Number(b.isVerified) - Number(a.isVerified) ||
          Number(b.tvlAmount) - Number(a.tvlAmount) ||
          b.estimatedApyBps - a.estimatedApyBps
      );
    }

    res.json({ success: true, data: mapped });
  } catch (err) {
    next(err);
  }
});

web3Router.get('/pools/:id', async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const pool = await prisma.stakingPool.findUnique({
      where: { id },
      include: { network: true, asset: true },
    });
    if (!pool || !pool.isVisible || !pool.asset.isPublished) {
      throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');
    }
    res.json({ success: true, data: formatPoolView(pool) });
  } catch (err) {
    next(err);
  }
});

web3Router.get('/pools/:id/stats', async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const walletAddress =
      typeof req.query.walletAddress === 'string' ? req.query.walletAddress : undefined;
    const pool = await prisma.stakingPool.findUnique({
      where: { id },
      include: { network: true },
    });
    if (!pool) throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');

    if (pool.network.networkType !== ChainEcosystem.EVM) {
      return res.json({
        success: true,
        data: {
          liveSupported: false,
          totalStakedRaw: null,
          isPaused: null,
          lockDurationSec: pool.lockDurationSec,
          userStakedRaw: null,
          userPendingRewardsRaw: null,
          userUnlockTimestamp: null,
        },
      });
    }

    const rpcUrl = await getActiveRpcUrlForNetwork(pool.networkId);
    if (!rpcUrl) throw new AppError(503, 'RPC_UNAVAILABLE', 'No active RPC configured.');

    const stats = await readLivePoolAndUserStats({
      rpcUrl,
      contractAddress: pool.contractAddress,
      adapterKey: pool.adapterKey,
      walletAddress,
    });

    res.json({ success: true, data: { liveSupported: true, ...stats } });
  } catch (err) {
    next(err);
  }
});

web3Router.get('/balance', requireUserAuth, async (req, res, next) => {
  try {
    const networkId = typeof req.query.networkId === 'string' ? req.query.networkId : '';
    const assetId = typeof req.query.assetId === 'string' ? req.query.assetId : undefined;
    const walletAddress = typeof req.query.walletAddress === 'string' ? req.query.walletAddress : '';
    const spenderAddress = typeof req.query.spender === 'string' ? req.query.spender : undefined;

    if (!networkId || !walletAddress) {
      throw new AppError(400, 'BAD_REQUEST', 'networkId and walletAddress are required.');
    }

    const network = await prisma.stakingNetwork.findUnique({ where: { id: networkId } });
    if (!network) throw new AppError(404, 'NETWORK_NOT_FOUND', 'Blockchain network not found.');

    const asset = assetId
      ? await prisma.stakingAsset.findUnique({ where: { id: assetId } })
      : null;

    const rpcUrl = await getActiveRpcUrlForNetwork(network.id);
    if (!rpcUrl) {
      throw new AppError(503, 'RPC_UNAVAILABLE', 'No active RPC configured for this network.');
    }

    const adapter = getChainAdapter(network.networkType);
    const result = await adapter.getWalletBalance({
      rpcUrl,
      walletAddress,
      contractAddress: asset?.tokenType === 'CONTRACT' ? asset.contractAddress : null,
      decimals:
        asset?.tokenType === 'NATIVE'
          ? network.nativeDecimals
          : (asset?.tokenDecimals ?? network.nativeDecimals),
      spenderAddress,
      denom:
        network.networkType === ChainEcosystem.COSMOS
          ? (asset?.tokenType === 'CONTRACT' ? asset.contractAddress : 'uatom')
          : undefined,
    });

    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

const submitTxSchema = z.object({
  networkId: z.string().uuid(),
  assetId: z.string().uuid(),
  poolId: z.string().uuid().nullable().optional(),
  walletAddress: z.string().trim().min(20).max(128),
  txHash: z.string().trim().min(20).max(150),
  actionType: z.enum(['APPROVE', 'STAKE', 'UNSTAKE', 'CLAIM']),
  amount: z.string().regex(/^\d+(\.\d{1,18})?$/),
});

web3Router.post(
  '/transactions/submit',
  requireUserAuth,
  validateBody(submitTxSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof submitTxSchema>;
      const monitor = await recordSubmittedOnChainTx({
        userRefId: req.userAuth!.userRefId,
        networkId: body.networkId,
        assetId: body.assetId,
        poolId: body.poolId,
        walletAddress: body.walletAddress,
        txHash: body.txHash,
        actionType: body.actionType as OnChainTxAction,
        amount: body.amount,
      });
      res.status(201).json({
        success: true,
        data: {
          ...monitor,
          blockNumber: monitor.blockNumber?.toString() ?? null,
          amount: monitor.amount.toString(),
          gasUsed: monitor.gasUsed?.toString() ?? null,
          feePaid: monitor.feePaid?.toString() ?? null,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

web3Router.get('/transactions', requireUserAuth, async (req, res, next) => {
  try {
    const rows = await prisma.transactionMonitoring.findMany({
      where: { userRefId: req.userAuth!.userRefId },
      include: {
        network: true,
        asset: true,
        pool: { select: { poolName: true } },
      },
      orderBy: { submittedAt: 'desc' },
      take: 100,
    });

    res.json({
      success: true,
      data: rows.map((r) => ({
        id: r.id,
        networkId: r.networkId,
        networkName: r.network.name,
        networkCode: r.network.code,
        explorerTxUrlTemplate: r.network.explorerTxUrlTemplate,
        assetId: r.assetId,
        tokenSymbol: r.asset.ticker,
        poolId: r.poolId,
        poolName: r.pool?.poolName ?? null,
        walletAddress: r.walletAddress,
        txHash: r.txHash,
        actionType: r.actionType,
        amount: r.amount.toString(),
        status: r.status,
        confirmations: r.confirmations,
        confirmationsRequired: r.network.confirmationsRequired,
        blockNumber: r.blockNumber?.toString() ?? null,
        feePaid: r.feePaid?.toString() ?? null,
        errorReason: r.errorReason,
        submittedAt: r.submittedAt.toISOString(),
        confirmedAt: r.confirmedAt?.toISOString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

web3Router.post('/transactions/:id/recheck', requireUserAuth, async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const row = await prisma.transactionMonitoring.findFirst({
      where: { id, userRefId: req.userAuth!.userRefId },
    });
    if (!row) throw new AppError(404, 'TX_NOT_FOUND', 'Monitored transaction not found.');
    await verifySingleTransaction(row.id);
    const updated = await prisma.transactionMonitoring.findUniqueOrThrow({ where: { id: row.id } });
    res.json({
      success: true,
      data: {
        ...updated,
        blockNumber: updated.blockNumber?.toString() ?? null,
        amount: updated.amount.toString(),
        gasUsed: updated.gasUsed?.toString() ?? null,
        feePaid: updated.feePaid?.toString() ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});
