import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { privateKeyToAccount } from 'viem/accounts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nonceStore = vi.hoisted(() => new Map<string, any>());

const mockPrisma = vi.hoisted(() => ({
  walletAuthNonce: {
    create: vi.fn(async ({ data }: any) => {
      const row = { id: `nonce-${nonceStore.size + 1}`, ...data, consumedAt: null };
      nonceStore.set(data.nonce, row);
      return row;
    }),
    findUnique: vi.fn(async ({ where }: any) => {
      return nonceStore.get(where.nonce) ?? null;
    }),
    updateMany: vi.fn(async ({ where, data }: any) => {
      for (const row of nonceStore.values()) {
        if (row.id === where.id && row.consumedAt === null) {
          row.consumedAt = data.consumedAt;
          return { count: 1 };
        }
      }
      return { count: 0 };
    }),
  },
}));

vi.mock('../src/config/prisma', () => ({ prisma: mockPrisma }));

import {
  issueWalletNonce,
  normalizeChainAddress,
  verifyAndConsumeWalletSignature,
} from '../src/modules/auth/wallet-auth.service';

describe('Real Crypto Wallet Authentication (SIWE & Solana Ed25519)', () => {
  beforeEach(() => {
    nonceStore.clear();
    vi.clearAllMocks();
  });

  it('rejects malformed EVM and Solana wallet addresses', () => {
    expect(() => normalizeChainAddress('not-an-address', 'EVM')).toThrow();
    expect(() => normalizeChainAddress('0x1234', 'EVM')).toThrow();
    expect(() => normalizeChainAddress('invalid-sol-key', 'SOLANA')).toThrow();
  });

  it('verifies a genuine EIP-4361 SIWE signature and blocks nonce replay', async () => {
    const account = privateKeyToAccount(
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );

    const issued = await issueWalletNonce({
      address: account.address,
      chainType: 'EVM',
      chainId: 11155111,
      ipAddress: '127.0.0.1',
    });

    expect(issued.message).toContain(account.address);
    expect(issued.message).toContain(issued.nonce);

    const signature = await account.signMessage({ message: issued.message });

    const verified = await verifyAndConsumeWalletSignature({
      address: account.address,
      chainType: 'EVM',
      message: issued.message,
      signature,
      expectedDomain: issued.domain,
    });

    expect(verified.checksum).toBe(account.address);
    expect(verified.nonce).toBe(issued.nonce);

    // Replay attempt using same signature & nonce MUST fail
    await expect(
      verifyAndConsumeWalletSignature({
        address: account.address,
        chainType: 'EVM',
        message: issued.message,
        signature,
        expectedDomain: issued.domain,
      }),
    ).rejects.toThrow(/already used|already been consumed/i);
  });

  it('rejects tampered SIWE payload or wrong signer address', async () => {
    const signerA = privateKeyToAccount(
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );
    const signerB = privateKeyToAccount(
      '0xabcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789',
    );

    const issued = await issueWalletNonce({
      address: signerA.address,
      chainType: 'EVM',
      chainId: 1,
    });

    const sigFromWrongWallet = await signerB.signMessage({ message: issued.message });
    await expect(
      verifyAndConsumeWalletSignature({
        address: signerA.address,
        chainType: 'EVM',
        message: issued.message,
        signature: sigFromWrongWallet,
      }),
    ).rejects.toThrow(/verification failed/i);
  });

  it('rejects expired wallet authentication nonces', async () => {
    const account = privateKeyToAccount(
      '0x0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    );

    const issued = await issueWalletNonce({
      address: account.address,
      chainType: 'EVM',
      chainId: 1,
    });

    const row = nonceStore.get(issued.nonce);
    row.expiresAt = new Date(Date.now() - 10_000);
    const sig = await account.signMessage({ message: issued.message });

    await expect(
      verifyAndConsumeWalletSignature({
        address: account.address,
        chainType: 'EVM',
        message: issued.message,
        signature: sig,
      }),
    ).rejects.toThrow(/expired/i);
  });

  it('verifies a genuine Solana Ed25519 signature and rejects invalid signatures', async () => {
    const kp = nacl.sign.keyPair();
    const address = bs58.encode(kp.publicKey);

    const issued = await issueWalletNonce({
      address,
      chainType: 'SOLANA',
    });

    const sigBytes = nacl.sign.detached(new TextEncoder().encode(issued.message), kp.secretKey);
    const sigBase58 = bs58.encode(sigBytes);

    const verified = await verifyAndConsumeWalletSignature({
      address,
      chainType: 'SOLANA',
      message: issued.message,
      signature: sigBase58,
    });

    expect(verified.checksum).toBe(address);

    // Invalid signature from another Solana keypair fails
    const otherKp = nacl.sign.keyPair();
    const issued2 = await issueWalletNonce({ address, chainType: 'SOLANA' });
    const wrongSig = bs58.encode(
      nacl.sign.detached(new TextEncoder().encode(issued2.message), otherKp.secretKey),
    );
    await expect(
      verifyAndConsumeWalletSignature({
        address,
        chainType: 'SOLANA',
        message: issued2.message,
        signature: wrongSig,
      }),
    ).rejects.toThrow(/verification failed/i);
  });
});
