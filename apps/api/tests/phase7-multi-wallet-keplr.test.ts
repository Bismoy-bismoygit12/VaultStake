import { IncomingMessage, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type { Express } from 'express';
import { secp256k1 } from '@noble/curves/secp256k1';
import { ripemd160 } from '@noble/hashes/ripemd160';
import { sha256 } from '@noble/hashes/sha256';
import { bech32 } from '@scure/base';
import { ChainEcosystem } from '@prisma/client';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { privateKeyToAccount } from 'viem/accounts';

const state = vi.hoisted(() => ({
  nonces: new Map<string, any>(),
  users: new Map<string, any>(),
  wallets: new Map<string, any>(),
  sessions: new Map<string, any>(),
  events: [] as any[],
  networks: new Map<string, any>(),
  rpcs: [] as any[],
}));

const mockPrisma = vi.hoisted(() => {
  const client: any = {
    walletAuthNonce: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `nonce-${state.nonces.size + 1}`, ...data, consumedAt: null };
        state.nonces.set(data.nonce, row);
        return row;
      }),
      findUnique: vi.fn(async ({ where }: any) => state.nonces.get(where.nonce) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        for (const row of state.nonces.values()) {
          if (row.id === where.id && row.consumedAt === null) {
            row.consumedAt = data.consumedAt;
            return { count: 1 };
          }
        }
        return { count: 0 };
      }),
    },
    userWallet: {
      findUnique: vi.fn(async ({ where }: any) => {
        const key = `${where.chainType_address.chainType}:${where.chainType_address.address}`;
        const w = state.wallets.get(key) ?? null;
        if (!w) return null;
        return { ...w, user: state.users.get(w.userRefId) };
      }),
      count: vi.fn(async ({ where }: any) => {
        let count = 0;
        for (const w of state.wallets.values()) {
          if (w.userRefId === where.userRefId) count += 1;
        }
        return count;
      }),
      create: vi.fn(async ({ data }: any) => {
        const w = { id: `wal-${state.wallets.size + 1}`, ...data, createdAt: new Date() };
        state.wallets.set(`${w.chainType}:${w.address}`, w);
        return w;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const [k, w] of state.wallets.entries()) {
          if (w.id === where.id) {
            const updated = { ...w, ...data };
            state.wallets.set(k, updated);
            return updated;
          }
        }
        return null;
      }),
    },
    exchangeUserReference: {
      create: vi.fn(async ({ data }: any) => {
        const id = `user-${state.users.size + 1}`;
        const user = {
          id,
          ...data,
          createdAt: new Date(),
        };
        state.users.set(id, user);
        if (data.wallets?.create) {
          const w = { id: `wal-${state.wallets.size + 1}`, userRefId: id, ...data.wallets.create };
          state.wallets.set(`${w.chainType}:${w.address}`, w);
        }
        return user;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        const u = state.users.get(where.id);
        if (!u) return null;
        const updated = { ...u, ...data };
        state.users.set(where.id, updated);
        return updated;
      }),
    },
    walletAuthEvent: {
      create: vi.fn(async ({ data }: any) => {
        state.events.push(data);
        return data;
      }),
    },
    ssoSession: {
      create: vi.fn(async ({ data }: any) => {
        const sess = { id: `sess-${state.sessions.size + 1}`, ...data, revokedAt: null, lastActivityAt: new Date() };
        state.sessions.set(data.tokenHash, sess);
        return sess;
      }),
      findUnique: vi.fn(async ({ where, include }: any) => {
        const sess = state.sessions.get(where.tokenHash);
        if (!sess) return null;
        return include?.user ? { ...sess, user: state.users.get(sess.userRefId) } : sess;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const [k, s] of state.sessions.entries()) {
          if (s.id === where.id) {
            const updated = { ...s, ...data };
            state.sessions.set(k, updated);
            return updated;
          }
        }
        return null;
      }),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    stakingNetwork: {
      findUnique: vi.fn(async ({ where }: any) => state.networks.get(where.code) ?? null),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `net-${state.networks.size + 1}`, chainId: null, chainIdentifier: null, bech32Prefix: null, ...data };
        state.networks.set(row.code, row);
        return row;
      }),
      update: vi.fn(async ({ where, data }: any) => {
        for (const [k, v] of state.networks.entries()) {
          if (v.id === where.id) {
            const updated = { ...v, ...data };
            state.networks.set(k, updated);
            return updated;
          }
        }
        return null;
      }),
    },
    blockchainRpcConfig: {
      count: vi.fn(async ({ where }: any) => state.rpcs.filter((r) => r.networkId === where.networkId).length),
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `rpc-${state.rpcs.length + 1}`, ...data };
        state.rpcs.push(row);
        return row;
      }),
    },
    stakingAsset: {
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
    $transaction: vi.fn(async (arg: any) => {
      if (typeof arg === 'function') return arg(client);
      return Promise.all(arg);
    }),
    $on: vi.fn(),
  };
  return client;
});

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import { createApp } from '../src/app';
import {
  buildCosmosAdr036SignDocBytes,
  getWalletAuthVerifier,
} from '../src/modules/auth/wallet-verifier';
import { CosmosChainAdapter, getChainAdapter } from '../src/modules/web3/chain-adapter';
import { bootstrapMultiChainCatalog } from '../src/modules/web3/chain-bootstrap.service';

