import crypto from 'node:crypto';
import { Router } from 'express';
import { SignJWT } from 'jose';
import { z } from 'zod';
import { exchangeAdapter } from '../../adapters/exchange';
import { generateOpaqueToken, hashToken, signCsrfToken, verifyHmacSignature } from '../../config/crypto';
import { env } from '../../config/env';
import { ChainEcosystem } from '@prisma/client';
import { prisma } from '../../config/prisma';
import {
  optionalUserAuth,
  requireUserAuth,
  SESSION_COOKIE_NAME,
} from '../../middleware/auth';
import { ADMIN_CSRF_COOKIE_NAME, CSRF_COOKIE_NAME } from '../../middleware/csrf';
import { AppError } from '../../middleware/errorHandler';
import { sensitiveFinancialRateLimiter } from '../../middleware/rateLimit';
import { validateBody } from '../../middleware/validate';
import { disconnectUserSockets } from '../../sockets';
import {
  issueWalletNonce,
  loginWithVerifiedWallet,
} from './wallet-auth.service';

export const authRouter = Router();

const ssoCallbackSchema = z.object({
  token: z.string().min(1),
  state: z.string().optional(),
});

authRouter.get('/sso/login', (_req, res) => {
  const state = generateOpaqueToken(16);
  const stateSig = crypto
    .createHmac('sha256', env.CSRF_SECRET)
    .update(`sso_state:${state}`)
    .digest('hex');
  const redirectUrl = exchangeAdapter.getSsoRedirectUrl(state);

  res.cookie('sso_state', `${state}.${stateSig}`, {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'lax',
    maxAge: 10 * 60 * 1000,
    path: '/',
  });

  res.json({
    success: true,
    data: {
      redirectUrl,
      state,
      mode: exchangeAdapter.mode,
    },
  });
});

