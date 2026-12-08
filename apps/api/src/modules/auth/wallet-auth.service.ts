import { ChainEcosystem } from '@prisma/client';
import { generateSiweNonce } from 'viem/siwe';
import { generateOpaqueToken, hashToken, signCsrfToken } from '../../config/crypto';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { triggerBackgroundWalletSync } from '../wallets/wallet-sync.service';
import { getWalletAuthVerifier } from './wallet-verifier';

const NONCE_TTL_MS = 5 * 60 * 1000;

export function normalizeChainAddress(address: string, chainType: ChainEcosystem): {
  normalized: string;
  checksum: string;
} {
  return getWalletAuthVerifier(chainType).normalizeAddress(address);
}

function resolveAllowedHostAndUri(originHeader?: string): { domain: string; uri: string } {
  const fallbackUrl = new URL(env.FRONTEND_URL);
  if (!originHeader) {
    return { domain: fallbackUrl.host, uri: fallbackUrl.origin };
  }
  try {
    const parsed = new URL(originHeader);
    // Allow configured FRONTEND_URL or local dev loopback origins
    if (
      parsed.host === fallbackUrl.host ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    ) {
      return { domain: parsed.host, uri: parsed.origin };
    }
  } catch {
    // Fall through to strict FRONTEND_URL
  }
  return { domain: fallbackUrl.host, uri: fallbackUrl.origin };
}

export async function issueWalletNonce(params: {
  address: string;
  chainType: ChainEcosystem;
  chainId?: number;
  ipAddress?: string;
  originHeader?: string;
}): Promise<{ nonce: string; message: string; expiresAt: string; domain: string }> {
  const verifier = getWalletAuthVerifier(params.chainType);
  const { normalized, checksum } = verifier.normalizeAddress(params.address);
  const { domain, uri } = resolveAllowedHostAndUri(params.originHeader);
  const nonce = generateSiweNonce();
  const issuedAt = new Date();
  const expiresAt = new Date(issuedAt.getTime() + NONCE_TTL_MS);

  const message = verifier.buildChallengeMessage({
    address: normalized,
    checksum,
    chainId: params.chainId,
    domain,
    nonce,
    uri,
    issuedAt,
    expiresAt,
  });

  await prisma.walletAuthNonce.create({
    data: {
      nonce,
      address: normalized,
      chainType: params.chainType,
      chainId: params.chainType === ChainEcosystem.EVM ? (params.chainId ?? 1) : null,
      domain,
      message,
      ipAddress: params.ipAddress ?? null,
      expiresAt,
    },
  });

  return {
    nonce,
    message,
    expiresAt: expiresAt.toISOString(),
    domain,
  };
}

