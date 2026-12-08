import {
  ChainEcosystem,
  Prisma,
  WalletSyncCoverage,
  type UserWallet,
  type WalletNetworkSync,
} from '@prisma/client';
import {
  getSupportedTxCategoriesForEcosystem,
  resolveChainExplorerAddressUrl,
  SOCKET_EVENTS,
  type AggregatedWalletAssetsResponse,
  type ConnectedWalletProfile,
  type WalletAssetBalanceView,
  type WalletNetworkSyncView,
  type WalletOnChainTxView,
  type WalletPortfolioSummaryView,
} from '@staking/shared';
import Decimal from 'decimal.js';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { emitToUser } from '../../sockets';
import { syncCosmosWalletAddress } from './cosmos-indexer.service';
import { syncEvmWalletAddress } from './evm-indexer.service';
import {
  syncBitcoinWalletAddress,
  syncCardanoWalletAddress,
  syncPolkadotWalletAddress,
} from './other-ecosystems-indexer.service';
import { syncSolanaWalletAddress } from './solana-indexer.service';
import type { NetworkSyncOutput } from './wallet-indexer.types';
import { resolvePortfolioAssetPrices } from './wallet-pricing';

const STALE_WALLET_SYNC_MS = 90_000;
const inFlightSyncs = new Map<string, Promise<WalletPortfolioSummaryView>>();

function resolveAssetTypeFromStandard(standard: string): 'NATIVE' | 'TOKEN' | 'STAKED' {
  if (
    standard === 'NATIVE' ||
    standard === 'BTC_UTXO' ||
    standard === 'ADA_NATIVE' ||
    standard === 'DOT_NATIVE' ||
    standard === 'COSMOS_BANK'
  ) {
    return 'NATIVE';
  }
  return 'TOKEN';
}

function toConnectedWalletProfile(w: UserWallet): ConnectedWalletProfile {
  return {
    id: w.id,
    chainType: w.chainType,
    address: w.address,
    checksumAddress: w.checksumAddress,
    walletProvider: w.walletProvider,
    label: w.label,
    isPrimary: w.isPrimary,
    verifiedAt: w.verifiedAt.toISOString(),
    lastUsedAt: w.lastUsedAt?.toISOString() ?? null,
  };
}

function buildCoverageNote(row: WalletNetworkSync): string | null {
  if (row.syncError) return row.syncError;
  const cursor = (row.cursorJson as Record<string, unknown> | null) ?? null;
  if (row.coverageStatus === 'FAILED') {
    return 'Network RPC or indexer temporarily unreachable during last sync.';
  }
  if (row.coverageStatus === 'UNSUPPORTED') {
    return 'Read-only network linked; automated multi-token indexing is limited for this chain.';
  }
  if (row.coverageStatus === 'FULL' && row.tokenDiscoveryStatus === 'FULL') {
    return `Full native & token discovery synchronized via ${row.providerUsed || 'blockchain indexer'}.`;
  }
  if (row.tokenDiscoveryStatus === 'PARTIAL' && row.chainType === 'EVM') {
    return `Native & active ERC-20 tokens synced via ${row.providerUsed || 'EVM RPC'}. Add Alchemy or Blockscout support for unlisted tokens.`;
  }
  if (row.providerUsed === 'rpc-logs') {
    return 'Live native & ERC-20 balances plus recent transfers via public RPC.';
  }
  if (cursor) {
    return `Partial history loaded (${row.totalSyncedTxs} rows synced via ${row.providerUsed || 'indexer'}). Load older history to paginate further.`;
  }
  if (row.coverageStatus === 'LIMITED') {
    return 'Balances synced cleanly; full transaction history was constrained by public indexer coverage.';
  }
  return null;
}

export async function assertOwnedWallet(userRefId: string, walletId: string): Promise<UserWallet> {
  const wallet = await prisma.userWallet.findFirst({
    where: { id: walletId, userRefId },
  });
  if (!wallet) {
    throw new AppError(404, 'WALLET_NOT_FOUND', 'Wallet not found or does not belong to your account.');
  }
  return wallet;
}

