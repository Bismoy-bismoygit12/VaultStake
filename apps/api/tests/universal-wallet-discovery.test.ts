import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { prismaMock, exchangeMock, activeRpcMock, fetchMock } = vi.hoisted(() => ({
  prismaMock: {
    ssoSession: {
      findUnique: vi.fn(),
      update: vi.fn().mockResolvedValue({}),
    },
    userWallet: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    walletAssetBalance: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
    walletNetworkSync: {
      findMany: vi.fn(),
      upsert: vi.fn(),
    },
    walletOnChainTransaction: {
      findMany: vi.fn(),
      count: vi.fn().mockResolvedValue(0),
      aggregate: vi.fn(),
      upsert: vi.fn(),
    },
    walletSyncLog: {
      create: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
    },
    walletAuthEvent: {
      create: vi.fn(),
    },
    stakingNetwork: {
      findMany: vi.fn(),
      findUnique: vi.fn(),
      count: vi.fn().mockResolvedValue(8),
    },
    stakingAsset: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    marketDataCache: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    $transaction: vi.fn(),
  },
  exchangeMock: {
    getMarketsOverview: vi.fn().mockResolvedValue({
      rows: [
        {
          baseAsset: 'ETH',
          quoteAsset: 'USDT',
          primaryTicker: { lastPrice: '2500.00', change24hPct: '1.5', providerSlug: 'binance' },
        },
        {
          baseAsset: 'BTC',
          quoteAsset: 'USDT',
          primaryTicker: { lastPrice: '65000.00', change24hPct: '2.1', providerSlug: 'binance' },
        },
      ],
    }),
  },
  activeRpcMock: {
    getActiveRpcUrlsForNetwork: vi.fn().mockResolvedValue([]),
  },
  fetchMock: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: prismaMock }));
vi.mock('../src/modules/market-data/exchange-manager', () => ({ exchangeManager: exchangeMock }));
vi.mock('../src/modules/web3/chain-bootstrap.service', () => ({
  getActiveRpcUrlsForNetwork: activeRpcMock.getActiveRpcUrlsForNetwork,
}));

import { createApp } from '../src/app';
import { hashToken, signCsrfToken } from '../src/config/crypto';
import { env } from '../src/config/env';
import { SESSION_COOKIE_NAME } from '../src/middleware/auth';
import { CSRF_COOKIE_NAME } from '../src/middleware/csrf';
import { syncEvmWalletAddress } from '../src/modules/wallets/evm-indexer.service';
import {
  syncBitcoinWalletAddress,
  syncCardanoWalletAddress,
  syncPolkadotWalletAddress,
} from '../src/modules/wallets/other-ecosystems-indexer.service';
import { resolvePortfolioAssetPrices } from '../src/modules/wallets/wallet-pricing';
import { getAggregatedUserWalletAssets } from '../src/modules/wallets/wallet-sync.service';
import type { IndexedAssetHolding } from '../src/modules/wallets/wallet-indexer.types';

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

function mockAuthenticatedUser(userRefId = 'user-1') {
  const token = 'test-session-token-universal';
  const csrf = signCsrfToken(env.CSRF_SECRET, hashToken(token));
  prismaMock.ssoSession.findUnique.mockResolvedValue({
    id: 'sess-1',
    userRefId,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + 3600_000),
    lastActivityAt: new Date(),
    revokedAt: null,
    user: {
      id: userRefId,
      exchangeUserId: 'ex-1',
      email: 'user1@example.com',
      fullName: 'User One',
      countryCode: 'US',
      kycStatus: 'VERIFIED',
      accountStatus: 'ACTIVE',
      isStakingRestricted: false,
      restrictionReason: null,
    },
  });
  return {
    cookie: `${SESSION_COOKIE_NAME}=${token}; ${CSRF_COOKIE_NAME}=${csrf}`,
    csrf,
  };
}

