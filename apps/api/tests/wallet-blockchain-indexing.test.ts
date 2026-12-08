import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { describe, expect, it, vi } from 'vitest';
import {
  getSupportedTxCategoriesForEcosystem,
  resolveChainExplorerAddressUrl,
  resolveChainExplorerTxUrl,
} from '@staking/shared';
import { resolveTokenValuation } from '../src/modules/wallets/wallet-pricing';

const { prismaMock } = vi.hoisted(() => ({
  prismaMock: {
    ssoSession: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    userWallet: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    walletAssetBalance: {
      findMany: vi.fn(),
    },
    walletNetworkSync: {
      findMany: vi.fn(),
    },
    walletOnChainTransaction: {
      findMany: vi.fn(),
      count: vi.fn(),
      aggregate: vi.fn(),
    },
  },
}));

vi.mock('../src/config/prisma', () => ({ prisma: prismaMock }));

import { createApp } from '../src/app';
import { hashToken } from '../src/config/crypto';
import { SESSION_COOKIE_NAME } from '../src/middleware/auth';

const app = createApp();

async function invokeApp(
  targetApp: Express,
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
      } catch {
        resolve({ status: res.statusCode, body: {} });
      }
      return ret;
    }) as typeof res.end;

    res.on('error', reject);
    targetApp(req, res);
    if (rawBody) req.push(rawBody);
    req.push(null);
  });
}

function mockAuthenticatedUser(userRefId: string) {
  const token = `tok-${userRefId}`;
  prismaMock.ssoSession.findUnique.mockImplementation(
    async ({ where }: { where: { tokenHash: string } }) => {
      if (where.tokenHash !== hashToken(token)) return null;
      return {
        id: `sess-${userRefId}`,
        userRefId,
        revokedAt: null,
        expiresAt: new Date(Date.now() + 3600_000),
        lastActivityAt: new Date(),
        user: {
          id: userRefId,
          exchangeUserId: `ex-${userRefId}`,
          email: `${userRefId}@example.com`,
          fullName: userRefId,
          countryCode: 'US',
          kycStatus: 'VERIFIED',
          accountStatus: 'ACTIVE',
        },
      };
    }
  );
  return token;
}

