import { Router } from 'express';
import { AdminRoleType, ExchangeAccountStatus, KycStatus } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../config/prisma';
import { requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { disconnectUserSockets } from '../../sockets';
import { recordAdminAudit } from './admin.service';

export const adminUsersRouter = Router();

// List Users with Search, Filters & Pagination
adminUsersRouter.get('/', async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const accountStatus =
      typeof req.query.accountStatus === 'string' &&
      Object.values(ExchangeAccountStatus).includes(req.query.accountStatus as ExchangeAccountStatus)
        ? (req.query.accountStatus as ExchangeAccountStatus)
        : undefined;
    const kycStatus =
      typeof req.query.kycStatus === 'string' &&
      Object.values(KycStatus).includes(req.query.kycStatus as KycStatus)
        ? (req.query.kycStatus as KycStatus)
        : undefined;
    const from = typeof req.query.from === 'string' && req.query.from ? new Date(req.query.from) : undefined;
    const to = typeof req.query.to === 'string' && req.query.to ? new Date(req.query.to) : undefined;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit ?? 20)));

    const where: Record<string, unknown> = {};
    if (q) {
      where.OR = [
        { fullName: { contains: q, mode: 'insensitive' } },
        { email: { contains: q, mode: 'insensitive' } },
        { exchangeUserId: { contains: q, mode: 'insensitive' } },
        { primaryWalletAddress: { contains: q, mode: 'insensitive' } },
        { wallets: { some: { address: { contains: q, mode: 'insensitive' } } } },
      ];
    }
    const chainType =
      req.query.chainType === 'EVM' || req.query.chainType === 'SOLANA' || req.query.chainType === 'COSMOS'
        ? req.query.chainType
        : undefined;
    if (chainType) where.primaryChainType = chainType;
    if (accountStatus) where.accountStatus = accountStatus;
    if (kycStatus) where.kycStatus = kycStatus;
    if (from || to) {
      where.createdAt = {
        ...(from ? { gte: from } : {}),
        ...(to ? { lte: to } : {}),
      };
    }

    const [users, total] = await Promise.all([
      prisma.exchangeUserReference.findMany({
        where,
        include: {
          ssoSessions: {
            select: { id: true, ipAddress: true, userAgent: true, lastActivityAt: true, expiresAt: true, revokedAt: true, createdAt: true },
            orderBy: { createdAt: 'desc' },
            take: 1,
          },
          wallets: { select: { chainType: true, checksumAddress: true, walletProvider: true, isPrimary: true } },
          _count: { select: { positions: true, supportTickets: true, wallets: true } },
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      prisma.exchangeUserReference.count({ where }),
    ]);

    res.json({
      success: true,
      data: {
        items: users.map((u) => ({
          id: u.id,
          exchangeUserId: u.exchangeUserId,
          fullName: u.fullName,
          email: u.email,
          countryCode: u.countryCode,
          accountStatus: u.accountStatus,
          kycStatus: u.kycStatus,
          isStakingRestricted: u.isStakingRestricted,
          createdAt: u.createdAt.toISOString(),
          lastLoginAt: u.lastLoginAt?.toISOString() ?? u.ssoSessions[0]?.createdAt.toISOString() ?? null,
          authMethod: u.authMethod,
          primaryWalletAddress: u.primaryWalletAddress,
          primaryChainType: u.primaryChainType,
          wallets: u.wallets,
          walletsCount: u._count.wallets,
          positionsCount: u._count.positions,
          ticketsCount: u._count.supportTickets,
        })),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
      },
    });
  } catch (err) {
    next(err);
  }
});

