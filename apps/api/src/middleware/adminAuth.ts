import type { NextFunction, Request, Response } from 'express';
import { AdminRoleType } from '@prisma/client';
import { jwtVerify } from 'jose';
import { hashToken } from '../config/crypto';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { AppError } from './errorHandler';

export interface AuthenticatedAdminContext {
  adminId: string;
  email: string;
  fullName: string;
  role: AdminRoleType;
  permissions: string[];
  sessionId?: string;
}

declare global {
  namespace Express {
    interface Request {
      adminAuth?: AuthenticatedAdminContext;
    }
  }
}

export const ADMIN_SESSION_COOKIE = 'admin_session';

export async function requireAdminAuth(
  req: Request,
  _res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.[ADMIN_SESSION_COOKIE] as string | undefined;
    const bearerToken = authHeader?.startsWith('Bearer ')
      ? authHeader.slice('Bearer '.length).trim()
      : undefined;

    // 1. Stateful opaque session cookie check (primary admin web session)
    if (cookieToken && !cookieToken.includes('.')) {
      const session = await prisma.adminSession.findUnique({
        where: { tokenHash: hashToken(cookieToken) },
        include: { admin: true },
      });

      if (
        session &&
        !session.revokedAt &&
        session.expiresAt.getTime() > Date.now() &&
        session.admin.isActive
      ) {
        await prisma.adminSession.update({
          where: { id: session.id },
          data: { lastActivityAt: new Date() },
        });
        const perms = Array.isArray(session.admin.permissionsJson)
          ? (session.admin.permissionsJson as string[])
          : [];
        req.adminAuth = {
          adminId: session.admin.id,
          email: session.admin.email,
          fullName: session.admin.fullName,
          role: session.admin.role,
          permissions: perms,
          sessionId: session.id,
        };
        next();
        return;
      }
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Invalid or expired administrator session.');
    }

    // 2. JWT Bearer / JWT cookie check (API / integration clients)
    const rawJwt = bearerToken ?? cookieToken;
    if (!rawJwt) {
      throw new AppError(401, 'ADMIN_UNAUTHORIZED', 'Administrator authentication required.');
    }

    const { payload } = await jwtVerify(
      rawJwt,
      new TextEncoder().encode(env.ADMIN_JWT_SECRET),
      { audience: 'staking-admin', algorithms: ['HS256'] }
    );

    const adminId = payload.sub ? String(payload.sub) : '';
    if (!adminId) {
      throw new AppError(401, 'ADMIN_INVALID_TOKEN', 'Invalid administrator token.');
    }

    const admin = await prisma.adminUser.findUnique({ where: { id: adminId } });
    if (!admin || !admin.isActive) {
      throw new AppError(403, 'ADMIN_DISABLED', 'Administrator account is inactive or missing.');
    }

    const perms = Array.isArray(admin.permissionsJson)
      ? (admin.permissionsJson as string[])
      : [];

    req.adminAuth = {
      adminId: admin.id,
      email: admin.email,
      fullName: admin.fullName,
      role: admin.role,
      permissions: perms,
    };
    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }
    next(new AppError(401, 'ADMIN_UNAUTHORIZED', 'Invalid or expired administrator session.'));
  }
}

export function requireAdminRole(...allowedRoles: AdminRoleType[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const admin = req.adminAuth;
    if (!admin) {
      next(new AppError(401, 'ADMIN_UNAUTHORIZED', 'Administrator authentication required.'));
      return;
    }
    if (!allowedRoles.includes(admin.role)) {
      next(
        new AppError(
          403,
          'ADMIN_FORBIDDEN',
          `Role ${admin.role} does not have permission for this action.`
        )
      );
      return;
    }
    next();
  };
}