describe('Universal Multi-Chain Wallet Asset Discovery & Synchronization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    prismaMock.$transaction.mockImplementation(async (cb: (tx: typeof prismaMock) => unknown) =>
      cb(prismaMock)
    );
    prismaMock.stakingAsset.findMany.mockResolvedValue([]);
    prismaMock.stakingNetwork.count.mockResolvedValue(8);
    prismaMock.stakingNetwork.findMany.mockResolvedValue([]);
  });

  it('prices verified native assets accurately while keeping testnets & unquoted/spoofed tokens strictly null', async () => {
    const holdings: IndexedAssetHolding[] = [
      {
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainType: 'EVM',
        chainId: 1,
        chainIdentifier: null,
        assetKey: 'NATIVE:ETH',
        symbol: 'ETH',
        name: 'Ether',
        standard: 'NATIVE',
        contractAddress: null,
        decimals: 18,
        balanceRaw: '500000000000000000',
        balanceFormatted: '0.5',
        logoUrl: null,
        isSupportedToken: true,
        isTestnet: false,
      },
      {
        networkCode: 'SEPOLIA',
        networkName: 'Ethereum Sepolia',
        chainType: 'EVM',
        chainId: 11155111,
        chainIdentifier: null,
        assetKey: 'NATIVE:ETH',
        symbol: 'ETH',
        name: 'Sepolia Ether',
        standard: 'NATIVE',
        contractAddress: null,
        decimals: 18,
        balanceRaw: '2000000000000000000',
        balanceFormatted: '2',
        logoUrl: null,
        isSupportedToken: true,
        isTestnet: true,
      },
      {
        networkCode: 'CUSTOM_CHAIN_88991',
        networkName: 'Arbitrary Custom EVM',
        chainType: 'EVM',
        chainId: 88991,
        chainIdentifier: null,
        assetKey: 'ERC20:0x1111111111111111111111111111111111111111',
        symbol: 'VLTS',
        name: 'Arbitrary Token',
        standard: 'ERC20',
        contractAddress: '0x1111111111111111111111111111111111111111',
        decimals: 18,
        balanceRaw: '10000000000000000000',
        balanceFormatted: '10',
        logoUrl: null,
        isSupportedToken: false,
        isTestnet: false,
      },
      {
        // Spoofed ERC-20 pretending to have symbol "ETH" at an unknown contract
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainType: 'EVM',
        chainId: 1,
        chainIdentifier: null,
        assetKey: 'ERC20:0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        symbol: 'ETH',
        name: 'Fake ETH',
        standard: 'ERC20',
        contractAddress: '0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        decimals: 18,
        balanceRaw: '1000000000000000000000',
        balanceFormatted: '1000',
        logoUrl: null,
        isSupportedToken: false,
        isTestnet: false,
      },
    ];

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false }) as unknown as typeof fetch;
    try {
      const prices = await resolvePortfolioAssetPrices(holdings);

      const ethVal = prices.get('ETHEREUM:NATIVE:ETH');
      expect(Number(ethVal?.usdPrice)).toBe(2500);
      expect(Number(ethVal?.usdValue)).toBe(1250);

      // Testnet token must NEVER receive mainnet ETH valuation
      const sepVal = prices.get('SEPOLIA:NATIVE:ETH');
      expect(sepVal?.usdPrice).toBeNull();
      expect(sepVal?.usdValue).toBeNull();

      // Custom/unquoted token preserves real balance with null USD instead of fabricated $0.00
      const customVal = prices.get('CUSTOM_CHAIN_88991:ERC20:0x1111111111111111111111111111111111111111');
      expect(customVal?.usdPrice).toBeNull();
      expect(customVal?.usdValue).toBeNull();

      // Spoofed contract using symbol ETH must NOT inherit real ETH price
      const spoofVal = prices.get('ETHEREUM:ERC20:0xdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef');
      expect(spoofVal?.usdPrice).toBeNull();
      expect(spoofVal?.usdValue).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('aggregates multiple connected wallets, deduplicates holdings, and never fabricates $0.00 when only unpriced tokens are held', async () => {
    prismaMock.userWallet.findMany.mockResolvedValue([
      {
        id: 'w-evm-1',
        userRefId: 'user-1',
        chainType: 'EVM',
        address: '0xabc0000000000000000000000000000000000001',
        checksumAddress: '0xAbc0000000000000000000000000000000000001',
        walletProvider: 'metamask',
        label: 'MetaMask',
        isPrimary: true,
        verifiedAt: new Date('2026-12-01T00:00:00Z'),
        lastUsedAt: new Date('2026-12-08T00:00:00Z'),
      },
    ]);
    prismaMock.userWallet.findFirst.mockResolvedValue({
      id: 'w-evm-1',
      userRefId: 'user-1',
      chainType: 'EVM',
      address: '0xabc0000000000000000000000000000000000001',
      checksumAddress: '0xAbc0000000000000000000000000000000000001',
      walletProvider: 'metamask',
      label: 'MetaMask',
      isPrimary: true,
      verifiedAt: new Date('2026-12-01T00:00:00Z'),
      lastUsedAt: new Date('2026-12-08T00:00:00Z'),
    });

    // Wallet holds 0 ETH (usdValue 0) + 10 units of an unquoted custom-chain token
    prismaMock.walletNetworkSync.findMany.mockResolvedValue([
      {
        id: 'sync-1',
        walletId: 'w-evm-1',
        chainType: 'EVM',
        networkCode: 'CUSTOM_88991',
        networkName: 'Custom Chain',
        nativeCurrencySymbol: 'CST',
        chainId: 88991,
        chainIdentifier: '88991',
        coverageStatus: 'PARTIAL',
        tokenDiscoveryStatus: 'PARTIAL',
        detectedAssetCount: 1,
        providerUsed: 'rpc',
        cursorJson: null,
        totalSyncedTxs: 0,
        latestTxAt: null,
        syncError: null,
        lastSyncedAt: new Date(),
      },
    ]);

    prismaMock.walletAssetBalance.findMany.mockResolvedValue([
      {
        id: 'bal-eth-zero',
        walletId: 'w-evm-1',
        chainType: 'EVM',
        networkCode: 'ETHEREUM',
        networkName: 'Ethereum',
        chainId: 1,
        chainIdentifier: null,
        assetKey: 'NATIVE:ETH',
        symbol: 'ETH',
        name: 'Ethereum',
        standard: 'NATIVE',
        contractAddress: null,
        decimals: 18,
        balanceRaw: '0',
        balanceFormatted: '0',
        logoUrl: null,
        usdPrice: '2500.00',
        usdValue: '0.00',
        change24hPct: null,
        priceSource: 'binance',
        discoverySource: 'rpc',
        verificationStatus: 'VERIFIED',
        explorerUrl: null,
        isTestnet: false,
        isSupportedToken: true,
        updatedAt: new Date('2026-12-08T00:00:00Z'),
      },
      {
        id: 'bal-custom-10',
        walletId: 'w-evm-1',
        chainType: 'EVM',
        networkCode: 'CUSTOM_88991',
        networkName: 'Custom Chain',
        chainId: 88991,
        chainIdentifier: '88991',
        assetKey: 'ERC20:0x1111111111111111111111111111111111111111',
        symbol: 'CTK',
        name: 'Custom Token',
        standard: 'ERC20',
        contractAddress: '0x1111111111111111111111111111111111111111',
        decimals: 18,
        balanceRaw: '10000000000000000000',
        balanceFormatted: '10',
        logoUrl: null,
        usdPrice: null,
        usdValue: null,
        change24hPct: null,
        priceSource: null,
        discoverySource: 'rpc',
        verificationStatus: 'VERIFIED',
        explorerUrl: null,
        isTestnet: false,
        isSupportedToken: true,
        updatedAt: new Date('2026-12-08T00:00:00Z'),
      },
    ]);
    prismaMock.walletOnChainTransaction.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _max: { blockTimestamp: null },
    });

    const agg = await getAggregatedUserWalletAssets('user-1', { autoSyncIfEmpty: false });
    expect(agg.connectedWalletCount).toBe(1);
    expect(agg.nonZeroAssetCount).toBe(1);
    expect(agg.unpricedAssetCount).toBe(1);
    expect(agg.hasUnpricedAssets).toBe(true);
    // Crucial: zero-balance ETH must not force totalUsdValue to "0.00" when CTK is unpriced
    expect(agg.totalUsdValue).toBeNull();
    expect(agg.assets[0]?.symbol).toBe('CTK');
    expect(agg.assets[0]?.balanceFormatted).toBe('10');
  });

  it('enforces authentication and returns unified portfolio on GET /api/v1/wallets/assets/aggregated', async () => {
    const unauth = await invokeApp(app, { method: 'GET', url: '/api/v1/wallets/assets/aggregated' });
    expect(unauth.status).toBe(401);

    const { cookie } = mockAuthenticatedUser('user-1');
    prismaMock.userWallet.findMany.mockResolvedValue([]);

    const ok = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/wallets/assets/aggregated',
      headers: { cookie },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.success).toBe(true);
    expect(ok.body.data.connectedWalletCount).toBe(0);
    expect(ok.body.data.assets).toEqual([]);
  });

  it('enforces wallet ownership boundaries (returns 404 when inspecting another users wallet)', async () => {
    const { cookie } = mockAuthenticatedUser('user-1');
    prismaMock.userWallet.findFirst.mockResolvedValue(null);

    const res = await invokeApp(app, {
      method: 'GET',
      url: '/api/v1/wallets/foreign-wallet-id',
      headers: { cookie },
    });
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('validates read-only Bitcoin/Cardano/Polkadot linking strictly behind authenticated sessions', async () => {
    const unauth = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/account/wallets/link-readonly',
      body: {
        chainType: 'BITCOIN',
        address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
      },
    });
    expect(unauth.status).toBe(401);

    const { cookie, csrf } = mockAuthenticatedUser('user-1');
    const invalidBtc = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/account/wallets/link-readonly',
      headers: { cookie, 'x-csrf-token': csrf },
      body: {
        chainType: 'BITCOIN',
        address: 'not-a-valid-btc-address-at-all',
      },
    });
    expect(invalidBtc.status).toBe(400);

    prismaMock.userWallet.findFirst.mockResolvedValue(null);
    prismaMock.userWallet.create.mockResolvedValue({
      id: 'w-btc-1',
      userRefId: 'user-1',
      chainType: 'BITCOIN',
      address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
      checksumAddress: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
      walletProvider: 'bitcoin_readonly',
      label: 'Cold BTC',
      isPrimary: false,
      verifiedAt: new Date(),
    });
    prismaMock.walletAuthEvent.create.mockResolvedValue({});

    const validBtc = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/account/wallets/link-readonly',
      headers: { cookie, 'x-csrf-token': csrf },
      body: {
        chainType: 'BITCOIN',
        address: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
        walletProvider: 'bitcoin_readonly',
        label: 'Cold BTC',
      },
    });
    expect(validBtc.status).toBe(201);
    expect(validBtc.body.data.chainType).toBe('BITCOIN');
  });

  it('indexes Bitcoin, Cardano, and Polkadot adapters cleanly with honest coverage statuses', async () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('mempool.space/api/address/') && url.endsWith('/txs')) {
        return { ok: true, json: async () => [] } as Response;
      }
      if (url.includes('mempool.space/api/address/')) {
        return {
          ok: true,
          json: async () => ({
            chain_stats: { funded_txo_sum: 25000000, spent_txo_sum: 5000000 },
            mempool_stats: { funded_txo_sum: 0, spent_txo_sum: 0 },
          }),
        } as Response;
      }
      if (url.includes('koios.rest/api/v1/address_info')) {
        return { ok: true, json: async () => [{ balance: '15000000' }] } as Response;
      }
      if (url.includes('koios.rest/api/v1/address_assets')) {
        return { ok: true, json: async () => [{ asset_list: [] }] } as Response;
      }
      if (url.includes('subscan.io/api/v2/scan/search')) {
        return { ok: true, json: async () => ({ data: { account: { balance: '42.5' } } }) } as Response;
      }
      return { ok: false, status: 404, json: async () => ({}) } as Response;
    }) as unknown as typeof fetch;

    try {
      const btc = await syncBitcoinWalletAddress({
        walletAddress: 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh',
      });
      expect(btc[0]?.holdings[0]?.symbol).toBe('BTC');
      expect(btc[0]?.holdings[0]?.balanceFormatted).toBe('0.2');
      expect(btc[0]?.tokenDiscoveryStatus).toBe('UNSUPPORTED');

      const ada = await syncCardanoWalletAddress({
        walletAddress: 'addr1qx2kd28nq8ac5prwg32hhvudlwggpgfp8utlyqxu6wqgz62f79qsdmm5dsknt9ecr5jw45v3n4',
      });
      expect(ada[0]?.holdings[0]?.symbol).toBe('ADA');
      expect(ada[0]?.holdings[0]?.balanceFormatted).toBe('15');
      expect(ada[0]?.tokenDiscoveryStatus).toBe('PARTIAL');

      prismaMock.stakingNetwork.findUnique.mockResolvedValue(null);
      const dot = await syncPolkadotWalletAddress({
        walletAddress: '15oF4uVJwmo4TdGW7VfQxNLavjCXviqxT9S1MgbjMNHr6Sp5',
      });
      expect(dot[0]?.holdings[0]?.symbol).toBe('DOT');
      expect(dot[0]?.holdings[0]?.balanceFormatted).toBe('42.5');
      expect(dot[0]?.tokenDiscoveryStatus).toBe('UNSUPPORTED');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('discovers dynamically added admin EVM networks cleanly via JSON-RPC without any token-specific hardcoding', async () => {
    prismaMock.stakingNetwork.findMany.mockResolvedValue([
      {
        id: 'net-custom-1',
        code: 'DYNAMIC_NET_9911',
        name: 'Dynamic Test Chain',
        chainId: 9911,
        networkType: 'EVM',
        nativeCurrencyName: 'DynCoin',
        nativeCurrencySymbol: 'DYN',
        nativeDecimals: 18,
        explorerAddressUrlTemplate: 'https://explorer.dyn.example/address/{address}',
        isTestnet: false,
        status: 'ACTIVE',
      },
    ]);
    activeRpcMock.getActiveRpcUrlsForNetwork.mockResolvedValue([
      { id: 'rpc-dyn-1', label: 'Primary Dyn RPC', url: 'https://rpc.dyn.example', wsUrl: null, priority: 1 },
    ]);
    prismaMock.stakingAsset.findMany.mockResolvedValue([
      {
        id: 'asset-dyn-1',
        ticker: 'DYNX',
        name: 'Dynamic Token X',
        contractAddress: '0x2222222222222222222222222222222222222222',
        tokenDecimals: 18,
        logoUrl: null,
        tokenStandard: 'ERC20',
        network: { chainId: 9911, code: 'DYNAMIC_NET_9911' },
      },
    ]);

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('rpc.dyn.example')) {
        const rawText = init?.body ? String(init.body) : input instanceof Request ? await input.clone().text() : '{}';
        const parsed = JSON.parse(rawText);
        const reqs = Array.isArray(parsed) ? parsed : [parsed];
        const replies = reqs.map((r: { id: number; method: string }) => {
          if (r.method === 'eth_chainId') {
            return { jsonrpc: '2.0', id: r.id, result: '0x26b7' };
          }
          if (r.method === 'eth_getBalance') {
            // 1 DYN
            return { jsonrpc: '2.0', id: r.id, result: '0xde0b6b3a7640000' };
          }
          if (r.method === 'eth_call') {
            // 10 DYNX = 0x8ac7230489e80000
            return {
              jsonrpc: '2.0',
              id: r.id,
              result: '0x0000000000000000000000000000000000000000000000008ac7230489e80000',
            };
          }
          if (r.method === 'eth_blockNumber') {
            return { jsonrpc: '2.0', id: r.id, result: '0x64' };
          }
          if (r.method === 'eth_getLogs') {
            return { jsonrpc: '2.0', id: r.id, result: [] };
          }
          return { jsonrpc: '2.0', id: r.id, result: '0x0' };
        });
        const bodyObj = Array.isArray(parsed) ? replies : replies[0];
        return new Response(JSON.stringify(bodyObj), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;

    try {
      const outputs = await syncEvmWalletAddress({
        walletAddress: '0xabc0000000000000000000000000000000000001',
        targetNetworkCode: 'DYNAMIC_NET_9911',
      });
      expect(outputs).toHaveLength(1);
      expect(outputs[0]?.networkCode).toBe('DYNAMIC_NET_9911');
      expect(outputs[0]?.syncError).toBeNull();
      expect(outputs[0]?.holdings.find((h) => h.symbol === 'DYN')?.balanceFormatted).toBe('1');
      expect(outputs[0]?.holdings.find((h) => h.symbol === 'DYNX')?.balanceFormatted).toBe('10');
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
