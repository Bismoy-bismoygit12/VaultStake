import { Router } from 'express';
import { AdminRoleType, CmsStatus } from '@prisma/client';
import { z } from 'zod';
import { SOCKET_EVENTS } from '@staking/shared';
import { sanitizeCsvCell } from '../../config/crypto';
import { prisma } from '../../config/prisma';
import { requireAdminAuth, requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { emitToAssetSubscribers } from '../../sockets';
import { syncRewardsFromProvider } from '../rewards/reward-sync.service';
import { adminCmsRouter } from './admin-cms.routes';
import { adminExchangesRouter } from './admin-exchanges.routes';
import { adminOpsRouter } from './admin-ops.routes';
import { adminUsersRouter } from './admin-users.routes';
import { adminWeb3Router } from './admin-web3.routes';
import {
  approveApyOverrideRequest,
  getAdminDashboardStats,
  recordAdminAudit,
  retryStakeOperation,
  runDailyLedgerReconciliation,
  runRewardReconciliation,
} from './admin.service';

export const adminRouter = Router();

// All admin endpoints require authenticated admin session/JWT
adminRouter.use(requireAdminAuth);

adminRouter.get('/me', (req, res) => {
  res.json({ success: true, data: req.adminAuth });
});

adminRouter.use('/users/manage', adminUsersRouter);
adminRouter.use('/cms/v2', adminCmsRouter);
adminRouter.use('/exchanges', adminExchangesRouter);
adminRouter.use('/web3', adminWeb3Router);
adminRouter.use('/ops', adminOpsRouter);

// 7.1 Admin Dashboard (All 3 admin roles can view summary)
adminRouter.get('/dashboard', async (req, res, next) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'monthly';
    const data = await getAdminDashboardStats(period);
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

// 7.2 User Lookup (All roles, primarily Support & Ops)
adminRouter.get('/users/lookup', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      const recent = await prisma.exchangeUserReference.findMany({
        orderBy: { lastSyncedAt: 'desc' },
        take: 20,
      });
      res.json({ success: true, data: { matches: recent } });
      return;
    }

    const txMatch = await prisma.stakingTransaction.findUnique({
      where: { id: q },
      select: { userRefId: true },
    }).catch(() => null);

    const user = await prisma.exchangeUserReference.findFirst({
      where: {
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          { exchangeUserId: q },
          ...(txMatch ? [{ id: txMatch.userRefId }] : []),
        ],
      },
      include: {
        positions: { include: { asset: true } },
        rewardAllocations: { orderBy: { paidAt: 'desc' }, take: 25 },
        transactions: { include: { asset: true }, orderBy: { createdAt: 'desc' }, take: 25 },
        internalTransfers: { include: { asset: true }, orderBy: { createdAt: 'desc' }, take: 25 },
      },
    });

    res.json({ success: true, data: { user } });
  } catch (err) {
    next(err);
  }
});

