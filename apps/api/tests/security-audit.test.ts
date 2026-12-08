import crypto from 'node:crypto';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { SignJWT } from 'jose';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { AdminRoleType, ChainEcosystem } from '@prisma/client';

const mockPrisma = vi.hoisted(() => ({
  adminUser: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
  },
  adminSession: {
    findUnique: vi.fn(),
    findMany: vi.fn(),
    update: vi.fn(),
  },
  adminLoginAttempt: {
    findMany: vi.fn(),
  },
  adminAuditLog: {
    create: vi.fn(),
  },
  ssoSession: {
    findUnique: vi.fn(),
  },
  exchangeUserReference: {
    findUnique: vi.fn(),
  },
  cmsNavigationItem: {
    create: vi.fn(),
  },
  mediaAsset: {
    findUnique: vi.fn(),
  },
  stakingTransaction: {
    findMany: vi.fn(),
  },
  walletAuthNonce: {
    findUnique: vi.fn(),
  },
  siteSettings: {
    findUnique: vi.fn(),
  },
  rewardRecord: {
    findMany: vi.fn(),
  },
  stakingAsset: {
    findMany: vi.fn(),
  },
  stakingPosition: {
    findMany: vi.fn(),
  },
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import {
  assertSafeExternalUrl,
  hashToken,
  sanitizeCsvCell,
  signCsrfToken,
} from '../src/config/crypto';
import { env } from '../src/config/env';
import { computeTotpCode, consumeTotpCode, generateTotpSecret } from '../src/config/password';
import { verifyAndConsumeWalletSignature } from '../src/modules/auth/wallet-auth.service';

async function invokeApp(
  app: Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    rawBody?: string;
    body?: unknown;
  }
): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  text: string;
  body: Record<string, any>;
}> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket;
    Object.defineProperty(socket, 'remoteAddress', { value: '127.0.0.1', writable: true });
    const req = new IncomingMessage(socket);
    req.method = opts.method;
    req.url = opts.url;

    const rawBody =
      opts.rawBody !== undefined
        ? opts.rawBody
        : opts.body !== undefined
          ? JSON.stringify(opts.body)
          : undefined;

    req.headers = {
      host: 'localhost',
      ...(rawBody !== undefined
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
      let parsed: Record<string, any> = {};
      try {
        parsed = text ? (JSON.parse(text) as Record<string, any>) : {};
      } catch {
        parsed = {};
      }
      resolve({
        status: res.statusCode,
        headers: res.getHeaders() as Record<string, string | string[] | undefined>,
        text,
        body: parsed,
      });
      return ret;
    }) as typeof res.end;

    app(req as never, res as never, reject as never);
    if (rawBody !== undefined) {
      req.push(rawBody);
    }
    req.push(null);
  });
}

async function signAdminJwt(role: AdminRoleType, id = 'adm-1'): Promise<string> {
  return new SignJWT({ role, email: 'admin@mylorastake.local' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(id)
    .setAudience('staking-admin')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));
}

