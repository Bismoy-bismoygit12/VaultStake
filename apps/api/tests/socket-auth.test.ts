import { describe, expect, it, vi, beforeEach } from 'vitest';
import { SignJWT } from 'jose';
import { AdminRoleType } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  adminUser: { findUnique: vi.fn() },
  ssoSession: { findUnique: vi.fn() },
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { env } from '../src/config/env';
import {
  authenticateSocket,
  disconnectAdminSockets,
  disconnectUserSockets,
  handleSocketConnection,
} from '../src/sockets';

describe('Socket.IO Authentication & Room Isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthenticated socket handshakes', async () => {
    const next = vi.fn();
    await authenticateSocket(
      {
        handshake: { headers: {}, auth: {} },
        data: {},
      } as never,
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
    expect((next.mock.calls[0]?.[0] as Error).message).toBe('UNAUTHORIZED_SOCKET');
  });

  it('authenticates user session cookie and joins private user:{userId} room only', async () => {
    mockPrisma.ssoSession.findUnique.mockResolvedValue({
      id: 'sess-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      user: { id: 'user-uuid-123' },
    });

    const socket = {
      handshake: { headers: { cookie: 'staking_session=raw_sess_tok' }, auth: {} },
      data: {} as Record<string, unknown>,
      join: vi.fn(),
      leave: vi.fn(),
      on: vi.fn(),
    };
    const next = vi.fn();

    await authenticateSocket(socket as never, next);
    expect(next).toHaveBeenCalledWith();
    expect(socket.data.principalType).toBe('user');
    expect(socket.data.userRefId).toBe('user-uuid-123');

    handleSocketConnection(socket as never);
    expect(socket.join).toHaveBeenCalledWith('user:user-uuid-123');
    expect(socket.join).not.toHaveBeenCalledWith(expect.stringContaining('admin:'));
  });

  it('authenticates admin JWT and joins admin:{role} room', async () => {
    const token = await new SignJWT({ role: AdminRoleType.OPS_FINANCE })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('adm-ops-1')
      .setAudience('staking-admin')
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));

    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-ops-1',
      role: AdminRoleType.OPS_FINANCE,
      isActive: true,
    });

    const socket = {
      handshake: { headers: {}, auth: { adminToken: token } },
      data: {} as Record<string, unknown>,
      join: vi.fn(),
      leave: vi.fn(),
      on: vi.fn(),
    };
    const next = vi.fn();

    await authenticateSocket(socket as never, next);
    expect(next).toHaveBeenCalledWith();

    handleSocketConnection(socket as never);
    expect(socket.join).toHaveBeenCalledWith('admin:OPS_FINANCE');
  });

  it('rejects suspended user accounts and evicts active user and admin sockets on revocation', async () => {
    mockPrisma.ssoSession.findUnique.mockResolvedValue({
      id: 'sess-suspended',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      lastActivityAt: new Date(),
      user: { id: 'user-sus-1', accountStatus: 'SUSPENDED' },
    });
    const susNext = vi.fn();
    await authenticateSocket(
      {
        handshake: { headers: { cookie: 'staking_session=sus_tok' }, auth: {} },
        data: {},
      } as never,
      susNext
    );
    expect((susNext.mock.calls[0]?.[0] as Error).message).toBe('UNAUTHORIZED_SOCKET');

    const disconnectUser1 = vi.fn();
    const emitUser1 = vi.fn();
    const disconnectUser2 = vi.fn();
    const disconnectAdmin1 = vi.fn();
    const emitAdmin1 = vi.fn();
    const disconnectAdmin2 = vi.fn();

    const fakeSockets = new Map<string, any>([
      ['s1', { data: { principalType: 'user', userRefId: 'u1', sessionId: 'sess-a' }, emit: emitUser1, disconnect: disconnectUser1 }],
      ['s2', { data: { principalType: 'user', userRefId: 'u1', sessionId: 'sess-b' }, emit: vi.fn(), disconnect: disconnectUser2 }],
      ['a1', { data: { principalType: 'admin', adminId: 'adm-1', sessionId: 'adm-s1' }, emit: emitAdmin1, disconnect: disconnectAdmin1 }],
      ['a2', { data: { principalType: 'admin', adminId: 'adm-1', sessionId: 'adm-s2' }, emit: vi.fn(), disconnect: disconnectAdmin2 }],
    ]);
    const fakeIo = { of: () => ({ sockets: fakeSockets }) } as never;

    expect(disconnectUserSockets('u1', 'sess-a', fakeIo)).toBe(1);
    expect(emitUser1).toHaveBeenCalledWith('session:revoked', { reason: 'SESSION_REVOKED' });
    expect(disconnectUser1).toHaveBeenCalledWith(true);
    expect(disconnectUser2).not.toHaveBeenCalled();

    expect(disconnectAdminSockets('adm-1', { exceptSessionId: 'adm-s2' }, fakeIo)).toBe(1);
    expect(emitAdmin1).toHaveBeenCalledWith('session:revoked', { reason: 'ADMIN_SESSION_REVOKED' });
    expect(disconnectAdmin1).toHaveBeenCalledWith(true);
    expect(disconnectAdmin2).not.toHaveBeenCalled();
  });
});