// 7.3 User Restrictions (Super Admin & Ops Finance)
adminRouter.post(
  '/users/:id/restrict',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(z.object({ reason: z.string().min(5).max(500) })),
  async (req, res, next) => {
    try {
      const { reason } = req.body as { reason: string };
      const updated = await prisma.exchangeUserReference.update({
        where: { id: paramStr(req.params.id) },
        data: {
          isStakingRestricted: true,
          restrictionReason: reason,
          restrictedAt: new Date(),
          restrictedByAdminId: req.adminAuth!.adminId,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'RESTRICT_USER_STAKING',
        targetType: 'ExchangeUserReference',
        targetId: updated.id,
        newValue: { isStakingRestricted: true, reason },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.delete(
  '/users/:id/restrict',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const updated = await prisma.exchangeUserReference.update({
        where: { id: paramStr(req.params.id) },
        data: {
          isStakingRestricted: false,
          restrictionReason: null,
          restrictedAt: null,
          restrictedByAdminId: null,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UNRESTRICT_USER_STAKING',
        targetType: 'ExchangeUserReference',
        targetId: updated.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 7.4 & 7.5 Asset & Product Management (Super Admin for config changes)
adminRouter.get('/assets', async (_req, res, next) => {
  try {
    const assets = await prisma.stakingAsset.findMany({
      include: { network: true, provider: true },
      orderBy: { ticker: 'asc' },
    });
    res.json({ success: true, data: assets });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/assets/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      minStake: z.string().optional(),
      maxStake: z.string().optional(),
      platformFeeBps: z.number().int().min(0).max(5000).optional(),
      unbondingHours: z.number().int().min(0).max(2000).optional(),
      isPaused: z.boolean().optional(),
      pauseReason: z.string().nullable().optional(),
      isActive: z.boolean().optional(),
      description: z.string().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const prev = await prisma.stakingAsset.findUniqueOrThrow({ where: { id: paramStr(req.params.id) } });
      const updated = await prisma.stakingAsset.update({
        where: { id: paramStr(req.params.id) },
        data: req.body,
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_STAKING_ASSET',
        targetType: 'StakingAsset',
        targetId: updated.id,
        previousValue: {
          minStake: prev.minStake.toString(),
          maxStake: prev.maxStake.toString(),
          platformFeeBps: prev.platformFeeBps,
          isPaused: prev.isPaused,
        },
        newValue: req.body,
        ipAddress: req.ip,
      });

      emitToAssetSubscribers(updated.id, SOCKET_EVENTS.ASSET_AVAILABILITY_CHANGED, {
        assetId: updated.id,
        isPaused: updated.isPaused,
        pauseReason: updated.pauseReason,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 7.6 APY Override Dual-Approval Workflow
adminRouter.get('/apy/override-requests', async (_req, res, next) => {
  try {
    const items = await prisma.approvalRequest.findMany({
      include: { requestedBy: true, reviewedBy: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/apy/override-requests',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(
    z.object({
      assetId: z.string().uuid(),
      grossApyBps: z.number().int().min(0).max(10000),
      netApyBps: z.number().int().min(0).max(10000),
      reason: z.string().min(10).max(500),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        assetId: string;
        grossApyBps: number;
        netApyBps: number;
        reason: string;
      };
      const asset = await prisma.stakingAsset.findUniqueOrThrow({ where: { id: body.assetId } });
      const validator = await prisma.validator.findFirst({
        where: { networkId: asset.networkId, providerId: asset.providerId, isDefault: true },
      });

      const created = await prisma.approvalRequest.create({
        data: {
          actionType: 'APY_OVERRIDE',
          targetEntity: 'StakingAsset',
          targetId: asset.id,
          reason: body.reason,
          requestedById: req.adminAuth!.adminId,
          payloadJson: {
            grossApyBps: body.grossApyBps,
            netApyBps: body.netApyBps,
            providerCommissionBps: validator?.commissionBps ?? 0,
            platformFeeBps: asset.platformFeeBps,
          },
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'REQUEST_APY_OVERRIDE',
        targetType: 'ApprovalRequest',
        targetId: created.id,
        newValue: body,
        ipAddress: req.ip,
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/apy/override-requests/:id/review',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(z.object({ approve: z.boolean(), reviewNote: z.string().optional() })),
  async (req, res, next) => {
    try {
      const { approve, reviewNote } = req.body as { approve: boolean; reviewNote?: string };
      const data = await approveApyOverrideRequest({
        requestId: paramStr(req.params.id),
        reviewerAdminId: req.adminAuth!.adminId,
        approve,
        reviewNote,
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// 7.7 Validator Monitoring
adminRouter.get('/validators', async (_req, res, next) => {
  try {
    const validators = await prisma.validator.findMany({
      include: { network: true, provider: true },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: validators });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch(
  '/validators/:id/delegations',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(z.object({ allowNewDelegations: z.boolean() })),
  async (req, res, next) => {
    try {
      const { allowNewDelegations } = req.body as { allowNewDelegations: boolean };
      const updated = await prisma.validator.update({
        where: { id: paramStr(req.params.id) },
        data: { allowNewDelegations },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOGGLE_VALIDATOR_DELEGATIONS',
        targetType: 'Validator',
        targetId: updated.id,
        newValue: { allowNewDelegations },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 7.8 Operations Monitor
adminRouter.get(
  '/operations',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (_req, res, next) => {
    try {
      const [stakeReqs, unstakeReqs, unbondings] = await Promise.all([
        prisma.stakingRequest.findMany({
          include: { asset: true, user: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.unstakingRequest.findMany({
          include: { asset: true, user: true },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.unbondingRecord.findMany({
          where: { status: 'UNBONDING' },
          include: { user: true, position: { include: { asset: true } } },
          orderBy: { estimatedReturnAt: 'asc' },
          take: 50,
        }),
      ]);
      res.json({ success: true, data: { stakeReqs, unstakeReqs, unbondings } });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/operations/:id/retry',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const data = await retryStakeOperation(req.adminAuth!.adminId, paramStr(req.params.id));
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// 7.9 & 7.10 Reward & Ledger Reconciliation
adminRouter.get(
  '/reconciliation/rewards',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (_req, res, next) => {
    try {
      const records = await prisma.rewardReconciliationRecord.findMany({
        include: { asset: true },
        orderBy: { reconcileDate: 'desc' },
        take: 60,
      });
      res.json({ success: true, data: records });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/reconciliation/rewards/run',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })),
  async (req, res, next) => {
    try {
      const { date } = req.body as { date?: string };
      const dateIso = date ?? new Date().toISOString().slice(0, 10);
      const data = await runRewardReconciliation(req.adminAuth!.adminId, dateIso);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/rewards/sync',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(z.object({ sinceIso: z.string().datetime().optional() })),
  async (req, res, next) => {
    try {
      const { sinceIso } = req.body as { sinceIso?: string };
      const result = await syncRewardsFromProvider(sinceIso);
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'SYNC_PROVIDER_REWARDS',
        targetType: 'RewardRecord',
        targetId: sinceIso ?? 'last_24h',
        newValue: result,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  '/reconciliation/ledger',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (_req, res, next) => {
    try {
      const records = await prisma.ledgerReconciliationRecord.findMany({
        orderBy: { reconcileDate: 'desc' },
        take: 30,
      });
      res.json({ success: true, data: records });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/reconciliation/ledger/run',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() })),
  async (req, res, next) => {
    try {
      const { date } = req.body as { date?: string };
      const dateIso = date ?? new Date().toISOString().slice(0, 10);
      const data = await runDailyLedgerReconciliation(req.adminAuth!.adminId, dateIso);
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

// 7.11 CSV Reports
adminRouter.get(
  '/reports/export.csv',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const rawType = typeof req.query.type === 'string' ? req.query.type : 'staking_volume';
      const safeType = rawType.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'staking_volume';
      const txs = await prisma.stakingTransaction.findMany({
        include: { asset: true, user: true },
        orderBy: { createdAt: 'desc' },
        take: 5000,
      });

      const header = 'Report Type,Transaction ID,User ID,Asset,Tx Type,Amount,Fee,Status,Date\n';
      const rows = txs
        .map((t) =>
          [
            safeType,
            t.id,
            t.user.exchangeUserId,
            t.asset.ticker,
            t.txType,
            t.amount.toString(),
            t.fee.toString(),
            t.status,
            t.createdAt.toISOString(),
          ]
            .map((c) => sanitizeCsvCell(c))
            .join(',')
        )
        .join('\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${safeType}-report.csv"`);
      res.send(header + rows);
    } catch (err) {
      next(err);
    }
  }
);

// 7.12 CMS Management (Super Admin & Support/Content)
adminRouter.get(
  '/cms/overview',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  async (_req, res, next) => {
    try {
      const [pages, articles, faqs, announcements, maintenance] = await Promise.all([
        prisma.cmsPage.findMany({ orderBy: { slug: 'asc' } }),
        prisma.helpArticle.findMany({ orderBy: { sortOrder: 'asc' } }),
        prisma.faqItem.findMany({ orderBy: { sortOrder: 'asc' } }),
        prisma.announcement.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.maintenanceEvent.findMany({ orderBy: { startsAt: 'desc' } }),
      ]);
      res.json({ success: true, data: { pages, articles, faqs, announcements, maintenance } });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.put(
  '/cms/pages/:slug',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      titleEn: z.string().min(1),
      titleBn: z.string().min(1),
      bodyEn: z.string().min(1),
      bodyBn: z.string().min(1),
      status: z.nativeEnum(CmsStatus),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        titleEn: string;
        titleBn: string;
        bodyEn: string;
        bodyBn: string;
        status: CmsStatus;
      };
      const slug = paramStr(req.params.slug);
      const page = await prisma.cmsPage.upsert({
        where: { slug },
        update: {
          ...body,
          publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : undefined,
        },
        create: {
          slug,
          ...body,
          publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : null,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_CMS_PAGE',
        targetType: 'CmsPage',
        targetId: page.slug,
        newValue: { status: body.status },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: page });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/cms/announcements',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).default('INFO'),
      titleEn: z.string().min(2),
      titleBn: z.string().min(2),
      bodyEn: z.string().min(2),
      bodyBn: z.string().min(2),
      status: z.nativeEnum(CmsStatus).default(CmsStatus.PUBLISHED),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        severity: string;
        titleEn: string;
        titleBn: string;
        bodyEn: string;
        bodyBn: string;
        status: CmsStatus;
      };
      const created = await prisma.announcement.create({
        data: {
          ...body,
          publishedAt: body.status === CmsStatus.PUBLISHED ? new Date() : null,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_ANNOUNCEMENT',
        targetType: 'Announcement',
        targetId: created.id,
        newValue: { severity: body.severity, status: body.status },
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/cms/maintenance',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      titleEn: z.string().min(2),
      titleBn: z.string().min(2),
      messageEn: z.string().min(2),
      messageBn: z.string().min(2),
      networkId: z.string().uuid().optional(),
      assetId: z.string().uuid().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        titleEn: string;
        titleBn: string;
        messageEn: string;
        messageBn: string;
        networkId?: string;
        assetId?: string;
      };
      const event = await prisma.maintenanceEvent.create({
        data: {
          ...body,
          startsAt: new Date(),
          isActive: true,
          createdById: req.adminAuth!.adminId,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_MAINTENANCE_BANNER',
        targetType: 'MaintenanceEvent',
        targetId: event.id,
        newValue: body,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: event });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.patch(
  '/cms/maintenance/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE, AdminRoleType.SUPPORT_CONTENT),
  validateBody(z.object({ isActive: z.boolean() })),
  async (req, res, next) => {
    try {
      const { isActive } = req.body as { isActive: boolean };
      const updated = await prisma.maintenanceEvent.update({
        where: { id: paramStr(req.params.id) },
        data: { isActive, endsAt: isActive ? null : new Date() },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOGGLE_MAINTENANCE_BANNER',
        targetType: 'MaintenanceEvent',
        targetId: updated.id,
        newValue: { isActive },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.put(
  '/cms/help/:slug',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      category: z.string().min(2),
      titleEn: z.string().min(2),
      titleBn: z.string().min(2),
      summaryEn: z.string().min(2),
      summaryBn: z.string().min(2),
      contentEn: z.string().min(2),
      contentBn: z.string().min(2),
      sortOrder: z.number().int().min(0).default(0),
      status: z.nativeEnum(CmsStatus).default(CmsStatus.PUBLISHED),
    })
  ),
  async (req, res, next) => {
    try {
      const slug = paramStr(req.params.slug);
      const body = req.body as {
        category: string;
        titleEn: string;
        titleBn: string;
        summaryEn: string;
        summaryBn: string;
        contentEn: string;
        contentBn: string;
        sortOrder: number;
        status: CmsStatus;
      };
      const article = await prisma.helpArticle.upsert({
        where: { slug },
        update: body,
        create: { slug, ...body },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPSERT_HELP_ARTICLE',
        targetType: 'HelpArticle',
        targetId: article.slug,
        newValue: { status: body.status },
        ipAddress: req.ip,
      });
      res.json({ success: true, data: article });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.post(
  '/cms/faq',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      category: z.string().min(2),
      questionEn: z.string().min(2),
      questionBn: z.string().min(2),
      answerEn: z.string().min(2),
      answerBn: z.string().min(2),
      sortOrder: z.number().int().min(0).default(0),
      status: z.nativeEnum(CmsStatus).default(CmsStatus.PUBLISHED),
    })
  ),
  async (req, res, next) => {
    try {
      const faq = await prisma.faqItem.create({ data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_FAQ_ITEM',
        targetType: 'FaqItem',
        targetId: faq.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: faq });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.delete(
  '/cms/faq/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      await prisma.faqItem.delete({ where: { id } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_FAQ_ITEM',
        targetType: 'FaqItem',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// 7.13 Restricted Countries & Roles (Super Admin only)
adminRouter.get('/countries/restricted', async (_req, res, next) => {
  try {
    const countries = await prisma.restrictedCountry.findMany({
      orderBy: { countryCode: 'asc' },
    });
    res.json({ success: true, data: countries });
  } catch (err) {
    next(err);
  }
});

adminRouter.post(
  '/countries/restricted',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      countryCode: z.string().trim().length(2).toUpperCase(),
      countryName: z.string().min(2),
      reason: z.string().min(3),
      isActive: z.boolean().default(true),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        countryCode: string;
        countryName: string;
        reason: string;
        isActive: boolean;
      };
      const country = await prisma.restrictedCountry.upsert({
        where: { countryCode: body.countryCode },
        update: {
          countryName: body.countryName,
          reason: body.reason,
          isActive: body.isActive,
          updatedById: req.adminAuth!.adminId,
        },
        create: {
          ...body,
          updatedById: req.adminAuth!.adminId,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_RESTRICTED_COUNTRY',
        targetType: 'RestrictedCountry',
        targetId: country.countryCode,
        newValue: body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: country });
    } catch (err) {
      next(err);
    }
  }
);

adminRouter.get(
  '/roles',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (_req, res, next) => {
    try {
      const admins = await prisma.adminUser.findMany({
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          isActive: true,
          twoFaEnabled: true,
          permissionsJson: true,
          failedLoginAttempts: true,
          lockedUntil: true,
          lastLoginAt: true,
          createdAt: true,
          updatedAt: true,
        },
      });
      res.json({ success: true, data: admins });
    } catch (err) {
      next(err);
    }
  }
);

// 7.14 Read-Only Admin Audit Logs
adminRouter.get(
  '/audit-logs',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const action = typeof req.query.action === 'string' ? req.query.action.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const logs = await prisma.adminAuditLog.findMany({
        where: {
          ...(action ? { action: { contains: action, mode: 'insensitive' } } : {}),
          ...(q
            ? {
                OR: [
                  { action: { contains: q, mode: 'insensitive' } },
                  { targetType: { contains: q, mode: 'insensitive' } },
                  { targetId: { contains: q, mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        include: { admin: { select: { email: true, fullName: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        take: 150,
      });
      res.json({ success: true, data: logs });
    } catch (err) {
      next(err);
    }
  }
);

// Guard against unsupported audit log mutation
adminRouter.all('/audit-logs/*', (_req, _res, next) => {
  next(
    new AppError(
      403,
      'AUDIT_LOG_IMMUTABLE',
      'Audit logs are strictly read-only and cannot be modified or deleted.'
    )
  );
});
