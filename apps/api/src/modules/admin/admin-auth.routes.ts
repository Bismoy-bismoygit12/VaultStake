import { Router } from 'express';
import { z } from 'zod';
import { emailAdapter } from '../../adapters/email';
import {
  decryptSensitiveValue,
  encryptSensitiveValue,
  generateOpaqueToken,
  hashToken,
  signCsrfToken,
} from '../../config/crypto';
import { env } from '../../config/env';
import {
  consumeTotpCode,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
} from '../../config/password';
import { prisma } from '../../config/prisma';
import { ADMIN_SESSION_COOKIE, requireAdminAuth } from '../../middleware/adminAuth';
import { ADMIN_CSRF_COOKIE_NAME } from '../../middleware/csrf';
import { AppError } from '../../middleware/errorHandler';
import { sensitiveFinancialRateLimiter } from '../../middleware/rateLimit';
import { validateBody } from '../../middleware/validate';
import { disconnectAdminSockets } from '../../sockets';
import { recordAdminAudit } from './admin.service';

export const adminAuthRouter = Router();

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  twoFaCode: z.string().trim().optional(),
});

const forgotSchema = z.object({
  email: z.string().trim().email(),
});

const resetSchema = z.object({
  token: z.string().min(16),
  newPassword: z.string().min(10, 'Password must be at least 10 characters.'),
});

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10, 'New password must be at least 10 characters.'),
});

