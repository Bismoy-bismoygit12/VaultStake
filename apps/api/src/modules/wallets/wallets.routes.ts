import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';
import { sensitiveFinancialRateLimiter } from '../../middleware/rateLimit';
import { paramStr, validateBody } from '../../middleware/validate';
import {
  getAggregatedUserWalletAssets,
  getWalletPortfolioView,
  getWalletTransactionDetail,
  queryWalletTransactions,
  syncAllUserWallets,
  syncWalletBlockchainData,
} from './wallet-sync.service';

export const walletsRouter = Router();

walletsRouter.use(requireUserAuth);

const walletSyncBodySchema = z.object({
  networkCode: z.string().trim().max(32).optional(),
  loadMore: z.boolean().optional().default(false),
});

/**
 * GET /api/v1/wallets
 * Lists all wallets owned by the authenticated user with cached portfolio metrics.
 */
walletsRouter.get('/', async (req, res, next) => {
  try {
    const userRefId = req.userAuth!.userRefId;
    const wallets = await prisma.userWallet.findMany({
      where: { userRefId },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });

    const summaries = await Promise.all(
      wallets.map((w) => getWalletPortfolioView(userRefId, w.id, { autoSyncIfEmpty: false }))
    );

    res.json({
      success: true,
      data: {
        wallets: summaries,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/assets/aggregated
 * Unified cross-wallet, multi-chain asset & portfolio aggregation for the authenticated user.
 */
walletsRouter.get('/assets/aggregated', async (req, res, next) => {
  try {
    const autoSync = req.query.autoSync !== 'false';
    const aggregated = await getAggregatedUserWalletAssets(req.userAuth!.userRefId, {
      autoSyncIfEmpty: autoSync,
    });
    res.json({ success: true, data: aggregated });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/wallets/sync-all
 * Forces a fresh live blockchain discovery & pricing sync across all user wallets.
 */
walletsRouter.post('/sync-all', sensitiveFinancialRateLimiter, async (req, res, next) => {
  try {
    const aggregated = await syncAllUserWallets(req.userAuth!.userRefId);
    res.json({ success: true, data: aggregated });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/:walletId
 */
walletsRouter.get('/:walletId', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const refresh = req.query.refresh === 'true';
    const view = await getWalletPortfolioView(req.userAuth!.userRefId, walletId, {
      autoSyncIfEmpty: true,
      forceRefresh: refresh,
    });
    res.json({ success: true, data: view });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/:walletId/balances
 */
walletsRouter.get('/:walletId/balances', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const view = await getWalletPortfolioView(req.userAuth!.userRefId, walletId, {
      autoSyncIfEmpty: true,
    });
    res.json({
      success: true,
      data: {
        wallet: view.wallet,
        totalUsdValue: view.totalUsdValue,
        hasUnpricedAssets: view.hasUnpricedAssets,
        nativeAssetCount: view.nativeAssetCount,
        tokenAssetCount: view.tokenAssetCount,
        unpricedAssetCount: view.unpricedAssetCount,
        balances: view.balances,
        syncStates: view.syncStates,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/:walletId/assets
 */
walletsRouter.get('/:walletId/assets', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const view = await getWalletPortfolioView(req.userAuth!.userRefId, walletId, {
      autoSyncIfEmpty: true,
    });
    res.json({
      success: true,
      data: {
        wallet: view.wallet,
        assets: view.balances,
        totalUsdValue: view.totalUsdValue,
        unpricedAssetCount: view.unpricedAssetCount,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/:walletId/sync-status
 */
walletsRouter.get('/:walletId/sync-status', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const view = await getWalletPortfolioView(req.userAuth!.userRefId, walletId, {
      autoSyncIfEmpty: false,
    });
    res.json({
      success: true,
      data: {
        walletId: view.wallet.id,
        syncStates: view.syncStates,
        totalSyncedTransactions: view.totalSyncedTransactions,
        latestTransactionAt: view.latestTransactionAt,
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/v1/wallets/:walletId/sync
 * Runs live blockchain sync or progressive older-history cursor backfill (`loadMore: true`).
 */
walletsRouter.post(
  '/:walletId/sync',
  sensitiveFinancialRateLimiter,
  validateBody(walletSyncBodySchema),
  async (req, res, next) => {
    try {
      const walletId = paramStr(req.params.walletId);
      const body = req.body as z.infer<typeof walletSyncBodySchema>;
      const view = await syncWalletBlockchainData({
        userRefId: req.userAuth!.userRefId,
        walletId,
        networkCode: body.networkCode,
        loadMore: body.loadMore,
      });
      res.json({ success: true, data: view });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/wallets/:walletId/transactions
 */
walletsRouter.get('/:walletId/transactions', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const result = await queryWalletTransactions({
      userRefId: req.userAuth!.userRefId,
      walletId,
      page: req.query.page ? Number(req.query.page) : 1,
      limit: req.query.limit ? Number(req.query.limit) : 20,
      networkCode: typeof req.query.networkCode === 'string' ? req.query.networkCode : undefined,
      filter: typeof req.query.category === 'string' ? req.query.category : undefined,
      asset: typeof req.query.asset === 'string' ? req.query.asset : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      sort: req.query.sort === 'asc' ? 'asc' : 'desc',
    });
    res.json({ success: true, data: result });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/v1/wallets/:walletId/transactions/:txHash
 */
walletsRouter.get('/:walletId/transactions/:txHash', async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const txHash = paramStr(req.params.txHash);
    const networkCode =
      typeof req.query.networkCode === 'string' ? req.query.networkCode : undefined;
    const detail = await getWalletTransactionDetail({
      userRefId: req.userAuth!.userRefId,
      walletId,
      txHash,
      networkCode,
    });
    res.json({ success: true, data: detail });
  } catch (err) {
    next(err);
  }
});
