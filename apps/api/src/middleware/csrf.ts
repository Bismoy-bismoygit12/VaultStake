import type { NextFunction, Request, Response } from 'express';
import { hashToken, verifySignedCsrfToken } from '../config/crypto';
import { env } from '../config/env';
import { AppError } from './errorHandler';

export const CSRF_COOKIE_NAME = 'staking_csrf';
export const ADMIN_CSRF_COOKIE_NAME = 'admin_csrf';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function verifyCsrfIfCookieAuth(req: Request, _res: Response, next: NextFunction): void {
  if (SAFE_METHODS.has(req.method)) {
    next();
    return;
  }

  // Bearer token auth is not ambient cookie auth and is not susceptible to CSRF
  if (req.headers.authorization?.startsWith('Bearer ')) {
    next();
    return;
  }

  const isAdminRoute = req.path.startsWith('/admin');
  if (isAdminRoute) {
    const adminSession = req.cookies?.admin_session as string | undefined;
    if (!adminSession) {
      next();
      return;
    }

    const cookieToken = req.cookies[ADMIN_CSRF_COOKIE_NAME] as string | undefined;
    const headerToken = req.headers['x-csrf-token'] as string | undefined;
    if (
      !cookieToken ||
      !headerToken ||
      !verifySignedCsrfToken(cookieToken, headerToken, env.CSRF_SECRET, hashToken(adminSession))
    ) {
      next(new AppError(403, 'CSRF_INVALID', 'Invalid or missing admin CSRF token.'));
      return;
    }
    next();
    return;
  }

  // Enforce signed double-submit CSRF when authenticating via user session cookie
  const userSession = req.cookies?.staking_session as string | undefined;
  if (!userSession) {
    next();
    return;
  }

  const cookieToken = req.cookies[CSRF_COOKIE_NAME] as string | undefined;
  const headerToken = req.headers['x-csrf-token'] as string | undefined;

  if (
    !cookieToken ||
    !headerToken ||
    !verifySignedCsrfToken(cookieToken, headerToken, env.CSRF_SECRET, hashToken(userSession))
  ) {
    next(new AppError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token.'));
    return;
  }

  next();
}
