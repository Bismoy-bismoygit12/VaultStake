import {
  ChainEcosystem,
  WalletAssetStandard,
  WalletSyncCoverage,
  WalletTxCategory,
  WalletTxDirection,
  WalletTxStatus,
} from '@prisma/client';
import { Connection, PublicKey } from '@solana/web3.js';
import {
  resolveChainExplorerAddressUrl,
  resolveChainExplorerTxUrl,
} from '@staking/shared';
import Decimal from 'decimal.js';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { getActiveRpcUrlsForNetwork } from '../web3/chain-bootstrap.service';
import { fetchJsonWithRetry, formatRawUnits, isNonZeroAmount } from './wallet-http';
import type { IndexedAssetHolding, IndexedWalletTx, NetworkSyncOutput } from './wallet-indexer.types';

const TOKEN_PROGRAM_ID = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const TOKEN_2022_PROGRAM_ID = new PublicKey('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb');

const KNOWN_SOLANA_MINTS: Record<string, { symbol: string; name: string; logoUrl?: string }> = {
  So11111111111111111111111111111111111111112: { symbol: 'WSOL', name: 'Wrapped SOL' },
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: { symbol: 'USDC', name: 'USD Coin' },
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: { symbol: 'USDT', name: 'Tether USD' },
  JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN: { symbol: 'JUP', name: 'Jupiter' },
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: { symbol: 'JitoSOL', name: 'Jito Staked SOL' },
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: { symbol: 'mSOL', name: 'Marinade Staked SOL' },
  DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263: { symbol: 'BONK', name: 'Bonk' },
  EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm: { symbol: 'WIF', name: 'dogwifhat' },
  HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3: { symbol: 'PYTH', name: 'Pyth Network' },
  '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R': { symbol: 'RAY', name: 'Raydium' },
  orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE: { symbol: 'ORCA', name: 'Orca' },
};

const mintMetaCache = new Map<string, { symbol: string; name: string; logoUrl: string | null; known: boolean }>();

async function resolveSplMintMeta(mint: string): Promise<{
  symbol: string;
  name: string;
  logoUrl: string | null;
  known: boolean;
}> {
  const staticEntry = KNOWN_SOLANA_MINTS[mint];
  if (staticEntry) {
    return { ...staticEntry, logoUrl: staticEntry.logoUrl ?? null, known: true };
  }
  const cached = mintMetaCache.get(mint);
  if (cached) return cached;

  try {
    const meta = await fetchJsonWithRetry<{ symbol?: string; name?: string; logoURI?: string }>(
      `https://tokens.jup.ag/token/${mint}`,
      undefined,
      { timeoutMs: 3_000, maxRetries: 0 }
    );
    if (meta?.symbol) {
      const resolved = {
        symbol: meta.symbol.slice(0, 24),
        name: (meta.name || meta.symbol).slice(0, 64),
        logoUrl: meta.logoURI ?? null,
        known: true,
      };
      mintMetaCache.set(mint, resolved);
      return resolved;
    }
  } catch {
    // Unknown or unverified mint: keep honest fallback label without skipping non-zero holding
  }

  const fallback = {
    symbol: `${mint.slice(0, 4)}…${mint.slice(-4)}`,
    name: `SPL Token (${mint.slice(0, 6)}…)`,
    logoUrl: null,
    known: false,
  };
  mintMetaCache.set(mint, fallback);
  return fallback;
}

async function resolveSolanaNetworks(targetNetworkCode?: string): Promise<
  Array<{ networkCode: string; networkName: string; rpcUrls: string[]; isTestnet: boolean }>
