import { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encryptSensitiveValue, hashToken, signCsrfToken } from '../src/config/crypto';
import { env } from '../src/config/env';

const rpcRows = vi.hoisted(() => [] as Array<{ id: string; networkId: string; rpcUrlEnc: string; isActive: boolean; priority: number }>);
const rpcUpdates = vi.hoisted(() => [] as Array<{ id: string; lastError: string | null }>);

const mockPrisma: any = vi.hoisted(() => {
  const client: any = {
    blockchainRpcConfig: {
      findMany: vi.fn(async ({ where }: any) =>
        rpcRows
          .filter((r) => r.networkId === where.networkId && r.isActive)
          .sort((a, b) => a.priority - b.priority)
      ),
      update: vi.fn(async ({ where, data }: any) => {
        rpcUpdates.push({ id: where.id, lastError: data.lastError ?? null });
        return { id: where.id, ...data };
      }),
    },
    ssoSession: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    userWallet: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(async (arg: any) =>
      typeof arg === 'function' ? arg(client) : Promise.all(arg)
    ),
    $on: vi.fn(),
  };
  return client;
});

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import { withRpcFailover } from '../src/modules/web3/chain-bootstrap.service';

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

    app(req as never, res as never);
    if (rawBody) req.push(rawBody);
    req.push(null);
  });
}

describe('Phase 10 — Failure Simulations & Resilience Boundaries', () => {
  const app = createApp();

  beforeEach(() => {
    rpcRows.length = 0;
    rpcUpdates.length = 0;
    vi.clearAllMocks();
  });

  it('fails over from timed-out primary RPC to backup RPC cleanly and records telemetry', async () => {
    rpcRows.push(
      {
        id: 'rpc-1',
        networkId: 'net-eth',
        rpcUrlEnc: encryptSensitiveValue('https://primary-timeout.example.invalid'),
        isActive: true,
        priority: 1,
      },
      {
        id: 'rpc-2',
        networkId: 'net-eth',
        rpcUrlEnc: encryptSensitiveValue('https://backup-healthy.example.invalid'),
        isActive: true,
        priority: 2,
      }
    );

    const attempted: string[] = [];
    const result = await withRpcFailover('net-eth', async (rpcUrl) => {
      attempted.push(rpcUrl);
      if (rpcUrl.includes('primary-timeout')) {
        throw new Error('RPC timeout after 8000ms');
      }
      return { block: '21000001' };
    });

    expect(result).toEqual({ block: '21000001' });
    expect(attempted).toEqual([
      'https://primary-timeout.example.invalid',
      'https://backup-healthy.example.invalid',
    ]);
    await Promise.resolve();
    expect(rpcUpdates.some((u) => u.id === 'rpc-1' && u.lastError?.includes('timeout'))).toBe(true);
    expect(rpcUpdates.some((u) => u.id === 'rpc-2' && u.lastError === null)).toBe(true);
  });

  it('rejects malformed payloads and BOLA/BFLA unauthorized access without leaking stack traces', async () => {
    const rawUserToken = 'user_tok_sim_123';
    mockPrisma.ssoSession.findUnique.mockResolvedValue({
      id: 'sess-sim-1',
      revokedAt: null,
      expiresAt: new Date(Date.now() + 60_000),
      lastActivityAt: new Date(),
      user: {
        id: 'user-sim-1',
        exchangeUserId: 'ex-1',
        email: 'sim@example.com',
        accountStatus: 'ACTIVE',
      },
    });
    mockPrisma.userWallet.findFirst.mockResolvedValue(null);

    const csrfTok = signCsrfToken(env.CSRF_SECRET, hashToken(rawUserToken));
    const userHeaders = {
      cookie: `staking_session=${rawUserToken}; staking_csrf=${csrfTok}`,
      'x-csrf-token': csrfTok,
    };

    // 1. Malformed decimal amount fails validation cleanly without internal stack leakage
    const invalidStake = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/web3/transactions/submit',
      headers: userHeaders,
      body: {
        networkId: '00000000-0000-4000-8000-000000000001',
        assetId: '00000000-0000-4000-8000-000000000002',
        walletAddress: '0x1234',
        txHash: 'short',
        actionType: 'STAKE',
        amount: '-999.99999999999999999999',
      },
    });
    expect(invalidStake.status).toBe(400);
    expect(JSON.stringify(invalidStake.body)).not.toContain('prisma');
    expect(invalidStake.body.error?.stack).toBeUndefined();

    // 2. Normal user blocked from admin security logs (BFLA)
    const adminBypass = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/admin/ops/security/logs',
      headers: userHeaders,
    });
    expect(adminBypass.status).toBe(401);

    // 3. Cross-user wallet disconnect returns 404 WALLET_NOT_FOUND (BOLA)
    const otherWalletDelete = await invokeApp(app, {
      method: 'DELETE',
      url: '/api/v1/account/wallets/00000000-0000-4000-8000-000000000999',
      headers: userHeaders,
    });
    expect(otherWalletDelete.status).toBe(404);
  });
});