async function invokeApp(
  app: Express,
  opts: {
    method: string;
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
  }
): Promise<{ status: number; headers: Record<string, string | string[]>; body: Record<string, any> }> {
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
        const hdrs: Record<string, string | string[]> = {};
        for (const [k, v] of Object.entries(res.getHeaders())) {
          if (v !== undefined) hdrs[k.toLowerCase()] = Array.isArray(v) ? v.map(String) : String(v);
        }
        resolve({
          status: res.statusCode,
          headers: hdrs,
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

function createMockKeplrIdentity(prefix = 'cosmos') {
  const privKey = secp256k1.utils.randomPrivateKey();
  const pubKey = secp256k1.getPublicKey(privKey, true);
  const addrBytes = ripemd160(sha256(pubKey));
  const address = bech32.encode(prefix, bech32.toWords(addrBytes));
  const pubKeyBase64 = Buffer.from(pubKey).toString('base64');

  function signArbitrary(message: string): { signature: string; pubKey: string } {
    const signDocBytes = buildCosmosAdr036SignDocBytes(address, message);
    const digest = sha256(signDocBytes);
    const sig = secp256k1.sign(digest, privKey);
    return {
      signature: Buffer.from(sig.toCompactRawBytes()).toString('base64'),
      pubKey: pubKeyBase64,
    };
  }

  return { privKey, pubKey, address, pubKeyBase64, signArbitrary };
}

describe('Phase 7 — Modular Multi-Wallet & Keplr Cosmos Authentication', () => {
  const app = createApp();

  beforeEach(() => {
    state.nonces.clear();
    state.users.clear();
    state.wallets.clear();
    state.sessions.clear();
    state.events.length = 0;
    state.networks.clear();
    state.rpcs.length = 0;
    vi.clearAllMocks();
  });

  it('normalizes EVM, Solana, and Cosmos Bech32 addresses and rejects invalid formats', () => {
    const evm = getWalletAuthVerifier(ChainEcosystem.EVM);
    const sol = getWalletAuthVerifier(ChainEcosystem.SOLANA);
    const cosmos = getWalletAuthVerifier(ChainEcosystem.COSMOS);

    expect(
      evm.normalizeAddress('0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266').checksum
    ).toBe('0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266');

    const kp = nacl.sign.keyPair();
    const solAddr = bs58.encode(kp.publicKey);
    expect(sol.normalizeAddress(solAddr).checksum).toBe(solAddr);

    const mockKeplr = createMockKeplrIdentity('cosmos');
    expect(cosmos.normalizeAddress(mockKeplr.address.toUpperCase()).checksum).toBe(
      mockKeplr.address
    );

    expect(() => cosmos.normalizeAddress('not-a-cosmos-address')).toThrow();
    expect(() => cosmos.normalizeAddress('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toThrow();
  });

  it('authenticates Cosmos Keplr wallet end-to-end via ADR-036 and links EVM + Solana wallets', async () => {
    const keplrUser = createMockKeplrIdentity('cosmos');

    // 1. Issue challenge nonce
    const nonceRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/nonce',
      body: { address: keplrUser.address, chainType: 'COSMOS' },
    });
    expect(nonceRes.status).toBe(200);

    const message = nonceRes.body.data.message as string;
    expect(message).toContain(keplrUser.address);
    expect(message).toContain('Keplr ADR-036');

    const signed = keplrUser.signArbitrary(message);

    // 2. Reject spoofed keypair trying to log into keplrUser.address
    const attacker = createMockKeplrIdentity('cosmos');
    const attackerSig = attacker.signArbitrary(message);
    const spoofRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/verify',
      body: {
        address: keplrUser.address,
        chainType: 'COSMOS',
        message,
        signature: attackerSig.signature,
        publicKey: attackerSig.pubKey,
        walletProvider: 'keplr',
      },
    });
    expect(spoofRes.status).toBe(401);

    // 3. Reject missing public key for COSMOS ADR-036
    const missingPubRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/verify',
      body: {
        address: keplrUser.address,
        chainType: 'COSMOS',
        message,
        signature: signed.signature,
        walletProvider: 'keplr',
      },
    });
    expect(missingPubRes.status).toBe(400);

    // 4. Verify legitimate Keplr signature and establish session + CSRF cookies
    const verifyRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/verify',
      body: {
        address: keplrUser.address,
        chainType: 'COSMOS',
        message,
        signature: signed.signature,
        publicKey: signed.pubKey,
        walletProvider: 'keplr',
      },
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.data.authenticated).toBe(true);
    expect(verifyRes.body.data.chainType).toBe('COSMOS');
    expect(verifyRes.body.data.address).toBe(keplrUser.address);

    const rawCookies = verifyRes.headers['set-cookie'];
    const cookieArr = Array.isArray(rawCookies) ? rawCookies : [String(rawCookies)];
    const cookieHeader = cookieArr.map((c) => c.split(';')[0]).join('; ');
    const csrfCookie = cookieArr.find((c) => c.startsWith('staking_csrf='));
    const csrfVal = csrfCookie?.split(';')[0]?.split('=').slice(1).join('=') ?? '';

    // 5. Block single-use nonce replay attack
    const replayRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/verify',
      body: {
        address: keplrUser.address,
        chainType: 'COSMOS',
        message,
        signature: signed.signature,
        publicKey: signed.pubKey,
        walletProvider: 'keplr',
      },
    });
    expect(replayRes.status).toBe(401);

    // 6. Link a Solana wallet & MetaMask EVM wallet to the same authenticated Keplr user
    const solKp = nacl.sign.keyPair();
    const solAddress = bs58.encode(solKp.publicKey);
    const solNonce = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/nonce',
      body: { address: solAddress, chainType: 'SOLANA' },
    });
    expect(solNonce.status).toBe(200);
    const solSig = bs58.encode(
      nacl.sign.detached(new TextEncoder().encode(solNonce.body.data.message), solKp.secretKey)
    );
    const linkSolRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/account/wallets/link',
      headers: {
        cookie: cookieHeader,
        'x-csrf-token': decodeURIComponent(csrfVal),
      },
      body: {
        address: solAddress,
        chainType: 'SOLANA',
        message: solNonce.body.data.message,
        signature: solSig,
        walletProvider: 'phantom',
      },
    });
    expect(linkSolRes.status).toBe(201);
    expect(linkSolRes.body.data.chainType).toBe('SOLANA');

    const evmAccount = privateKeyToAccount(
      '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
    );
    const evmNonce = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/auth/wallet/nonce',
      body: { address: evmAccount.address, chainType: 'EVM', chainId: 1 },
    });
    expect(evmNonce.status).toBe(200);
    const evmSig = await evmAccount.signMessage({ message: evmNonce.body.data.message });
    const linkEvmRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/v1/account/wallets/link',
      headers: {
        cookie: cookieHeader,
        'x-csrf-token': decodeURIComponent(csrfVal),
      },
      body: {
        address: evmAccount.address,
        chainType: 'EVM',
        message: evmNonce.body.data.message,
        signature: evmSig,
        walletProvider: 'metamask',
      },
    });
    expect(linkEvmRes.status).toBe(201);
    expect(linkEvmRes.body.data.chainType).toBe('EVM');
  });

  it('backfills legacy Cosmos row to COSMOS / cosmoshub-4 and registers CosmosChainAdapter', async () => {
    state.networks.set('COSMOS', {
      id: 'legacy-cosmos-id',
      code: 'COSMOS',
      name: 'Cosmos Hub',
      chainId: null,
      chainIdentifier: null,
      bech32Prefix: null,
      networkType: 'EVM',
      nativeDecimals: 18,
      supportedWalletsJson: ['metamask'],
    });

    await bootstrapMultiChainCatalog();

    const upgraded = state.networks.get('COSMOS');
    expect(upgraded.networkType).toBe('COSMOS');
    expect(upgraded.chainIdentifier).toBe('cosmoshub-4');
    expect(upgraded.bech32Prefix).toBe('cosmos');
    expect(upgraded.nativeDecimals).toBe(6);
    expect(upgraded.supportedWalletsJson).toEqual(['keplr']);

    const cosmosAdapter = getChainAdapter(ChainEcosystem.COSMOS);
    expect(cosmosAdapter.ecosystem).toBe(ChainEcosystem.COSMOS);

    // Mock fetch to verify CosmosChainAdapter LCD parsing & chain_id mismatch check
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          block: { header: { chain_id: 'osmosis-1', height: '123456' } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    );
    const mismatch = await CosmosChainAdapter.testRpcConnectivity(
      'https://cosmos-rest.publicnode.com',
      'cosmoshub-4'
    );
    expect(mismatch.ok).toBe(false);
    expect(mismatch.error).toContain('Chain ID mismatch');
    fetchSpy.mockRestore();
  });
});