adminAuthRouter.post(
  '/login',
  sensitiveFinancialRateLimiter,
  validateBody(loginSchema),
  async (req, res, next) => {
    try {
      const { email, password, twoFaCode } = req.body as z.infer<typeof loginSchema>;
      const normalizedEmail = email.toLowerCase();
      const ipAddress = req.ip ?? null;
      const userAgent = req.get('user-agent') ?? null;

      const admin = await prisma.adminUser.findUnique({
        where: { email: normalizedEmail },
      });

      if (!admin || !admin.passwordHash) {
        await prisma.adminLoginAttempt.create({
          data: {
            email: normalizedEmail,
            ipAddress,
            userAgent,
            success: false,
            failureReason: 'INVALID_CREDENTIALS',
          },
        });
        throw new AppError(401, 'ADMIN_INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      if (!admin.isActive) {
        await prisma.adminLoginAttempt.create({
          data: {
            email: normalizedEmail,
            ipAddress,
            userAgent,
            success: false,
            failureReason: 'ACCOUNT_DISABLED',
          },
        });
        throw new AppError(403, 'ADMIN_DISABLED', 'Administrator account is disabled.');
      }

      if (admin.lockedUntil && admin.lockedUntil.getTime() > Date.now()) {
        await prisma.adminLoginAttempt.create({
          data: {
            email: normalizedEmail,
            ipAddress,
            userAgent,
            success: false,
            failureReason: 'ACCOUNT_LOCKED',
          },
        });
        throw new AppError(
          429,
          'ADMIN_LOCKED',
          `Too many failed login attempts. Try again after ${admin.lockedUntil.toISOString()}.`
        );
      }

      const passwordValid = verifyPassword(password, admin.passwordHash);
      if (!passwordValid) {
        const nextAttempts = admin.failedLoginAttempts + 1;
        const lockUntil =
          nextAttempts >= MAX_FAILED_ATTEMPTS
            ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000)
            : null;

        await prisma.adminUser.update({
          where: { id: admin.id },
          data: {
            failedLoginAttempts: nextAttempts,
            lockedUntil: lockUntil,
          },
        });

        await prisma.adminLoginAttempt.create({
          data: {
            email: normalizedEmail,
            ipAddress,
            userAgent,
            success: false,
            failureReason: lockUntil ? 'LOCKOUT_TRIGGERED' : 'WRONG_PASSWORD',
          },
        });

        await recordAdminAudit({
          adminUserId: admin.id,
          action: 'ADMIN_LOGIN_FAILED',
          targetType: 'AdminUser',
          targetId: admin.id,
          newValue: { failedAttempts: nextAttempts, locked: Boolean(lockUntil) },
          ipAddress: ipAddress ?? undefined,
        });

        throw new AppError(401, 'ADMIN_INVALID_CREDENTIALS', 'Invalid email or password.');
      }

      const settings = await prisma.siteSettings.findUnique({ where: { id: 'default' } });

      if (settings?.requireAdmin2fa && (!admin.twoFaEnabled || !admin.twoFaSecretEnc)) {
        throw new AppError(
          403,
          'ADMIN_2FA_REQUIRED',
          'Organization security policy requires Two-Factor Authentication before signing in.'
        );
      }

      // Check 2FA if enabled for this admin
      if (admin.twoFaEnabled && admin.twoFaSecretEnc) {
        if (!twoFaCode) {
          res.status(200).json({
            success: true,
            data: { requiresTwoFa: true },
          });
          return;
        }
        const secret = decryptSensitiveValue(admin.twoFaSecretEnc);
        if (!consumeTotpCode(`admin:${admin.id}`, secret, twoFaCode)) {
          await prisma.adminLoginAttempt.create({
            data: {
              email: normalizedEmail,
              ipAddress,
              userAgent,
              success: false,
              failureReason: 'INVALID_2FA',
            },
          });
          throw new AppError(401, 'ADMIN_INVALID_2FA', 'Invalid two-factor authentication code.');
        }
      }

      const rawToken = generateOpaqueToken(32);
      const ttlMinutes = settings?.sessionTtlMinutes ?? env.ADMIN_SESSION_TTL_MINUTES;
      const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);

      const session = await prisma.adminSession.create({
        data: {
          adminUserId: admin.id,
          tokenHash: hashToken(rawToken),
          ipAddress,
          userAgent,
          expiresAt,
        },
      });

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: {
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: new Date(),
        },
      });

      await prisma.adminLoginAttempt.create({
        data: {
          email: normalizedEmail,
          ipAddress,
          userAgent,
          success: true,
        },
      });

      await recordAdminAudit({
        adminUserId: admin.id,
        action: 'ADMIN_LOGIN_SUCCESS',
        targetType: 'AdminSession',
        targetId: session.id,
        ipAddress: ipAddress ?? undefined,
      });

      res.cookie(ADMIN_SESSION_COOKIE, rawToken, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: expiresAt,
        path: '/',
      });

      const adminCsrfToken = signCsrfToken(env.CSRF_SECRET, hashToken(rawToken));
      res.cookie(ADMIN_CSRF_COOKIE_NAME, adminCsrfToken, {
        httpOnly: false,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: expiresAt,
        path: '/',
      });

      res.json({
        success: true,
        data: {
          requiresTwoFa: false,
          admin: {
            id: admin.id,
            email: admin.email,
            fullName: admin.fullName,
            role: admin.role,
            twoFaEnabled: admin.twoFaEnabled,
            permissions: Array.isArray(admin.permissionsJson) ? admin.permissionsJson : [],
          },
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post('/logout', requireAdminAuth, async (req, res, next) => {
  try {
    if (req.adminAuth?.sessionId) {
      await prisma.adminSession.update({
        where: { id: req.adminAuth.sessionId },
        data: { revokedAt: new Date() },
      });
      disconnectAdminSockets(req.adminAuth.adminId, { sessionId: req.adminAuth.sessionId });
      await recordAdminAudit({
        adminUserId: req.adminAuth.adminId,
        action: 'ADMIN_LOGOUT',
        targetType: 'AdminSession',
        targetId: req.adminAuth.sessionId,
        ipAddress: req.ip,
      });
    }
    res.clearCookie(ADMIN_SESSION_COOKIE, { path: '/' });
    res.clearCookie(ADMIN_CSRF_COOKIE_NAME, { path: '/' });
    res.json({ success: true, data: { loggedOut: true } });
  } catch (err) {
    next(err);
  }
});

adminAuthRouter.get('/me', requireAdminAuth, async (req, res, next) => {
  try {
    const admin = await prisma.adminUser.findUniqueOrThrow({
      where: { id: req.adminAuth!.adminId },
      select: {
        id: true,
        email: true,
        fullName: true,
        role: true,
        twoFaEnabled: true,
        permissionsJson: true,
        lastLoginAt: true,
      },
    });
    res.json({
      success: true,
      data: {
        ...admin,
        permissions: Array.isArray(admin.permissionsJson) ? admin.permissionsJson : [],
      },
    });
  } catch (err) {
    next(err);
  }
});

adminAuthRouter.post(
  '/forgot-password',
  sensitiveFinancialRateLimiter,
  validateBody(forgotSchema),
  async (req, res, next) => {
    try {
      const { email } = req.body as z.infer<typeof forgotSchema>;
      const admin = await prisma.adminUser.findUnique({
        where: { email: email.toLowerCase() },
      });

      if (admin && admin.isActive) {
        const rawResetToken = generateOpaqueToken(32);
        await prisma.adminPasswordReset.create({
          data: {
            adminUserId: admin.id,
            tokenHash: hashToken(rawResetToken),
            expiresAt: new Date(Date.now() + 30 * 60_000),
          },
        });

        const resetUrl = `${env.FRONTEND_URL}/admin/forgot-password?token=${rawResetToken}`;
        await emailAdapter.send({
          to: admin.email,
          subject: 'MyloraStake Admin Password Reset',
          html: `<p>Use this link within 30 minutes to reset your MyloraStake admin password: <a href="${resetUrl}">${resetUrl}</a></p>`,
          text: `Reset your MyloraStake admin password within 30 minutes: ${resetUrl}`,
          eventType: 'ASSET_PAUSED',
        });

        await recordAdminAudit({
          adminUserId: admin.id,
          action: 'ADMIN_PASSWORD_RESET_REQUESTED',
          targetType: 'AdminUser',
          targetId: admin.id,
          ipAddress: req.ip,
        });
      }

      // Always return generic success to avoid email enumeration
      res.json({
        success: true,
        data: {
          message:
            'If an active administrator account exists for that email, reset instructions have been issued.',
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post(
  '/reset-password',
  sensitiveFinancialRateLimiter,
  validateBody(resetSchema),
  async (req, res, next) => {
    try {
      const { token, newPassword } = req.body as z.infer<typeof resetSchema>;
      const resetRecord = await prisma.adminPasswordReset.findUnique({
        where: { tokenHash: hashToken(token) },
        include: { admin: true },
      });

      if (
        !resetRecord ||
        resetRecord.usedAt ||
        resetRecord.expiresAt.getTime() <= Date.now() ||
        !resetRecord.admin.isActive
      ) {
        throw new AppError(400, 'RESET_TOKEN_INVALID', 'Password reset token is invalid or expired.');
      }

      const newHash = hashPassword(newPassword);
      await prisma.$transaction(async (tx) => {
        await tx.adminUser.update({
          where: { id: resetRecord.adminUserId },
          data: {
            passwordHash: newHash,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });
        await tx.adminPasswordReset.update({
          where: { id: resetRecord.id },
          data: { usedAt: new Date() },
        });
        await tx.adminSession.updateMany({
          where: { adminUserId: resetRecord.adminUserId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      });
      disconnectAdminSockets(resetRecord.adminUserId);

      await recordAdminAudit({
        adminUserId: resetRecord.adminUserId,
        action: 'ADMIN_PASSWORD_RESET_COMPLETED',
        targetType: 'AdminUser',
        targetId: resetRecord.adminUserId,
        ipAddress: req.ip,
      });

      res.json({ success: true, data: { reset: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post(
  '/change-password',
  requireAdminAuth,
  validateBody(changePasswordSchema),
  async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body as z.infer<typeof changePasswordSchema>;
      const admin = await prisma.adminUser.findUniqueOrThrow({
        where: { id: req.adminAuth!.adminId },
      });
      if (!admin.passwordHash || !verifyPassword(currentPassword, admin.passwordHash)) {
        throw new AppError(401, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect.');
      }

      await prisma.$transaction(async (tx) => {
        await tx.adminUser.update({
          where: { id: admin.id },
          data: { passwordHash: hashPassword(newPassword) },
        });
        await tx.adminSession.updateMany({
          where: {
            adminUserId: admin.id,
            revokedAt: null,
            ...(req.adminAuth?.sessionId ? { id: { not: req.adminAuth.sessionId } } : {}),
          },
          data: { revokedAt: new Date() },
        });
      });
      disconnectAdminSockets(admin.id, { exceptSessionId: req.adminAuth?.sessionId });

      await recordAdminAudit({
        adminUserId: admin.id,
        action: 'ADMIN_PASSWORD_CHANGED',
        targetType: 'AdminUser',
        targetId: admin.id,
        ipAddress: req.ip,
      });

      res.json({ success: true, data: { changed: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post(
  '/2fa/setup',
  requireAdminAuth,
  validateBody(z.object({ password: z.string().min(1).optional() })),
  async (req, res, next) => {
    try {
      const { password } = (req.body ?? {}) as { password?: string };
      const existing = await prisma.adminUser.findUniqueOrThrow({
        where: { id: req.adminAuth!.adminId },
      });
      if (existing.twoFaEnabled) {
        if (!password || !existing.passwordHash || !verifyPassword(password, existing.passwordHash)) {
          throw new AppError(401, 'INVALID_PASSWORD', 'Current password is required to rotate active 2FA.');
        }
      }

      const secret = generateTotpSecret();
      const admin = await prisma.adminUser.update({
        where: { id: existing.id },
        data: {
          twoFaSecretEnc: encryptSensitiveValue(secret),
        },
      });
      const otpauthUrl = `otpauth://totp/MyloraStake:${encodeURIComponent(admin.email)}?secret=${secret}&issuer=MyloraStake`;
      res.json({
        success: true,
        data: { secret, otpauthUrl },
      });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post(
  '/2fa/enable',
  requireAdminAuth,
  validateBody(z.object({ code: z.string().length(6) })),
  async (req, res, next) => {
    try {
      const { code } = req.body as { code: string };
      const admin = await prisma.adminUser.findUniqueOrThrow({
        where: { id: req.adminAuth!.adminId },
      });
      if (!admin.twoFaSecretEnc) {
        throw new AppError(400, '2FA_NOT_SETUP', 'Initialize 2FA setup first.');
      }
      const secret = decryptSensitiveValue(admin.twoFaSecretEnc);
      if (!consumeTotpCode(`admin:${admin.id}`, secret, code)) {
        throw new AppError(400, 'INVALID_2FA_CODE', 'Verification code is invalid.');
      }
      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { twoFaEnabled: true },
      });
      await recordAdminAudit({
        adminUserId: admin.id,
        action: 'ADMIN_2FA_ENABLED',
        targetType: 'AdminUser',
        targetId: admin.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { twoFaEnabled: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminAuthRouter.post(
  '/2fa/disable',
  requireAdminAuth,
  validateBody(z.object({ password: z.string().min(1) })),
  async (req, res, next) => {
    try {
      const { password } = req.body as { password: string };
      const admin = await prisma.adminUser.findUniqueOrThrow({
        where: { id: req.adminAuth!.adminId },
      });
      if (!admin.passwordHash || !verifyPassword(password, admin.passwordHash)) {
        throw new AppError(401, 'INVALID_PASSWORD', 'Password confirmation failed.');
      }
      const settings = await prisma.siteSettings.findUnique({ where: { id: 'default' } });
      if (settings?.requireAdmin2fa) {
        throw new AppError(
          403,
          'ADMIN_2FA_REQUIRED',
          'Cannot disable Two-Factor Authentication while global admin 2FA policy is enforced.'
        );
      }
      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { twoFaEnabled: false, twoFaSecretEnc: null },
      });
      await recordAdminAudit({
        adminUserId: admin.id,
        action: 'ADMIN_2FA_DISABLED',
        targetType: 'AdminUser',
        targetId: admin.id,
        ipAddress: req.ip,
      });
      res.json({ success: true, data: { twoFaEnabled: false } });
    } catch (err) {
      next(err);
    }
  }
);
