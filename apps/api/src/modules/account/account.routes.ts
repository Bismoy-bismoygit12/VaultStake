import { Router } from 'express';
import { ChainEcosystem } from '@prisma/client';
import { z } from 'zod';
import {
  termsAcceptanceSchema,
  userPreferencesSchema,
} from '@staking/shared';
import { SOCKET_EVENTS } from '@staking/shared';
import { exchangeAdapter } from '../../adapters/exchange';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { sensitiveFinancialRateLimiter } from '../../middleware/rateLimit';
import { paramStr, validateBody } from '../../middleware/validate';
import { emitToUser } from '../../sockets';
import { linkAdditionalWallet } from '../auth/wallet-auth.service';
import { triggerBackgroundWalletSync } from '../wallets/wallet-sync.service';

export const accountRouter = Router();

accountRouter.get('/me', requireUserAuth, async (req, res, next) => {
  try {
    const userAuth = req.userAuth!;

    // Sync fresh profile from Exchange API when reachable
    let freshProfile = null;
    try {
      freshProfile = await exchangeAdapter.getUserProfile(userAuth.exchangeUserId);
      await prisma.exchangeUserReference.update({
        where: { id: userAuth.userRefId },
        data: {
          email: freshProfile.email,
          fullName: freshProfile.fullName,
          countryCode: freshProfile.countryCode,
          kycStatus: freshProfile.kycStatus,
          accountStatus: freshProfile.accountStatus,
          lastSyncedAt: new Date(),
        },
      });
    } catch {
      // Fall back to latest persisted snapshot if exchange profile sync transiently fails
    }

    const userRecord = await prisma.exchangeUserReference.findUniqueOrThrow({
      where: { id: userAuth.userRefId },
      include: {
        userPreference: true,
        termsAcceptances: { orderBy: { acceptedAt: 'desc' }, take: 1 },
        wallets: { orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }] },
      },
    });

    const restrictedCountry = await prisma.restrictedCountry.findFirst({
      where: { countryCode: userRecord.countryCode, isActive: true },
    });

    const eligibleToStake =
      userRecord.kycStatus === 'VERIFIED' &&
      userRecord.accountStatus === 'ACTIVE' &&
      !userRecord.isStakingRestricted &&
      !restrictedCountry;

    res.json({
      success: true,
      data: {
        id: userRecord.id,
        exchangeUserId: userRecord.exchangeUserId,
        email: userRecord.email,
        fullName: userRecord.fullName,
        countryCode: userRecord.countryCode,
        kycStatus: userRecord.kycStatus,
        accountStatus: userRecord.accountStatus,
        isStakingRestricted: userRecord.isStakingRestricted,
        restrictionReason: userRecord.restrictionReason,
        countryRestricted: Boolean(restrictedCountry),
        countryRestrictionReason: restrictedCountry?.reason ?? null,
        eligibleToStake,
        authMethod: userRecord.authMethod,
        primaryWalletAddress: userRecord.primaryWalletAddress,
        primaryChainType: userRecord.primaryChainType,
        lastLoginAt: userRecord.lastLoginAt?.toISOString() ?? null,
        createdAt: userRecord.createdAt.toISOString(),
        wallets: userRecord.wallets.map((w) => ({
          id: w.id,
          chainType: w.chainType,
          address: w.address,
          checksumAddress: w.checksumAddress,
          walletProvider: w.walletProvider,
          label: w.label,
          isPrimary: w.isPrimary,
          verifiedAt: w.verifiedAt.toISOString(),
          lastUsedAt: w.lastUsedAt?.toISOString() ?? null,
        })),
        termsAccepted: userRecord.termsAcceptances.length > 0,
        latestTermsAcceptance: userRecord.termsAcceptances[0] ?? null,
        preferences: userRecord.userPreference ?? {
          theme: 'dark',
          locale: 'en',
          onboardingCompleted: false,
        },
        exchangeLinks: {
          depositUrl: exchangeAdapter.getDepositUrl(),
          kycUrl: exchangeAdapter.getKycUrl(),
          supportUrl: exchangeAdapter.getSupportTicketUrl({
            exchangeUserId: userRecord.exchangeUserId,
          }),
        },
      },
    });
  } catch (err) {
    next(err);
  }
});

