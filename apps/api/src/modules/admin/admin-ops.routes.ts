import crypto from 'node:crypto';
import { Router } from 'express';
import { AdminRoleType, CmsStatus, ExchangeAccountStatus, KycStatus } from '@prisma/client';
import { z } from 'zod';
import { emailAdapter } from '../../adapters/email';
import { assertSafeExternalUrl, encryptSensitiveValue } from '../../config/crypto';
import { env } from '../../config/env';
import { hashPassword } from '../../config/password';
import { prisma } from '../../config/prisma';
import { requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { disconnectAdminSockets } from '../../sockets';
import { getAdminDashboardStats, recordAdminAudit } from './admin.service';

export const adminOpsRouter = Router();

// 1. Enhanced Admin Dashboard & Analytics (Live PostgreSQL Queries)
adminOpsRouter.get('/overview', async (req, res, next) => {
  try {
    const period = typeof req.query.period === 'string' ? req.query.period : 'monthly';
    const daysMap: Record<string, number> = { daily: 1, weekly: 7, monthly: 30, yearly: 365 };
    const days = daysMap[period] ?? 30;
    const since = new Date(Date.now() - days * 86400 * 1000);

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      pendingVerifications,
      newRegistrations,
      openSupportTickets,
      publishedPages,
      unreadNotifications,
      recentUsers,
      recentTickets,
      recentAudits,
      geoGroups,
      statusGroups,
      stakingStats,
    ] = await Promise.all([
      prisma.exchangeUserReference.count(),
      prisma.exchangeUserReference.count({ where: { accountStatus: ExchangeAccountStatus.ACTIVE } }),
      prisma.exchangeUserReference.count({
        where: { accountStatus: { in: [ExchangeAccountStatus.SUSPENDED, ExchangeAccountStatus.RESTRICTED] } },
      }),
      prisma.exchangeUserReference.count({ where: { kycStatus: KycStatus.PENDING } }),
      prisma.exchangeUserReference.count({ where: { createdAt: { gte: since } } }),
      prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
      prisma.cmsPage.count({ where: { status: CmsStatus.PUBLISHED } }),
      prisma.notification.count({ where: { isRead: false } }),
      prisma.exchangeUserReference.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { id: true, fullName: true, email: true, countryCode: true, createdAt: true },
      }),
      prisma.supportTicket.findMany({
        orderBy: { updatedAt: 'desc' },
        take: 8,
        include: { user: { select: { email: true, fullName: true } } },
      }),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 12,
        include: { admin: { select: { email: true, fullName: true } } },
      }),
      prisma.exchangeUserReference.groupBy({
        by: ['countryCode'],
        _count: { _all: true },
      }),
      prisma.exchangeUserReference.groupBy({
        by: ['accountStatus'],
        _count: { _all: true },
      }),
      getAdminDashboardStats(period),
    ]);

    const regByDay = new Map<string, number>();
    for (const u of [...recentUsers].reverse()) {
      const key = u.createdAt.toISOString().slice(0, 10);
      regByDay.set(key, (regByDay.get(key) ?? 0) + 1);
    }

    res.json({
      success: true,
      data: {
        period,
        overviewCards: {
          totalUsers,
          activeUsers,
          suspendedUsers,
          pendingVerifications,
          newRegistrations,
          openSupportTickets,
          publishedPages,
          unreadNotifications,
        },
        stakingStats,
        charts: {
          registrationTrend: Array.from(regByDay.entries()).map(([date, count]) => ({
            date,
            count,
          })),
          geographicDistribution: geoGroups.map((g) => ({
            countryCode: g.countryCode,
            count: g._count._all,
          })),
          accountStatusDistribution: statusGroups.map((s) => ({
            status: s.accountStatus,
            count: s._count._all,
          })),
        },
        recentActivity: {
          registrations: recentUsers.slice(0, 8),
          tickets: recentTickets,
          adminActions: recentAudits,
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

// 2. Support Center
adminOpsRouter.get('/support', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' && req.query.status ? req.query.status : undefined;
    const priority =
      typeof req.query.priority === 'string' && req.query.priority ? req.query.priority : undefined;

    const tickets = await prisma.supportTicket.findMany({
      where: {
        ...(status ? { status } : {}),
        ...(priority ? { priority } : {}),
      },
      include: {
        user: { select: { id: true, fullName: true, email: true, exchangeUserId: true } },
        assignedAdmin: { select: { id: true, fullName: true, email: true } },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
    res.json({ success: true, data: tickets });
  } catch (err) {
    next(err);
  }
});

adminOpsRouter.post(
  '/support',
  validateBody(
    z.object({
      userRefId: z.string().uuid(),
      subject: z.string().min(3).max(200),
      category: z.string().min(2).max(60),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
      initialMessage: z.string().min(2),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        userRefId: string;
        subject: string;
        category: string;
        priority: string;
        initialMessage: string;
      };
      const ticket = await prisma.supportTicket.create({
        data: {
          ticketNumber: `MS-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
          userRefId: body.userRefId,
          subject: body.subject,
          category: body.category,
          priority: body.priority,
          status: 'OPEN',
          assignedAdminId: req.adminAuth!.adminId,
          messages: {
            create: {
              senderType: 'ADMIN',
              senderAdminId: req.adminAuth!.adminId,
              isInternalNote: false,
              message: body.initialMessage,
            },
          },
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_SUPPORT_TICKET',
        targetType: 'SupportTicket',
        targetId: ticket.id,
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: ticket });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.get('/support/:id', async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const ticket = await prisma.supportTicket.findUnique({
      where: { id },
      include: {
        user: true,
        assignedAdmin: { select: { id: true, fullName: true, email: true } },
        messages: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!ticket) {
      throw new AppError(404, 'TICKET_NOT_FOUND', 'Support ticket not found.');
    }
    res.json({ success: true, data: ticket });
  } catch (err) {
    next(err);
  }
});

adminOpsRouter.patch(
  '/support/:id',
  validateBody(
    z.object({
      status: z.enum(['OPEN', 'IN_PROGRESS', 'WAITING_USER', 'RESOLVED', 'CLOSED']).optional(),
      priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).optional(),
      assignedAdminId: z.string().uuid().nullable().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const updated = await prisma.supportTicket.update({ where: { id }, data: req.body });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_SUPPORT_TICKET',
        targetType: 'SupportTicket',
        targetId: id,
        newValue: req.body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.post(
  '/support/:id/messages',
  validateBody(
    z.object({
      message: z.string().min(1),
      isInternalNote: z.boolean().default(false),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const { message, isInternalNote } = req.body as {
        message: string;
        isInternalNote: boolean;
      };
      const created = await prisma.supportTicketMessage.create({
        data: {
          ticketId: id,
          senderType: 'ADMIN',
          senderAdminId: req.adminAuth!.adminId,
          isInternalNote,
          message,
        },
      });
      await prisma.supportTicket.update({
        where: { id },
        data: { updatedAt: new Date() },
      });
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

// 3. Notifications & Announcements Management
adminOpsRouter.get('/notifications', async (_req, res, next) => {
  try {
    const [announcements, recentUserNotifications] = await Promise.all([
      prisma.announcement.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.notification.findMany({
        include: { user: { select: { email: true, fullName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
    ]);
    res.json({ success: true, data: { announcements, recentUserNotifications } });
  } catch (err) {
    next(err);
  }
});

adminOpsRouter.patch(
  '/notifications/announcements/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  validateBody(
    z.object({
      severity: z.enum(['INFO', 'WARNING', 'CRITICAL']).optional(),
      titleEn: z.string().min(2).optional(),
      titleBn: z.string().min(2).optional(),
      bodyEn: z.string().min(2).optional(),
      bodyBn: z.string().min(2).optional(),
      isVisible: z.boolean().optional(),
      scheduledAt: z.string().nullable().optional(),
      status: z.nativeEnum(CmsStatus).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as Record<string, unknown>;
      const updated = await prisma.announcement.update({
        where: { id },
        data: {
          ...body,
          ...(body.scheduledAt !== undefined
            ? { scheduledAt: body.scheduledAt ? new Date(String(body.scheduledAt)) : null }
            : {}),
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_ANNOUNCEMENT',
        targetType: 'Announcement',
        targetId: id,
        newValue: body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.delete(
  '/notifications/announcements/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.SUPPORT_CONTENT),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      await prisma.announcement.delete({ where: { id } });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'DELETE_ANNOUNCEMENT',
        targetType: 'Announcement',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { deleted: true } });
    } catch (err) {
      next(err);
    }
  }
);

// 4. Administrator Management (Super Admin only)
adminOpsRouter.get(
  '/admins',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (_req, res, next) => {
    try {
      const admins = await prisma.adminUser.findMany({
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          permissionsJson: true,
          twoFaEnabled: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      });
      res.json({ success: true, data: admins });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.post(
  '/admins',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      email: z.string().trim().email(),
      fullName: z.string().min(2),
      password: z.string().min(10, 'Password must be at least 10 characters.'),
      role: z.nativeEnum(AdminRoleType),
      permissions: z.array(z.string()).default([]),
    })
  ),
  async (req, res, next) => {
    try {
      const body = req.body as {
        email: string;
        fullName: string;
        password: string;
        role: AdminRoleType;
        permissions: string[];
      };
      const created = await prisma.adminUser.create({
        data: {
          email: body.email.toLowerCase(),
          fullName: body.fullName,
          externalSub: `admin_${crypto.randomUUID()}`,
          passwordHash: hashPassword(body.password),
          role: body.role,
          permissionsJson: body.permissions,
          isActive: true,
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          permissionsJson: true,
          isActive: true,
          createdAt: true,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'CREATE_ADMIN_ACCOUNT',
        targetType: 'AdminUser',
        targetId: created.id,
        newValue: { email: created.email, role: created.role },
        ipAddress: req.ip,
      });
      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.patch(
  '/admins/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      role: z.nativeEnum(AdminRoleType).optional(),
      permissions: z.array(z.string()).optional(),
      isActive: z.boolean().optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as {
        role?: AdminRoleType;
        permissions?: string[];
        isActive?: boolean;
      };
      if (id === req.adminAuth!.adminId && body.isActive === false) {
        throw new AppError(400, 'CANNOT_DISABLE_SELF', 'You cannot disable your own active account.');
      }
      const updated = await prisma.adminUser.update({
        where: { id },
        data: {
          ...(body.role ? { role: body.role } : {}),
          ...(body.permissions ? { permissionsJson: body.permissions } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          permissionsJson: true,
          isActive: true,
        },
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_ADMIN_ACCOUNT',
        targetType: 'AdminUser',
        targetId: id,
        newValue: body,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// 5. Security Logs & Active Admin Sessions
adminOpsRouter.get(
  '/security/logs',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (_req, res, next) => {
    try {
      const [loginAttempts, activeSessions] = await Promise.all([
        prisma.adminLoginAttempt.findMany({
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
        prisma.adminSession.findMany({
          where: { revokedAt: null, expiresAt: { gt: new Date() } },
          select: {
            id: true,
            adminUserId: true,
            ipAddress: true,
            userAgent: true,
            lastActivityAt: true,
            expiresAt: true,
            createdAt: true,
            admin: { select: { email: true, fullName: true, role: true } },
          },
          orderBy: { lastActivityAt: 'desc' },
        }),
      ]);
      res.json({ success: true, data: { loginAttempts, activeSessions } });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.post(
  '/security/sessions/:id/revoke',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const revokedSess = await prisma.adminSession.update({
        where: { id },
        data: { revokedAt: new Date() },
      });
      disconnectAdminSockets(revokedSess.adminUserId, { sessionId: revokedSess.id });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'REVOKE_ADMIN_SESSION',
        targetType: 'AdminSession',
        targetId: id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { revoked: true } });
    } catch (err) {
      next(err);
    }
  }
);

// 6. Dynamic Email Gateway Settings (Super Admin Only — encrypted secrets at rest)
const emailGatewayUpdateSchema = z.object({
  provider: z.enum(['sandbox', 'smtp', 'resend', 'sendgrid', 'exchange_relay']),
  enabled: z.boolean(),
  fromName: z.string().trim().min(1).max(100),
  fromEmail: z.string().trim().email(),
  replyTo: z.string().trim().email().nullable().optional(),
  smtpHost: z.string().trim().max(200).nullable().optional(),
  smtpPort: z.coerce.number().int().min(1).max(65535).default(587),
  smtpSecure: z.boolean().default(false),
  smtpUser: z.string().trim().max(200).nullable().optional(),
  smtpPass: z.string().max(500).optional(),
  clearSmtpPass: z.boolean().optional(),
  apiUrl: z.string().trim().max(500).nullable().optional(),
  apiKey: z.string().max(500).optional(),
  clearApiKey: z.boolean().optional(),
});

function sanitizeEmailConfig(cfg: {
  provider: string;
  enabled: boolean;
  fromName: string;
  fromEmail: string;
  replyTo: string | null;
  smtpHost: string | null;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string | null;
  smtpPassEnc: string | null;
  apiUrl: string | null;
  apiKeyEnc: string | null;
  lastTestedAt: Date | null;
  lastTestStatus: string | null;
  lastTestError: string | null;
  updatedAt: Date;
}) {
  return {
    provider: cfg.provider,
    enabled: cfg.enabled,
    fromName: cfg.fromName,
    fromEmail: cfg.fromEmail,
    replyTo: cfg.replyTo ?? '',
    smtpHost: cfg.smtpHost ?? '',
    smtpPort: cfg.smtpPort,
    smtpSecure: cfg.smtpSecure,
    smtpUser: cfg.smtpUser ?? '',
    hasSmtpPass: Boolean(cfg.smtpPassEnc),
    apiUrl: cfg.apiUrl ?? '',
    hasApiKey: Boolean(cfg.apiKeyEnc),
    lastTestedAt: cfg.lastTestedAt,
    lastTestStatus: cfg.lastTestStatus,
    lastTestError: cfg.lastTestError,
    updatedAt: cfg.updatedAt,
  };
}

adminOpsRouter.get(
  '/email-gateway',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (_req, res, next) => {
    try {
      const cfg = await prisma.emailGatewayConfig.findUnique({ where: { id: 'default' } });
      if (!cfg) {
        res.json({
          success: true,
          data: {
            provider: env.EMAIL_PROVIDER,
            enabled: true,
            fromName: 'MyloraStake',
            fromEmail: env.EMAIL_FROM,
            replyTo: '',
            smtpHost: '',
            smtpPort: 587,
            smtpSecure: false,
            smtpUser: '',
            hasSmtpPass: false,
            apiUrl: env.EMAIL_API_URL ?? '',
            hasApiKey: Boolean(env.EMAIL_API_KEY),
            lastTestedAt: null,
            lastTestStatus: null,
            lastTestError: null,
            updatedAt: null,
          },
        });
        return;
      }

      res.json({ success: true, data: sanitizeEmailConfig(cfg) });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.put(
  '/email-gateway',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(emailGatewayUpdateSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof emailGatewayUpdateSchema>;
      const existing = await prisma.emailGatewayConfig.findUnique({ where: { id: 'default' } });

      const nextSmtpPassEnc = body.clearSmtpPass
        ? null
        : body.smtpPass && body.smtpPass.length > 0
          ? encryptSensitiveValue(body.smtpPass)
          : existing?.smtpPassEnc ?? null;

      const nextApiKeyEnc = body.clearApiKey
        ? null
        : body.apiKey && body.apiKey.length > 0
          ? encryptSensitiveValue(body.apiKey)
          : existing?.apiKeyEnc ?? null;

      if (body.provider === 'smtp' && !body.smtpHost) {
        throw new AppError(400, 'VALIDATION_ERROR', 'SMTP host is required for SMTP provider.');
      }
      if (body.smtpHost) {
        try {
          await assertSafeExternalUrl(`https://${body.smtpHost}`, { allowHttp: true });
        } catch (err) {
          throw new AppError(400, 'SSRF_BLOCKED', err instanceof Error ? err.message : 'Unsafe SMTP host.');
        }
      }
      if (body.apiUrl) {
        try {
          await assertSafeExternalUrl(body.apiUrl, { allowHttp: env.NODE_ENV !== 'production' });
        } catch (err) {
          throw new AppError(400, 'SSRF_BLOCKED', err instanceof Error ? err.message : 'Unsafe relay URL.');
        }
      }
      if ((body.provider === 'resend' || body.provider === 'sendgrid') && !nextApiKeyEnc) {
        throw new AppError(400, 'VALIDATION_ERROR', `API Key is required for ${body.provider}.`);
      }
      if (body.provider === 'exchange_relay' && (!body.apiUrl || !nextApiKeyEnc)) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          'Relay API URL and API Key are required for exchange_relay.'
        );
      }

      const saved = await prisma.emailGatewayConfig.upsert({
        where: { id: 'default' },
        update: {
          provider: body.provider,
          enabled: body.enabled,
          fromName: body.fromName,
          fromEmail: body.fromEmail,
          replyTo: body.replyTo || null,
          smtpHost: body.smtpHost || null,
          smtpPort: body.smtpPort,
          smtpSecure: body.smtpSecure,
          smtpUser: body.smtpUser || null,
          smtpPassEnc: nextSmtpPassEnc,
          apiUrl: body.apiUrl || null,
          apiKeyEnc: nextApiKeyEnc,
          updatedByAdminId: req.adminAuth!.adminId,
        },
        create: {
          id: 'default',
          provider: body.provider,
          enabled: body.enabled,
          fromName: body.fromName,
          fromEmail: body.fromEmail,
          replyTo: body.replyTo || null,
          smtpHost: body.smtpHost || null,
          smtpPort: body.smtpPort,
          smtpSecure: body.smtpSecure,
          smtpUser: body.smtpUser || null,
          smtpPassEnc: nextSmtpPassEnc,
          apiUrl: body.apiUrl || null,
          apiKeyEnc: nextApiKeyEnc,
          updatedByAdminId: req.adminAuth!.adminId,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'UPDATE_EMAIL_GATEWAY',
        targetType: 'EmailGatewayConfig',
        targetId: 'default',
        newValue: {
          provider: saved.provider,
          enabled: saved.enabled,
          fromEmail: saved.fromEmail,
          smtpHost: saved.smtpHost,
          smtpPort: saved.smtpPort,
          smtpPassUpdated: Boolean(body.smtpPass),
          apiKeyUpdated: Boolean(body.apiKey),
        },
        ipAddress: req.ip,
      });

      res.json({ success: true, data: sanitizeEmailConfig(saved) });
    } catch (err) {
      next(err);
    }
  }
);

adminOpsRouter.post(
  '/email-gateway/test',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      to: z.string().trim().email(),
      subject: z.string().trim().min(2).max(160).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const { to, subject } = req.body as { to: string; subject?: string };
      const mailSubject = subject ?? 'MyloraStake Email Gateway Test';
      const now = new Date();

      try {
        const result = await emailAdapter.send({
          to,
          subject: mailSubject,
          html: `<p>This is a live test email from your <strong>MyloraStake</strong> Admin Email Gateway at ${now.toISOString()}.</p>`,
          text: `Live test email from MyloraStake Admin Email Gateway at ${now.toISOString()}.`,
          eventType: 'ADMIN_TEST',
        });

        await prisma.emailGatewayConfig.updateMany({
          where: { id: 'default' },
          data: {
            lastTestedAt: now,
            lastTestStatus: 'SUCCESS',
            lastTestError: null,
          },
        });

        await recordAdminAudit({
          adminUserId: req.adminAuth!.adminId,
          action: 'TEST_EMAIL_GATEWAY',
          targetType: 'EmailGatewayConfig',
          targetId: 'default',
          newValue: { to, status: 'SUCCESS', messageId: result.messageId ?? null },
          ipAddress: req.ip,
        });

        res.json({
          success: true,
          data: {
            delivered: result.delivered,
            messageId: result.messageId ?? null,
            testedAt: now.toISOString(),
            status: 'SUCCESS',
          },
        });
      } catch (sendErr) {
        const message = sendErr instanceof Error ? sendErr.message : 'Email delivery failed';
        await prisma.emailGatewayConfig.updateMany({
          where: { id: 'default' },
          data: {
            lastTestedAt: now,
            lastTestStatus: 'FAILED',
            lastTestError: message.slice(0, 500),
          },
        });

        await recordAdminAudit({
          adminUserId: req.adminAuth!.adminId,
          action: 'TEST_EMAIL_GATEWAY',
          targetType: 'EmailGatewayConfig',
          targetId: 'default',
          newValue: { to, status: 'FAILED', error: message.slice(0, 200) },
          ipAddress: req.ip,
        });

        throw new AppError(502, 'EMAIL_TEST_FAILED', message);
      }
    } catch (err) {
      next(err);
    }
  }
);
