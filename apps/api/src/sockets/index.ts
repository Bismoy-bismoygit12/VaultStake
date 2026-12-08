import type { Server as HttpServer } from 'node:http';
import { AdminRoleType } from '@prisma/client';
import { jwtVerify } from 'jose';
import { Server, type Socket } from 'socket.io';
import { SOCKET_EVENTS, SOCKET_NAMESPACES, SOCKET_ROOMS } from '@staking/shared';
import { hashToken } from '../config/crypto';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { prisma } from '../config/prisma';

let ioInstance: Server | null = null;

function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k) result[k] = decodeURIComponent(v.join('='));
  }
  return result;
}

export async function authenticateSocket(
  socket: Socket,
  next: (err?: Error) => void
): Promise<void> {
  try {
    const cookies = parseCookieHeader(socket.handshake.headers.cookie);
    const adminToken =
      (socket.handshake.auth?.adminToken as string | undefined) || cookies.admin_session;
    const userSessionToken = cookies.staking_session;

    if (adminToken) {
      if (!adminToken.includes('.')) {
        const adminSess = await prisma.adminSession.findUnique({
          where: { tokenHash: hashToken(adminToken) },
          include: { admin: true },
        });
        if (
          adminSess &&
          !adminSess.revokedAt &&
          adminSess.expiresAt.getTime() > Date.now() &&
          adminSess.admin.isActive
        ) {
          socket.data.principalType = 'admin';
          socket.data.adminId = adminSess.admin.id;
          socket.data.adminRole = adminSess.admin.role;
          socket.data.sessionId = adminSess.id;
          next();
          return;
        }
      } else {
        const { payload } = await jwtVerify(
          adminToken,
          new TextEncoder().encode(env.ADMIN_JWT_SECRET),
          { audience: 'staking-admin', algorithms: ['HS256'] }
        );
        const adminId = String(payload.sub ?? '');
        const admin = await prisma.adminUser.findUnique({ where: { id: adminId } });
        if (admin && admin.isActive) {
          socket.data.principalType = 'admin';
          socket.data.adminId = admin.id;
          socket.data.adminRole = admin.role;
          next();
          return;
        }
      }
    }

    if (userSessionToken) {
      const session = await prisma.ssoSession.findUnique({
        where: { tokenHash: hashToken(userSessionToken) },
        include: { user: true },
      });
      const inactivityLimitMs = env.SESSION_INACTIVITY_MINUTES * 60 * 1000;
      const isInactive = session?.lastActivityAt
        ? Date.now() - session.lastActivityAt.getTime() > inactivityLimitMs
        : false;
      const isSuspended = session?.user?.accountStatus === 'SUSPENDED';
      if (
        session &&
        !session.revokedAt &&
        session.expiresAt.getTime() > Date.now() &&
        !isInactive &&
        !isSuspended
      ) {
        socket.data.principalType = 'user';
        socket.data.userRefId = session.user.id;
        socket.data.sessionId = session.id;
        next();
        return;
      }
    }

    next(new Error('UNAUTHORIZED_SOCKET'));
  } catch {
    next(new Error('UNAUTHORIZED_SOCKET'));
  }
}

export function handleSocketConnection(socket: Socket): void {
  if (socket.data.principalType === 'user' && socket.data.userRefId) {
    const room = SOCKET_ROOMS.user(socket.data.userRefId as string);
    void socket.join(room);
  } else if (socket.data.principalType === 'admin' && socket.data.adminRole) {
    const role = socket.data.adminRole as AdminRoleType;
    void socket.join(SOCKET_ROOMS.adminRole(role));
  }

  // Read-only subscription for asset availability/maintenance updates
  socket.on('subscribe:asset', (assetId: unknown) => {
    if (typeof assetId === 'string' && /^[0-9a-f-]{36}$/i.test(assetId)) {
      void socket.join(SOCKET_ROOMS.asset(assetId));
    }
  });

  socket.on('unsubscribe:asset', (assetId: unknown) => {
    if (typeof assetId === 'string') {
      void socket.leave(SOCKET_ROOMS.asset(assetId));
    }
  });

  socket.on('error', (err) => {
    logger.warn({ err, socketId: socket.id }, 'Socket client error');
  });
}