> {
  const dbNets = await prisma.stakingNetwork.findMany({
    where: { networkType: ChainEcosystem.SOLANA, status: { not: 'DEPRECATED' } },
    orderBy: [{ isTestnet: 'asc' }],
  });

  const defs: Array<{ networkCode: string; networkName: string; rpcUrls: string[]; isTestnet: boolean }> = [
    {
      networkCode: 'SOLANA',
      networkName: 'Solana',
      rpcUrls: [
        ...(env.HELIUS_API_KEY ? [`https://mainnet.helius-rpc.com/?api-key=${env.HELIUS_API_KEY}`] : []),
        'https://api.mainnet-beta.solana.com',
      ],
      isTestnet: false,
    },
    {
      networkCode: 'SOLANA_DEVNET',
      networkName: 'Solana Devnet',
      rpcUrls: ['https://api.devnet.solana.com'],
      isTestnet: true,
    },
  ];

  const byCode = new Map(defs.map((d) => [d.networkCode, d]));
  for (const net of dbNets) {
    const activeRpcs = await getActiveRpcUrlsForNetwork(net.id);
    const existing = byCode.get(net.code);
    if (existing) {
      if (activeRpcs.length > 0) {
        existing.rpcUrls = Array.from(new Set([...activeRpcs.map((r) => r.url), ...existing.rpcUrls]));
      }
      existing.networkName = net.name;
    } else if (activeRpcs.length > 0) {
      byCode.set(net.code, {
        networkCode: net.code,
        networkName: net.name,
        rpcUrls: activeRpcs.map((r) => r.url),
        isTestnet: net.isTestnet,
      });
    }
  }

  const list = Array.from(byCode.values());
  if (targetNetworkCode) {
    return list.filter((n) => n.networkCode === targetNetworkCode.toUpperCase());
  }
  // Sync Solana Mainnet by default unless caller explicitly requested Devnet
  return list.filter((n) => !n.isTestnet);
}

async function getWorkingSolanaConnection(rpcUrls: string[]): Promise<Connection | null> {
  for (const url of rpcUrls) {
    try {
      const conn = new Connection(url, {
        commitment: 'confirmed',
        disableRetryOnRateLimit: true,
      });
      await conn.getSlot();
      return conn;
    } catch {
      continue;
    }
  }
  return null;
}

