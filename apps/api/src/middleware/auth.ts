import type { NextFunction, Request, Response } from 'express';
import { ExchangeAccountStatus, KycStatus } from '@prisma/client';
import { hashToken } from '../config/crypto';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from './errorHandler';

export interface AuthenticatedUserContext {
  sessionId: string;
  userRefId: string;
  exchangeUserId: string;
  email: string;
  fullName: string;
  countryCode: string;
  kycStatus: KycStatus;
  accountStatus: ExchangeAccountStatus;
  isStakingRestricted: boolean;
  restrictionReason: string | null;
}

declare global {
  namespace Express {
    interface Request {
      userAuth?: AuthenticatedUserContext;
    }
  }
}

export const SESSION_COOKIE_NAME = 'staking_session';

async function resolveSession(req: Request): Promise<AuthenticatedUserContext | null> {
  const rawToken = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  if (!rawToken) return null;

  const tokenHash = hashToken(rawToken);
  const session = await prisma.ssoSession.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!session || session.revokedAt) return null;

  const now = Date.now();
  if (session.expiresAt.getTime() <= now) {
    return null;
  }

  const inactivityMs = env.SESSION_INACTIVITY_MINUTES * 60 * 1000;
  if (now - session.lastActivityAt.getTime() > inactivityMs) {
    await prisma.ssoSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    return null;
  }

  await prisma.ssoSession.update({
    where: { id: session.id },
    data: { lastActivityAt: new Date() },
  });

  return {
    sessionId: session.id,
    userRefId: session.user.id,
    exchangeUserId: session.user.exchangeUserId,
    email: session.user.email,
    fullName: session.user.fullName,
    countryCode: session.user.countryCode,
    kycStatus: session.user.kycStatus,
    accountStatus: session.user.accountStatus,
    isStakingRestricted: session.user.isStakingRestricted,
    restrictionReason: session.user.restrictionReason,
  };
}

export async function optionalUserAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const resolved = await resolveSession(req);
    if (resolved) req.userAuth = resolved;
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireUserAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const resolved = await resolveSession(req);
    if (!resolved) {
      throw new AppError(401, 'UNAUTHORIZED', 'Active exchange SSO session required.');
    }
    req.userAuth = resolved;
    next();
  } catch (err) {
    next(err);
  }
}

export async function requireEligibleStaker(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = req.userAuth;
    if (!user) {
      throw new AppError(401, 'UNAUTHORIZED', 'Authentication required.');
    }

    if (user.kycStatus !== KycStatus.VERIFIED) {
      throw new AppError(403, 'KYC_NOT_VERIFIED', 'KYC verification on the exchange is required before staking.', {
        fundsMoved: false,
        operationPending: false,
        nextStep: 'Complete KYC verification on your exchange account.',
      });
    }

    const restrictedCountry = await prisma.restrictedCountry.findFirst({
      where: { countryCode: user.countryCode, isActive: true },
    });
    if (restrictedCountry) {
      throw new AppError(
        403,
        'COUNTRY_RESTRICTED',
        `Staking is not available in your jurisdiction (${restrictedCountry.countryName}): ${restrictedCountry.reason}`,
        { fundsMoved: false, operationPending: false }
      );
    }

    if (user.accountStatus !== ExchangeAccountStatus.ACTIVE) {
      throw new AppError(
        403,
        'ACCOUNT_RESTRICTED',
        'Your exchange account is currently restricted or suspended. Existing positions remain visible.',
        { fundsMoved: false, operationPending: false }
      );
    }

    if (user.isStakingRestricted) {
      throw new AppError(
        403,
        'STAKING_RESTRICTED',
        user.restrictionReason ?? 'New staking operations are paused on your account.',
        { fundsMoved: false, operationPending: false }
      );
    }

    const latestTerms = await prisma.termsAcceptance.findFirst({
      where: { userRefId: user.userRefId },
      orderBy: { acceptedAt: 'desc' },
    });
    if (!latestTerms) {
      throw new AppError(
        403,
        'TERMS_NOT_ACCEPTED',
        'You must accept Staking Terms and Risk Disclosure before your first stake.',
        { fundsMoved: false, operationPending: false }
      );
    }

    next();
  } catch (err) {
    next(err);
  }
}
