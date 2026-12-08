import crypto from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { SignJWT } from 'jose';
import { AdminRoleType, ApprovalStatus, ExchangeAccountStatus, KycStatus } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  ssoSession: {
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  exchangeUserReference: {
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
  stakingRequest: {
    findFirst: vi.fn(),
  },
  restrictedCountry: {
    findFirst: vi.fn(),
  },
  userEligibilitySnapshot: {
    create: vi.fn(),
  },
  termsAcceptance: {
    findFirst: vi.fn(),
  },
  adminUser: {
    findUnique: vi.fn(),
  },
  approvalRequest: {
    findUnique: vi.fn(),
  },
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import { hashToken, signCsrfToken } from '../src/config/crypto';
import { env } from '../src/config/env';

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

    app(req, res);

    if (rawBody) {
      req.push(rawBody);
    }
    req.push(null);
  });
}

async function mintAdminToken(adminId: string, role: AdminRoleType): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(adminId)
    .setAudience('staking-admin')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));
}

describe('HTTP API & Security Boundary Tests', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('GET /health returns ok status', async () => {
    const res = await invokeApp(app, { method: 'GET', url: '/health' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
  });

  it('GET /api/v1/auth/status returns 200 authenticated=false for guests', async () => {
    const res = await invokeApp(app, { method: 'GET', url: '/api/v1/auth/status' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.authenticated).toBe(false);
  });

  it('rejects replayed SSO token JTI', async () => {
    mockPrisma.ssoSession.findUnique.mockResolvedValue({ id: 'existing-session' });
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/sso/callback',
      body: { token: 'sandbox:usr_verified_001' },
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SSO_TOKEN_REPLAYED');
  });

  it('rejects cookie-authenticated POST without CSRF token', async () => {
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/staking/stake',
      headers: {
        cookie: 'staking_session=raw_token_value; staking_csrf=csrf_123',
      },
      body: {},
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('blocks unverified KYC user from staking', async () => {
    mockPrisma.ssoSession.findUnique.mockResolvedValue({
      id: 'sess-pending',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 3600_000),
      lastActivityAt: new Date(),
      user: {
        id: 'u-pending',
        exchangeUserId: 'usr_pending_kyc_002',
        email: 'sam@example.com',
        fullName: 'Sam',
        countryCode: 'BD',
        kycStatus: KycStatus.PENDING,
        accountStatus: ExchangeAccountStatus.ACTIVE,
        isStakingRestricted: false,
        restrictionReason: null,
      },
    });
    mockPrisma.ssoSession.update.mockResolvedValue({});

    const csrfToken = signCsrfToken(env.CSRF_SECRET, hashToken('raw_token_value'));
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/staking/stake',
      headers: {
        cookie: `staking_session=raw_token_value; staking_csrf=${encodeURIComponent(csrfToken)}`,
        'x-csrf-token': csrfToken,
      },
      body: {
        assetId: '00000000-0000-4000-8000-000000000001',
        amount: '1.0',
        twoFaCode: '123456',
        acceptedRiskDisclosure: true,
      },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('KYC_NOT_VERIFIED');
  });

  it('blocks restricted country user from staking', async () => {
    mockPrisma.ssoSession.findUnique.mockResolvedValue({
      id: 'sess-kp',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 3600_000),
      lastActivityAt: new Date(),
      user: {
        id: 'u-kp',
        exchangeUserId: 'usr_restricted_country_003',
        email: 'kp@example.com',
        fullName: 'Jordan',
        countryCode: 'KP',
        kycStatus: KycStatus.VERIFIED,
        accountStatus: ExchangeAccountStatus.ACTIVE,
        isStakingRestricted: false,
        restrictionReason: null,
      },
    });
    mockPrisma.ssoSession.update.mockResolvedValue({});
    mockPrisma.restrictedCountry.findFirst.mockResolvedValue({
      countryCode: 'KP',
      countryName: 'DPRK',
      reason: 'Sanctions',
      isActive: true,
    });

    const csrfToken = signCsrfToken(env.CSRF_SECRET, hashToken('raw_token_value'));
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/staking/stake',
      headers: {
        cookie: `staking_session=raw_token_value; staking_csrf=${encodeURIComponent(csrfToken)}`,
        'x-csrf-token': csrfToken,
      },
      body: {
        assetId: '00000000-0000-4000-8000-000000000001',
        amount: '1.0',
        twoFaCode: '123456',
        acceptedRiskDisclosure: true,
      },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('COUNTRY_RESTRICTED');
  });

  it('blocks SUPPORT_CONTENT role from modifying staking assets', async () => {
    const token = await mintAdminToken('adm-support', AdminRoleType.SUPPORT_CONTENT);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-support',
      email: 'support@vaultstake.local',
      fullName: 'Nadia',
      role: AdminRoleType.SUPPORT_CONTENT,
      isActive: true,
    });

    const res = await invokeApp(app, {
      method: 'PATCH',
      url: '/api/v1/admin/assets/00000000-0000-4000-8000-000000000001',
      headers: {
        authorization: `Bearer ${token}`,
      },
      body: { isPaused: true },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ADMIN_FORBIDDEN');
  });

  it('blocks self-approval of APY override requests', async () => {
    const token = await mintAdminToken('adm-super-1', AdminRoleType.SUPER_ADMIN);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super-1',
      email: 'super@vaultstake.local',
      fullName: 'Super',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
    });
    mockPrisma.approvalRequest.findUnique.mockResolvedValue({
      id: 'appr-1',
      status: ApprovalStatus.PENDING,
      requestedById: 'adm-super-1',
    });

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/apy/override-requests/appr-1/review',
      headers: {
        authorization: `Bearer ${token}`,
      },
      body: { approve: true },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('DUAL_APPROVAL_REQUIRED');
  });

  it('prevents mutating or deleting admin audit logs', async () => {
    const token = await mintAdminToken('adm-super-1', AdminRoleType.SUPER_ADMIN);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super-1',
      email: 'super@vaultstake.local',
      fullName: 'Super',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
    });

    const res = await invokeApp(app, {
      method: 'DELETE',
      url: '/api/v1/admin/audit-logs/log-1',
      headers: {
        authorization: `Bearer ${token}`,
      },
    });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('AUDIT_LOG_IMMUTABLE');
  });

  it('rejects provider webhooks with invalid HMAC signature', async () => {
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/webhooks/provider',
      headers: {
        'x-provider-signature': '0000bad_signature',
      },
      body: { event: 'stake.confirmed', providerRef: 'prov_123' },
    });

    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('processes valid signed provider webhook idempotently', async () => {
    const payload = { event: 'stake.confirmed', providerRef: 'prov_already_done' };
    const sig = crypto
      .createHmac('sha256', env.STAKING_WEBHOOK_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex');

    mockPrisma.stakingRequest.findFirst.mockResolvedValue({
      id: 'req-done',
      state: 'CONFIRMED',
    });

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/webhooks/provider',
      headers: {
        'x-provider-signature': sig,
      },
      body: payload,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.idempotent).toBe(true);
  });

  it('processes valid signed exchange user profile webhook', async () => {
    const payload = {
      event: 'user.profile_updated',
      exchangeUserId: 'usr_verified_001',
      kycStatus: 'VERIFIED',
    };
    const sig = crypto
      .createHmac('sha256', env.EXCHANGE_WEBHOOK_SECRET)
      .update(JSON.stringify(payload))
      .digest('hex');

    mockPrisma.exchangeUserReference.updateMany.mockResolvedValue({ count: 1 });

    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/webhooks/exchange',
      headers: {
        'x-exchange-signature': sig,
      },
      body: payload,
    });

    expect(res.status).toBe(200);
    expect(res.body.data.handled).toBe('user.profile_updated');
    expect(mockPrisma.exchangeUserReference.updateMany).toHaveBeenCalledTimes(1);
  });
});
