import { Router } from 'express';
import {
  AdminRoleType,
  ChainEcosystem,
  ChainNetworkStatus,
  Prisma,
  TokenAssetType,
  TokenRegistryStatus,
} from '@prisma/client';
import {
  SOCKET_EVENTS,
  validateStakingTiers,
  type StakingPoolTier,
} from '@staking/shared';
import { z } from 'zod';
import { assertSafeExternalUrl, decryptSensitiveValue, encryptSensitiveValue } from '../../config/crypto';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { emitToAdminRoles } from '../../sockets';
import { recordAdminAudit } from './admin.service';
import { syncSingleTokenMarketData } from '../market-data/token-market.service';
import { getChainAdapter } from '../web3/chain-adapter';
import { getActiveRpcUrlsForNetwork } from '../web3/chain-bootstrap.service';
import { verifySingleTransaction } from '../web3/onchain-monitor.service';
import {
  APPROVED_STAKING_ADAPTERS,
  getApprovedAdapterDefinition,
  verifyPoolContractCompatibility,
} from '../web3/staking-contract-adapter.service';
import {
  detectAndVerifyTokenOnChain,
  sanitizeTokenMetadataText,
} from '../web3/token-detector.service';

export const adminWeb3Router = Router();

async function enforceRpcSsrfGuard(rawUrl: string): Promise<void> {
  try {
    await assertSafeExternalUrl(rawUrl, {
      allowHttp: env.NODE_ENV !== 'production',
      resolveDns: true,
    });
  } catch (err) {
    throw new AppError(400, 'SSRF_BLOCKED', err instanceof Error ? err.message : 'Unsafe RPC URL rejected.');
  }
}

function deriveAddressExplorerTemplate(txTemplate: string, provided?: string | null): string | null {
  if (provided?.trim()) return provided.trim();
  if (txTemplate.includes('/tx/{txHash}')) {
    return txTemplate.replace('/tx/{txHash}', '/address/{address}');
  }
  return null;
}