accountRouter.post(
  '/terms-acceptance',
  requireUserAuth,
  validateBody(termsAcceptanceSchema),
  async (req, res, next) => {
    try {
      const { termsVersion, riskVersion } = req.body as {
        termsVersion: string;
        riskVersion: string;
      };
      const record = await prisma.termsAcceptance.upsert({
        where: {
          userRefId_termsVersion_riskVersion: {
            userRefId: req.userAuth!.userRefId,
            termsVersion,
            riskVersion,
          },
        },
        update: {
          acceptedAt: new Date(),
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        },
        create: {
          userRefId: req.userAuth!.userRefId,
          termsVersion,
          riskVersion,
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        },
      });

      res.status(201).json({ success: true, data: record });
    } catch (err) {
      next(err);
    }
  }
);

accountRouter.patch(
  '/preferences',
  requireUserAuth,
  validateBody(userPreferencesSchema),
  async (req, res, next) => {
    try {
      const body = req.body as { theme?: string; locale?: string };
      const pref = await prisma.userPreference.upsert({
        where: { userRefId: req.userAuth!.userRefId },
        update: {
          ...(body.theme ? { theme: body.theme } : {}),
          ...(body.locale ? { locale: body.locale } : {}),
        },
        create: {
          userRefId: req.userAuth!.userRefId,
          theme: body.theme ?? 'dark',
          locale: body.locale ?? 'en',
        },
      });
      res.json({ success: true, data: pref });
    } catch (err) {
      next(err);
    }
  }
);

accountRouter.post('/onboarding/complete', requireUserAuth, async (req, res, next) => {
  try {
    const pref = await prisma.userPreference.upsert({
      where: { userRefId: req.userAuth!.userRefId },
      update: { onboardingCompleted: true },
      create: {
        userRefId: req.userAuth!.userRefId,
        onboardingCompleted: true,
      },
    });
    res.json({ success: true, data: pref });
  } catch (err) {
    next(err);
  }
});

