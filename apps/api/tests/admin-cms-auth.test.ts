import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { AdminRoleType } from '@prisma/client';
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockPrisma = vi.hoisted(() => ({
  adminUser: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  adminSession: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  adminLoginAttempt: {
    create: vi.fn(),
  },
  adminPasswordReset: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  adminAuditLog: {
    create: vi.fn(),
  },
  siteSettings: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
  },
  mediaAsset: {
    create: vi.fn(),
    findMany: vi.fn(),
  },
  $transaction: vi.fn(),
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import { hashToken } from '../src/config/crypto';
import { env } from '../src/config/env';
import {
  computeTotpCode,
  generateTotpSecret,
  hashPassword,
  verifyPassword,
  verifyTotpCode,
} from '../src/config/password';

async function invokeApp(
  app: Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; headers: Record<string, unknown>; body: Record<string, any> }> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket;
    Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1', writable: true });
    const req = new IncomingMessage(socket);
    req.method = opts.method;
    req.url = opts.url;

    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
    req.headers = {
      host: 'localhost',
      ...(rawBody
        ? {
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(rawBody).toString(),
          }
        : {}),
      ...(opts.headers ?? {}),
    };

    const res = new ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...args: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return origWrite(chunk as never, ...(args as []));
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...args: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const ret = origEnd(chunk as never, ...(args as []));
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve({
          status: res.statusCode,
          headers: res.getHeaders() as Record<string, unknown>,
          body: text ? (JSON.parse(text) as Record<string, any>) : {},
        });
      } catch (e) {
        reject(e);
      }
      return ret;
    }) as typeof res.end;

    app(req as never, res as never, (err?: unknown) => {
      if (err) reject(err);
    });

    if (rawBody) {
      req.push(rawBody);
    }
    req.push(null);
  });
}

async function signAdminJwt(adminId: string, role: AdminRoleType) {
  return new SignJWT({
    sub: adminId,
    email: 'admin@mylorastake.com',
    role,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience('staking-admin')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));
}