// Detailed User Profile
adminUsersRouter.get('/:id', async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const user = await prisma.exchangeUserReference.findUnique({
      where: { id },
      include: {
        ssoSessions: {
          select: { id: true, ipAddress: true, userAgent: true, lastActivityAt: true, expiresAt: true, revokedAt: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 15,
        },
        wallets: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
        walletAuthEvents: { orderBy: { createdAt: 'desc' }, take: 20 },
        transactionMonitors: {
          include: { network: true, asset: true },
          orderBy: { submittedAt: 'desc' },
          take: 25,
        },
        eligibilitySnapshots: { orderBy: { capturedAt: 'desc' }, take: 10 },
        securityEvents: { orderBy: { createdAt: 'desc' }, take: 20 },
        supportTickets: { orderBy: { createdAt: 'desc' }, take: 15 },
        adminNotes: {
          include: { admin: { select: { email: true, fullName: true } } },
          orderBy: { createdAt: 'desc' },
        },
        positions: { include: { asset: true }, orderBy: { createdAt: 'desc' } },
        transactions: { include: { asset: true }, orderBy: { createdAt: 'desc' }, take: 20 },
      },
    });
    if (!user) {
      throw new AppError(404, 'USER_NOT_FOUND', 'User profile not found.');
    }
    res.json({ success: true, data: user });
  } catch (err) {
    next(err);
  }
});

// Suspend / Reactivate / Restrict Account
adminUsersRouter.patch(
  '/:id/status',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(
    z.object({
      accountStatus: z.nativeEnum(ExchangeAccountStatus).optional(),
      isStakingRestricted: z.boolean().optional(),
      reason: z.string().min(3).max(500),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as {
        accountStatus?: ExchangeAccountStatus;
        isStakingRestricted?: boolean;
        reason: string;
      };
      const prev = await prisma.exchangeUserReference.findUniqueOrThrow({ where: { id } });

      const updated = await prisma.exchangeUserReference.update({
        where: { id },
        data: {
          ...(body.accountStatus ? { accountStatus: body.accountStatus } : {}),
          ...(body.isStakingRestricted !== undefined
            ? {
                isStakingRestricted: body.isStakingRestricted,
                restrictionReason: body.isStakingRestricted ? body.reason : null,
                restrictedAt: body.isStakingRestricted ? new Date() : null,
                restrictedByAdminId: body.isStakingRestricted ? req.adminAuth!.adminId : null,
              }
            : {}),
        },
      });

      if (body.accountStatus === ExchangeAccountStatus.SUSPENDED) {
        await prisma.ssoSession.updateMany({
          where: { userRefId: id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        disconnectUserSockets(id);
      }

      await prisma.userSecurityEvent.create({
        data: {
          userRefId: id,
          eventType: 'ADMIN_STATUS_CHANGE',
          description: `Account updated by admin (${req.adminAuth!.email}): ${body.reason}`,
          ipAddress: req.ip ?? null,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_USER_ACCOUNT_STATUS',
        targetType: 'ExchangeUserReference',
        targetId: id,
        previousValue: {
          accountStatus: prev.accountStatus,
          isStakingRestricted: prev.isStakingRestricted,
        },
        newValue: body,
        ipAddress: req.ip,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// Review Verification (KYC)
adminUsersRouter.patch(
  '/:id/verification',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(
    z.object({
      kycStatus: z.nativeEnum(KycStatus),
      note: z.string().min(3).max(500),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const { kycStatus, note } = req.body as { kycStatus: KycStatus; note: string };
      const prev = await prisma.exchangeUserReference.findUniqueOrThrow({ where: { id } });

      const updated = await prisma.exchangeUserReference.update({
        where: { id },
        data: { kycStatus },
      });

      await prisma.userAdminNote.create({
        data: {
          userRefId: id,
          adminUserId: req.adminAuth!.adminId,
          note: `[KYC Review -> ${kycStatus}] ${note}`,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'REVIEW_USER_KYC',
        targetType: 'ExchangeUserReference',
        targetId: id,
        previousValue: { kycStatus: prev.kycStatus },
        newValue: { kycStatus, note },
        ipAddress: req.ip,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// Add Internal Admin Note
adminUsersRouter.post(
  '/:id/notes',
  validateBody(z.object({ note: z.string().min(2).max(2000) })),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const { note } = req.body as { note: string };
      const created = await prisma.userAdminNote.create({
        data: {
          userRefId: id,
          adminUserId: req.adminAuth!.adminId,
          note,
        },
        include: { admin: { select: { email: true, fullName: true } } },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'ADD_USER_ADMIN_NOTE',
        targetType: 'ExchangeUserReference',
        targetId: id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);
