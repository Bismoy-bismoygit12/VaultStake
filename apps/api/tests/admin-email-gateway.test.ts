import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { AdminRoleType } from '@prisma/client';
import { SignJWT } from 'jose';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockSendMail = vi.hoisted(() => vi.fn());

const mockPrisma = vi.hoisted(() => ({
  adminUser: {
    findUnique: vi.fn(),
  },
  adminAuditLog: {
    create: vi.fn(),
  },
  emailGatewayConfig: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));
vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: mockSendMail,
    })),
  },
}));

import { decryptSensitiveValue, encryptSensitiveValue } from '../src/config/crypto';
import { env } from '../src/config/env';
import { createApp } from '../src/app';
import { resolveEmailGatewayConfig } from '../src/adapters/email';

async function invokeApp(
  app: Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; body: Record<string, any> }> {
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

    if (rawBody) req.push(rawBody);
    req.push(null);
  });
}

async function signAdminJwt(adminId: string, role: AdminRoleType) {
  return new SignJWT({ sub: adminId, email: 'admin@mylorastake.com', role })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience('staking-admin')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));
}

describe('Dynamic Admin Email Gateway', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.adminAuditLog.create.mockResolvedValue({ id: 'audit-1' });
    mockPrisma.emailGatewayConfig.updateMany.mockResolvedValue({ count: 1 });
    mockSendMail.mockResolvedValue({ messageId: 'smtp-msg-999' });
  });

  it('blocks non-SUPER_ADMIN roles from email gateway endpoints', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-ops',
      email: 'ops@mylorastake.com',
      fullName: 'Ops Admin',
      role: AdminRoleType.OPS_FINANCE,
      isActive: true,
    });
    const token = await signAdminJwt('adm-ops', AdminRoleType.OPS_FINANCE);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/ops/email-gateway',
      headers: { authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ADMIN_FORBIDDEN');
  });

  it('encrypts SMTP credentials at rest and never returns plaintext secrets', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super',
      email: 'bismoybalaxyz@gmail.com',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
    });
    const token = await signAdminJwt('adm-super', AdminRoleType.SUPER_ADMIN);

    mockPrisma.emailGatewayConfig.findUnique.mockResolvedValue(null);
    mockPrisma.emailGatewayConfig.upsert.mockImplementation(async (args: any) => ({
      ...args.create,
      lastTestedAt: null,
      lastTestStatus: null,
      lastTestError: null,
      updatedAt: new Date(),
    }));

    const res = await invokeApp(app, {
      method: 'PUT',
      url: '/api/v1/admin/ops/email-gateway',
      headers: { authorization: `Bearer ${token}` },
      body: {
        provider: 'smtp',
        enabled: true,
        fromName: 'MyloraStake',
        fromEmail: 'bismoybalaxyz@gmail.com',
        smtpHost: 'smtp.gmail.com',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: 'bismoybalaxyz@gmail.com',
        smtpPass: 'my-secret-app-password',
      },
    });

    expect(res.status).toBe(200);
    expect(res.body.data.provider).toBe('smtp');
    expect(res.body.data.hasSmtpPass).toBe(true);
    expect(res.body.data.smtpPass).toBeUndefined();
    expect(res.body.data.smtpPassEnc).toBeUndefined();

    const savedArgs = mockPrisma.emailGatewayConfig.upsert.mock.calls[0]?.[0];
    const storedEnc = savedArgs.create.smtpPassEnc as string;
    expect(storedEnc).not.toContain('my-secret-app-password');
    expect(decryptSensitiveValue(storedEnc)).toBe('my-secret-app-password');
  });

  it('resolves DB SMTP credentials and sends test email through nodemailer', async () => {
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super',
      email: 'bismoybalaxyz@gmail.com',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
    });
    const token = await signAdminJwt('adm-super', AdminRoleType.SUPER_ADMIN);

    const encPass = encryptSensitiveValue('app-pass-123');
    mockPrisma.emailGatewayConfig.findUnique.mockResolvedValue({
      id: 'default',
      provider: 'smtp',
      enabled: true,
      fromName: 'MyloraStake',
      fromEmail: 'bismoybalaxyz@gmail.com',
      replyTo: null,
      smtpHost: 'smtp.gmail.com',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: 'bismoybalaxyz@gmail.com',
      smtpPassEnc: encPass,
      apiUrl: null,
      apiKeyEnc: null,
    });

    const resolved = await resolveEmailGatewayConfig();
    expect(resolved.provider).toBe('smtp');
    expect(resolved.smtpPass).toBe('app-pass-123');

    const testRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/ops/email-gateway/test',
      headers: { authorization: `Bearer ${token}` },
      body: { to: 'receiver@example.com' },
    });

    expect(testRes.status).toBe(200);
    expect(testRes.body.data.delivered).toBe(true);
    expect(testRes.body.data.messageId).toBe('smtp-msg-999');
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'receiver@example.com',
        from: '"MyloraStake" <bismoybalaxyz@gmail.com>',
      })
    );
  });
});
