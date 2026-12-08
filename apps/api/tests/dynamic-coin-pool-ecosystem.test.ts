import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import { AdminRoleType, ChainEcosystem } from '@prisma/client';
import { validateStakingTiers } from '@staking/shared';
import type { Express } from 'express';
import { SignJWT } from 'jose';
import { toFunctionSelector } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const viemMockState = vi.hoisted(() => ({
  chainId: 1,
  bytecode: '0x60806040',
  supportsNft721: false,
  supportsNft1155: false,
  erc20Name: 'Veltes Token',
  erc20Symbol: 'VLTS',
  erc20Decimals: 18,
  erc20TotalSupply: 1000000000000000000000000n,
  poolStakingToken: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  poolTotalSupply: 500000000000000000000n,
  poolPaused: false,
}));

vi.mock('viem', async (importOriginal) => {
  const actual = await importOriginal<typeof import('viem')>();
  return {
    ...actual,
    createPublicClient: vi.fn(() => ({
      getChainId: vi.fn(async () => viemMockState.chainId),
      getBytecode: vi.fn(async () => viemMockState.bytecode),
      readContract: vi.fn(async ({ functionName, args }: any) => {
        if (functionName === 'supportsInterface') {
          if (args?.[0] === '0x80ac58cd') return viemMockState.supportsNft721;
          if (args?.[0] === '0xd9b67a26') return viemMockState.supportsNft1155;
          return false;
        }
        if (functionName === 'name') return viemMockState.erc20Name;
        if (functionName === 'symbol') return viemMockState.erc20Symbol;
        if (functionName === 'decimals') return viemMockState.erc20Decimals;
        if (functionName === 'totalSupply') return viemMockState.erc20TotalSupply;
        if (functionName === 'balanceOf') return 0n;
        if (functionName === 'allowance') return 0n;
        if (functionName === 'stakingToken') return viemMockState.poolStakingToken;
        if (functionName === 'rewardsToken') return viemMockState.poolStakingToken;
        if (functionName === 'paused') return viemMockState.poolPaused;
        if (functionName === 'earned') return 0n;
        throw new Error(`Unmocked readContract call: ${functionName}`);
      }),
    })),
  };
});

const mockPrisma = vi.hoisted(() => ({
  adminUser: {
    findUnique: vi.fn(),
  },
  adminSession: {
    findUnique: vi.fn(),
  },
  adminAuditLog: {
    create: vi.fn(async ({ data }: any) => ({ id: 'audit-1', ...data })),
  },
  stakingNetwork: {
    findUnique: vi.fn(),
    findMany: vi.fn(async () => []),
    findFirst: vi.fn(),
  },
  blockchainRpcConfig: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(async ({ data }: any) => data),
  },
  stakingAsset: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  stakingPool: {
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
  },
  stakingProvider: {
    findFirst: vi.fn(),
    create: vi.fn(),
  },
  tokenVerificationLog: {
    create: vi.fn(async ({ data }: any) => ({ id: 'tlog-1', ...data })),
  },
  $on: vi.fn(),
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import { assertSafeExternalUrl, hashToken } from '../src/config/crypto';
import { env } from '../src/config/env';
import { syncSingleTokenMarketData } from '../src/modules/market-data/token-market.service';
import { encryptSensitiveValue } from '../src/config/crypto';
import { verifyPoolContractCompatibility } from '../src/modules/web3/staking-contract-adapter.service';
import {
  detectAndVerifyTokenOnChain,
  sanitizeTokenMetadataText,
} from '../src/modules/web3/token-detector.service';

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
      resolve({
        status: res.statusCode,
        body: text ? (JSON.parse(text) as Record<string, any>) : {},
      });
      return ret;
    }) as typeof res.end;

    app(req as never, res as never, (err?: unknown) => {
      if (err) reject(err);
    });
    if (rawBody) req.push(rawBody);
    req.push(null);
  });
}