export async function verifyAndConsumeWalletSignature(params: {
  address: string;
  chainType: ChainEcosystem;
  message: string;
  signature: string;
  publicKey?: string;
  expectedDomain?: string;
}): Promise<{ normalized: string; checksum: string; nonce: string }> {
  const verifier = getWalletAuthVerifier(params.chainType);
  const { normalized, checksum } = verifier.normalizeAddress(params.address);
  const { nonce: nonceFromMessage, domain: parsedDomain } = verifier.parseChallengeMetadata(params.message);

  const nonceRow = await prisma.walletAuthNonce.findUnique({
    where: { nonce: nonceFromMessage },
  });

  if (!nonceRow) {
    throw new AppError(401, 'WALLET_NONCE_INVALID', 'Authentication nonce not found.');
  }
  if (nonceRow.consumedAt) {
    throw new AppError(401, 'WALLET_NONCE_REPLAYED', 'Authentication signature/nonce was already used.');
  }
  if (nonceRow.expiresAt.getTime() <= Date.now()) {
    throw new AppError(401, 'WALLET_NONCE_EXPIRED', 'Authentication nonce has expired. Please request a new one.');
  }
  if (nonceRow.address !== normalized || nonceRow.chainType !== params.chainType) {
    throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Wallet address mismatch.');
  }
  if ((params.expectedDomain && nonceRow.domain !== params.expectedDomain) || parsedDomain !== nonceRow.domain) {
    throw new AppError(401, 'WALLET_DOMAIN_MISMATCH', 'Authentication domain mismatch.');
  }
  if (params.message.trim() !== nonceRow.message.trim()) {
    throw new AppError(401, 'WALLET_SIGNATURE_INVALID', 'Signed message payload does not match server challenge.');
  }

  const validSig = await verifier.verifySignature({
    normalized,
    checksum,
    message: params.message,
    signature: params.signature,
    publicKey: params.publicKey,
    expectedDomain: nonceRow.domain,
    expectedNonce: nonceRow.nonce,
  });

  if (!validSig) {
    throw new AppError(401, 'WALLET_SIGNATURE_INVALID', `${params.chainType} wallet signature verification failed.`);
  }

  // Single-use atomic consumption to block concurrent replay attacks
  const consumed = await prisma.walletAuthNonce.updateMany({
    where: { id: nonceRow.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (consumed.count !== 1) {
    throw new AppError(401, 'WALLET_NONCE_REPLAYED', 'Authentication nonce has already been consumed.');
  }

  return { normalized, checksum, nonce: nonceRow.nonce };
}

export async function loginWithVerifiedWallet(params: {
  address: string;
  chainType: ChainEcosystem;
  message: string;
  signature: string;
  publicKey?: string;
  walletProvider: string;
  ipAddress?: string;
  userAgent?: string;
  originHeader?: string;
}) {
  const { domain } = resolveAllowedHostAndUri(params.originHeader);
  const verified = await verifyAndConsumeWalletSignature({
    address: params.address,
    chainType: params.chainType,
    message: params.message,
    signature: params.signature,
    publicKey: params.publicKey,
    expectedDomain: domain,
  });

  const existingWallet = await prisma.userWallet.findUnique({
    where: {
      chainType_address: {
        chainType: params.chainType,
        address: verified.normalized,
      },
    },
    include: { user: true },
  });

  let userRefId: string;
  const now = new Date();

  if (existingWallet) {
    if (existingWallet.user.accountStatus === 'SUSPENDED') {
      throw new AppError(403, 'ACCOUNT_SUSPENDED', 'This account has been suspended by an administrator.');
    }
    userRefId = existingWallet.userRefId;
    await prisma.$transaction([
      prisma.userWallet.update({
        where: { id: existingWallet.id },
        data: { lastUsedAt: now, walletProvider: params.walletProvider },
      }),
      prisma.exchangeUserReference.update({
        where: { id: userRefId },
        data: { lastLoginAt: now, lastSyncedAt: now },
      }),
      prisma.walletAuthEvent.create({
        data: {
          userRefId,
          chainType: params.chainType,
          address: verified.normalized,
          walletProvider: params.walletProvider,
          eventType: 'LOGIN',
          ipAddress: params.ipAddress ?? null,
          userAgent: params.userAgent ?? null,
        },
      }),
    ]);
  } else {
    const shortAddr = `${verified.checksum.slice(0, 6)}...${verified.checksum.slice(-4)}`;
    const exchangeUserId = `wallet:${params.chainType.toLowerCase()}:${verified.normalized}`;
    const createdUser = await prisma.exchangeUserReference.create({
      data: {
        exchangeUserId,
        email: `${verified.normalized.slice(0, 14)}@wallet.mylorastake.local`,
        fullName: shortAddr,
        countryCode: 'INTL',
        kycStatus: 'VERIFIED',
        accountStatus: 'ACTIVE',
        authMethod: 'WALLET',
        primaryWalletAddress: verified.checksum,
        primaryChainType: params.chainType,
        lastLoginAt: now,
        wallets: {
          create: {
            chainType: params.chainType,
            address: verified.normalized,
            checksumAddress: verified.checksum,
            walletProvider: params.walletProvider,
            isPrimary: true,
            lastUsedAt: now,
          },
        },
        walletAuthEvents: {
          create: {
            chainType: params.chainType,
            address: verified.normalized,
            walletProvider: params.walletProvider,
            eventType: 'LOGIN',
            ipAddress: params.ipAddress ?? null,
            userAgent: params.userAgent ?? null,
          },
        },
      },
    });
    userRefId = createdUser.id;
  }

  const rawSessionToken = generateOpaqueToken(32);
  const csrfToken = signCsrfToken(env.CSRF_SECRET, hashToken(rawSessionToken));
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_MINUTES * 60 * 1000);

  await prisma.ssoSession.create({
    data: {
      userRefId,
      jtiHash: hashToken(`wallet:${verified.nonce}:${rawSessionToken.slice(0, 12)}`),
      tokenHash: hashToken(rawSessionToken),
      ipAddress: params.ipAddress ?? null,
      userAgent: params.userAgent ?? null,
      expiresAt,
    },
  });

  if (existingWallet) {
    triggerBackgroundWalletSync(userRefId, existingWallet.id);
  } else if (process.env.NODE_ENV !== 'test' && !process.env.VITEST) {
    const newWallet = await prisma.userWallet.findFirst({
      where: { userRefId, chainType: params.chainType, address: verified.normalized },
      select: { id: true },
    });
    if (newWallet) triggerBackgroundWalletSync(userRefId, newWallet.id);
  }

  return {
    userRefId,
    address: verified.checksum,
    chainType: params.chainType,
    rawSessionToken,
    csrfToken,
    expiresAt,
  };
}

export async function linkAdditionalWallet(params: {
  userRefId: string;
  address: string;
  chainType: ChainEcosystem;
  message: string;
  signature: string;
  publicKey?: string;
  walletProvider: string;
  label?: string;
  ipAddress?: string;
  userAgent?: string;
  originHeader?: string;
}) {
  const { domain } = resolveAllowedHostAndUri(params.originHeader);
  const verified = await verifyAndConsumeWalletSignature({
    address: params.address,
    chainType: params.chainType,
    message: params.message,
    signature: params.signature,
    publicKey: params.publicKey,
    expectedDomain: domain,
  });

  const linked = await prisma.$transaction(async (tx) => {
    const clash = await tx.userWallet.findUnique({
      where: {
        chainType_address: {
          chainType: params.chainType,
          address: verified.normalized,
        },
      },
    });

    if (clash && clash.userRefId !== params.userRefId) {
      throw new AppError(409, 'WALLET_ALREADY_LINKED', 'This wallet is already linked to another MyloraStake account.');
    }

    if (clash) {
      return clash;
    }

    const existingCount = await tx.userWallet.count({ where: { userRefId: params.userRefId } });
    const wallet = await tx.userWallet.create({
      data: {
        userRefId: params.userRefId,
        chainType: params.chainType,
        address: verified.normalized,
        checksumAddress: verified.checksum,
        walletProvider: params.walletProvider,
        label: params.label ?? null,
        isPrimary: existingCount === 0,
        lastUsedAt: new Date(),
      },
    });

    if (existingCount === 0) {
      await tx.exchangeUserReference.update({
        where: { id: params.userRefId },
        data: {
          primaryWalletAddress: verified.checksum,
          primaryChainType: params.chainType,
        },
      });
    }

    await tx.walletAuthEvent.create({
      data: {
        userRefId: params.userRefId,
        chainType: params.chainType,
        address: verified.normalized,
        walletProvider: params.walletProvider,
        eventType: 'LINK',
        ipAddress: params.ipAddress ?? null,
        userAgent: params.userAgent ?? null,
      },
    });

    return wallet;
  });

  triggerBackgroundWalletSync(params.userRefId, linked.id);
  return linked;
}