describe('Admin Password, 2FA, Auth & RBAC Security Boundaries', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.adminAuditLog.create.mockResolvedValue({ id: 'audit-1' });
    mockPrisma.adminLoginAttempt.create.mockResolvedValue({ id: 'attempt-1' });
    mockPrisma.siteSettings.findUnique.mockResolvedValue({ sessionTtlMinutes: 120 });
  });

  it('hashes and verifies passwords using salted scrypt', () => {
    const hash = hashPassword('MyloraStrongPass#2026');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(verifyPassword('MyloraStrongPass#2026', hash)).toBe(true);
    expect(verifyPassword('WrongPass', hash)).toBe(false);
    expect(verifyPassword('anything', 'malformed-hash')).toBe(false);
  });

  it('generates valid Base32 TOTP secrets and verifies RFC 6238 codes', () => {
    const secret = generateTotpSecret();
    const step = Math.floor(Date.now() / 1000 / 30);
    const code = computeTotpCode(secret, step);
    expect(code).toMatch(/^\d{6}$/);
    expect(verifyTotpCode(secret, code)).toBe(true);
    expect(verifyTotpCode(secret, '000000')).toBe(false);
  });

  it('rejects invalid password, logs attempt, and triggers lockout on 5th failed login', async () => {
    const passwordHash = hashPassword('CorrectPass123!');
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'bismoybalaxyz@gmail.com',
      fullName: 'Primary Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      passwordHash,
      failedLoginAttempts: 4,
      lockedUntil: null,
      twoFaEnabled: false,
      twoFaSecretEnc: null,
      permissionsJson: [],
    });
    mockPrisma.adminUser.update.mockResolvedValue({});

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      body: {
        email: 'bismoybalaxyz@gmail.com',
        password: 'WrongPassword!',
      },
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('ADMIN_INVALID_CREDENTIALS');
    expect(mockPrisma.adminUser.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'adm-1' },
        data: expect.objectContaining({
          failedLoginAttempts: 5,
          lockedUntil: expect.any(Date),
        }),
      })
    );
    expect(mockPrisma.adminLoginAttempt.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          email: 'bismoybalaxyz@gmail.com',
          success: false,
          failureReason: 'LOCKOUT_TRIGGERED',
        }),
      })
    );
  });

  it('blocks locked admin accounts with 429 ADMIN_LOCKED even before checking password', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'bismoybalaxyz@gmail.com',
      isActive: true,
      passwordHash: hashPassword('CorrectPass123!'),
      failedLoginAttempts: 5,
      lockedUntil: new Date(Date.now() + 600_000),
    });

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      body: {
        email: 'bismoybalaxyz@gmail.com',
        password: 'CorrectPass123!',
      },
    });

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('ADMIN_LOCKED');
  });

  it('creates AdminSession and sets HttpOnly admin_session cookie on valid login', async () => {
    const passwordHash = hashPassword('ValidStrongPass!99');
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'bismoybalaxyz@gmail.com',
      fullName: 'MyloraStake Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      passwordHash,
      failedLoginAttempts: 0,
      lockedUntil: null,
      twoFaEnabled: false,
      twoFaSecretEnc: null,
      permissionsJson: [],
    });
    mockPrisma.adminSession.create.mockResolvedValue({ id: 'sess-123' });
    mockPrisma.adminUser.update.mockResolvedValue({});

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/auth/login',
      body: {
        email: 'bismoybalaxyz@gmail.com',
        password: 'ValidStrongPass!99',
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.admin.email).toBe('bismoybalaxyz@gmail.com');
    const setCookie = String(res.headers['set-cookie'] ?? '');
    expect(setCookie).toContain('admin_session=');
    expect(setCookie).toContain('HttpOnly');
  });

  it('resets password cleanly when valid unused reset token is submitted', async () => {
    const rawToken = 'valid_reset_token_32_characters_long_12345';
    mockPrisma.adminPasswordReset.findUnique.mockResolvedValue({
      id: 'rst-1',
      adminUserId: 'adm-1',
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 300_000),
      usedAt: null,
      admin: { id: 'adm-1', isActive: true },
    });

    const txMock = {
      adminUser: { update: vi.fn().mockResolvedValue({}) },
      adminPasswordReset: { update: vi.fn().mockResolvedValue({}) },
      adminSession: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    };
    mockPrisma.$transaction.mockImplementation(async (cb: (tx: typeof txMock) => unknown) => cb(txMock));

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/auth/reset-password',
      body: {
        token: rawToken,
        newPassword: 'BrandNewStrongPassword#2026',
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(txMock.adminUser.update).toHaveBeenCalled();
    expect(txMock.adminPasswordReset.update).toHaveBeenCalled();
    expect(txMock.adminSession.updateMany).toHaveBeenCalled();
  });

  it('blocks SUPPORT_CONTENT role from SUPER_ADMIN routes (site settings & admins list)', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-support',
      email: 'content@mylorastake.com',
      fullName: 'Support Content Admin',
      role: AdminRoleType.SUPPORT_CONTENT,
      isActive: true,
    });
    const token = await signAdminJwt('adm-support', AdminRoleType.SUPPORT_CONTENT);

    const settingsRes = await invokeApp(app, {
      method: 'PUT',
      url: '/api/v1/admin/cms/v2/settings',
      headers: { authorization: `Bearer ${token}` },
      body: { siteName: 'Hijacked Name' },
    });
    expect(settingsRes.status).toBe(403);
    expect(settingsRes.body.error.code).toBe('ADMIN_FORBIDDEN');

    const adminsRes = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/ops/admins',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(adminsRes.status).toBe(403);
    expect(adminsRes.body.error.code).toBe('ADMIN_FORBIDDEN');
  });

  it('rejects non-image MIME types and oversized (>2MB) uploads in Media Library', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super',
      email: 'bismoybalaxyz@gmail.com',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
    });
    const token = await signAdminJwt('adm-super', AdminRoleType.SUPER_ADMIN);

    const badMimeRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/media',
      headers: { authorization: `Bearer ${token}` },
      body: {
        fileName: 'payload.exe',
        mimeType: 'application/x-msdownload',
        base64Data: Buffer.from('MZ').toString('base64'),
      },
    });
    expect(badMimeRes.status).toBe(400);

    const oversizedBuffer = Buffer.alloc(2 * 1024 * 1024 + 32, 0xff);
    const bigRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/media',
      headers: { authorization: `Bearer ${token}` },
      body: {
        fileName: 'huge.png',
        mimeType: 'image/png',
        base64Data: oversizedBuffer.toString('base64'),
      },
    });
    expect(bigRes.status).toBe(400);
    expect(bigRes.body.error.code).toBe('INVALID_FILE_SIZE');
  });
});