async function createSignedAdminToken(): Promise<string> {
  const token = await new SignJWT({
    sub: 'admin-1',
    role: AdminRoleType.SUPER_ADMIN,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setAudience('staking-admin')
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(env.ADMIN_JWT_SECRET));

  mockPrisma.adminUser.findUnique.mockResolvedValue({
    id: 'admin-1',
    email: 'admin@mylorastake.io',
    fullName: 'Super Admin',
    role: AdminRoleType.SUPER_ADMIN,
    permissionsJson: ['*'],
    isActive: true,
  });

  return token;
}

describe('Dynamic Coin, Network & Smart-Contract Pool Ecosystem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    viemMockState.chainId = 1;
    viemMockState.bytecode = '0x60806040';
    viemMockState.supportsNft721 = false;
    viemMockState.supportsNft1155 = false;
    viemMockState.erc20Name = 'Veltes Token';
    viemMockState.erc20Symbol = 'VLTS';
    viemMockState.erc20Decimals = 18;
    viemMockState.erc20TotalSupply = 1000000000000000000000000n;
    viemMockState.poolStakingToken = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
  });

  it('validates non-overlapping staking tiers and rejects overlaps or invalid bounds', () => {
    expect(
      validateStakingTiers([
        { name: 'Silver', minAmount: '10', maxAmount: '100', rewardRateBps: 500, lockDurationSec: 0 },
        { name: 'Gold', minAmount: '100', maxAmount: null, rewardRateBps: 850, lockDurationSec: 2592000 },
      ]).valid
    ).toBe(true);

    const overlap = validateStakingTiers([
      { name: 'Silver', minAmount: '10', maxAmount: '200', rewardRateBps: 500, lockDurationSec: 0 },
      { name: 'Gold', minAmount: '150', maxAmount: '500', rewardRateBps: 850, lockDurationSec: 0 },
    ]);
    expect(overlap.valid).toBe(false);
    expect(overlap.error).toMatch(/overlaps/i);

    const middleUnbounded = validateStakingTiers([
      { name: 'Open', minAmount: '1', maxAmount: null, rewardRateBps: 300, lockDurationSec: 0 },
      { name: 'VIP', minAmount: '1000', maxAmount: null, rewardRateBps: 900, lockDurationSec: 0 },
    ]);
    expect(middleUnbounded.valid).toBe(false);
  });

  it('sanitizes control characters and HTML tags from detected token metadata', () => {
    expect(sanitizeTokenMetadataText('  <script>Veltes\x00</script>  ', 64)).toBe('scriptVeltes/script');
    expect(sanitizeTokenMetadataText('   ', 64)).toBeNull();
  });

  it('blocks SSRF internal IP, loopback, metadata, and credentialed URLs', async () => {
    await expect(assertSafeExternalUrl('https://127.0.0.1:8545', { resolveDns: false })).rejects.toThrow();
    await expect(assertSafeExternalUrl('https://169.254.169.254/latest', { resolveDns: false })).rejects.toThrow();
    await expect(assertSafeExternalUrl('https://10.0.0.1/rpc', { resolveDns: false })).rejects.toThrow();
    await expect(assertSafeExternalUrl('https://user:pass@eth.llamarpc.com', { resolveDns: false })).rejects.toThrow();
  });

  it('auto-detects valid ERC-20 contracts, rejects EOAs & ERC-721 NFTs, and flags duplicates', async () => {
    const netId = '11111111-1111-4111-8111-111111111111';
    mockPrisma.stakingNetwork.findUnique.mockResolvedValue({
      id: netId,
      code: 'ETHEREUM',
      name: 'Ethereum Mainnet',
      networkType: ChainEcosystem.EVM,
      chainId: 1,
      explorerTxUrlTemplate: 'https://etherscan.io/tx/{txHash}',
    });
    const encRpc = {
      id: 'rpc-1',
      rpcUrlEnc: encryptSensitiveValue('https://eth.llamarpc.com'),
      priority: 1,
      isActive: true,
    };
    mockPrisma.blockchainRpcConfig.findMany.mockResolvedValue([encRpc]);
    mockPrisma.blockchainRpcConfig.findFirst.mockResolvedValue(encRpc);
    mockPrisma.stakingAsset.findFirst.mockResolvedValue(null);

    // 1. Invalid address format
    const invalidRes = await detectAndVerifyTokenOnChain({ networkId: netId, identifier: '0x123' });
    expect(invalidRes.validFormat).toBe(false);

    // 2. Empty bytecode (EOA)
    viemMockState.bytecode = '0x';
    const eoaRes = await detectAndVerifyTokenOnChain({
      networkId: netId,
      identifier: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    });
    expect(eoaRes.isContract).toBe(false);
    expect(eoaRes.error).toMatch(/No smart contract bytecode/i);

    // 3. ERC-721 NFT exclusion
    viemMockState.bytecode = '0x60806040';
    viemMockState.supportsNft721 = true;
    const nftRes = await detectAndVerifyTokenOnChain({
      networkId: netId,
      identifier: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    });
    expect(nftRes.isContract).toBe(true);
    expect(nftRes.isStandardCompliant).toBe(false);
    expect(nftRes.checks.isNftContract).toBe(true);

    // 4. Valid ERC-20 + Duplicate Flag
    viemMockState.supportsNft721 = false;
    mockPrisma.stakingAsset.findFirst.mockResolvedValue({ id: 'existing-asset-1' });
    const validRes = await detectAndVerifyTokenOnChain({
      networkId: netId,
      identifier: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',
    });
    expect(validRes.validFormat).toBe(true);
    expect(validRes.isStandardCompliant).toBe(true);
    expect(validRes.detectedSymbol).toBe('VLTS');
    expect(validRes.detectedDecimals).toBe(18);
    expect(validRes.duplicateAssetId).toBe('existing-asset-1');
  });

  it('verifies pool smart-contract selectors and token compatibility honestly', async () => {
    // Build synthetic bytecode containing stake(uint256), unstake(uint256), claimRewards() selectors
    const stakeSel = toFunctionSelector('function stake(uint256)').slice(2);
    const unstakeSel = toFunctionSelector('function unstake(uint256)').slice(2);
    const claimSel = toFunctionSelector('function claimRewards()').slice(2);
    viemMockState.bytecode = `0x60806040${stakeSel}00${unstakeSel}00${claimSel}`;
    viemMockState.poolStakingToken = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

    const okReport = await verifyPoolContractCompatibility({
      ecosystem: ChainEcosystem.EVM,
      rpcUrl: 'https://eth.llamarpc.com',
      contractAddress: '0x1111111111111111111111111111111111111111',
      adapterKey: 'evm_flexible_staking',
      tokenContractAddress: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
      stakeMethod: 'stake',
      unstakeMethod: 'unstake',
      claimMethod: 'claimRewards',
    });
    expect(okReport.status).toBe('COMPATIBLE');
    expect(okReport.capabilities.canStake).toBe(true);
    expect(okReport.capabilities.canUnstake).toBe(true);
    expect(okReport.capabilities.canClaim).toBe(true);
    expect(okReport.stakingTokenMatchesAsset).toBe(true);

    // Reject unapproved adapter key
    const unapproved = await verifyPoolContractCompatibility({
      ecosystem: ChainEcosystem.EVM,
      rpcUrl: 'https://eth.llamarpc.com',
      contractAddress: '0x1111111111111111111111111111111111111111',
      adapterKey: 'untrusted_custom_abi',
      tokenContractAddress: null,
      stakeMethod: 'stake',
      unstakeMethod: 'unstake',
    });
    expect(unapproved.status).toBe('UNSUPPORTED');
  });

  it('never fabricates market prices for testnet tokens', async () => {
    mockPrisma.stakingAsset.findUnique.mockResolvedValue({
      id: 'asset-test-1',
      ticker: 'TVLTS',
      referenceUsdPrice: { toString: () => '0' },
      change24hPct: null,
      volume24hUsd: null,
      marketCapUsd: null,
      marketDataSource: null,
      priceSource: null,
      priceStatus: 'UNSYNCED',
      priceSyncedAt: null,
      coingeckoId: null,
      marketPairSymbol: null,
      contractAddress: '0x1111111111111111111111111111111111111111',
      network: { id: 'net-sep', isTestnet: true, chainId: 11155111 },
    });

    const syncRes = await syncSingleTokenMarketData('asset-test-1', { force: true });
    expect(syncRes.available).toBe(false);
    expect(syncRes.priceUsd).toBeNull();
    expect(syncRes.reason).toMatch(/unavailable|testnet/i);
  });

  it('enforces admin HTTP SSRF rejection, draft/publish separation, and non-destructive token disabling', async () => {
    const app = createApp();
    const token = await createSignedAdminToken();

    // 1. SSRF rejection when adding network with private localhost RPC
    const ssrfRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/admin/web3/networks',
      headers: { authorization: `Bearer ${token}` },
      body: {
        code: 'LOCALTEST',
        name: 'Local SSRF Net',
        networkType: 'EVM',
        chainId: 31337,
        nativeCurrencyName: 'Ether',
        nativeCurrencySymbol: 'ETH',
        explorerTxUrlTemplate: 'https://etherscan.io/tx/{txHash}',
        rpcUrl: 'https://127.0.0.1:8545',
      },
    });
    expect(ssrfRes.status).toBe(400);
    expect(ssrfRes.body.error?.code).toBe('SSRF_BLOCKED');

    // 2. Attempting to publish an unverified token must fail cleanly
    const assetUuid = '22222222-2222-4222-8222-222222222222';
    mockPrisma.stakingAsset.findUnique.mockResolvedValue({
      id: assetUuid,
      ticker: 'VLTS',
      tokenType: 'CONTRACT',
      isVerified: false,
      isPublished: false,
    });
    const pubUnverified = await invokeApp(app, {
      method: 'POST',
      url: `/api/v1/admin/web3/tokens/${assetUuid}/publish`,
      headers: { authorization: `Bearer ${token}` },
      body: { allowNewStaking: true },
    });
    expect(pubUnverified.status).toBe(400);
    expect(pubUnverified.body.error?.code).toBe('TOKEN_VERIFICATION_REQUIRED');

    // 3. Disabling a coin stops publishing & new staking while preserving unstaking & reward claim
    const prevAsset = {
      id: assetUuid,
      ticker: 'VLTS',
      isPublished: true,
      allowNewStaking: true,
      allowUnstaking: true,
      allowRewardClaim: true,
    };
    mockPrisma.stakingAsset.findUnique.mockResolvedValue(prevAsset);
    mockPrisma.stakingAsset.update.mockImplementation(async ({ data }: any) => ({
      ...prevAsset,
      ...data,
    }));
    const disableRes = await invokeApp(app, {
      method: 'POST',
      url: `/api/v1/admin/web3/tokens/${assetUuid}/disable`,
      headers: { authorization: `Bearer ${token}` },
      body: { pauseStaking: true },
    });
    expect(disableRes.status).toBe(200);
    expect(disableRes.body.data.isPublished).toBe(false);
    expect(disableRes.body.data.allowNewStaking).toBe(false);
    expect(disableRes.body.data.allowUnstaking).toBe(true);
    expect(disableRes.body.data.allowRewardClaim).toBe(true);
  });
});