// ----------------------------------------------------------------------------
// MULTI-WALLET ACCOUNT MANAGEMENT
// ----------------------------------------------------------------------------
accountRouter.get('/wallets', requireUserAuth, async (req, res, next) => {
  try {
    const [wallets, authHistory] = await Promise.all([
      prisma.userWallet.findMany({
        where: { userRefId: req.userAuth!.userRefId },
        orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
      }),
      prisma.walletAuthEvent.findMany({
        where: { userRefId: req.userAuth!.userRefId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);
    res.json({ success: true, data: { wallets, authHistory } });
  } catch (err) {
    next(err);
  }
});

const linkWalletSchema = z.object({
  address: z.string().trim().min(20).max(128),
  chainType: z.enum(['EVM', 'SOLANA', 'COSMOS']),
  message: z.string().min(10).max(4096),
  signature: z.string().min(32).max(2048),
  publicKey: z.string().trim().min(20).max(256).optional(),
  walletProvider: z.string().trim().min(2).max(64).default('injected'),
  label: z.string().trim().max(48).optional(),
});

accountRouter.post(
  '/wallets/link',
  requireUserAuth,
  sensitiveFinancialRateLimiter,
  validateBody(linkWalletSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof linkWalletSchema>;
      const wallet = await linkAdditionalWallet({
        userRefId: req.userAuth!.userRefId,
        address: body.address,
        chainType: ChainEcosystem[body.chainType],
        message: body.message,
        signature: body.signature,
        publicKey: body.publicKey,
        walletProvider: body.walletProvider,
        label: body.label,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') ?? undefined,
        originHeader: req.get('origin') ?? undefined,
      });
      emitToUser(req.userAuth!.userRefId, SOCKET_EVENTS.WALLET_LIST_UPDATED, { walletId: wallet.id });
      res.status(201).json({ success: true, data: wallet });
    } catch (err) {
      next(err);
    }
  }
);

const linkReadonlyWalletSchema = z.object({
  address: z.string().trim().min(20).max(128),
  chainType: z.enum(['BITCOIN', 'CARDANO', 'POLKADOT']),
  walletProvider: z.string().trim().min(2).max(64).default('readonly'),
  label: z.string().trim().max(48).optional(),
});

function validateAndNormalizeReadonlyAddress(
  chainType: 'BITCOIN' | 'CARDANO' | 'POLKADOT',
  address: string
): { normalized: string; checksum: string } {
  const trimmed = address.trim();
  if (chainType === 'BITCOIN') {
    const isBech32 = /^(bc1|tb1)[ac-hj-np-z02-9]{11,71}$/i.test(trimmed);
    const isLegacyOrP2sh = /^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/.test(trimmed);
    if (!isBech32 && !isLegacyOrP2sh) {
      throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Bitcoin address format.');
    }
    return isBech32
      ? { normalized: trimmed.toLowerCase(), checksum: trimmed.toLowerCase() }
      : { normalized: trimmed, checksum: trimmed };
  }
  if (chainType === 'CARDANO') {
    if (!/^addr1[0-9a-z]{20,110}$/i.test(trimmed)) {
      throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Cardano Shelley address (expected addr1...).');
    }
    return { normalized: trimmed.toLowerCase(), checksum: trimmed.toLowerCase() };
  }
  // POLKADOT SS58
  if (!/^[1-9A-HJ-NP-Za-km-z]{45,50}$/.test(trimmed)) {
    throw new AppError(400, 'INVALID_WALLET_ADDRESS', 'Invalid Polkadot SS58 address format.');
  }
  return { normalized: trimmed, checksum: trimmed };
}

/**
 * Links a read-only external address for ecosystems without SIWE/ADR-036 login (Bitcoin, Cardano, Polkadot).
 * Strictly requires an authenticated user session; never grants authentication.
 */
accountRouter.post(
  '/wallets/link-readonly',
  requireUserAuth,
  sensitiveFinancialRateLimiter,
  validateBody(linkReadonlyWalletSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof linkReadonlyWalletSchema>;
      const chainEcosystem = ChainEcosystem[body.chainType];
      const { normalized, checksum } = validateAndNormalizeReadonlyAddress(body.chainType, body.address);

      const existing = await prisma.userWallet.findFirst({
        where: { chainType: chainEcosystem, address: normalized },
      });

      if (existing && existing.userRefId !== req.userAuth!.userRefId) {
        throw new AppError(
          409,
          'WALLET_ALREADY_LINKED',
          'This blockchain address is already linked to another MyloraStake account.'
        );
      }

      const wallet = existing
        ? await prisma.userWallet.update({
            where: { id: existing.id },
            data: {
              walletProvider: body.walletProvider,
              ...(body.label ? { label: body.label } : {}),
              lastUsedAt: new Date(),
            },
          })
        : await prisma.$transaction(async (tx) => {
            const created = await tx.userWallet.create({
              data: {
                userRefId: req.userAuth!.userRefId,
                chainType: chainEcosystem,
                address: normalized,
                checksumAddress: checksum,
                walletProvider: body.walletProvider,
                label: body.label ?? `${body.chainType} Wallet`,
                isPrimary: false,
                lastUsedAt: new Date(),
              },
            });
            await tx.walletAuthEvent.create({
              data: {
                userRefId: req.userAuth!.userRefId,
                chainType: chainEcosystem,
                address: normalized,
                walletProvider: body.walletProvider,
                eventType: 'LINK_READONLY',
                ipAddress: req.ip ?? null,
                userAgent: req.get('user-agent') ?? null,
              },
            });
            return created;
          });

      triggerBackgroundWalletSync(req.userAuth!.userRefId, wallet.id);
      emitToUser(req.userAuth!.userRefId, SOCKET_EVENTS.WALLET_LIST_UPDATED, { walletId: wallet.id });
      res.status(existing ? 200 : 201).json({ success: true, data: wallet });
    } catch (err) {
      next(err);
    }
  }
);

accountRouter.patch('/wallets/:walletId/primary', requireUserAuth, async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    const target = await prisma.userWallet.findFirst({
      where: { id: walletId, userRefId: req.userAuth!.userRefId },
    });
    if (!target) throw new AppError(404, 'WALLET_NOT_FOUND', 'Connected wallet not found.');

    await prisma.$transaction([
      prisma.userWallet.updateMany({
        where: { userRefId: req.userAuth!.userRefId },
        data: { isPrimary: false },
      }),
      prisma.userWallet.update({
        where: { id: walletId },
        data: { isPrimary: true },
      }),
      prisma.exchangeUserReference.update({
        where: { id: req.userAuth!.userRefId },
        data: {
          primaryWalletAddress: target.checksumAddress,
          primaryChainType: target.chainType,
        },
      }),
      prisma.walletAuthEvent.create({
        data: {
          userRefId: req.userAuth!.userRefId,
          chainType: target.chainType,
          address: target.address,
          walletProvider: target.walletProvider,
          eventType: 'SET_PRIMARY',
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        },
      }),
    ]);

    emitToUser(req.userAuth!.userRefId, SOCKET_EVENTS.WALLET_LIST_UPDATED, { primaryWalletId: walletId });
    res.json({ success: true, data: { primaryWalletId: walletId } });
  } catch (err) {
    next(err);
  }
});