export async function getWalletPortfolioView(
  userRefId: string,
  walletId: string,
  opts?: { autoSyncIfEmpty?: boolean; forceRefresh?: boolean }
): Promise<WalletPortfolioSummaryView> {
  const wallet = await assertOwnedWallet(userRefId, walletId);

  const existingStates = await prisma.walletNetworkSync.findMany({
    where: { walletId: wallet.id },
  });

  const needsInitialSync = Boolean(opts?.autoSyncIfEmpty) && existingStates.length === 0;
  const oldestSyncMs = existingStates.reduce(
    (min, s) => Math.min(min, s.lastSyncedAt?.getTime() ?? 0),
    Date.now()
  );
  const isStale = Boolean(opts?.forceRefresh) || (existingStates.length > 0 && Date.now() - oldestSyncMs > STALE_WALLET_SYNC_MS && opts?.autoSyncIfEmpty);

  if (needsInitialSync || opts?.forceRefresh) {
    return syncWalletBlockchainData({ userRefId, walletId: wallet.id });
  }

  // Trigger silent background refresh if stale while returning persisted snapshot immediately
  if (isStale) {
    void syncWalletBlockchainData({ userRefId, walletId: wallet.id }).catch((err) => {
      logger.debug({ err, walletId: wallet.id }, 'Background stale wallet refresh skipped');
    });
  }

  return buildPortfolioViewFromDb(wallet);
}

async function buildPortfolioViewFromDb(wallet: UserWallet): Promise<WalletPortfolioSummaryView> {
  const [balances, syncStates, txAgg] = await Promise.all([
    prisma.walletAssetBalance.findMany({
      where: { walletId: wallet.id },
      orderBy: [{ usdValue: { sort: 'desc', nulls: 'last' } }, { standard: 'asc' }, { symbol: 'asc' }],
    }),
    prisma.walletNetworkSync.findMany({
      where: { walletId: wallet.id },
      orderBy: { networkCode: 'asc' },
    }),
    prisma.walletOnChainTransaction.aggregate({
      where: { walletId: wallet.id },
      _count: { _all: true },
      _max: { blockTimestamp: true },
    }),
  ]);

  let totalUsdDec = new Decimal(0);
  let pricedCount = 0;
  let unpricedAssetCount = 0;
  let nativeAssetCount = 0;
  let tokenAssetCount = 0;

  const formattedBalances: WalletAssetBalanceView[] = balances.map((b) => {
    const assetType = resolveAssetTypeFromStandard(b.standard);
    if (assetType === 'NATIVE') nativeAssetCount += 1;
    else tokenAssetCount += 1;

    const hasPositiveBalance = new Decimal(b.balanceFormatted || '0').gt(0);
    const hasVal = b.usdValue !== null;
    if (hasVal) {
      totalUsdDec = totalUsdDec.plus(b.usdValue!.toString());
      if (hasPositiveBalance) {
        pricedCount += 1;
      }
    } else if (hasPositiveBalance) {
      unpricedAssetCount += 1;
    }

    return {
      id: b.id,
      walletId: b.walletId,
      walletProvider: wallet.walletProvider,
      accountAddress: wallet.checksumAddress,
      chainType: b.chainType,
      networkCode: b.networkCode,
      networkName: b.networkName,
      chainId: b.chainId,
      chainIdentifier: b.chainIdentifier,
      assetKey: b.assetKey,
      assetType,
      symbol: b.symbol,
      name: b.name,
      standard: b.standard,
      contractAddress: b.contractAddress,
      decimals: b.decimals,
      balanceRaw: b.balanceRaw,
      balanceFormatted: b.balanceFormatted,
      logoUrl: b.logoUrl,
      usdPrice: b.usdPrice?.toString() ?? null,
      usdValue: b.usdValue?.toString() ?? null,
      change24hPct: b.change24hPct?.toString() ?? null,
      priceSource: b.priceSource,
      discoverySource: b.discoverySource ?? null,
      verificationStatus: b.verificationStatus ?? 'DETECTED',
      explorerUrl: b.explorerUrl ?? null,
      isTestnet: b.isTestnet,
      isSupportedToken: b.isSupportedToken,
      updatedAt: b.updatedAt.toISOString(),
    };
  });

  const syncViews: WalletNetworkSyncView[] = syncStates.map((s) => ({
    networkCode: s.networkCode,
    networkName: s.networkName,
    nativeCurrencySymbol: s.nativeCurrencySymbol ?? null,
    chainType: s.chainType,
    chainId: s.chainId,
    chainIdentifier: s.chainIdentifier,
    coverageStatus: s.coverageStatus,
    tokenDiscoveryStatus: s.tokenDiscoveryStatus,
    detectedAssetCount: s.detectedAssetCount,
    providerUsed: s.providerUsed,
    hasMoreHistory: Boolean(s.cursorJson && Object.values(s.cursorJson as Record<string, unknown>).some(Boolean)),
    totalSyncedTxs: s.totalSyncedTxs,
    latestTxAt: s.latestTxAt?.toISOString() ?? null,
    syncError: s.syncError,
    lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
    coverageNote: buildCoverageNote(s),
  }));

  const resolvedTotalUsd =
    pricedCount > 0
      ? totalUsdDec.toFixed(2)
      : unpricedAssetCount === 0 && balances.some((b) => b.usdValue !== null)
        ? '0.00'
        : null;

  return {
    wallet: toConnectedWalletProfile(wallet),
    totalUsdValue: resolvedTotalUsd,
    hasUnpricedAssets: unpricedAssetCount > 0,
    nativeAssetCount,
    tokenAssetCount,
    unpricedAssetCount,
    totalSyncedTransactions: txAgg._count._all,
    latestTransactionAt: txAgg._max.blockTimestamp?.toISOString() ?? null,
    balances: formattedBalances,
    syncStates: syncViews,
    supportedTxCategories: getSupportedTxCategoriesForEcosystem(wallet.chainType),
  };
}