authRouter.post(
  '/sso/callback',
  sensitiveFinancialRateLimiter,
  validateBody(ssoCallbackSchema),
  async (req, res, next) => {
    try {
      const { token, state } = req.body as z.infer<typeof ssoCallbackSchema>;
      const stateCookie = req.cookies?.sso_state as string | undefined;
      if (env.ADAPTER_MODE !== 'sandbox' || stateCookie || state) {
        if (!stateCookie || !state) {
          throw new AppError(401, 'SSO_STATE_INVALID', 'Missing OAuth/SSO state parameter.');
        }
        const [cookieState, cookieSig] = stateCookie.split('.');
        if (
          !cookieState ||
          !cookieSig ||
          cookieState !== state ||
          !verifyHmacSignature(`sso_state:${cookieState}`, cookieSig, env.CSRF_SECRET)
        ) {
          throw new AppError(401, 'SSO_STATE_INVALID', 'Invalid or mismatched OAuth/SSO state.');
        }
      }
      res.clearCookie('sso_state', { path: '/' });

      const claims = await exchangeAdapter.verifySsoToken(token);

      if (claims.exp * 1000 <= Date.now()) {
        throw new AppError(401, 'SSO_TOKEN_EXPIRED', 'Exchange SSO token has expired.');
      }

      const jtiHash = hashToken(claims.jti);
      const replay = await prisma.ssoSession.findUnique({ where: { jtiHash } });
      if (replay) {
        throw new AppError(401, 'SSO_TOKEN_REPLAYED', 'Exchange SSO token has already been used.');
      }

      const userRef = await prisma.exchangeUserReference.upsert({
        where: { exchangeUserId: claims.exchangeUserId },
        update: {
          email: claims.email,
          fullName: claims.fullName,
          countryCode: claims.countryCode,
          kycStatus: claims.kycStatus,
          accountStatus: claims.accountStatus,
          lastSyncedAt: new Date(),
        },
        create: {
          exchangeUserId: claims.exchangeUserId,
          email: claims.email,
          fullName: claims.fullName,
          countryCode: claims.countryCode,
          kycStatus: claims.kycStatus,
          accountStatus: claims.accountStatus,
        },
      });

      const restrictedCountry = await prisma.restrictedCountry.findFirst({
        where: { countryCode: userRef.countryCode, isActive: true },
      });

      const isEligibleToStake =
        userRef.kycStatus === 'VERIFIED' &&
        userRef.accountStatus === 'ACTIVE' &&
        !userRef.isStakingRestricted &&
        !restrictedCountry;

      let ineligibilityReason: string | null = null;
      if (userRef.kycStatus !== 'VERIFIED') ineligibilityReason = 'KYC_NOT_VERIFIED';
      else if (restrictedCountry) ineligibilityReason = 'COUNTRY_RESTRICTED';
      else if (userRef.accountStatus !== 'ACTIVE') ineligibilityReason = 'ACCOUNT_RESTRICTED';
      else if (userRef.isStakingRestricted) ineligibilityReason = 'STAKING_RESTRICTED';

      await prisma.userEligibilitySnapshot.create({
        data: {
          userRefId: userRef.id,
          kycStatus: userRef.kycStatus,
          countryCode: userRef.countryCode,
          accountStatus: userRef.accountStatus,
          isCountryRestricted: Boolean(restrictedCountry),
          isEligibleToStake,
          ineligibilityReason,
        },
      });

      const rawSessionToken = generateOpaqueToken(32);
      const csrfToken = signCsrfToken(env.CSRF_SECRET, hashToken(rawSessionToken));
      const expiresAt = new Date(Date.now() + env.SESSION_TTL_MINUTES * 60 * 1000);

      await prisma.ssoSession.create({
        data: {
          userRefId: userRef.id,
          jtiHash,
          tokenHash: hashToken(rawSessionToken),
          ipAddress: req.ip,
          userAgent: req.get('user-agent') ?? null,
          expiresAt,
        },
      });

      res.cookie(SESSION_COOKIE_NAME, rawSessionToken, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: expiresAt,
        path: '/',
      });

      res.cookie(CSRF_COOKIE_NAME, csrfToken, {
        httpOnly: false,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: expiresAt,
        path: '/',
      });

      res.json({
        success: true,
        data: {
          user: {
            id: userRef.id,
            exchangeUserId: userRef.exchangeUserId,
            email: userRef.email,
            fullName: userRef.fullName,
            countryCode: userRef.countryCode,
            kycStatus: userRef.kycStatus,
            accountStatus: userRef.accountStatus,
          },
          csrfToken,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

authRouter.get('/status', optionalUserAuth, (req, res) => {
  res.json({
    success: true,
    data: {
      authenticated: Boolean(req.userAuth),
    },
  });
});

authRouter.get('/session', requireUserAuth, async (req, res) => {
  res.json({
    success: true,
    data: {
      authenticated: true,
      user: req.userAuth,
    },
  });
});

authRouter.post('/logout', requireUserAuth, async (req, res, next) => {
  try {
    await prisma.ssoSession.update({
      where: { id: req.userAuth!.sessionId },
      data: { revokedAt: new Date() },
    });
    disconnectUserSockets(req.userAuth!.userRefId, req.userAuth!.sessionId);

    res.clearCookie(SESSION_COOKIE_NAME, { path: '/' });
    res.clearCookie(CSRF_COOKIE_NAME, { path: '/' });

    res.json({
      success: true,
      data: {
        loggedOut: true,
        exchangeLogoutUrl: env.SSO_LOGOUT_URL,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ----------------------------------------------------------------------------
// REAL NON-CUSTODIAL CRYPTO WALLET AUTHENTICATION (SIWE, SOLANA & COSMOS ADR-036)
// ----------------------------------------------------------------------------
const walletNonceSchema = z.object({
  address: z.string().trim().min(20).max(128),
  chainType: z.enum(['EVM', 'SOLANA', 'COSMOS']),
  chainId: z.number().int().positive().optional(),
});

const walletVerifySchema = z.object({
  address: z.string().trim().min(20).max(128),
  chainType: z.enum(['EVM', 'SOLANA', 'COSMOS']),
  message: z.string().min(10).max(4096),
  signature: z.string().min(32).max(2048),
  publicKey: z.string().trim().min(20).max(256).optional(),
  walletProvider: z.string().trim().min(2).max(64).default('injected'),
});

authRouter.post(
  '/wallet/nonce',
  sensitiveFinancialRateLimiter,
  validateBody(walletNonceSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof walletNonceSchema>;
      const data = await issueWalletNonce({
        address: body.address,
        chainType: ChainEcosystem[body.chainType],
        chainId: body.chainId,
        ipAddress: req.ip,
        originHeader: req.get('origin') ?? undefined,
      });
      res.json({ success: true, data });
    } catch (err) {
      next(err);
    }
  }
);

authRouter.post(
  '/wallet/verify',
  sensitiveFinancialRateLimiter,
  validateBody(walletVerifySchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof walletVerifySchema>;
      const result = await loginWithVerifiedWallet({
        address: body.address,
        chainType: ChainEcosystem[body.chainType],
        message: body.message,
        signature: body.signature,
        publicKey: body.publicKey,
        walletProvider: body.walletProvider,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? undefined,
        originHeader: req.get('origin') ?? undefined,
      });

      res.cookie(SESSION_COOKIE_NAME, result.rawSessionToken, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: result.expiresAt,
        path: '/',
      });

      res.cookie(CSRF_COOKIE_NAME, result.csrfToken, {
        httpOnly: false,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        expires: result.expiresAt,
        path: '/',
      });

      res.json({
        success: true,
        data: {
          authenticated: true,
          userRefId: result.userRefId,
          address: result.address,
          chainType: result.chainType,
          csrfToken: result.csrfToken,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

// Sandbox-only helper endpoint to inspect available test personas or mint an admin dev token
if (env.ADAPTER_MODE === 'sandbox' && env.NODE_ENV !== 'production') {
  authRouter.get('/sandbox/personas', (_req, res) => {
    res.json({
      success: true,
      data: {
        mode: 'sandbox',
        note: 'Development-only sandbox personas. Never exposed in production.',
        personas: [
          {
            token: 'sandbox:usr_verified_001',
            label: 'Verified Active User (BD)',
            kycStatus: 'VERIFIED',
          },
          {
            token: 'sandbox:usr_pending_kyc_002',
            label: 'Pending KYC User (Cannot Stake)',
            kycStatus: 'PENDING',
          },
          {
            token: 'sandbox:usr_restricted_country_003',
            label: 'Restricted Country User (KP)',
            kycStatus: 'VERIFIED',
          },
          {
            token: 'sandbox:usr_suspended_004',
            label: 'Suspended Exchange Account',
            kycStatus: 'VERIFIED',
          },
        ],
      },
    });
  });

  const sandboxAdminLoginSchema = z.object({
    email: z.string().trim().email().default('superadmin@vaultstake.local'),
  });

  authRouter.post(
    '/sandbox/admin-login',
    sensitiveFinancialRateLimiter,
    validateBody(sandboxAdminLoginSchema),
    async (req, res, next) => {
    try {
      const { email } = req.body as z.infer<typeof sandboxAdminLoginSchema>;
      const admin = await prisma.adminUser.findUnique({ where: { email } });
      if (!admin || !admin.isActive) {
        throw new AppError(401, 'ADMIN_NOT_FOUND', 'Sandbox admin user not found.');
      }

      const token = await new SignJWT({ role: admin.role, email: admin.email })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(admin.id)
        .setAudience('staking-admin')
        .setIssuedAt()
        .setExpirationTime('8h')
        .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));

      await prisma.adminUser.update({
        where: { id: admin.id },
        data: { lastLoginAt: new Date() },
      });

      await prisma.adminAuditLog.create({
        data: {
          adminUserId: admin.id,
          action: 'ADMIN_LOGIN_SANDBOX',
          targetType: 'AdminUser',
          targetId: admin.id,
          ipAddress: req.ip ?? null,
          sessionId: crypto.randomUUID(),
        },
      });

      res.cookie('admin_session', token, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        maxAge: 8 * 3600 * 1000,
        path: '/',
      });

      const adminCsrf = signCsrfToken(env.CSRF_SECRET, hashToken(token));
      res.cookie(ADMIN_CSRF_COOKIE_NAME, adminCsrf, {
        httpOnly: false,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        maxAge: 8 * 3600 * 1000,
        path: '/',
      });

      res.json({
        success: true,
        data: {
          token,
          admin: {
            id: admin.id,
            email: admin.email,
            fullName: admin.fullName,
            role: admin.role,
          },
        },
      });
    } catch (err) {
      next(err);
    }
  });
}