export async function syncSolanaWalletAddress(params: {
  walletAddress: string;
  targetNetworkCode?: string;
  prevCursors?: Map<string, Record<string, unknown> | null>;
  loadMore?: boolean;
}): Promise<NetworkSyncOutput[]> {
  const owner = new PublicKey(params.walletAddress);
  const ownerStr = owner.toBase58();
  const networks = await resolveSolanaNetworks(params.targetNetworkCode);
  const outputs: NetworkSyncOutput[] = [];

  const dbSolanaTokens = await prisma.stakingAsset.findMany({
    where: {
      network: { networkType: ChainEcosystem.SOLANA },
      tokenType: 'CONTRACT',
      contractAddress: { not: null },
    },
    select: {
      id: true,
      ticker: true,
      name: true,
      logoUrl: true,
      contractAddress: true,
      isVerified: true,
    },
  });
  const dbTokenByMint = new Map(
    dbSolanaTokens
      .filter((t) => t.contractAddress)
      .map((t) => [t.contractAddress!, t])
  );

  for (const net of networks) {
    const prevCursor = params.prevCursors?.get(net.networkCode) ?? null;
    const conn = await getWorkingSolanaConnection(net.rpcUrls);
    if (!conn) {
      outputs.push({
        networkCode: net.networkCode,
        networkName: net.networkName,
        nativeCurrencySymbol: 'SOL',
        chainType: ChainEcosystem.SOLANA,
        chainId: null,
        chainIdentifier: null,
        isTestnet: net.isTestnet,
        coverageStatus: WalletSyncCoverage.UNAVAILABLE,
        tokenDiscoveryStatus: 'UNSUPPORTED',
        providerUsed: null,
        cursorJson: prevCursor,
        coverageNote: 'All Solana RPC endpoints failed health probe.',
        syncError: 'Solana RPC unavailable',
        holdings: [],
        transactions: [],
      });
      continue;
    }

    const holdings: IndexedAssetHolding[] = [];
    let syncError: string | null = null;

    // 1. Native SOL balance
    try {
      const lamports = await conn.getBalance(owner);
      holdings.push({
        networkCode: net.networkCode,
        networkName: net.networkName,
        chainType: ChainEcosystem.SOLANA,
        chainId: null,
        chainIdentifier: null,
        assetKey: 'NATIVE:SOL',
        symbol: 'SOL',
        name: net.isTestnet ? 'Solana (Devnet)' : 'Solana',
        standard: WalletAssetStandard.NATIVE,
        contractAddress: null,
        decimals: 9,
        balanceRaw: String(lamports),
        balanceFormatted: formatRawUnits(lamports, 9),
        logoUrl: null,
        isSupportedToken: true,
        discoverySource: 'solana-rpc',
        verificationStatus: 'VERIFIED',
        explorerUrl: resolveChainExplorerAddressUrl({
          chainType: 'SOLANA',
          networkCode: net.networkCode,
          address: ownerStr,
        }),
        isTestnet: net.isTestnet,
      });
    } catch (err) {
      syncError = err instanceof Error ? err.message : 'SOL balance lookup failed';
    }

    // 2. SPL + Token-2022 Token Holdings
    try {
      const [classicAccounts, token2022Accounts] = await Promise.all([
        conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_PROGRAM_ID }).catch(() => ({ value: [] })),
        conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN_2022_PROGRAM_ID }).catch(() => ({ value: [] })),
      ]);

      const aggregatedByMint = new Map<
        string,
        { raw: bigint; decimals: number; extSymbol?: string; extName?: string; isToken2022: boolean }
      >();

      const appendAccounts = (accs: typeof classicAccounts.value, isToken2022: boolean) => {
        for (const acc of accs) {
          const info = (acc.account.data as any)?.parsed?.info;
          const mint: string | undefined = info?.mint;
          const tokAmount = info?.tokenAmount;
          if (!mint || !tokAmount?.amount) continue;
          const raw = BigInt(String(tokAmount.amount));
          if (raw === 0n) continue;

          const prev = aggregatedByMint.get(mint);
          const extensions = Array.isArray(info?.extensions) ? info.extensions : [];
          const metaExt = extensions.find((e: any) => e?.extension === 'tokenMetadata')?.state;
          aggregatedByMint.set(mint, {
            raw: (prev?.raw ?? 0n) + raw,
            decimals: Number(tokAmount.decimals ?? prev?.decimals ?? 0),
            extSymbol: prev?.extSymbol ?? metaExt?.symbol,
            extName: prev?.extName ?? metaExt?.name,
            isToken2022: prev?.isToken2022 || isToken2022,
          });
        }
      };
      appendAccounts(classicAccounts.value, false);
      appendAccounts(token2022Accounts.value, true);

      for (const [mint, data] of aggregatedByMint.entries()) {
        const meta = await resolveSplMintMeta(mint);
        const dbTok = dbTokenByMint.get(mint);
        const symbol = (dbTok?.ticker || data.extSymbol || meta.symbol).trim();
        const name = (dbTok?.name || data.extName || meta.name).trim();
        const balanceFormatted = formatRawUnits(data.raw, data.decimals);
        if (!isNonZeroAmount(balanceFormatted)) continue;
        holdings.push({
          networkCode: net.networkCode,
          networkName: net.networkName,
          chainType: ChainEcosystem.SOLANA,
          chainId: null,
          chainIdentifier: null,
          assetKey: `SPL:${mint}`,
          symbol,
          name,
          standard: data.isToken2022 ? WalletAssetStandard.TOKEN_2022 : WalletAssetStandard.SPL,
          contractAddress: mint,
          decimals: data.decimals,
          balanceRaw: data.raw.toString(),
          balanceFormatted,
          logoUrl: dbTok?.logoUrl || meta.logoUrl,
          isSupportedToken: Boolean(dbTok || meta.known || data.extSymbol),
          discoverySource: data.isToken2022 ? 'solana-token2022-rpc' : 'solana-spl-rpc',
          verificationStatus: dbTok?.isVerified || meta.known ? 'VERIFIED' : 'DETECTED',
          explorerUrl: resolveChainExplorerAddressUrl({
            chainType: 'SOLANA',
            networkCode: net.networkCode,
            address: mint,
          }),
          isTestnet: net.isTestnet,
          stakingAssetId: dbTok?.id ?? null,
        });
      }
    } catch (err) {
      logger.debug({ err, ownerStr }, 'SPL token accounts lookup failed');
    }

    // 3. Transaction History (Helius enhanced when HELIUS_API_KEY configured on mainnet, else official Solana RPC)
    const transactions: IndexedWalletTx[] = [];
    let nextCursor: Record<string, unknown> | null = null;
    let providerUsed = 'solana-rpc';
    let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.FULL;
    let coverageNote: string | null = null;
    const beforeSig =
      params.loadMore && typeof prevCursor?.before === 'string' ? prevCursor.before : undefined;

    if (env.HELIUS_API_KEY && !net.isTestnet) {
      try {
        providerUsed = 'helius';
        const url = new URL(`https://api.helius.xyz/v0/addresses/${ownerStr}/transactions`);
        url.searchParams.set('api-key', env.HELIUS_API_KEY);
        url.searchParams.set('limit', '25');
        if (beforeSig) url.searchParams.set('before', beforeSig);

        const items = await fetchJsonWithRetry<
          Array<{
            signature: string;
            slot: number;
            timestamp: number;
            fee: number;
            type: string;
            source?: string;
            description?: string;
            transactionError?: unknown;
            nativeTransfers?: Array<{ fromUserAccount?: string; toUserAccount?: string; amount: number }>;
            tokenTransfers?: Array<{
              fromUserAccount?: string;
              toUserAccount?: string;
              mint: string;
              tokenAmount: number;
              tokenStandard?: string;
            }>;
          }>
        >(url.toString());

        for (const item of items) {
          const failed = Boolean(item.transactionError);
          const feeSol = formatRawUnits(item.fee || 0, 9);
          const txTime = item.timestamp ? new Date(item.timestamp * 1000) : null;
          const isStake = item.type?.includes('STAKE');
          const tokXfer = (item.tokenTransfers ?? []).find(
            (t) => t.fromUserAccount === ownerStr || t.toUserAccount === ownerStr
          );
          const natXfer = (item.nativeTransfers ?? []).find(
            (t) => t.fromUserAccount === ownerStr || t.toUserAccount === ownerStr
          );

          let fromAddr = tokXfer?.fromUserAccount ?? natXfer?.fromUserAccount ?? null;
          let toAddr = tokXfer?.toUserAccount ?? natXfer?.toUserAccount ?? null;
          let dir: WalletTxDirection = WalletTxDirection.OTHER;
          if (failed) dir = WalletTxDirection.FAILED;
          else if (isStake) dir = WalletTxDirection.STAKING;
          else if (fromAddr === ownerStr && toAddr === ownerStr) dir = WalletTxDirection.SELF;
          else if (fromAddr === ownerStr) dir = WalletTxDirection.SENT;
          else if (toAddr === ownerStr) dir = WalletTxDirection.RECEIVED;
          else if (item.type && item.type !== 'TRANSFER') dir = WalletTxDirection.CONTRACT;

          let category: WalletTxCategory = WalletTxCategory.CONTRACT_INTERACTION;
          if (failed) category = WalletTxCategory.FAILED;
          else if (isStake) category = WalletTxCategory.STAKING;
          else if (tokXfer) category = WalletTxCategory.TOKEN_TRANSFER;
          else if (natXfer && (item.type === 'TRANSFER' || item.type === 'SOL_TRANSFER')) category = WalletTxCategory.NATIVE_TRANSFER;

          let sym = 'SOL';
          let name = 'Solana';
          let mint: string | null = null;
          let amtFormatted: string | null = natXfer ? formatRawUnits(natXfer.amount, 9) : '0';

          if (tokXfer) {
            const meta = await resolveSplMintMeta(tokXfer.mint);
            sym = meta.symbol;
            name = meta.name;
            mint = tokXfer.mint;
            amtFormatted = new Decimal(tokXfer.tokenAmount || 0).toFixed();
          }

          transactions.push({
            networkCode: net.networkCode,
            networkName: net.networkName,
            chainType: ChainEcosystem.SOLANA,
            chainId: null,
            chainIdentifier: null,
            txHash: item.signature,
            logKey: 'main',
            direction: dir,
            category,
            txTypeLabel: failed ? 'Failed Solana Tx' : item.type || 'Solana Transaction',
            status: failed ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
            assetSymbol: sym,
            assetName: name,
            tokenStandard: tokXfer ? 'SPL' : isStake ? 'STAKE_PROGRAM' : 'NATIVE',
            tokenContractAddress: mint,
            tokenDecimals: tokXfer ? null : 9,
            amountRaw: natXfer && !tokXfer ? String(natXfer.amount) : null,
            amountFormatted: amtFormatted,
            nativeValueFormatted: natXfer ? formatRawUnits(natXfer.amount, 9) : null,
            fromAddress: fromAddr,
            toAddress: toAddr,
            blockNumberOrSlot: String(item.slot),
            blockTimestamp: txTime,
            feeFormatted: feeSol,
            feeSymbol: 'SOL',
            gasUsed: null,
            gasPrice: null,
            explorerUrl: resolveChainExplorerTxUrl({
              chainType: 'SOLANA',
              networkCode: net.networkCode,
              txHash: item.signature,
            }),
            providerUsed: 'helius',
            metadataJson: { source: item.source, description: item.description, type: item.type },
          });
        }

        const last = items[items.length - 1];
        nextCursor = items.length >= 25 && last ? { before: last.signature } : null;
        coverageStatus = nextCursor ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL;
      } catch (err) {
        logger.warn({ err, ownerStr }, 'Helius tx query failed, falling back to official Solana RPC');
      }
    }

    if (transactions.length === 0) {
      try {
        providerUsed = 'solana-rpc';
        const pageSize = env.HELIUS_API_KEY ? 25 : 8;
        const sigs = await conn.getSignaturesForAddress(owner, { limit: pageSize, before: beforeSig });
        if (sigs.length > 0) {
          const parsedTxs: Array<Awaited<ReturnType<Connection['getParsedTransaction']>>> = [];
          for (let c = 0; c < sigs.length; c += 2) {
            const chunk = sigs.slice(c, c + 2);
            const resolvedChunk = await Promise.all(
              chunk.map((s) =>
                conn
                  .getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 })
                  .catch(() => null)
              )
            );
            parsedTxs.push(...resolvedChunk);
            if (c + 2 < sigs.length && !env.HELIUS_API_KEY) {
              await new Promise((r) => setTimeout(r, 250));
            }
          }

          for (let i = 0; i < sigs.length; i += 1) {
            const sigInfo = sigs[i]!;
            const parsed = parsedTxs[i] ?? null;
            const failed = Boolean(sigInfo.err || parsed?.meta?.err);
            const feeLamports = parsed?.meta?.fee;
            const feeFormatted = feeLamports !== undefined ? formatRawUnits(feeLamports, 9) : null;
            const blockTimestamp =
              sigInfo.blockTime !== undefined && sigInfo.blockTime !== null
                ? new Date(Number(sigInfo.blockTime) * 1000)
                : null;

            const accountKeys =
              parsed?.transaction?.message?.accountKeys?.map((k) =>
                typeof k === 'string' ? k : k.pubkey.toBase58()
              ) ?? [];
            const ownerIdx = accountKeys.indexOf(ownerStr);

            const instructions = (parsed?.transaction?.message?.instructions ?? []) as Array<{
              program?: string;
              programId?: { toBase58(): string } | string;
              parsed?: { type?: string; info?: Record<string, unknown> };
            }>;

            const stakeIx = instructions.find(
              (ix) =>
                ix.program === 'stake' ||
                (typeof ix.programId === 'object' ? ix.programId?.toBase58() : ix.programId) ===
                  'Stake11111111111111111111111111111111111111'
            );
            const systemTransferIx = instructions.find(
              (ix) => ix.program === 'system' && (ix.parsed?.type === 'transfer' || ix.parsed?.type === 'transferWithSeed')
            );

            // Calculate exact SPL token delta for owner
            let tokenDelta: {
              mint: string;
              decimals: number;
              rawDelta: bigint;
            } | null = null;
            const preTokens = (parsed?.meta?.preTokenBalances ?? []).filter((b) => b.owner === ownerStr);
            const postTokens = (parsed?.meta?.postTokenBalances ?? []).filter((b) => b.owner === ownerStr);
            const mintSet = new Set([
              ...preTokens.map((b) => b.mint),
              ...postTokens.map((b) => b.mint),
            ]);
            for (const m of mintSet) {
              const pre = preTokens
                .filter((b) => b.mint === m)
                .reduce((acc, b) => acc + BigInt(b.uiTokenAmount?.amount || '0'), 0n);
              const post = postTokens
                .filter((b) => b.mint === m)
                .reduce((acc, b) => acc + BigInt(b.uiTokenAmount?.amount || '0'), 0n);
              const diff = post - pre;
              if (diff !== 0n) {
                const decimals =
                  postTokens.find((b) => b.mint === m)?.uiTokenAmount?.decimals ??
                  preTokens.find((b) => b.mint === m)?.uiTokenAmount?.decimals ??
                  0;
                tokenDelta = { mint: m, decimals, rawDelta: diff };
                break;
              }
            }

            // Native SOL delta
            let solDeltaLamports = 0n;
            if (ownerIdx >= 0 && parsed?.meta?.preBalances && parsed?.meta?.postBalances) {
              const preSol = BigInt(parsed.meta.preBalances[ownerIdx] ?? 0);
              const postSol = BigInt(parsed.meta.postBalances[ownerIdx] ?? 0);
              const feeBig = BigInt(feeLamports ?? 0);
              solDeltaLamports = postSol - preSol + (ownerIdx === 0 ? feeBig : 0n);
            }

            let category: WalletTxCategory = WalletTxCategory.CONTRACT_INTERACTION;
            let direction: WalletTxDirection = WalletTxDirection.CONTRACT;
            let txTypeLabel = 'Program Interaction';
            let assetSymbol = 'SOL';
            let assetName = 'Solana';
            let tokenStandard = 'PROGRAM';
            let tokenContractAddress: string | null = null;
            let tokenDecimals: number | null = 9;
            let amountRaw: string | null = null;
            let amountFormatted: string | null = null;
            let fromAddress: string | null = ownerIdx === 0 ? ownerStr : accountKeys[0] ?? null;
            let toAddress: string | null = null;

            if (failed) {
              category = WalletTxCategory.FAILED;
              direction = WalletTxDirection.FAILED;
              txTypeLabel = 'Failed Transaction';
            } else if (stakeIx) {
              category = WalletTxCategory.STAKING;
              direction = WalletTxDirection.STAKING;
              txTypeLabel = `Stake (${stakeIx.parsed?.type || 'instruction'})`;
              tokenStandard = 'STAKE_PROGRAM';
              const absLamports = solDeltaLamports < 0n ? -solDeltaLamports : solDeltaLamports;
              amountRaw = absLamports.toString();
              amountFormatted = formatRawUnits(absLamports, 9);
            } else if (tokenDelta) {
              const meta = await resolveSplMintMeta(tokenDelta.mint);
              category = WalletTxCategory.TOKEN_TRANSFER;
              direction = tokenDelta.rawDelta > 0n ? WalletTxDirection.RECEIVED : WalletTxDirection.SENT;
              txTypeLabel = direction === WalletTxDirection.RECEIVED ? 'SPL Token Receive' : 'SPL Token Send';
              assetSymbol = meta.symbol;
              assetName = meta.name;
              tokenStandard = 'SPL';
              tokenContractAddress = tokenDelta.mint;
              tokenDecimals = tokenDelta.decimals;
              const absRaw = tokenDelta.rawDelta < 0n ? -tokenDelta.rawDelta : tokenDelta.rawDelta;
              amountRaw = absRaw.toString();
              amountFormatted = formatRawUnits(absRaw, tokenDelta.decimals);
            } else if (systemTransferIx?.parsed?.info) {
              const sFrom = String(systemTransferIx.parsed.info.source || '');
              const sTo = String(systemTransferIx.parsed.info.destination || '');
              const lamportsStr = String(systemTransferIx.parsed.info.lamports || '0');
              fromAddress = sFrom || fromAddress;
              toAddress = sTo || null;
              category = WalletTxCategory.NATIVE_TRANSFER;
              direction =
                sFrom === ownerStr && sTo === ownerStr
                  ? WalletTxDirection.SELF
                  : sFrom === ownerStr
                    ? WalletTxDirection.SENT
                    : WalletTxDirection.RECEIVED;
              txTypeLabel = direction === WalletTxDirection.SENT ? 'Send SOL' : 'Receive SOL';
              tokenStandard = 'NATIVE';
              amountRaw = lamportsStr;
              amountFormatted = formatRawUnits(lamportsStr, 9);
            } else if (solDeltaLamports !== 0n && instructions.length <= 2) {
              category = WalletTxCategory.NATIVE_TRANSFER;
              direction = solDeltaLamports > 0n ? WalletTxDirection.RECEIVED : WalletTxDirection.SENT;
              txTypeLabel = direction === WalletTxDirection.SENT ? 'Send SOL' : 'Receive SOL';
              tokenStandard = 'NATIVE';
              const absLamports = solDeltaLamports < 0n ? -solDeltaLamports : solDeltaLamports;
              amountRaw = absLamports.toString();
              amountFormatted = formatRawUnits(absLamports, 9);
            } else {
              const progList = instructions
                .map((ix) => ix.program || (typeof ix.programId === 'object' ? ix.programId?.toBase58() : ix.programId))
                .filter(Boolean);
              txTypeLabel = progList.length > 0 ? `Program (${progList[0]})` : 'Program Execution';
            }

            transactions.push({
              networkCode: net.networkCode,
              networkName: net.networkName,
              chainType: ChainEcosystem.SOLANA,
              chainId: null,
              chainIdentifier: null,
              txHash: sigInfo.signature,
              logKey: 'main',
              direction,
              category,
              txTypeLabel,
              status: failed ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
              assetSymbol,
              assetName,
              tokenStandard,
              tokenContractAddress,
              tokenDecimals,
              amountRaw,
              amountFormatted,
              nativeValueFormatted: tokenStandard === 'NATIVE' ? amountFormatted : null,
              fromAddress,
              toAddress,
              blockNumberOrSlot: String(sigInfo.slot),
              blockTimestamp,
              feeFormatted,
              feeSymbol: 'SOL',
              gasUsed: parsed?.meta?.computeUnitsConsumed ? String(parsed.meta.computeUnitsConsumed) : null,
              gasPrice: null,
              explorerUrl: resolveChainExplorerTxUrl({
                chainType: 'SOLANA',
                networkCode: net.networkCode,
                txHash: sigInfo.signature,
              }),
              providerUsed: 'solana-rpc',
              metadataJson: {
                programs: instructions.map((ix) => ix.program || ix.programId).slice(0, 6),
                memo: sigInfo.memo ?? null,
              },
            });
          }

          const lastSig = sigs[sigs.length - 1]?.signature;
          nextCursor = sigs.length >= pageSize && lastSig ? { before: lastSig } : null;
          coverageStatus = nextCursor ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL;
          if (nextCursor) {
            coverageNote = `Showing ${pageSize} transactions per sync page; click "Load Older History" to fetch earlier Solana slots.`;
          }
        }
      } catch (err) {
        syncError = err instanceof Error ? err.message : 'Solana transaction history query failed';
        coverageStatus = WalletSyncCoverage.LIMITED;
      }
    }

    outputs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      nativeCurrencySymbol: 'SOL',
      chainType: ChainEcosystem.SOLANA,
      chainId: null,
      chainIdentifier: null,
      isTestnet: net.isTestnet,
      coverageStatus,
      tokenDiscoveryStatus: 'FULL',
      providerUsed,
      cursorJson: nextCursor,
      coverageNote,
      syncError,
      holdings,
      transactions,
    });
  }

  return outputs;
}