export async function syncWalletBlockchainData(params: {
  userRefId: string;
  walletId: string;
  networkCode?: string;
  loadMore?: boolean;
}): Promise<WalletPortfolioSummaryView> {
  const wallet = await assertOwnedWallet(params.userRefId, params.walletId);
  const lockKey = `${wallet.id}:${params.networkCode ?? 'ALL'}:${params.loadMore ? 'MORE' : 'LATEST'}`;

  const existing = inFlightSyncs.get(lockKey);
  if (existing) return existing;

  const job = executeSyncJob(wallet, params.networkCode, Boolean(params.loadMore)).finally(() => {
    inFlightSyncs.delete(lockKey);
  });
  inFlightSyncs.set(lockKey, job);
  return job;
}

async function executeSyncJob(
  wallet: UserWallet,
  targetNetworkCode?: string,
  loadMore = false
): Promise<WalletPortfolioSummaryView> {
  const priorStates = await prisma.walletNetworkSync.findMany({
    where: {
      walletId: wallet.id,
      ...(targetNetworkCode ? { networkCode: targetNetworkCode.toUpperCase() } : {}),
    },
  });
  const prevCursors = new Map<string, Record<string, unknown> | null>(
    priorStates.map((s) => [s.networkCode, (s.cursorJson as Record<string, unknown> | null) ?? null])
  );

  const syncStartedAt = new Date();
  let outputs: NetworkSyncOutput[] = [];
  if (wallet.chainType === ChainEcosystem.EVM) {
    outputs = await syncEvmWalletAddress({
      walletAddress: wallet.checksumAddress,
      targetNetworkCode,
      prevCursors,
      loadMore,
    });
  } else if (wallet.chainType === ChainEcosystem.SOLANA) {
    outputs = await syncSolanaWalletAddress({
      walletAddress: wallet.checksumAddress,
      targetNetworkCode,
      prevCursors,
      loadMore,
    });
  } else if (wallet.chainType === ChainEcosystem.COSMOS) {
    outputs = await syncCosmosWalletAddress({
      walletAddress: wallet.checksumAddress,
      targetNetworkCode,
      prevCursors,
      loadMore,
    });
  } else if (wallet.chainType === ChainEcosystem.BITCOIN) {
    outputs = await syncBitcoinWalletAddress({
      walletAddress: wallet.checksumAddress,
    });
  } else if (wallet.chainType === ChainEcosystem.CARDANO) {
    outputs = await syncCardanoWalletAddress({
      walletAddress: wallet.checksumAddress,
    });
  } else {
    outputs = await syncPolkadotWalletAddress({
      walletAddress: wallet.checksumAddress,
    });
  }

  const allHoldings = outputs.flatMap((o) => o.holdings);
  const priceLookup = await resolvePortfolioAssetPrices(allHoldings);
  const now = new Date();

  for (const out of outputs) {
    const detectedAssetCount = out.holdings.filter((h) => {
      try {
        return new Decimal(h.balanceFormatted || '0').gt(0);
      } catch {
        return false;
      }
    }).length;

    await prisma.$transaction(async (tx) => {
      // 1. Persist fresh balances when network responded cleanly
      if (!out.syncError) {
        const activeKeys: string[] = [];
        for (const h of out.holdings) {
          activeKeys.push(h.assetKey);
          const valuation = priceLookup.get(`${h.networkCode}:${h.assetKey}`) ?? {
            usdPrice: null,
            usdValue: null,
            change24hPct: null,
            priceSource: null,
          };
          const isTestnet = Boolean(h.isTestnet ?? out.isTestnet);
          const discoverySource = h.discoverySource ?? out.providerUsed ?? null;
          const verificationStatus =
            h.verificationStatus ?? (h.isSupportedToken ? 'VERIFIED' : 'DETECTED');
          const explorerUrl = h.explorerUrl ?? null;

          await tx.walletAssetBalance.upsert({
            where: {
              walletId_networkCode_assetKey: {
                walletId: wallet.id,
                networkCode: out.networkCode,
                assetKey: h.assetKey,
              },
            },
            update: {
              chainType: out.chainType,
              networkName: out.networkName,
              chainId: out.chainId,
              chainIdentifier: out.chainIdentifier,
              symbol: h.symbol,
              name: h.name,
              standard: h.standard,
              contractAddress: h.contractAddress,
              decimals: h.decimals,
              balanceRaw: h.balanceRaw,
              balanceFormatted: h.balanceFormatted,
              logoUrl: h.logoUrl,
              usdPrice: valuation.usdPrice,
              usdValue: valuation.usdValue,
              change24hPct: valuation.change24hPct,
              priceSource: valuation.priceSource,
              discoverySource,
              verificationStatus,
              explorerUrl,
              isTestnet,
              isSupportedToken: h.isSupportedToken,
            },
            create: {
              walletId: wallet.id,
              chainType: out.chainType,
              networkCode: out.networkCode,
              networkName: out.networkName,
              chainId: out.chainId,
              chainIdentifier: out.chainIdentifier,
              assetKey: h.assetKey,
              symbol: h.symbol,
              name: h.name,
              standard: h.standard,
              contractAddress: h.contractAddress,
              decimals: h.decimals,
              balanceRaw: h.balanceRaw,
              balanceFormatted: h.balanceFormatted,
              logoUrl: h.logoUrl,
              usdPrice: valuation.usdPrice,
              usdValue: valuation.usdValue,
              change24hPct: valuation.change24hPct,
              priceSource: valuation.priceSource,
              discoverySource,
              verificationStatus,
              explorerUrl,
              isTestnet,
              isSupportedToken: h.isSupportedToken,
            },
          });
        }

        // Prune sold tokens no longer present in fresh non-zero holdings
        if (activeKeys.length > 0) {
          await tx.walletAssetBalance.deleteMany({
            where: {
              walletId: wallet.id,
              networkCode: out.networkCode,
              assetKey: { notIn: activeKeys },
            },
          });
        }
      }

      // 2. Deduplicated transaction upserts
      for (const item of out.transactions) {
        await tx.walletOnChainTransaction.upsert({
          where: {
            walletId_networkCode_txHash_logKey: {
              walletId: wallet.id,
              networkCode: item.networkCode,
              txHash: item.txHash,
              logKey: item.logKey,
            },
          },
          update: {
            status: item.status,
            blockNumberOrSlot: item.blockNumberOrSlot,
            blockTimestamp: item.blockTimestamp,
            feeFormatted: item.feeFormatted,
            gasUsed: item.gasUsed,
            gasPrice: item.gasPrice,
            explorerUrl: item.explorerUrl,
            providerUsed: item.providerUsed,
            metadataJson: (item.metadataJson ?? undefined) as Prisma.InputJsonValue | undefined,
          },
          create: {
            walletId: wallet.id,
            chainType: item.chainType,
            networkCode: item.networkCode,
            networkName: item.networkName,
            chainId: item.chainId,
            chainIdentifier: item.chainIdentifier,
            txHash: item.txHash,
            logKey: item.logKey,
            direction: item.direction,
            category: item.category,
            txTypeLabel: item.txTypeLabel,
            status: item.status,
            assetSymbol: item.assetSymbol,
            assetName: item.assetName,
            tokenStandard: item.tokenStandard,
            tokenContractAddress: item.tokenContractAddress,
            tokenDecimals: item.tokenDecimals,
            amountRaw: item.amountRaw,
            amountFormatted: item.amountFormatted,
            nativeValueFormatted: item.nativeValueFormatted,
            fromAddress: item.fromAddress,
            toAddress: item.toAddress,
            blockNumberOrSlot: item.blockNumberOrSlot,
            blockTimestamp: item.blockTimestamp,
            feeFormatted: item.feeFormatted,
            feeSymbol: item.feeSymbol,
            gasUsed: item.gasUsed,
            gasPrice: item.gasPrice,
            explorerUrl: item.explorerUrl,
            providerUsed: item.providerUsed,
            metadataJson: (item.metadataJson ?? undefined) as Prisma.InputJsonValue | undefined,
          },
        });
      }

      const [txCount, latestTx] = await Promise.all([
        tx.walletOnChainTransaction.count({
          where: { walletId: wallet.id, networkCode: out.networkCode },
        }),
        tx.walletOnChainTransaction.findFirst({
          where: { walletId: wallet.id, networkCode: out.networkCode },
          orderBy: { blockTimestamp: 'desc' },
          select: { blockTimestamp: true },
        }),
      ]);

      // Preserve prior pagination cursor on regular top-page refresh if we already have one unless resetting via loadMore
      const mergedCursor = loadMore
        ? out.cursorJson
        : (prevCursors.get(out.networkCode) ?? out.cursorJson);

      await tx.walletNetworkSync.upsert({
        where: {
          walletId_networkCode: {
            walletId: wallet.id,
            networkCode: out.networkCode,
          },
        },
        update: {
          networkName: out.networkName,
          nativeCurrencySymbol: out.nativeCurrencySymbol ?? null,
          chainType: out.chainType,
          chainId: out.chainId,
          chainIdentifier: out.chainIdentifier,
          coverageStatus: out.coverageStatus as WalletSyncCoverage,
          tokenDiscoveryStatus: out.tokenDiscoveryStatus ?? 'PARTIAL',
          detectedAssetCount,
          providerUsed: out.providerUsed,
          cursorJson: (mergedCursor ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          totalSyncedTxs: txCount,
          latestTxAt: latestTx?.blockTimestamp ?? null,
          syncError: out.syncError,
          lastSyncedAt: now,
        },
        create: {
          walletId: wallet.id,
          chainType: out.chainType,
          networkCode: out.networkCode,
          networkName: out.networkName,
          nativeCurrencySymbol: out.nativeCurrencySymbol ?? null,
          chainId: out.chainId,
          chainIdentifier: out.chainIdentifier,
          coverageStatus: out.coverageStatus as WalletSyncCoverage,
          tokenDiscoveryStatus: out.tokenDiscoveryStatus ?? 'PARTIAL',
          detectedAssetCount,
          providerUsed: out.providerUsed,
          cursorJson: (mergedCursor ?? Prisma.JsonNull) as Prisma.InputJsonValue,
          totalSyncedTxs: txCount,
          latestTxAt: latestTx?.blockTimestamp ?? null,
          syncError: out.syncError,
          lastSyncedAt: now,
        },
      });

      await tx.walletSyncLog.create({
        data: {
          walletId: wallet.id,
          networkCode: out.networkCode,
          providerUsed: out.providerUsed,
          syncStatus: out.syncError ? 'FAILED' : out.coverageStatus,
          detectedAssetCount,
          errorMessage: out.syncError,
          startedAt: syncStartedAt,
          completedAt: now,
        },
      });
    });
  }

  // Keep sync log table bounded (latest 25 entries per wallet)
  const staleLogs = await prisma.walletSyncLog.findMany({
    where: { walletId: wallet.id },
    orderBy: { startedAt: 'desc' },
    skip: 25,
    select: { id: true },
  });
  if (staleLogs.length > 0) {
    await prisma.walletSyncLog.deleteMany({
      where: { id: { in: staleLogs.map((l) => l.id) } },
    });
  }

  emitToUser(wallet.userRefId, SOCKET_EVENTS.WALLET_LIST_UPDATED, {
    walletId: wallet.id,
    syncedAt: now.toISOString(),
  });

  return buildPortfolioViewFromDb(wallet);
}

export async function queryWalletTransactions(params: {
  userRefId: string;
  walletId: string;
  page?: number;
  limit?: number;
  networkCode?: string;
  filter?: string;
  asset?: string;
  status?: string;
  search?: string;
  from?: string;
  to?: string;
  sort?: 'asc' | 'desc';
}): Promise<{
  items: WalletOnChainTxView[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  const wallet = await assertOwnedWallet(params.userRefId, params.walletId);
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 20));

  const where: Prisma.WalletOnChainTransactionWhereInput = {
    walletId: wallet.id,
  };

  if (params.networkCode && params.networkCode !== 'ALL') {
    where.networkCode = params.networkCode.toUpperCase();
  }

  if (params.filter && params.filter !== 'ALL') {
    if (params.filter === 'SENT' || params.filter === 'RECEIVED') {
      where.direction = params.filter;
    } else {
      where.category = params.filter as Prisma.WalletOnChainTransactionWhereInput['category'];
    }
  }

  if (params.status && ['SUCCESS', 'FAILED', 'PENDING'].includes(params.status.toUpperCase())) {
    where.status = params.status.toUpperCase() as Prisma.WalletOnChainTransactionWhereInput['status'];
  }

  if (params.asset?.trim()) {
    where.assetSymbol = { contains: params.asset.trim(), mode: 'insensitive' };
  }

  if (params.search?.trim()) {
    const q = params.search.trim();
    where.OR = [
      { txHash: { contains: q, mode: 'insensitive' } },
      { fromAddress: { contains: q, mode: 'insensitive' } },
      { toAddress: { contains: q, mode: 'insensitive' } },
      { tokenContractAddress: { contains: q, mode: 'insensitive' } },
      { assetSymbol: { contains: q, mode: 'insensitive' } },
    ];
  }

  if (params.from || params.to) {
    where.blockTimestamp = {
      ...(params.from ? { gte: new Date(params.from) } : {}),
      ...(params.to ? { lte: new Date(params.to) } : {}),
    };
  }

  const orderDir = params.sort === 'asc' ? 'asc' : 'desc';
  const [rows, total] = await Promise.all([
    prisma.walletOnChainTransaction.findMany({
      where,
      orderBy: [{ blockTimestamp: { sort: orderDir, nulls: 'last' } }, { createdAt: orderDir }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.walletOnChainTransaction.count({ where }),
  ]);

  return {
    items: rows.map((r) => ({
      id: r.id,
      walletId: r.walletId,
      chainType: r.chainType,
      networkCode: r.networkCode,
      networkName: r.networkName,
      chainId: r.chainId,
      chainIdentifier: r.chainIdentifier,
      txHash: r.txHash,
      logKey: r.logKey,
      direction: r.direction,
      category: r.category,
      txTypeLabel: r.txTypeLabel,
      status: r.status,
      assetSymbol: r.assetSymbol,
      assetName: r.assetName,
      tokenStandard: r.tokenStandard,
      tokenContractAddress: r.tokenContractAddress,
      tokenDecimals: r.tokenDecimals,
      amountRaw: r.amountRaw,
      amountFormatted: r.amountFormatted,
      nativeValueFormatted: r.nativeValueFormatted,
      fromAddress: r.fromAddress,
      toAddress: r.toAddress,
      blockNumberOrSlot: r.blockNumberOrSlot,
      blockTimestamp: r.blockTimestamp?.toISOString() ?? null,
      feeFormatted: r.feeFormatted,
      feeSymbol: r.feeSymbol,
      gasUsed: r.gasUsed,
      gasPrice: r.gasPrice,
      explorerUrl: r.explorerUrl,
      providerUsed: r.providerUsed,
      metadataJson: (r.metadataJson as Record<string, unknown> | null) ?? null,
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  };
}

export async function getWalletTransactionDetail(params: {
  userRefId: string;
  walletId: string;
  txHash: string;
  networkCode?: string;
}) {
  const wallet = await assertOwnedWallet(params.userRefId, params.walletId);
  const rows = await prisma.walletOnChainTransaction.findMany({
    where: {
      walletId: wallet.id,
      txHash: params.txHash.trim(),
      ...(params.networkCode ? { networkCode: params.networkCode.toUpperCase() } : {}),
    },
    orderBy: [{ logKey: 'asc' }],
  });

  if (rows.length === 0) {
    throw new AppError(404, 'WALLET_TX_NOT_FOUND', 'Transaction record not found for this wallet.');
  }

  const primary = rows.find((r) => r.logKey === 'main') ?? rows[0]!;
  return {
    transaction: {
      id: primary.id,
      walletId: primary.walletId,
      chainType: primary.chainType,
      networkCode: primary.networkCode,
      networkName: primary.networkName,
      chainId: primary.chainId,
      chainIdentifier: primary.chainIdentifier,
      txHash: primary.txHash,
      logKey: primary.logKey,
      direction: primary.direction,
      category: primary.category,
      txTypeLabel: primary.txTypeLabel,
      status: primary.status,
      assetSymbol: primary.assetSymbol,
      assetName: primary.assetName,
      tokenStandard: primary.tokenStandard,
      tokenContractAddress: primary.tokenContractAddress,
      tokenDecimals: primary.tokenDecimals,
      amountRaw: primary.amountRaw,
      amountFormatted: primary.amountFormatted,
      nativeValueFormatted: primary.nativeValueFormatted,
      fromAddress: primary.fromAddress,
      toAddress: primary.toAddress,
      blockNumberOrSlot: primary.blockNumberOrSlot,
      blockTimestamp: primary.blockTimestamp?.toISOString() ?? null,
      feeFormatted: primary.feeFormatted,
      feeSymbol: primary.feeSymbol,
      gasUsed: primary.gasUsed,
      gasPrice: primary.gasPrice,
      explorerUrl: primary.explorerUrl,
      providerUsed: primary.providerUsed,
      metadataJson: (primary.metadataJson as Record<string, unknown> | null) ?? null,
      fromExplorerUrl: primary.fromAddress
        ? resolveChainExplorerAddressUrl({
            chainType: primary.chainType,
            address: primary.fromAddress,
            chainId: primary.chainId,
            chainIdentifier: primary.chainIdentifier,
            networkCode: primary.networkCode,
          })
        : null,
      toExplorerUrl: primary.toAddress
        ? resolveChainExplorerAddressUrl({
            chainType: primary.chainType,
            address: primary.toAddress,
            chainId: primary.chainId,
            chainIdentifier: primary.chainIdentifier,
            networkCode: primary.networkCode,
          })
        : null,
    },
    relatedEvents: rows.map((r) => ({
      id: r.id,
      logKey: r.logKey,
      category: r.category,
      direction: r.direction,
      txTypeLabel: r.txTypeLabel,
      assetSymbol: r.assetSymbol,
      tokenStandard: r.tokenStandard,
      tokenContractAddress: r.tokenContractAddress,
      amountFormatted: r.amountFormatted,
      fromAddress: r.fromAddress,
      toAddress: r.toAddress,
      metadataJson: r.metadataJson,
    })),
  };
}

export function triggerBackgroundWalletSync(userRefId: string, walletId: string): void {
  if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
  void syncWalletBlockchainData({ userRefId, walletId }).catch((err) => {
    logger.debug({ err, walletId }, 'Deferred post-auth wallet sync failed');
  });
}

/**
 * Aggregates discovered balances, valuations, and network sync coverage across ALL
 * connected wallets belonging to the authenticated user, deduplicating shared addresses.
 */
export async function getAggregatedUserWalletAssets(
  userRefId: string,
  opts?: { autoSyncIfEmpty?: boolean }
): Promise<AggregatedWalletAssetsResponse> {
  const [wallets, activeStakingAssets, activeNetworkCount] = await Promise.all([
    prisma.userWallet.findMany({
      where: { userRefId },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    }),
    prisma.stakingAsset.findMany({
      where: { isActive: true, isPublished: true },
      select: {
        id: true,
        ticker: true,
        contractAddress: true,
        network: { select: { code: true } },
      },
    }),
    prisma.stakingNetwork.count({ where: { status: { not: 'DEPRECATED' } } }),
  ]);

  const stakingAssetByContract = new Map<string, string>();
  const stakingAssetByNativeSymbol = new Map<string, string>();
  for (const sa of activeStakingAssets) {
    const netCode = sa.network.code.toUpperCase();
    if (sa.contractAddress) {
      stakingAssetByContract.set(`${netCode}:${sa.contractAddress.toLowerCase()}`, sa.id);
    } else {
      stakingAssetByNativeSymbol.set(`${netCode}:${sa.ticker.toUpperCase()}`, sa.id);
    }
  }

  const summaries: WalletPortfolioSummaryView[] = [];
  for (const w of wallets) {
    summaries.push(
      await getWalletPortfolioView(userRefId, w.id, {
        autoSyncIfEmpty: opts?.autoSyncIfEmpty ?? true,
      })
    );
  }

  const seenOnChainKeys = new Set<string>();
  let totalUsdDec = new Decimal(0);
  let pricedNonZeroCount = 0;
  let unpricedAssetCount = 0;
  let nonZeroAssetCount = 0;
  let latestSyncedMs = 0;

  const allAssets: WalletAssetBalanceView[] = [];
  const networkCoverages: AggregatedWalletAssetsResponse['networkCoverages'] = [];
  const distinctNetworks = new Set<string>();

  const walletSummaries: AggregatedWalletAssetsResponse['wallets'] = summaries.map((summary) => {
    const wLastSync = summary.syncStates.reduce((maxMs, s) => {
      const ms = s.lastSyncedAt ? Date.parse(s.lastSyncedAt) : 0;
      if (ms > latestSyncedMs) latestSyncedMs = ms;
      return Math.max(maxMs, ms);
    }, 0);

    for (const s of summary.syncStates) {
      distinctNetworks.add(s.networkCode);
      networkCoverages.push({
        ...s,
        walletId: summary.wallet.id,
        walletProvider: summary.wallet.walletProvider,
        accountAddress: summary.wallet.checksumAddress,
      });
    }

    let walletNonZero = 0;
    for (const asset of summary.balances) {
      const netCode = asset.networkCode.toUpperCase();
      const matchedStakingId = asset.contractAddress
        ? stakingAssetByContract.get(`${netCode}:${asset.contractAddress.toLowerCase()}`) ??
          stakingAssetByContract.get(`${netCode}:${asset.contractAddress}`)
        : stakingAssetByNativeSymbol.get(`${netCode}:${asset.symbol.toUpperCase()}`);

      const enrichedAsset: WalletAssetBalanceView = {
        ...asset,
        stakingAssetId: matchedStakingId ?? asset.stakingAssetId ?? null,
      };
      allAssets.push(enrichedAsset);

      const balDec = new Decimal(asset.balanceFormatted || '0');
      const isPositive = balDec.gt(0);
      if (isPositive) walletNonZero += 1;

      const dedupKey = `${asset.chainType}:${summary.wallet.checksumAddress.toLowerCase()}:${netCode}:${asset.assetKey}`;
      if (!seenOnChainKeys.has(dedupKey)) {
        seenOnChainKeys.add(dedupKey);
        if (isPositive) {
          nonZeroAssetCount += 1;
          if (asset.usdValue !== null) {
            totalUsdDec = totalUsdDec.plus(asset.usdValue);
            pricedNonZeroCount += 1;
          } else {
            unpricedAssetCount += 1;
          }
        }
      }
    }

    return {
      ...summary.wallet,
      totalUsdValue: summary.totalUsdValue,
      nonZeroAssetCount: walletNonZero,
      hasUnpricedAssets: summary.hasUnpricedAssets,
      lastSyncedAt: wLastSync > 0 ? new Date(wLastSync).toISOString() : null,
    };
  });

  // Sort non-zero USD value descending, then non-zero balance descending, then symbol
  allAssets.sort((a, b) => {
    const aPos = new Decimal(a.balanceFormatted || '0').gt(0);
    const bPos = new Decimal(b.balanceFormatted || '0').gt(0);
    if (aPos !== bPos) return aPos ? -1 : 1;
    const aUsd = a.usdValue !== null ? Number(a.usdValue) : -1;
    const bUsd = b.usdValue !== null ? Number(b.usdValue) : -1;
    if (aUsd !== bUsd) return bUsd - aUsd;
    return a.symbol.localeCompare(b.symbol);
  });

  const resolvedTotalUsd =
    pricedNonZeroCount > 0
      ? totalUsdDec.toFixed(2)
      : unpricedAssetCount === 0 && wallets.length > 0 && nonZeroAssetCount === 0
        ? '0.00'
        : null;

  return {
    totalUsdValue: resolvedTotalUsd,
    hasUnpricedAssets: unpricedAssetCount > 0,
    unpricedAssetCount,
    totalDetectedAssets: allAssets.length,
    nonZeroAssetCount,
    connectedWalletCount: wallets.length,
    supportedNetworkCount: Math.max(distinctNetworks.size, activeNetworkCount),
    lastSyncedAt: latestSyncedMs > 0 ? new Date(latestSyncedMs).toISOString() : null,
    wallets: walletSummaries,
    networkCoverages,
    assets: allAssets,
  };
}

/**
 * Forces a fresh live blockchain sync across all wallets owned by a user (bounded concurrency = 2).
 */
export async function syncAllUserWallets(userRefId: string): Promise<AggregatedWalletAssetsResponse> {
  const wallets = await prisma.userWallet.findMany({
    where: { userRefId },
    orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    select: { id: true },
  });

  const concurrency = 2;
  for (let i = 0; i < wallets.length; i += concurrency) {
    const batch = wallets.slice(i, i + concurrency);
    await Promise.allSettled(
      batch.map((w) => syncWalletBlockchainData({ userRefId, walletId: w.id }))
    );
  }

  return getAggregatedUserWalletAssets(userRefId, { autoSyncIfEmpty: false });
}