// ----------------------------------------------------------------------------
// 1. BLOCKCHAIN NETWORK MANAGEMENT (SSRF-HARDENED, BACKUP RPCS, LOGS)
// ----------------------------------------------------------------------------
adminWeb3Router.get('/networks', async (_req, res, next) => {
  try {
    const networks = await prisma.stakingNetwork.findMany({
      include: {
        rpcConfigs: { orderBy: [{ priority: 'asc' }, { createdAt: 'asc' }] },
        verificationLogs: { orderBy: { createdAt: 'desc' }, take: 5 },
        _count: {
          select: {
            assets: true,
            stakingPools: true,
            transactionMonitors: true,
          },
        },
      },
      orderBy: [{ isTestnet: 'asc' }, { name: 'asc' }],
    });

    res.json({
      success: true,
      data: networks.map((n) => ({
        id: n.id,
        code: n.code,
        name: n.name,
        chainId: n.chainId,
        chainIdentifier: n.chainIdentifier,
        bech32Prefix: n.bech32Prefix,
        networkType: n.networkType,
        nativeCurrencyName: n.nativeCurrencyName,
        nativeCurrencySymbol: n.nativeCurrencySymbol,
        nativeDecimals: n.nativeDecimals,
        logoUrl: n.logoUrl,
        explorerTxUrlTemplate: n.explorerTxUrlTemplate,
        explorerAddressUrlTemplate: n.explorerAddressUrlTemplate,
        confirmationsRequired: n.confirmationsRequired,
        isTestnet: n.isTestnet,
        status: n.status,
        supportedWallets: n.supportedWalletsJson,
        rpcVerifiedAt: n.rpcVerifiedAt?.toISOString() ?? null,
        isUnderMaintenance: n.isUnderMaintenance,
        maintenanceMessage: n.maintenanceMessage,
        counts: n._count,
        rpcs: n.rpcConfigs.map((r) => ({
          id: r.id,
          label: r.label,
          priority: r.priority,
          isActive: r.isActive,
          lastLatencyMs: r.lastLatencyMs,
          lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
          lastError: r.lastError,
        })),
        recentLogs: n.verificationLogs.map((lg) => ({
          id: lg.id,
          rpcLabel: lg.rpcLabel,
          ok: lg.ok,
          returnedChainId: lg.returnedChainId,
          returnedChainKey: lg.returnedChainKey,
          blockNumber: lg.blockNumber,
          latencyMs: lg.latencyMs,
          errorReason: lg.errorReason,
          createdAt: lg.createdAt.toISOString(),
        })),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const createNetworkSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_]{2,32}$/),
  name: z.string().trim().min(2).max(64),
  chainId: z.number().int().positive().nullable().optional(),
  chainIdentifier: z.string().trim().max(64).nullable().optional(),
  bech32Prefix: z.string().trim().max(24).nullable().optional(),
  networkType: z.enum(['EVM', 'SOLANA', 'COSMOS']),
  nativeCurrencyName: z.string().trim().min(1).max(32),
  nativeCurrencySymbol: z.string().trim().min(1).max(16),
  nativeDecimals: z.number().int().min(1).max(18).default(18),
  rpcUrl: z.string().url(),
  backupRpcUrl: z.string().url().nullable().optional(),
  wsUrl: z.string().url().nullable().optional(),
  explorerTxUrlTemplate: z.string().min(10).max(255),
  explorerAddressUrlTemplate: z.string().max(255).nullable().optional(),
  logoUrl: z.string().optional().nullable(),
  confirmationsRequired: z.number().int().min(1).max(100).default(2),
  isTestnet: z.boolean().default(false),
  supportedWallets: z.array(z.string()).default(['metamask', 'trustwallet', 'safepal', 'walletconnect']),
});

adminWeb3Router.post(
  '/networks',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(createNetworkSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createNetworkSchema>;
      if (body.networkType === 'EVM' && !body.chainId) {
        throw new AppError(400, 'CHAIN_ID_REQUIRED', 'EVM networks require a numeric Chain ID.');
      }

      await enforceRpcSsrfGuard(body.rpcUrl);
      if (body.backupRpcUrl) await enforceRpcSsrfGuard(body.backupRpcUrl);
      if (body.wsUrl) await enforceRpcSsrfGuard(body.wsUrl.replace(/^wss?:/i, 'https:'));

      const initialStatus: ChainNetworkStatus = body.isTestnet ? 'TESTING' : 'INACTIVE';

      const created = await prisma.stakingNetwork.create({
        data: {
          code: body.code,
          name: body.name,
          chainId: body.chainId ?? null,
          chainIdentifier: body.chainIdentifier ?? (body.networkType === 'COSMOS' ? 'cosmoshub-4' : null),
          bech32Prefix: body.bech32Prefix ?? (body.networkType === 'COSMOS' ? 'cosmos' : null),
          networkType: body.networkType as ChainEcosystem,
          nativeCurrencyName: body.nativeCurrencyName,
          nativeCurrencySymbol: body.nativeCurrencySymbol,
          nativeDecimals: body.nativeDecimals,
          logoUrl: body.logoUrl ?? null,
          explorerTxUrlTemplate: body.explorerTxUrlTemplate,
          explorerAddressUrlTemplate: deriveAddressExplorerTemplate(
            body.explorerTxUrlTemplate,
            body.explorerAddressUrlTemplate
          ),
          confirmationsRequired: body.confirmationsRequired,
          isTestnet: body.isTestnet,
          status: initialStatus,
          supportedWalletsJson: body.supportedWallets,
          rpcConfigs: {
            create: [
              {
                label: 'Primary RPC',
                rpcUrlEnc: encryptSensitiveValue(body.rpcUrl),
                wsUrlEnc: body.wsUrl ? encryptSensitiveValue(body.wsUrl) : null,
                priority: 1,
                isActive: true,
              },
              ...(body.backupRpcUrl
                ? [
                    {
                      label: 'Backup RPC',
                      rpcUrlEnc: encryptSensitiveValue(body.backupRpcUrl),
                      wsUrlEnc: null,
                      priority: 2,
                      isActive: true,
                    },
                  ]
                : []),
            ],
          },
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'BLOCKCHAIN_NETWORK_CREATED',
        targetType: 'staking_network',
        targetId: created.id,
        newValue: { code: created.code, name: created.name, status: initialStatus },
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

const updateNetworkSchema = z.object({
  name: z.string().trim().min(2).max(64).optional(),
  logoUrl: z.string().nullable().optional(),
  nativeCurrencyName: z.string().trim().min(1).max(32).optional(),
  nativeCurrencySymbol: z.string().trim().min(1).max(16).optional(),
  nativeDecimals: z.number().int().min(1).max(18).optional(),
  explorerTxUrlTemplate: z.string().min(10).max(255).optional(),
  explorerAddressUrlTemplate: z.string().max(255).nullable().optional(),
  confirmationsRequired: z.number().int().min(1).max(100).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'MAINTENANCE', 'DEPRECATED', 'TESTING']).optional(),
  isUnderMaintenance: z.boolean().optional(),
  maintenanceMessage: z.string().max(300).nullable().optional(),
  supportedWallets: z.array(z.string()).optional(),
  rpcUrl: z.string().url().optional(),
  backupRpcUrl: z.string().url().nullable().optional(),
});

adminWeb3Router.patch(
  '/networks/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(updateNetworkSchema),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as z.infer<typeof updateNetworkSchema>;
      const existing = await prisma.stakingNetwork.findUnique({ where: { id } });
      if (!existing) throw new AppError(404, 'NETWORK_NOT_FOUND', 'Blockchain network not found.');

      if (body.status === 'ACTIVE' && !existing.rpcVerifiedAt && !body.rpcUrl) {
        throw new AppError(
          400,
          'RPC_VERIFICATION_REQUIRED',
          'Run "Test RPC" and verify chain ID & endpoint before activating.'
        );
      }

      if (body.rpcUrl) {
        await enforceRpcSsrfGuard(body.rpcUrl);
        const primary = await prisma.blockchainRpcConfig.findFirst({
          where: { networkId: id },
          orderBy: { priority: 'asc' },
        });
        if (primary) {
          await prisma.blockchainRpcConfig.update({
            where: { id: primary.id },
            data: { rpcUrlEnc: encryptSensitiveValue(body.rpcUrl), lastCheckedAt: null, lastError: null },
          });
        } else {
          await prisma.blockchainRpcConfig.create({
            data: {
              networkId: id,
              label: 'Primary RPC',
              rpcUrlEnc: encryptSensitiveValue(body.rpcUrl),
              priority: 1,
              isActive: true,
            },
          });
        }
      }

      if (body.backupRpcUrl) {
        await enforceRpcSsrfGuard(body.backupRpcUrl);
        const existingBackup = await prisma.blockchainRpcConfig.findFirst({
          where: { networkId: id, priority: { gte: 2 } },
          orderBy: { priority: 'asc' },
        });
        if (existingBackup) {
          await prisma.blockchainRpcConfig.update({
            where: { id: existingBackup.id },
            data: { rpcUrlEnc: encryptSensitiveValue(body.backupRpcUrl), lastCheckedAt: null, lastError: null },
          });
        } else {
          await prisma.blockchainRpcConfig.create({
            data: {
              networkId: id,
              label: 'Backup RPC',
              rpcUrlEnc: encryptSensitiveValue(body.backupRpcUrl),
              priority: 2,
              isActive: true,
            },
          });
        }
      }

      const isMaintStatus = body.status === 'MAINTENANCE';
      const nextMaintenance = isMaintStatus
        ? true
        : body.status
          ? (body.isUnderMaintenance ?? false)
          : (body.isUnderMaintenance ?? existing.isUnderMaintenance);

      const updated = await prisma.stakingNetwork.update({
        where: { id },
        data: {
          name: body.name,
          logoUrl: body.logoUrl,
          nativeCurrencyName: body.nativeCurrencyName,
          nativeCurrencySymbol: body.nativeCurrencySymbol,
          nativeDecimals: body.nativeDecimals,
          explorerTxUrlTemplate: body.explorerTxUrlTemplate,
          explorerAddressUrlTemplate: body.explorerAddressUrlTemplate,
          confirmationsRequired: body.confirmationsRequired,
          status: body.status as ChainNetworkStatus | undefined,
          isUnderMaintenance: nextMaintenance,
          maintenanceMessage: body.maintenanceMessage,
          supportedWalletsJson: body.supportedWallets,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'BLOCKCHAIN_NETWORK_UPDATED',
        targetType: 'staking_network',
        targetId: id,
        previousValue: { status: existing.status, isUnderMaintenance: existing.isUnderMaintenance },
        newValue: body,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/networks/:id/test-rpc',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const network = await prisma.stakingNetwork.findUnique({ where: { id } });
      if (!network) throw new AppError(404, 'NETWORK_NOT_FOUND', 'Blockchain network not found.');

      const rpcRows = await prisma.blockchainRpcConfig.findMany({
        where: { networkId: id, isActive: true },
        orderBy: { priority: 'asc' },
      });
      if (rpcRows.length === 0) throw new AppError(400, 'RPC_MISSING', 'No RPC endpoint configured for this network.');

      const adapter = getChainAdapter(network.networkType);
      const results = [];
      let anyOk = false;

      for (const rpcRow of rpcRows) {
        const decryptedUrl = decryptSensitiveValue(rpcRow.rpcUrlEnc);
        await enforceRpcSsrfGuard(decryptedUrl);
        const probe = await adapter.testRpcConnectivity(decryptedUrl, {
          expectedChainId: network.chainId,
          expectedChainIdentifier: network.chainIdentifier,
        });

        await Promise.all([
          prisma.blockchainRpcConfig.update({
            where: { id: rpcRow.id },
            data: {
              lastLatencyMs: probe.latencyMs,
              lastCheckedAt: new Date(),
              lastError: probe.ok ? null : (probe.error ?? 'Connection failed'),
            },
          }),
          prisma.networkVerificationLog.create({
            data: {
              networkId: id,
              rpcLabel: rpcRow.label,
              ok: probe.ok,
              returnedChainId: probe.chainId,
              returnedChainKey: probe.chainIdentifier ?? null,
              blockNumber: probe.blockNumber,
              latencyMs: probe.latencyMs,
              errorReason: probe.ok ? null : (probe.error ?? 'Probe failed'),
              checkedByAdminId: req.adminAuth!.adminId,
            },
          }),
        ]);

        if (probe.ok) anyOk = true;
        results.push({ label: rpcRow.label, ...probe });
      }

      if (anyOk) {
        await prisma.stakingNetwork.update({
          where: { id },
          data: { rpcVerifiedAt: new Date() },
        });
      }

      res.json({ success: true, data: { ...results[0], rpcsTested: results } });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.get('/networks/:id/logs', async (req, res, next) => {
  try {
    const logs = await prisma.networkVerificationLog.findMany({
      where: { networkId: paramStr(req.params.id) },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    res.json({ success: true, data: logs });
  } catch (err) {
    next(err);
  }
});

adminWeb3Router.delete(
  '/networks/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const [activePositions, pendingTxs, unbondingCount, claimablePositions] = await Promise.all([
        prisma.stakingPosition.count({
          where: { asset: { networkId: id }, status: { in: ['ACTIVE', 'PENDING', 'UNBONDING'] } },
        }),
        prisma.transactionMonitoring.count({
          where: { networkId: id, status: { in: ['AWAITING_WALLET', 'SUBMITTED', 'PENDING'] } },
        }),
        prisma.unbondingRecord.count({
          where: { position: { asset: { networkId: id } }, completedAt: null },
        }),
        prisma.stakingPosition.count({
          where: { asset: { networkId: id }, pendingRewards: { gt: 0 } },
        }),
      ]);

      if (activePositions > 0 || pendingTxs > 0 || unbondingCount > 0 || claimablePositions > 0) {
        throw new AppError(
          409,
          'NETWORK_HAS_USER_FUNDS',
          `Cannot deprecate network while ${activePositions} active/unbonding positions, ${pendingTxs} pending txs, and ${claimablePositions} claimable balances exist.`
        );
      }

      const deprecated = await prisma.stakingNetwork.update({
        where: { id },
        data: { status: 'DEPRECATED', isUnderMaintenance: true },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'BLOCKCHAIN_NETWORK_DEPRECATED',
        targetType: 'staking_network',
        targetId: id,
      });

      res.json({ success: true, data: deprecated });
    } catch (err) {
      next(err);
    }
  }
);

// ----------------------------------------------------------------------------
// 2. DYNAMIC COIN MANAGEMENT (AUTO-DETECT -> REVIEW -> VERIFY -> PUBLISH/DISABLE)
// ----------------------------------------------------------------------------
adminWeb3Router.get('/tokens', async (req, res, next) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const tokens = await prisma.stakingAsset.findMany({
      where: statusFilter ? { tokenStatus: statusFilter as TokenRegistryStatus } : undefined,
      include: {
        network: true,
        provider: true,
        _count: { select: { positions: true, stakingPools: true } },
        verificationLogs: { orderBy: { createdAt: 'desc' }, take: 3 },
      },
      orderBy: [{ createdAt: 'desc' }],
    });
    res.json({
      success: true,
      data: tokens.map((t) => ({
        ...t,
        minStake: t.minStake.toString(),
        maxStake: t.maxStake.toString(),
        referenceUsdPrice: t.referenceUsdPrice.toString(),
        change24hPct: t.change24hPct?.toString() ?? null,
        volume24hUsd: t.volume24hUsd?.toString() ?? null,
        marketCapUsd: t.marketCapUsd?.toString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const detectTokenSchema = z.object({
  networkId: z.string().uuid(),
  identifier: z.string().trim().min(2).max(160),
});

adminWeb3Router.post(
  '/tokens/detect',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(detectTokenSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof detectTokenSchema>;
      const detected = await detectAndVerifyTokenOnChain({
        networkId: body.networkId,
        identifier: body.identifier,
        adminId: req.adminAuth!.adminId,
      });
      res.json({ success: true, data: detected });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.get('/tokens/:id', async (req, res, next) => {
  try {
    const id = paramStr(req.params.id);
    const token = await prisma.stakingAsset.findUnique({
      where: { id },
      include: {
        network: true,
        verificationLogs: { orderBy: { createdAt: 'desc' }, take: 20 },
        stakingPools: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');
    res.json({
      success: true,
      data: {
        ...token,
        minStake: token.minStake.toString(),
        maxStake: token.maxStake.toString(),
        referenceUsdPrice: token.referenceUsdPrice.toString(),
        change24hPct: token.change24hPct?.toString() ?? null,
        volume24hUsd: token.volume24hUsd?.toString() ?? null,
        marketCapUsd: token.marketCapUsd?.toString() ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

const createTokenSchema = z.object({
  networkId: z.string().uuid(),
  ticker: z.string().trim().toUpperCase().min(1).max(20),
  name: z.string().trim().min(1).max(64),
  contractAddress: z.string().trim().nullable().optional(),
  tokenDecimals: z.number().int().min(0).max(18).default(18),
  logoUrl: z.string().default(''),
  tokenType: z.enum(['NATIVE', 'CONTRACT']),
  tokenStandard: z.enum(['NATIVE', 'ERC20', 'SPL', 'IBC']),
  explorerContractUrl: z.string().nullable().optional(),
  minStake: z.string().regex(/^\d+(\.\d{1,18})?$/).default('0.01'),
  maxStake: z.string().regex(/^\d+(\.\d{1,18})?$/).default('1000000'),
  description: z.string().max(1000).default('Dynamic multi-chain cryptocurrency asset'),
  websiteUrl: z.string().max(255).nullable().optional(),
  socialLinksJson: z.record(z.string()).nullable().optional(),
  coingeckoId: z.string().trim().max(100).nullable().optional(),
  marketPairSymbol: z.string().trim().max(32).nullable().optional(),
  saveAsDraft: z.boolean().default(true),
  // Detected immutable snapshots from on-chain probe
  detectedName: z.string().nullable().optional(),
  detectedSymbol: z.string().nullable().optional(),
  detectedDecimals: z.number().int().nullable().optional(),
  detectedTotalSupply: z.string().nullable().optional(),
  detectedStandard: z.string().nullable().optional(),
  bytecodeHash: z.string().nullable().optional(),
  contractVerifiedSource: z.string().nullable().optional(),
  isStandardCompliant: z.boolean().optional(),
});

adminWeb3Router.post(
  '/tokens',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(createTokenSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createTokenSchema>;
      if (body.tokenType === 'CONTRACT' && !body.contractAddress) {
        throw new AppError(400, 'CONTRACT_ADDRESS_REQUIRED', 'Contract-based tokens require a contract/mint address.');
      }

      const network = await prisma.stakingNetwork.findUnique({ where: { id: body.networkId } });
      if (!network) throw new AppError(404, 'NETWORK_NOT_FOUND', 'Network not found.');

      const normalizedIdentifier =
        body.tokenType === 'CONTRACT' && body.contractAddress
          ? body.contractAddress.trim().toLowerCase()
          : `NATIVE:${body.ticker.toUpperCase()}`;

      const duplicate = await prisma.stakingAsset.findFirst({
        where: { networkId: body.networkId, normalizedIdentifier },
        select: { id: true, ticker: true },
      });
      if (duplicate) {
        throw new AppError(
          409,
          'DUPLICATE_TOKEN',
          `Token "${duplicate.ticker}" (${normalizedIdentifier}) is already registered on ${network.name}.`
        );
      }

      const defaultProvider = await prisma.stakingProvider.findFirstOrThrow();
      const isNative = body.tokenType === 'NATIVE';
      const verifiedNow = isNative || Boolean(body.isStandardCompliant);
      const tokenStatus: TokenRegistryStatus = body.saveAsDraft
        ? verifiedNow
          ? 'VERIFIED'
          : 'DRAFT'
        : verifiedNow
          ? 'VERIFIED'
          : 'PENDING_VERIFICATION';

      const cleanName = sanitizeTokenMetadataText(body.name, 64) || body.name;
      const cleanSymbol = (sanitizeTokenMetadataText(body.ticker, 20) || body.ticker).toUpperCase();

      const created = await prisma.stakingAsset.create({
        data: {
          networkId: body.networkId,
          providerId: defaultProvider.id,
          ticker: cleanSymbol,
          normalizedIdentifier,
          name: cleanName,
          logoUrl: body.logoUrl,
          description: sanitizeTokenMetadataText(body.description, 1000) || body.description,
          minStake: body.minStake,
          maxStake: body.maxStake,
          unbondingHours: 24,
          rewardPayoutFrequency: 'On-Chain Pool Rules',
          platformFeeBps: 500,
          grossApyBps: 0,
          netApyBps: 0,
          referenceUsdPrice: '0',
          priceStatus: 'UNSYNCED',
          slashingRiskSummary: 'Protocol validator or smart-contract risks may apply.',
          priceRiskSummary: 'Token market value fluctuates with market conditions.',
          liquidityRiskSummary: 'Withdrawals follow the associated staking pool terms.',
          contractAddress: body.contractAddress?.trim() ?? null,
          tokenDecimals: body.tokenDecimals,
          tokenType: body.tokenType as TokenAssetType,
          tokenStandard: body.tokenStandard,
          explorerContractUrl: body.explorerContractUrl ?? null,
          websiteUrl: body.websiteUrl ?? null,
          socialLinksJson: (body.socialLinksJson as object) ?? undefined,
          coingeckoId: body.coingeckoId ?? null,
          marketPairSymbol: body.marketPairSymbol ?? null,
          detectedName: body.detectedName ?? null,
          detectedSymbol: body.detectedSymbol ?? null,
          detectedDecimals: body.detectedDecimals ?? null,
          detectedTotalSupply: body.detectedTotalSupply ?? null,
          detectedStandard: body.detectedStandard ?? body.tokenStandard,
          totalSupplyFormatted: body.detectedTotalSupply ?? null,
          bytecodeHash: body.bytecodeHash ?? null,
          contractVerifiedSource: body.contractVerifiedSource ?? null,
          fieldSourcesJson: {
            symbol: body.detectedSymbol && body.detectedSymbol === cleanSymbol ? 'onchain_detected' : 'admin_override',
            name: body.detectedName && body.detectedName === cleanName ? 'onchain_detected' : 'admin_override',
            decimals: body.detectedDecimals === body.tokenDecimals ? 'onchain_detected' : 'admin_override',
          },
          tokenStatus,
          isVerified: verifiedNow,
          verifiedAt: verifiedNow ? new Date() : null,
          // Distinct steps: adding/verifying a coin does NOT auto-publish OR auto-enable staking!
          isPublished: false,
          isActive: false,
          allowNewStaking: false,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOKEN_CREATED',
        targetType: 'staking_asset',
        targetId: created.id,
        newValue: { ticker: created.ticker, network: network.code, status: tokenStatus },
      });

      res.status(201).json({ success: true, data: created });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/tokens/:id/verify',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const token = await prisma.stakingAsset.findUnique({
        where: { id },
        include: { network: true },
      });
      if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');

      const result = await detectAndVerifyTokenOnChain({
        networkId: token.networkId,
        identifier:
          token.tokenType === 'NATIVE'
            ? `NATIVE:${token.ticker}`
            : token.contractAddress || token.normalizedIdentifier,
        assetId: token.id,
        adminId: req.adminAuth!.adminId,
      });

      if (!result.isStandardCompliant) {
        await prisma.stakingAsset.update({
          where: { id },
          data: {
            isVerified: false,
            tokenStatus: 'VERIFICATION_FAILED',
            verificationError: result.error || 'Token contract standard check failed',
          },
        });
        return res.status(422).json({
          success: false,
          error: { code: 'TOKEN_VERIFICATION_FAILED', message: result.error || 'Contract check failed' },
          data: result,
        });
      }

      const updated = await prisma.stakingAsset.update({
        where: { id },
        data: {
          isVerified: true,
          verifiedAt: new Date(),
          verificationError: null,
          tokenStatus: token.isPublished ? 'ACTIVE' : 'VERIFIED',
          detectedName: result.detectedName ?? token.detectedName,
          detectedSymbol: result.detectedSymbol ?? token.detectedSymbol,
          detectedDecimals: result.detectedDecimals ?? token.detectedDecimals,
          detectedTotalSupply: result.detectedTotalSupply ?? token.detectedTotalSupply,
          totalSupplyFormatted: result.detectedTotalSupply ?? token.totalSupplyFormatted,
          bytecodeHash: result.bytecodeHash ?? token.bytecodeHash,
          contractVerifiedSource: result.contractVerifiedSource ?? token.contractVerifiedSource,
          explorerContractUrl: result.explorerContractUrl ?? token.explorerContractUrl,
          tokenDecimals: result.detectedDecimals ?? token.tokenDecimals,
        },
      });

      res.json({ success: true, data: { valid: true, detection: result, token: updated } });
    } catch (err) {
      next(err);
    }
  }
);

const updateTokenSchema = z.object({
  name: z.string().min(1).max(64).optional(),
  ticker: z.string().min(1).max(20).optional(),
  description: z.string().max(1000).optional(),
  logoUrl: z.string().optional(),
  websiteUrl: z.string().max(255).nullable().optional(),
  socialLinksJson: z.record(z.string()).nullable().optional(),
  coingeckoId: z.string().max(100).nullable().optional(),
  marketPairSymbol: z.string().max(32).nullable().optional(),
  tokenStatus: z
    .enum(['DRAFT', 'PENDING_VERIFICATION', 'VERIFIED', 'ACTIVE', 'INACTIVE', 'VERIFICATION_FAILED', 'ARCHIVED'])
    .optional(),
  allowNewStaking: z.boolean().optional(),
  allowUnstaking: z.boolean().optional(),
  allowRewardClaim: z.boolean().optional(),
  minStake: z.string().regex(/^\d+(\.\d{1,18})?$/).optional(),
  maxStake: z.string().regex(/^\d+(\.\d{1,18})?$/).optional(),
});

adminWeb3Router.patch(
  '/tokens/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(updateTokenSchema),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as z.infer<typeof updateTokenSchema>;
      const existing = await prisma.stakingAsset.findUnique({ where: { id } });
      if (!existing) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');

      if (body.tokenStatus === 'ACTIVE' && !existing.isVerified) {
        throw new AppError(400, 'TOKEN_VERIFICATION_REQUIRED', 'Tokens must pass on-chain verification before publishing.');
      }

      if (body.allowNewStaking === true && existing.tokenType === 'CONTRACT') {
        const compatiblePool = await prisma.stakingPool.findFirst({
          where: { assetId: id, contractVerificationStatus: 'COMPATIBLE', status: 'ACTIVE' },
        });
        if (!compatiblePool) {
          throw new AppError(
            400,
            'VERIFIED_POOL_REQUIRED',
            'Contract tokens require at least one published, contract-compatible staking pool before enabling staking.'
          );
        }
      }

      const nextPublished =
        body.tokenStatus === 'ACTIVE'
          ? true
          : body.tokenStatus && ['INACTIVE', 'DRAFT', 'ARCHIVED', 'VERIFICATION_FAILED'].includes(body.tokenStatus)
            ? false
            : existing.isPublished;

      const updated = await prisma.stakingAsset.update({
        where: { id },
        data: {
          name: body.name ? (sanitizeTokenMetadataText(body.name, 64) ?? body.name) : undefined,
          ticker: body.ticker ? body.ticker.toUpperCase() : undefined,
          description: body.description,
          logoUrl: body.logoUrl,
          websiteUrl: body.websiteUrl,
          socialLinksJson: (body.socialLinksJson as object) ?? undefined,
          coingeckoId: body.coingeckoId,
          marketPairSymbol: body.marketPairSymbol,
          tokenStatus: body.tokenStatus as TokenRegistryStatus | undefined,
          isPublished: nextPublished,
          isActive: nextPublished,
          allowNewStaking: body.allowNewStaking,
          allowUnstaking: body.allowUnstaking,
          allowRewardClaim: body.allowRewardClaim,
          minStake: body.minStake,
          maxStake: body.maxStake,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOKEN_UPDATED',
        targetType: 'staking_asset',
        targetId: id,
        newValue: body,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/tokens/:id/publish',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const token = await prisma.stakingAsset.findUnique({ where: { id } });
      if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');
      if (!token.isVerified) {
        throw new AppError(400, 'TOKEN_VERIFICATION_REQUIRED', 'Verify the coin on-chain before publishing.');
      }

      const updated = await prisma.stakingAsset.update({
        where: { id },
        data: {
          tokenStatus: 'ACTIVE',
          isPublished: true,
          isActive: true,
        },
      });

      // Kick off best-effort market sync cleanly without blocking response
      void syncSingleTokenMarketData(id, { force: true }).catch(() => undefined);

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOKEN_PUBLISHED',
        targetType: 'staking_asset',
        targetId: id,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/tokens/:id/disable',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const token = await prisma.stakingAsset.findUnique({ where: { id } });
      if (!token) throw new AppError(404, 'TOKEN_NOT_FOUND', 'Token not found.');

      // Disable new listings & staking while preserving exit, claim, and historical records
      const updated = await prisma.stakingAsset.update({
        where: { id },
        data: {
          tokenStatus: 'INACTIVE',
          isPublished: false,
          isActive: false,
          allowNewStaking: false,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'TOKEN_DISABLED',
        targetType: 'staking_asset',
        targetId: id,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/tokens/:id/sync-market',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const result = await syncSingleTokenMarketData(paramStr(req.params.id), { force: true });
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  }
);

// ----------------------------------------------------------------------------
// 3. STAKING POOL MANAGEMENT & APPROVED CONTRACT ADAPTER VERIFICATION
// ----------------------------------------------------------------------------
adminWeb3Router.get('/pools/adapters', (_req, res) => {
  res.json({
    success: true,
    data: Object.values(APPROVED_STAKING_ADAPTERS).map((a) => ({
      key: a.key,
      label: a.label,
      ecosystem: a.ecosystem,
      stakingModel: a.stakingModel,
      defaultStakeMethod: a.defaultStakeMethod,
      defaultUnstakeMethod: a.defaultUnstakeMethod,
      defaultClaimMethod: a.defaultClaimMethod,
    })),
  });
});

adminWeb3Router.get('/pools', async (_req, res, next) => {
  try {
    const pools = await prisma.stakingPool.findMany({
      include: { network: true, asset: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({
      success: true,
      data: pools.map((p) => ({
        ...p,
        minAmount: p.minAmount.toString(),
        maxAmount: p.maxAmount?.toString() ?? null,
        maxCapacity: p.maxCapacity?.toString() ?? null,
        tvlAmount: p.tvlAmount.toString(),
        rewardPoolBalance: p.rewardPoolBalance?.toString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

const tierSchema = z.object({
  name: z.string().trim().min(1).max(40),
  minAmount: z.string().regex(/^\d+(\.\d{1,18})?$/),
  maxAmount: z.string().regex(/^\d+(\.\d{1,18})?$/).nullable().optional(),
  rewardRateBps: z.number().int().min(0).max(50000),
  lockDurationSec: z.number().int().min(0).default(0),
  eligibilityNote: z.string().max(160).nullable().optional(),
});

const createPoolSchema = z.object({
  networkId: z.string().uuid(),
  assetId: z.string().uuid(),
  poolName: z.string().trim().min(2).max(120),
  poolDescription: z.string().max(1000).nullable().optional(),
  poolLogoUrl: z.string().nullable().optional(),
  stakingModel: z.enum(['FLEXIBLE', 'FIXED']).default('FLEXIBLE'),
  contractAddress: z.string().trim().min(10).max(128),
  adapterKey: z.string().default('evm_flexible_staking'),
  stakeMethod: z.string().default('stake'),
  unstakeMethod: z.string().default('unstake'),
  claimMethod: z.string().nullable().default('claimRewards'),
  supportedDurationsSec: z.array(z.number().int().min(0)).default([0]),
  lockDurationSec: z.number().int().min(0).default(0),
  unbondingDurationSec: z.number().int().min(0).default(0),
  earlyWithdrawalRules: z.string().max(400).nullable().optional(),
  minAmount: z.string().regex(/^\d+(\.\d{1,18})?$/).default('0.01'),
  maxAmount: z.string().regex(/^\d+(\.\d{1,18})?$/).nullable().optional(),
  maxCapacity: z.string().regex(/^\d+(\.\d{1,18})?$/).nullable().optional(),
  estimatedApyBps: z.number().int().min(0).max(50000).default(0),
  rewardCalcMethod: z.string().default('ON_CHAIN_ACCRUED'),
  rewardDistributionMethod: z.string().default('CLAIMABLE'),
  rewardTokenSymbol: z.string().max(24).nullable().optional(),
  rewardTokenAddress: z.string().max(128).nullable().optional(),
  rewardTokenDecimals: z.number().int().min(0).max(18).nullable().optional(),
  rewardContractAddress: z.string().max(128).nullable().optional(),
  rewardFundingInfo: z.string().max(300).nullable().optional(),
  startsAt: z.string().datetime().nullable().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  maxParticipants: z.number().int().positive().nullable().optional(),
  tiers: z.array(tierSchema).default([]),
  riskCategory: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('LOW'),
  contractVersion: z.string().default('1.0'),
});

adminWeb3Router.post(
  '/pools',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(createPoolSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof createPoolSchema>;
      const adapter = getApprovedAdapterDefinition(body.adapterKey);
      if (!adapter) {
        throw new AppError(400, 'UNAPPROVED_ADAPTER', 'Selected smart-contract adapter is not approved.');
      }

      const normalizedTiers: StakingPoolTier[] = body.tiers.map((t) => ({
        name: t.name,
        minAmount: t.minAmount,
        maxAmount: t.maxAmount ?? null,
        rewardRateBps: t.rewardRateBps,
        lockDurationSec: t.lockDurationSec,
        eligibilityNote: t.eligibilityNote ?? null,
      }));
      const tierCheck = validateStakingTiers(normalizedTiers);
      if (!tierCheck.valid) {
        throw new AppError(400, 'INVALID_POOL_TIERS', tierCheck.error || 'Invalid staking tiers');
      }

      const pool = await prisma.stakingPool.create({
        data: {
          networkId: body.networkId,
          assetId: body.assetId,
          poolName: body.poolName,
          poolDescription: body.poolDescription ?? null,
          poolLogoUrl: body.poolLogoUrl ?? null,
          stakingModel: body.stakingModel,
          contractAddress: body.contractAddress.trim(),
          adapterKey: adapter.key,
          stakeMethod: body.stakeMethod,
          unstakeMethod: body.unstakeMethod,
          claimMethod: body.claimMethod,
          abiJson: adapter.abi as unknown as Prisma.InputJsonValue,
          supportedDurationsJson: body.supportedDurationsSec,
          lockDurationSec: body.lockDurationSec,
          unbondingDurationSec: body.unbondingDurationSec,
          earlyWithdrawalRules: body.earlyWithdrawalRules ?? null,
          minAmount: body.minAmount,
          maxAmount: body.maxAmount ?? null,
          maxCapacity: body.maxCapacity ?? null,
          estimatedApyBps: body.estimatedApyBps,
          rewardCalcMethod: body.rewardCalcMethod,
          rewardDistributionMethod: body.rewardDistributionMethod,
          rewardTokenSymbol: body.rewardTokenSymbol ?? null,
          rewardTokenAddress: body.rewardTokenAddress ?? null,
          rewardTokenDecimals: body.rewardTokenDecimals ?? null,
          rewardContractAddress: body.rewardContractAddress ?? null,
          rewardFundingInfo: body.rewardFundingInfo ?? null,
          startsAt: body.startsAt ? new Date(body.startsAt) : null,
          endsAt: body.endsAt ? new Date(body.endsAt) : null,
          maxParticipants: body.maxParticipants ?? null,
          tiersJson: normalizedTiers as unknown as Prisma.InputJsonValue,
          contractVerificationStatus: 'PENDING_REVIEW',
          riskCategory: body.riskCategory,
          contractVersion: body.contractVersion,
          status: 'INACTIVE',
          isVerified: false,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'STAKING_POOL_CREATED',
        targetType: 'staking_pool',
        targetId: pool.id,
        newValue: { poolName: pool.poolName, contractAddress: pool.contractAddress, adapterKey: adapter.key },
      });

      res.status(201).json({ success: true, data: pool });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/pools/:id/verify',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const pool = await prisma.stakingPool.findUnique({
        where: { id },
        include: { network: true, asset: true },
      });
      if (!pool) throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');

      const rpcList = await getActiveRpcUrlsForNetwork(pool.networkId);
      const rpcUrl = rpcList[0]?.url;
      if (!rpcUrl) throw new AppError(400, 'RPC_MISSING', 'No active RPC configured for pool network.');

      const report = await verifyPoolContractCompatibility({
        ecosystem: pool.network.networkType,
        rpcUrl,
        contractAddress: pool.contractAddress,
        adapterKey: pool.adapterKey,
        tokenContractAddress: pool.asset.tokenType === 'CONTRACT' ? pool.asset.contractAddress : null,
        rewardTokenAddress: pool.rewardTokenAddress,
        stakeMethod: pool.stakeMethod,
        unstakeMethod: pool.unstakeMethod,
        claimMethod: pool.claimMethod,
      });

      const compatible = report.status === 'COMPATIBLE';
      const updated = await prisma.stakingPool.update({
        where: { id },
        data: {
          contractVerificationStatus: report.status,
          capabilitiesJson: report.capabilities as unknown as Prisma.InputJsonValue,
          verificationReportJson: report as unknown as Prisma.InputJsonValue,
          lastVerifiedAt: new Date(),
          isVerified: compatible,
          lockDurationSec:
            report.detectedLockDurationSec !== null && pool.lockDurationSec === 0
              ? report.detectedLockDurationSec
              : pool.lockDurationSec,
        },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'STAKING_POOL_VERIFIED',
        targetType: 'staking_pool',
        targetId: id,
        newValue: { status: report.status, reasons: report.reasons },
      });

      if (!compatible) {
        return res.status(422).json({
          success: false,
          error: {
            code: 'POOL_CONTRACT_UNSUPPORTED',
            message: report.reasons[0] || 'Staking contract failed compatibility verification.',
          },
          data: { report, pool: updated },
        });
      }

      res.json({ success: true, data: { report, pool: updated } });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/pools/:id/publish',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const pool = await prisma.stakingPool.findUnique({ where: { id }, include: { asset: true } });
      if (!pool) throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');

      if (pool.contractVerificationStatus !== 'COMPATIBLE' || !pool.isVerified) {
        throw new AppError(
          400,
          'POOL_VERIFICATION_REQUIRED',
          'Run contract compatibility verification cleanly before publishing pool.'
        );
      }
      if (!pool.asset.isVerified || !pool.asset.isPublished) {
        throw new AppError(
          400,
          'TOKEN_PUBLISH_REQUIRED',
          'Publish and verify the underlying token before publishing its staking pool.'
        );
      }

      const [updated] = await prisma.$transaction([
        prisma.stakingPool.update({
          where: { id },
          data: { status: 'ACTIVE', isVisible: true },
        }),
        prisma.stakingAsset.update({
          where: { id: pool.assetId },
          data: { allowNewStaking: true },
        }),
      ]);

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'STAKING_POOL_PUBLISHED',
        targetType: 'staking_pool',
        targetId: id,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.post(
  '/pools/:id/pause',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const pool = await prisma.stakingPool.findUnique({ where: { id } });
      if (!pool) throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');

      const nextStatus = pool.status === 'PAUSED' ? (pool.isVerified ? 'ACTIVE' : 'INACTIVE') : 'PAUSED';
      const updated = await prisma.stakingPool.update({
        where: { id },
        data: { status: nextStatus },
      });

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: nextStatus === 'PAUSED' ? 'STAKING_POOL_PAUSED' : 'STAKING_POOL_RESUMED',
        targetType: 'staking_pool',
        targetId: id,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

const updatePoolSchema = z.object({
  poolName: z.string().trim().min(2).max(120).optional(),
  poolDescription: z.string().max(1000).nullable().optional(),
  status: z.enum(['ACTIVE', 'PAUSED', 'INACTIVE', 'TESTING']).optional(),
  isVisible: z.boolean().optional(),
  estimatedApyBps: z.number().int().min(0).max(50000).optional(),
  minAmount: z.string().regex(/^\d+(\.\d{1,18})?$/).optional(),
  maxAmount: z.string().regex(/^\d+(\.\d{1,18})?$/).nullable().optional(),
  maxCapacity: z.string().regex(/^\d+(\.\d{1,18})?$/).nullable().optional(),
  lockDurationSec: z.number().int().min(0).optional(),
  unbondingDurationSec: z.number().int().min(0).optional(),
  earlyWithdrawalRules: z.string().max(400).nullable().optional(),
  rewardFundingInfo: z.string().max(300).nullable().optional(),
  tiers: z.array(tierSchema).optional(),
});

adminWeb3Router.patch(
  '/pools/:id',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(updatePoolSchema),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as z.infer<typeof updatePoolSchema>;
      const pool = await prisma.stakingPool.findUnique({ where: { id } });
      if (!pool) throw new AppError(404, 'POOL_NOT_FOUND', 'Staking pool not found.');

      const nextStatus = body.status ?? pool.status;
      if (nextStatus === 'ACTIVE' && !pool.isVerified) {
        throw new AppError(400, 'POOL_VERIFICATION_REQUIRED', 'Verify smart contract compatibility before activating.');
      }

      if (body.tiers) {
        const check = validateStakingTiers(
          body.tiers.map((t) => ({
            ...t,
            maxAmount: t.maxAmount ?? null,
          }))
        );
        if (!check.valid) throw new AppError(400, 'INVALID_POOL_TIERS', check.error || 'Invalid tiers');
      }

      const updated = await prisma.stakingPool.update({
        where: { id },
        data: {
          poolName: body.poolName,
          poolDescription: body.poolDescription,
          status: nextStatus,
          isVisible: body.isVisible,
          estimatedApyBps: body.estimatedApyBps,
          minAmount: body.minAmount,
          maxAmount: body.maxAmount,
          maxCapacity: body.maxCapacity,
          lockDurationSec: body.lockDurationSec,
          unbondingDurationSec: body.unbondingDurationSec,
          earlyWithdrawalRules: body.earlyWithdrawalRules,
          rewardFundingInfo: body.rewardFundingInfo,
          ...(body.tiers ? { tiersJson: body.tiers as unknown as Prisma.InputJsonValue } : {}),
        },
      });
      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  }
);

// ----------------------------------------------------------------------------
// 4. MARKET DATA & INTEGRATION MONITORING
// ----------------------------------------------------------------------------
adminWeb3Router.get('/market-overview', async (_req, res, next) => {
  try {
    const [tokens, failedLogs, netErrors, unsupportedPools, recentAudits] = await Promise.all([
      prisma.stakingAsset.findMany({
        include: { network: { select: { code: true, name: true, isTestnet: true } } },
        orderBy: [{ isPublished: 'desc' }, { ticker: 'asc' }],
      }),
      prisma.tokenVerificationLog.findMany({
        where: { stepStatus: 'FAILED' },
        orderBy: { createdAt: 'desc' },
        take: 15,
      }),
      prisma.blockchainRpcConfig.findMany({
        where: { lastError: { not: null } },
        include: { network: { select: { name: true, code: true } } },
      }),
      prisma.stakingPool.findMany({
        where: { contractVerificationStatus: { not: 'COMPATIBLE' } },
        select: { id: true, poolName: true, contractAddress: true, contractVerificationStatus: true },
        take: 20,
      }),
      prisma.adminAuditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 15,
        include: { admin: { select: { email: true, fullName: true } } },
      }),
    ]);

    res.json({
      success: true,
      data: {
        tokenMarkets: tokens.map((t) => ({
          id: t.id,
          ticker: t.ticker,
          name: t.name,
          networkName: t.network.name,
          isTestnet: t.network.isTestnet,
          priceUsd: t.referenceUsdPrice.toString(),
          priceStatus: t.priceStatus,
          marketDataSource: t.marketDataSource ?? t.priceSource,
          coingeckoId: t.coingeckoId,
          marketPairSymbol: t.marketPairSymbol,
          priceSyncedAt: t.priceSyncedAt?.toISOString() ?? null,
        })),
        failedTokenVerifications: failedLogs,
        rpcErrors: netErrors.map((r) => ({
          id: r.id,
          networkName: r.network.name,
          label: r.label,
          lastError: r.lastError,
          lastCheckedAt: r.lastCheckedAt?.toISOString() ?? null,
        })),
        pendingOrUnsupportedPools: unsupportedPools,
        recentAudits,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminWeb3Router.get('/transactions', async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const rows = await prisma.transactionMonitoring.findMany({
      where: status ? { status: status as any } : undefined,
      include: {
        user: { select: { id: true, fullName: true, primaryWalletAddress: true } },
        network: { select: { name: true, code: true, explorerTxUrlTemplate: true } },
        asset: { select: { ticker: true } },
        pool: { select: { poolName: true } },
      },
      orderBy: { submittedAt: 'desc' },
      take: 100,
    });

    res.json({
      success: true,
      data: rows.map((r) => ({
        ...r,
        amount: r.amount.toString(),
        gasUsed: r.gasUsed?.toString() ?? null,
        feePaid: r.feePaid?.toString() ?? null,
        blockNumber: r.blockNumber?.toString() ?? null,
      })),
    });
  } catch (err) {
    next(err);
  }
});

adminWeb3Router.post(
  '/transactions/:id/verify',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      await verifySingleTransaction(id);
      emitToAdminRoles([AdminRoleType.SUPER_ADMIN], SOCKET_EVENTS.ADMIN_DASHBOARD_TICK, { txId: id });
      res.json({ success: true, data: { verified: true } });
    } catch (err) {
      next(err);
    }
  }
);

adminWeb3Router.get('/overview-stats', async (_req, res, next) => {
  try {
    const [
      connectedWallets,
      activeNetworks,
      totalNetworks,
      verifiedTokens,
      publishedTokens,
      activePools,
      pendingTxs,
      rewardRecordsCount,
    ] = await Promise.all([
      prisma.userWallet.count(),
      prisma.stakingNetwork.count({ where: { status: { in: ['ACTIVE', 'TESTING'] } } }),
      prisma.stakingNetwork.count(),
      prisma.stakingAsset.count({ where: { isVerified: true } }),
      prisma.stakingAsset.count({ where: { isPublished: true, tokenStatus: 'ACTIVE' } }),
      prisma.stakingPool.count({ where: { status: 'ACTIVE' } }),
      prisma.transactionMonitoring.count({ where: { status: { in: ['SUBMITTED', 'PENDING'] } } }),
      prisma.rewardRecord.count(),
    ]);

    res.json({
      success: true,
      data: {
        connectedWallets,
        activeNetworks,
        totalNetworks,
        verifiedTokens,
        publishedTokens,
        activePools,
        pendingTxs,
        rewardRecordsCount,
      },
    });
  } catch (err) {
    next(err);
  }
});