describe('Phase 2 Security Audit Controls', () => {
  const app = createApp();

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.adminAuditLog.create.mockResolvedValue({});
    mockPrisma.adminSession.update.mockResolvedValue({});
  });

  it('S-C2: rejects admin cookie mutations without a valid signed admin_csrf token', async () => {
    const rawSession = 'admin-session-token-12345';
    mockPrisma.adminSession.findUnique.mockResolvedValue({
      id: 'sess-adm-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      lastActivityAt: new Date(),
      admin: {
        id: 'adm-1',
        email: 'admin@mylorastake.local',
        fullName: 'Super Admin',
        role: AdminRoleType.SUPER_ADMIN,
        isActive: true,
        permissionsJson: [],
      },
    });

    // Missing CSRF header/cookie
    const resMissing = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/navigation',
      headers: { cookie: `admin_session=${rawSession}` },
      body: { location: 'HEADER', label: 'Home', href: '/' },
    });
    expect(resMissing.status).toBe(403);
    expect(resMissing.body.error.code).toBe('CSRF_INVALID');

    // Forged unsigned CSRF token (classic double-submit bypass attempt)
    const resForged = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/navigation',
      headers: {
        cookie: `admin_session=${rawSession}; admin_csrf=attacker_static_value`,
        'x-csrf-token': 'attacker_static_value',
      },
      body: { location: 'HEADER', label: 'Home', href: '/' },
    });
    expect(resForged.status).toBe(403);
    expect(resForged.body.error.code).toBe('CSRF_INVALID');

    // Valid HMAC-bound signed admin_csrf token
    const signedCsrf = signCsrfToken(env.CSRF_SECRET, hashToken(rawSession));
    mockPrisma.cmsNavigationItem.create.mockResolvedValue({
      id: 'nav-1',
      location: 'HEADER',
      label: 'Home',
      href: '/',
    });
    const resValid = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/navigation',
      headers: {
        cookie: `admin_session=${rawSession}; admin_csrf=${encodeURIComponent(signedCsrf)}`,
        'x-csrf-token': signedCsrf,
      },
      body: { location: 'HEADER', label: 'Home', href: '/' },
    });
    expect(resValid.status).toBe(201);
    expect(resValid.body.success).toBe(true);
  });

  it('S-C2: rejects forged unsigned staking_csrf cookie on user cookie mutations', async () => {
    const res = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/logout',
      headers: {
        cookie: 'staking_session=user-sess-1; staking_csrf=forged',
        'x-csrf-token': 'forged',
      },
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_INVALID');
  });

  it('S-H1 & S-H2: restricts /ops/security/logs to SUPER_ADMIN and selects safe admin fields on /roles', async () => {
    const supportToken = await signAdminJwt(AdminRoleType.SUPPORT_CONTENT, 'adm-support');
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-support',
      email: 'support@mylorastake.local',
      fullName: 'Support Admin',
      role: AdminRoleType.SUPPORT_CONTENT,
      isActive: true,
      permissionsJson: [],
    });

    const denied = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/ops/security/logs',
      headers: { authorization: `Bearer ${supportToken}` },
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('ADMIN_FORBIDDEN');

    const superToken = await signAdminJwt(AdminRoleType.SUPER_ADMIN, 'adm-super');
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-super',
      email: 'super@mylorastake.local',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      permissionsJson: [],
    });
    mockPrisma.adminUser.findMany.mockResolvedValue([
      {
        id: 'adm-super',
        email: 'super@mylorastake.local',
        fullName: 'Super Admin',
        role: AdminRoleType.SUPER_ADMIN,
        isActive: true,
        twoFaEnabled: true,
      },
    ]);

    const rolesRes = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/roles',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(rolesRes.status).toBe(200);
    const selectArg = mockPrisma.adminUser.findMany.mock.calls[0]?.[0]?.select;
    expect(selectArg).toBeDefined();
    expect(selectArg.passwordHash).toBeUndefined();
    expect(selectArg.twoFaSecretEnc).toBeUndefined();
  });

  it('S-H4: binds SSO state via HttpOnly cookie and blocks mismatched callback state', async () => {
    const loginRes = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/auth/sso/login',
    });
    expect(loginRes.status).toBe(200);
    const rawSetCookies = loginRes.headers['set-cookie'];
    const setCookies = Array.isArray(rawSetCookies)
      ? rawSetCookies
      : rawSetCookies
        ? [rawSetCookies]
        : [];
    const ssoStateCookie = setCookies.find((c) => c.startsWith('sso_state='))?.split(';')[0];
    expect(ssoStateCookie).toBeTruthy();

    const callbackRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/sso/callback',
      headers: { cookie: ssoStateCookie! },
      body: { token: 'sandbox:usr_verified_001', state: 'attacker_wrong_state' },
    });
    expect(callbackRes.status).toBe(401);
    expect(callbackRes.body.error.code).toBe('SSO_STATE_INVALID');
  });

  it('S-H3: blocks active scripts in SVG uploads and javascript: URIs in CMS navigation', async () => {
    const superToken = await signAdminJwt(AdminRoleType.SUPER_ADMIN);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'super@mylorastake.local',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      permissionsJson: [],
    });

    const xssSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const svgRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/media',
      headers: { authorization: `Bearer ${superToken}` },
      body: {
        fileName: 'evil.svg',
        mimeType: 'image/svg+xml',
        base64Data: xssSvg,
      },
    });
    expect(svgRes.status).toBe(400);
    expect(svgRes.body.error.code).toBe('UNSAFE_SVG_CONTENT');

    const navRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/cms/v2/navigation',
      headers: { authorization: `Bearer ${superToken}` },
      body: {
        location: 'HEADER',
        label: 'Phish',
        href: 'javascript:alert(document.cookie)',
      },
    });
    expect(navRes.status).toBe(400);
    expect(navRes.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('S-H6: blocks SSRF private/metadata targets in assertSafeExternalUrl and custom discovery probe', async () => {
    await expect(
      assertSafeExternalUrl('https://169.254.169.254/latest/meta-data', { resolveDns: false })
    ).rejects.toThrow(/Private or reserved/i);
    await expect(
      assertSafeExternalUrl('https://127.0.0.1:8080/internal', { resolveDns: false })
    ).rejects.toThrow(/Private or reserved/i);
    await expect(
      assertSafeExternalUrl('https://localhost/admin', { resolveDns: false })
    ).rejects.toThrow(/localhost/i);
    await expect(
      assertSafeExternalUrl('https://api.binance.com/api/v3/ping', { resolveDns: false })
    ).resolves.toBeInstanceOf(URL);

    const superToken = await signAdminJwt(AdminRoleType.SUPER_ADMIN);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'super@mylorastake.local',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      permissionsJson: [],
    });

    const probeRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/exchanges/discover/custom',
      headers: { authorization: `Bearer ${superToken}` },
      body: {
        slug: 'evil_ssrf',
        name: 'Metadata',
        docsUrl: 'https://docs.example.com',
        restBaseUrl: 'https://169.254.169.254',
        probeTickerPath: '/latest/meta-data',
        testSymbol: 'BTCUSDT',
      },
    });
    expect(probeRes.status).toBe(400);
    expect(probeRes.body.error.code).toBe('SSRF_BLOCKED');
  });

  it('S-M4: enforces expectedDomain even when signed SIWE payload matches nonceRow.domain', async () => {
    mockPrisma.walletAuthNonce.findUnique.mockResolvedValue({
      nonce: 'abc12345678',
      consumedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      address: '0x000000000000000000000000000000000000dead',
      chainType: ChainEcosystem.EVM,
      domain: 'localhost:3000',
      message: 'localhost:3000 wants you to sign in...',
    });

    const siweMsg = [
      'localhost:3000 wants you to sign in with your Ethereum account:',
      '0x000000000000000000000000000000000000dEaD',
      '',
      'Sign in',
      '',
      'URI: http://localhost:3000',
      'Version: 1',
      'Chain ID: 1',
      'Nonce: abc12345678',
      `Issued At: ${new Date().toISOString()}`,
    ].join('\n');

    await expect(
      verifyAndConsumeWalletSignature({
        address: '0x000000000000000000000000000000000000dEaD',
        chainType: ChainEcosystem.EVM,
        message: siweMsg,
        signature: `0x${'11'.repeat(65)}`,
        expectedDomain: 'evil-phish.example',
      })
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'WALLET_DOMAIN_MISMATCH',
    });
  });

  it('S-M5: neutralizes CSV formula injection payloads and sanitizes report filenames', async () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(sanitizeCsvCell('+1+2')).toBe(`"'+1+2"`);
    expect(sanitizeCsvCell('@SUM(1,2)')).toBe(`"'@SUM(1,2)"`);

    const superToken = await signAdminJwt(AdminRoleType.SUPER_ADMIN);
    mockPrisma.adminUser.findUnique.mockResolvedValue({
      id: 'adm-1',
      email: 'super@mylorastake.local',
      fullName: 'Super Admin',
      role: AdminRoleType.SUPER_ADMIN,
      isActive: true,
      permissionsJson: [],
    });
    mockPrisma.stakingTransaction.findMany.mockResolvedValue([
      {
        id: 'tx-1',
        txType: 'STAKE',
        amount: { toString: () => '100' },
        fee: { toString: () => '1' },
        status: 'CONFIRMED',
        createdAt: new Date('2026-01-01T00:00:00Z'),
        asset: { ticker: 'ETH' },
        user: { exchangeUserId: '=HYPERLINK("https://evil.example","Click")' },
      },
    ]);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/reports/export.csv?type=test"\r\nEvil',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="test___Evil-report.csv"');
    expect(res.text).toContain(`"'=HYPERLINK(""https://evil.example"",""Click"")"`);
  });

  it('S-L1: verifies webhook HMAC over exact raw request bytes instead of re-serialized JSON', async () => {
    mockPrisma.stakingPosition.findMany.mockResolvedValue([]);
    mockPrisma.stakingAsset.findMany.mockResolvedValue([]);
    mockPrisma.rewardRecord.findMany.mockResolvedValue([]);

    const exactRawBody = '{\n  "event":  "reward.distributed",\n  "providerRef": "batch-1"\n}';
    const rawSig = crypto
      .createHmac('sha256', env.STAKING_WEBHOOK_SECRET)
      .update(exactRawBody)
      .digest('hex');

    const resValidRaw = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/webhooks/provider',
      headers: { 'x-provider-signature': rawSig },
      rawBody: exactRawBody,
    });
    expect(resValidRaw.status).toBe(200);

    // Signature computed over compact JSON must NOT verify whitespace-formatted rawBody
    const compactSig = crypto
      .createHmac('sha256', env.STAKING_WEBHOOK_SECRET)
      .update(JSON.stringify(JSON.parse(exactRawBody)))
      .digest('hex');

    const resMismatch = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/webhooks/provider',
      headers: { 'x-provider-signature': compactSig },
      rawBody: exactRawBody,
    });
    expect(resMismatch.status).toBe(401);
    expect(resMismatch.body.error.code).toBe('WEBHOOK_SIGNATURE_INVALID');
  });

  it('S-M2: prevents immediate reuse of the same TOTP code within the validity window', () => {
    const secret = generateTotpSecret();
    const step = Math.floor(Date.now() / 30_000);
    const code = computeTotpCode(secret, step);
    const replayKey = `admin:test-replay-${Date.now()}`;

    expect(consumeTotpCode(replayKey, secret, code)).toBe(true);
    expect(consumeTotpCode(replayKey, secret, code)).toBe(false);
  });
});