export function initSocketServer(httpServer: HttpServer): Server {
  const io = new Server(httpServer, {
    path: env.SOCKET_PATH,
    cors: {
      origin: env.SOCKET_CORS_ORIGIN.split(',').map((o) => o.trim()),
      credentials: true,
    },
  });

  io.use((socket, next) => void authenticateSocket(socket, next));
  io.on('connection', handleSocketConnection);

  // Public read-only namespace for multi-exchange live market streaming
  const marketsNs = io.of(SOCKET_NAMESPACES.MARKETS);
  marketsNs.on('connection', (socket) => {
    void socket.join(SOCKET_ROOMS.marketAll);

    socket.on('subscribe:market', (symbol: unknown) => {
      if (typeof symbol === 'string' && /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(symbol.trim().toUpperCase())) {
        void socket.join(SOCKET_ROOMS.marketPair(symbol.trim().toUpperCase()));
      }
    });

    socket.on('unsubscribe:market', (symbol: unknown) => {
      if (typeof symbol === 'string') {
        void socket.leave(SOCKET_ROOMS.marketPair(symbol.trim().toUpperCase()));
      }
    });

    socket.on('error', (err) => {
      logger.warn({ err, socketId: socket.id }, 'Markets socket error');
    });
  });

  ioInstance = io;
  return io;
}

export function emitMarketTickerUpdate(normalizedSymbol: string, payload: unknown): void {
  if (!ioInstance) return;
  const ns = ioInstance.of(SOCKET_NAMESPACES.MARKETS);
  ns.to(SOCKET_ROOMS.marketAll).emit(SOCKET_EVENTS.MARKET_TICKER_UPDATED, payload);
  ns.to(SOCKET_ROOMS.marketPair(normalizedSymbol)).emit(SOCKET_EVENTS.MARKET_TICKER_UPDATED, payload);
}

export function emitMarketFeedStatus(payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.of(SOCKET_NAMESPACES.MARKETS).emit(SOCKET_EVENTS.MARKET_FEED_STATUS_UPDATED, payload);
}

export function emitToUser(userRefId: string, event: string, payload: unknown): void {
  ioInstance?.to(SOCKET_ROOMS.user(userRefId)).emit(event, payload);
}

export function emitToAdminRoles(
  roles: AdminRoleType[],
  event: string,
  payload: unknown
): void {
  if (!ioInstance) return;
  for (const role of roles) {
    ioInstance.to(SOCKET_ROOMS.adminRole(role)).emit(event, payload);
  }
}

export function emitToAssetSubscribers(assetId: string, event: string, payload: unknown): void {
  ioInstance?.to(SOCKET_ROOMS.asset(assetId)).emit(event, payload);
}

/**
 * Evicts active user sockets immediately on logout, session revocation, or account suspension.
 */
export function disconnectUserSockets(
  userRefId: string,
  sessionId?: string,
  targetIo: Server | null = ioInstance
): number {
  if (!targetIo) return 0;
  let count = 0;
  for (const sock of targetIo.of('/').sockets.values()) {
    if (
      sock.data?.principalType === 'user' &&
      sock.data?.userRefId === userRefId &&
      (!sessionId || sock.data?.sessionId === sessionId)
    ) {
      sock.emit('session:revoked', { reason: sessionId ? 'SESSION_REVOKED' : 'ACCOUNT_REVOKED' });
      sock.disconnect(true);
      count += 1;
    }
  }
  return count;
}

/**
 * Evicts active admin sockets on logout, explicit session revocation, password reset/change, or deactivation.
 */
export function disconnectAdminSockets(
  adminId: string,
  opts?: { sessionId?: string; exceptSessionId?: string },
  targetIo: Server | null = ioInstance
): number {
  if (!targetIo) return 0;
  let count = 0;
  for (const sock of targetIo.of('/').sockets.values()) {
    if (sock.data?.principalType !== 'admin' || sock.data?.adminId !== adminId) continue;
    if (opts?.sessionId && sock.data?.sessionId !== opts.sessionId) continue;
    if (opts?.exceptSessionId && sock.data?.sessionId === opts.exceptSessionId) continue;
    sock.emit('session:revoked', { reason: 'ADMIN_SESSION_REVOKED' });
    sock.disconnect(true);
    count += 1;
  }
  return count;
}