accountRouter.delete('/wallets/:walletId', requireUserAuth, async (req, res, next) => {
  try {
    const walletId = paramStr(req.params.walletId);
    await prisma.$transaction(async (tx) => {
      const target = await tx.userWallet.findFirst({
        where: { id: walletId, userRefId: req.userAuth!.userRefId },
      });
      if (!target) throw new AppError(404, 'WALLET_NOT_FOUND', 'Connected wallet not found.');

      const total = await tx.userWallet.count({ where: { userRefId: req.userAuth!.userRefId } });
      if (total <= 1) {
        throw new AppError(
          400,
          'CANNOT_REMOVE_LAST_WALLET',
          'Cannot unlink the last wallet from a wallet-authenticated account; use Logout to disconnect instead.'
        );
      }

      await tx.userWallet.delete({ where: { id: walletId } });
      await tx.walletAuthEvent.create({
        data: {
          userRefId: req.userAuth!.userRefId,
          chainType: target.chainType,
          address: target.address,
          walletProvider: target.walletProvider,
          eventType: 'UNLINK',
          ipAddress: req.ip ?? null,
          userAgent: req.get('user-agent') ?? null,
        },
      });

      if (target.isPrimary) {
        const nextPrimary = await tx.userWallet.findFirst({
          where: { userRefId: req.userAuth!.userRefId },
          orderBy: { createdAt: 'asc' },
        });
        if (nextPrimary) {
          await tx.userWallet.update({ where: { id: nextPrimary.id }, data: { isPrimary: true } });
          await tx.exchangeUserReference.update({
            where: { id: req.userAuth!.userRefId },
            data: {
              primaryWalletAddress: nextPrimary.checksumAddress,
              primaryChainType: nextPrimary.chainType,
            },
          });
        }
      }
    });

    emitToUser(req.userAuth!.userRefId, SOCKET_EVENTS.WALLET_LIST_UPDATED, { removedWalletId: walletId });
    res.json({ success: true, data: { removed: true } });
  } catch (err) {
    next(err);
  }
});