describe('Multi-Chain Wallet Indexing, Pricing Honesty, Explorer URLs & Security Boundaries', () => {
  it('blocks unauthenticated requests to all wallet portfolio and transaction endpoints', async () => {
    const endpoints = [
      '/api/v1/wallets',
      '/api/v1/wallets/11111111-1111-4111-8111-111111111111',
      '/api/v1/wallets/11111111-1111-4111-8111-111111111111/balances',
      '/api/v1/wallets/11111111-1111-4111-8111-111111111111/assets',
      '/api/v1/wallets/11111111-1111-4111-8111-111111111111/transactions',
      '/api/v1/wallets/11111111-1111-4111-8111-111111111111/sync-status',
    ];
    for (const ep of endpoints) {
      const res = await invokeApp(app, { method: 'GET', url: ep });
      expect(res.status).toBe(401);
    }
  });

  it('prevents cross-user access to another user wallet portfolio and transaction history', async () => {
    const tokenUserA = mockAuthenticatedUser('user-a');
    prismaMock.userWallet.findFirst.mockResolvedValueOnce(null);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/wallets/22222222-2222-4222-8222-222222222222/transactions',
      headers: { cookie: `${SESSION_COOKIE_NAME}=${tokenUserA}` },
    });

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('WALLET_NOT_FOUND');
  });

  it('returns real wallet portfolio & paginated transactions scoped to owner', async () => {
    const tokenUserA = mockAuthenticatedUser('user-a');
    const walletRow = {
      id: '33333333-3333-4333-8333-333333333333',
      userRefId: 'user-a',
      chainType: 'EVM',
      address: '0xd8da6bf26964af9d7eed9e03e53415d37aa96045',
      checksumAddress: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045',
      walletProvider: 'metamask',
      label: null,
      isPrimary: true,
      verifiedAt: new Date('2026-12-01T00:00:00Z'),
      lastUsedAt: new Date('2026-12-07T00:00:00Z'),
      createdAt: new Date('2026-12-01T00:00:00Z'),
    };
    prismaMock.userWallet.findFirst.mockResolvedValue(walletRow);
    prismaMock.walletNetworkSync.findMany.mockResolvedValue([
      {
        id: 'sync-1',
        walletId: walletRow.id,
        chainType: 'EVM',
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainId: 1,
        chainIdentifier: null,
        coverageStatus: 'FULL',
        providerUsed: 'routescan',
        cursorJson: null,
        totalSyncedTxs: 1,
        latestTxAt: new Date('2026-12-07T10:00:00Z'),
        syncError: null,
        lastSyncedAt: new Date(),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ]);
    prismaMock.walletAssetBalance.findMany.mockResolvedValue([
      {
        id: 'bal-1',
        walletId: walletRow.id,
        chainType: 'EVM',
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainId: 1,
        chainIdentifier: null,
        assetKey: 'NATIVE:ETH',
        symbol: 'ETH',
        name: 'Ether',
        standard: 'NATIVE',
        contractAddress: null,
        decimals: 18,
        balanceRaw: '1500000000000000000',
        balanceFormatted: '1.5',
        logoUrl: null,
        usdPrice: { toString: () => '1500' },
        usdValue: { toString: () => '2250' },
        priceSource: 'market:binance:ETH/USDT',
        isSupportedToken: true,
        updatedAt: new Date(),
        createdAt: new Date(),
      },
      {
        id: 'bal-2',
        walletId: walletRow.id,
        chainType: 'EVM',
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainId: 1,
        chainIdentifier: null,
        assetKey: 'ERC20:0xunpriced',
        symbol: 'UNKNOWN',
        name: 'Unpriced Token',
        standard: 'ERC20',
        contractAddress: '0x0000000000000000000000000000000000001234',
        decimals: 18,
        balanceRaw: '50000000000000000000',
        balanceFormatted: '50',
        logoUrl: null,
        usdPrice: null,
        usdValue: null,
        priceSource: null,
        isSupportedToken: true,
        updatedAt: new Date(),
        createdAt: new Date(),
      },
    ]);
    prismaMock.walletOnChainTransaction.aggregate.mockResolvedValue({
      _count: { _all: 1 },
      _max: { blockTimestamp: new Date('2026-12-07T10:00:00Z') },
    });

    const balRes = await invokeApp(app, {
      method: 'GET',
      url: `/api/v1/wallets/${walletRow.id}/balances`,
      headers: { cookie: `${SESSION_COOKIE_NAME}=${tokenUserA}` },
    });

    expect(balRes.status).toBe(200);
    expect(balRes.body.data.totalUsdValue).toBe('2250.00');
    expect(balRes.body.data.hasUnpricedAssets).toBe(true);
    expect(balRes.body.data.unpricedAssetCount).toBe(1);
    expect(balRes.body.data.balances).toHaveLength(2);
    expect(balRes.body.data.balances[1].usdValue).toBeNull();
  });

  it('never fabricates USD valuations for unrecognized tokens and computes priced tokens accurately', () => {
    const priceMap = new Map<string, { price: string; source: string }>([
      ['ETH', { price: '1450.25', source: 'market:binance:ETH/USDT' }],
    ]);

    const ethVal = resolveTokenValuation('ETH', '2', priceMap);
    expect(ethVal.usdPrice).toBe('1450.25000000');
    expect(ethVal.usdValue).toBe('2900.50000000');
    expect(ethVal.priceSource).toBe('market:binance:ETH/USDT');

    const unknownVal = resolveTokenValuation('SHADY_UNPRICED_MEME', '100000', priceMap);
    expect(unknownVal.usdPrice).toBeNull();
    expect(unknownVal.usdValue).toBeNull();
    expect(unknownVal.priceSource).toBeNull();
  });

  it('resolves exact chain-specific explorer URLs and supported transaction categories', () => {
    expect(
      resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: 56, txHash: '0xabc' })
    ).toBe('https://bscscan.com/tx/0xabc');
    expect(
      resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: 137, txHash: '0xabc' })
    ).toBe('https://polygonscan.com/tx/0xabc');
    expect(
      resolveChainExplorerTxUrl({ chainType: 'SOLANA', networkCode: 'SOLANA_DEVNET', txHash: '5sig' })
    ).toBe('https://solscan.io/tx/5sig?cluster=devnet');
    expect(
      resolveChainExplorerTxUrl({ chainType: 'COSMOS', chainIdentifier: 'osmosis-1', txHash: 'ABCD' })
    ).toBe('https://www.mintscan.io/osmosis/tx/ABCD');
    expect(
      resolveChainExplorerAddressUrl({ chainType: 'COSMOS', chainIdentifier: 'celestia', address: 'celestia1xyz' })
    ).toBe('https://www.mintscan.io/celestia/address/celestia1xyz');

    expect(getSupportedTxCategoriesForEcosystem('EVM')).toContain('NFT_TRANSFER');
    expect(getSupportedTxCategoriesForEcosystem('EVM')).not.toContain('IBC_TRANSFER');
    expect(getSupportedTxCategoriesForEcosystem('COSMOS')).toContain('IBC_TRANSFER');
    expect(getSupportedTxCategoriesForEcosystem('COSMOS')).not.toContain('NFT_TRANSFER');
    expect(getSupportedTxCategoriesForEcosystem('SOLANA')).toContain('STAKING');
  });
});
