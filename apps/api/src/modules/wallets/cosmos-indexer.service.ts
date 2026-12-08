import { bech32 } from '@scure/base';
import {
  ChainEcosystem,
  WalletAssetStandard,
  WalletSyncCoverage,
  WalletTxCategory,
  WalletTxDirection,
  WalletTxStatus,
} from '@prisma/client';
import { resolveChainExplorerTxUrl } from '@staking/shared';
import Decimal from 'decimal.js';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { getActiveRpcUrlsForNetwork } from '../web3/chain-bootstrap.service';
import { fetchJsonWithRetry, formatRawUnits, isNonZeroAmount } from './wallet-http';
import type { IndexedAssetHolding, IndexedWalletTx, NetworkSyncOutput } from './wallet-indexer.types';

export interface CosmosChainDescriptor {
  networkCode: string;
  networkName: string;
  chainIdentifier: string;
  bech32Prefix: string;
  baseDenom: string;
  nativeSymbol: string;
  nativeName: string;
  nativeDecimals: number;
  restEndpoints: string[];
}

export const COSMOS_CHAIN_CATALOG: CosmosChainDescriptor[] = [
  {
    networkCode: 'COSMOS',
    networkName: 'Cosmos Hub',
    chainIdentifier: 'cosmoshub-4',
    bech32Prefix: 'cosmos',
    baseDenom: 'uatom',
    nativeSymbol: 'ATOM',
    nativeName: 'Cosmos ATOM',
    nativeDecimals: 6,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/cosmoshub',
      'https://cosmos-api.polkachu.com',
      'https://cosmos-rest.publicnode.com',
    ],
  },
  {
    networkCode: 'OSMOSIS',
    networkName: 'Osmosis',
    chainIdentifier: 'osmosis-1',
    bech32Prefix: 'osmo',
    baseDenom: 'uosmo',
    nativeSymbol: 'OSMO',
    nativeName: 'Osmosis',
    nativeDecimals: 6,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/osmosis',
      'https://osmosis-api.polkachu.com',
      'https://osmosis-rest.publicnode.com',
    ],
  },
  {
    networkCode: 'CELESTIA',
    networkName: 'Celestia',
    chainIdentifier: 'celestia',
    bech32Prefix: 'celestia',
    baseDenom: 'utia',
    nativeSymbol: 'TIA',
    nativeName: 'Celestia',
    nativeDecimals: 6,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/celestia',
      'https://celestia-api.polkachu.com',
    ],
  },
  {
    networkCode: 'INJECTIVE',
    networkName: 'Injective',
    chainIdentifier: 'injective-1',
    bech32Prefix: 'inj',
    baseDenom: 'inj',
    nativeSymbol: 'INJ',
    nativeName: 'Injective',
    nativeDecimals: 18,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/injective',
      'https://injective-api.polkachu.com',
    ],
  },
  {
    networkCode: 'STRIDE',
    networkName: 'Stride',
    chainIdentifier: 'stride-1',
    bech32Prefix: 'stride',
    baseDenom: 'ustrd',
    nativeSymbol: 'STRD',
    nativeName: 'Stride',
    nativeDecimals: 6,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/stride',
      'https://stride-api.polkachu.com',
    ],
  },
  {
    networkCode: 'NEUTRON',
    networkName: 'Neutron',
    chainIdentifier: 'neutron-1',
    bech32Prefix: 'neutron',
    baseDenom: 'untrn',
    nativeSymbol: 'NTRN',
    nativeName: 'Neutron',
    nativeDecimals: 6,
    restEndpoints: [
      'https://rest.lavenderfive.com:443/neutron',
      'https://neutron-api.polkachu.com',
    ],
  },
];

const DENOM_METADATA_HINTS: Record<string, { symbol: string; name: string; decimals: number }> = {
  uatom: { symbol: 'ATOM', name: 'Cosmos ATOM', decimals: 6 },
  uosmo: { symbol: 'OSMO', name: 'Osmosis', decimals: 6 },
  utia: { symbol: 'TIA', name: 'Celestia', decimals: 6 },
  inj: { symbol: 'INJ', name: 'Injective', decimals: 18 },
  ustrd: { symbol: 'STRD', name: 'Stride', decimals: 6 },
  untrn: { symbol: 'NTRN', name: 'Neutron', decimals: 6 },
  ujuno: { symbol: 'JUNO', name: 'Juno', decimals: 6 },
  uakt: { symbol: 'AKT', name: 'Akash', decimals: 6 },
  ustars: { symbol: 'STARS', name: 'Stargaze', decimals: 6 },
  uusdc: { symbol: 'USDC', name: 'Noble USDC', decimals: 6 },
};

const ibcTraceCache = new Map<string, { baseDenom: string; path: string }>();

async function fetchFromCosmosFailover<T>(
  endpoints: string[],
  pathWithQuery: string,
  timeoutMs = 4_000
): Promise<{ data: T; endpointUsed: string }> {
  let lastErr: unknown;
  for (const base of endpoints) {
    const cleanBase = base.replace(/\/+$/, '');
    try {
      const data = await fetchJsonWithRetry<T>(`${cleanBase}${pathWithQuery}`, undefined, {
        timeoutMs,
        maxRetries: 0,
      });
      return { data, endpointUsed: new URL(cleanBase).hostname };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All Cosmos LCD endpoints failed');
}

async function resolveCosmosDenomInfo(
  endpoints: string[],
  denom: string,
  chainFallbackSymbol: string,
  chainFallbackDecimals: number
): Promise<{ symbol: string; name: string; decimals: number; ibcPath?: string }> {
  const hint = DENOM_METADATA_HINTS[denom];
  if (hint) return hint;

  if (denom.startsWith('ibc/')) {
    const hash = denom.slice(4);
    let trace = ibcTraceCache.get(denom);
    if (!trace) {
      try {
        const res = await fetchFromCosmosFailover<{
          denom_trace?: { path?: string; base_denom?: string };
        }>(endpoints, `/ibc/apps/transfer/v1/denom_traces/${encodeURIComponent(hash)}`, 4_000);
        if (res.data.denom_trace?.base_denom) {
          trace = {
            baseDenom: res.data.denom_trace.base_denom,
            path: res.data.denom_trace.path ?? '',
          };
          ibcTraceCache.set(denom, trace);
        }
      } catch {
        // Check IBC v2/denoms endpoint if v1 not supported
      }
    }

    if (trace) {
      const baseHint = DENOM_METADATA_HINTS[trace.baseDenom];
      if (baseHint) {
        return {
          symbol: `${baseHint.symbol} (IBC)`,
          name: `${baseHint.name} via IBC (${trace.path})`,
          decimals: baseHint.decimals,
          ibcPath: trace.path,
        };
      }
      const cleanSym = trace.baseDenom.replace(/^u/, '').toUpperCase().slice(0, 14);
      return {
        symbol: `${cleanSym} (IBC)`,
        name: `${trace.baseDenom} (${trace.path})`,
        decimals: 6,
        ibcPath: trace.path,
      };
    }

    return {
      symbol: `IBC:${hash.slice(0, 6)}`,
      name: denom,
      decimals: 6,
    };
  }

  return {
    symbol: denom === chainFallbackSymbol.toLowerCase() ? chainFallbackSymbol : denom.toUpperCase().slice(0, 14),
    name: denom,
    decimals: denom.startsWith('u') ? 6 : chainFallbackDecimals,
  };
}

interface CosmosTxResponseItem {
  txhash: string;
  height: string;
  code?: number;
  raw_log?: string;
  gas_used?: string;
  timestamp?: string;
  tx?: {
    auth_info?: {
      fee?: {
        amount?: Array<{ denom?: string; amount?: string }>;
      };
    };
    body?: {
      memo?: string;
      messages?: Array<Record<string, unknown>>;
    };
  };
}

function classifyCosmosTx(
  item: CosmosTxResponseItem,
  walletAddress: string,
  chain: CosmosChainDescriptor
): {
  direction: WalletTxDirection;
  category: WalletTxCategory;
  txTypeLabel: string;
  fromAddress: string | null;
  toAddress: string | null;
  denom: string | null;
  rawAmount: string | null;
} {
  const failed = Number(item.code ?? 0) !== 0;
  const msgs = item.tx?.body?.messages ?? [];
  const primaryMsg = msgs[0] ?? {};
  const msgType = String(primaryMsg['@type'] || '');
  const shortType = msgType.split('.').pop() || 'CosmosTx';

  if (failed) {
    return {
      direction: WalletTxDirection.FAILED,
      category: WalletTxCategory.FAILED,
      txTypeLabel: `Failed (${shortType})`,
      fromAddress: (primaryMsg.from_address as string) || (primaryMsg.delegator_address as string) || (primaryMsg.sender as string) || null,
      toAddress: (primaryMsg.to_address as string) || (primaryMsg.validator_address as string) || (primaryMsg.receiver as string) || null,
      denom: chain.baseDenom,
      rawAmount: null,
    };
  }

  if (msgType.includes('MsgTransfer') || msgType.includes('MsgRecvPacket') || msgType.includes('MsgAcknowledgement')) {
    const token = primaryMsg.token as { denom?: string; amount?: string } | undefined;
    const sender = (primaryMsg.sender as string) || null;
    const receiver = (primaryMsg.receiver as string) || null;
    return {
      direction: WalletTxDirection.IBC,
      category: WalletTxCategory.IBC_TRANSFER,
      txTypeLabel: `IBC Transfer (${shortType})`,
      fromAddress: sender,
      toAddress: receiver,
      denom: token?.denom ?? chain.baseDenom,
      rawAmount: token?.amount ?? null,
    };
  }

  if (
    msgType.includes('cosmos.staking') ||
    msgType.includes('cosmos.distribution')
  ) {
    const amtObj = primaryMsg.amount as { denom?: string; amount?: string } | undefined;
    const delegator = (primaryMsg.delegator_address as string) || walletAddress;
    const validator = (primaryMsg.validator_address as string) || (primaryMsg.validator_dst_address as string) || null;
    const niceLabel =
      shortType === 'MsgDelegate'
        ? 'Delegate'
        : shortType === 'MsgUndelegate'
          ? 'Undelegate'
          : shortType === 'MsgBeginRedelegate'
            ? 'Redelegate'
            : shortType === 'MsgWithdrawDelegatorReward'
              ? 'Claim Staking Rewards'
              : shortType;
    return {
      direction: WalletTxDirection.STAKING,
      category: WalletTxCategory.STAKING,
      txTypeLabel: niceLabel,
      fromAddress: delegator,
      toAddress: validator,
      denom: amtObj?.denom ?? chain.baseDenom,
      rawAmount: amtObj?.amount ?? null,
    };
  }

  if (msgType.includes('MsgExecuteContract')) {
    const funds = Array.isArray(primaryMsg.funds) ? (primaryMsg.funds as Array<{ denom?: string; amount?: string }>) : [];
    return {
      direction: WalletTxDirection.CONTRACT,
      category: WalletTxCategory.CONTRACT_INTERACTION,
      txTypeLabel: 'CosmWasm Contract Call',
      fromAddress: (primaryMsg.sender as string) || walletAddress,
      toAddress: (primaryMsg.contract as string) || null,
      denom: funds[0]?.denom ?? chain.baseDenom,
      rawAmount: funds[0]?.amount ?? '0',
    };
  }

  if (msgType.includes('MsgSend')) {
    const fromAddr = (primaryMsg.from_address as string) || null;
    const toAddr = (primaryMsg.to_address as string) || null;
    const amounts = Array.isArray(primaryMsg.amount) ? (primaryMsg.amount as Array<{ denom?: string; amount?: string }>) : [];
    const coin = amounts[0];
    const dir =
      fromAddr === walletAddress && toAddr === walletAddress
        ? WalletTxDirection.SELF
        : fromAddr === walletAddress
          ? WalletTxDirection.SENT
          : WalletTxDirection.RECEIVED;
    return {
      direction: dir,
      category: coin?.denom?.startsWith('ibc/') ? WalletTxCategory.IBC_TRANSFER : WalletTxCategory.NATIVE_TRANSFER,
      txTypeLabel: dir === WalletTxDirection.SENT ? 'Send' : dir === WalletTxDirection.RECEIVED ? 'Receive' : 'Transfer',
      fromAddress: fromAddr,
      toAddress: toAddr,
      denom: coin?.denom ?? chain.baseDenom,
      rawAmount: coin?.amount ?? '0',
    };
  }

  return {
    direction: WalletTxDirection.OTHER,
    category: WalletTxCategory.OTHER,
    txTypeLabel: shortType,
    fromAddress: (primaryMsg.sender as string) || (primaryMsg.signer as string) || null,
    toAddress: (primaryMsg.receiver as string) || (primaryMsg.contract as string) || null,
    denom: chain.baseDenom,
    rawAmount: null,
  };
}

export async function syncCosmosWalletAddress(params: {
  walletAddress: string;
  targetNetworkCode?: string;
  prevCursors?: Map<string, Record<string, unknown> | null>;
  loadMore?: boolean;
}): Promise<NetworkSyncOutput[]> {
  const cleanAddr = params.walletAddress.trim().toLowerCase();
  const decoded = bech32.decode(cleanAddr as `${string}1${string}`);
  const canonicalAddr = bech32.encode(decoded.prefix, decoded.words);

  // Load DB-registered custom Cosmos networks alongside static catalog
  const dbCosmosNetworks = await prisma.stakingNetwork.findMany({
    where: { networkType: ChainEcosystem.COSMOS, status: { not: 'DEPRECATED' } },
  });

  const mergedCatalog = [...COSMOS_CHAIN_CATALOG];
  for (const dbNet of dbCosmosNetworks) {
    if (!dbNet.bech32Prefix) continue;
    const exists = mergedCatalog.some((c) => c.networkCode === dbNet.code);
    if (!exists) {
      mergedCatalog.push({
        networkCode: dbNet.code,
        networkName: dbNet.name,
        chainIdentifier: dbNet.chainIdentifier || dbNet.code.toLowerCase(),
        bech32Prefix: dbNet.bech32Prefix,
        baseDenom: `u${dbNet.nativeCurrencySymbol.toLowerCase()}`,
        nativeSymbol: dbNet.nativeCurrencySymbol,
        nativeName: dbNet.nativeCurrencyName,
        nativeDecimals: dbNet.nativeDecimals,
        restEndpoints: [],
      });
    }
  }

  const matchingChains = mergedCatalog.filter((c) => {
    if (params.targetNetworkCode && c.networkCode !== params.targetNetworkCode.toUpperCase()) {
      return false;
    }
    return c.bech32Prefix === decoded.prefix;
  });

  if (matchingChains.length === 0) {
    return [
      {
        networkCode: `COSMOS_${decoded.prefix.toUpperCase()}`,
        networkName: `Cosmos (${decoded.prefix})`,
        nativeCurrencySymbol: decoded.prefix.toUpperCase(),
        chainType: ChainEcosystem.COSMOS,
        chainId: null,
        chainIdentifier: null,
        coverageStatus: WalletSyncCoverage.UNSUPPORTED,
        tokenDiscoveryStatus: 'UNSUPPORTED',
        providerUsed: null,
        cursorJson: null,
        coverageNote: `No chain indexer configuration registered yet for Bech32 prefix "${decoded.prefix}".`,
        syncError: 'Unsupported Cosmos chain prefix',
        holdings: [],
        transactions: [],
      },
    ];
  }

  const dbCosmosTokens = await prisma.stakingAsset.findMany({
    where: { network: { networkType: ChainEcosystem.COSMOS } },
    select: {
      id: true,
      ticker: true,
      name: true,
      logoUrl: true,
      contractAddress: true,
      normalizedIdentifier: true,
      isVerified: true,
      network: { select: { code: true } },
    },
  });

  const outputs: NetworkSyncOutput[] = [];
  for (const chain of matchingChains) {
    const dbNet = await prisma.stakingNetwork.findUnique({ where: { code: chain.networkCode } });
    const dbRpcs = dbNet ? await getActiveRpcUrlsForNetwork(dbNet.id) : [];
    const endpoints = Array.from(new Set([...dbRpcs.map((r) => r.url), ...chain.restEndpoints]));
    if (endpoints.length === 0) {
      outputs.push({
        networkCode: chain.networkCode,
        networkName: dbNet?.name ?? chain.networkName,
        nativeCurrencySymbol: dbNet?.nativeCurrencySymbol ?? chain.nativeSymbol,
        chainType: ChainEcosystem.COSMOS,
        chainId: null,
        chainIdentifier: dbNet?.chainIdentifier ?? chain.chainIdentifier,
        isTestnet: dbNet?.isTestnet ?? false,
        coverageStatus: WalletSyncCoverage.UNAVAILABLE,
        tokenDiscoveryStatus: 'UNSUPPORTED',
        providerUsed: null,
        cursorJson: null,
        coverageNote: 'No active LCD/REST endpoint configured for this Cosmos network.',
        syncError: 'No active endpoint',
        holdings: [],
        transactions: [],
      });
      continue;
    }

    const prevCursor = params.prevCursors?.get(chain.networkCode) ?? null;
    const holdings: IndexedAssetHolding[] = [];
    const transactions: IndexedWalletTx[] = [];
    let providerUsed: string | null = null;
    let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.LIMITED;
    let nextCursor: Record<string, unknown> | null = null;
    let coverageNote: string | null = null;
    let syncError: string | null = null;

    // 1. Liquid Bank Balances + IBC Denoms + Staked Delegations
    try {
      const [balRes, delRes] = await Promise.all([
        fetchFromCosmosFailover<{
          balances?: Array<{ denom: string; amount: string }>;
        }>(endpoints, `/cosmos/bank/v1beta1/balances/${encodeURIComponent(canonicalAddr)}?pagination.limit=100`),
        fetchFromCosmosFailover<{
          delegation_responses?: Array<{ balance?: { denom?: string; amount?: string } }>;
        }>(endpoints, `/cosmos/staking/v1beta1/delegations/${encodeURIComponent(canonicalAddr)}`).catch(() => null),
      ]);

      providerUsed = balRes.endpointUsed;
      const bankCoins = balRes.data.balances ?? [];
      let foundNative = false;

      for (const coin of bankCoins) {
        const isNative = coin.denom === chain.baseDenom;
        if (isNative) foundNative = true;
        const info = await resolveCosmosDenomInfo(
          endpoints,
          coin.denom,
          chain.nativeSymbol,
          chain.nativeDecimals
        );
        const balFormatted = formatRawUnits(coin.amount, info.decimals);
        if (!isNative && !isNonZeroAmount(balFormatted)) continue;

        const dbMatch = dbCosmosTokens.find(
          (t) =>
            t.network.code === chain.networkCode &&
            (t.contractAddress === coin.denom || t.normalizedIdentifier === coin.denom.toLowerCase())
        );

        holdings.push({
          networkCode: chain.networkCode,
          networkName: dbNet?.name ?? chain.networkName,
          chainType: ChainEcosystem.COSMOS,
          chainId: null,
          chainIdentifier: chain.chainIdentifier,
          assetKey: isNative ? `NATIVE:${chain.nativeSymbol}` : `IBC:${coin.denom}`,
          symbol: dbMatch?.ticker || info.symbol,
          name: dbMatch?.name || info.name,
          standard: isNative
            ? WalletAssetStandard.NATIVE
            : coin.denom.startsWith('ibc/')
              ? WalletAssetStandard.IBC
              : WalletAssetStandard.COSMOS_BANK,
          contractAddress: isNative ? null : coin.denom,
          decimals: info.decimals,
          balanceRaw: coin.amount,
          balanceFormatted: balFormatted,
          logoUrl: dbMatch?.logoUrl ?? null,
          isSupportedToken: true,
          discoverySource: 'cosmos-lcd',
          verificationStatus:
            isNative || Boolean(dbMatch?.isVerified) || !coin.denom.startsWith('ibc/')
              ? 'VERIFIED'
              : info.ibcPath !== undefined && !info.symbol.includes('(IBC)')
                ? 'VERIFIED'
                : 'DETECTED',
          explorerUrl: null,
          isTestnet: dbNet?.isTestnet ?? false,
          stakingAssetId: dbMatch?.id ?? null,
        });
      }

      if (!foundNative) {
        holdings.push({
          networkCode: chain.networkCode,
          networkName: chain.networkName,
          chainType: ChainEcosystem.COSMOS,
          chainId: null,
          chainIdentifier: chain.chainIdentifier,
          assetKey: `NATIVE:${chain.nativeSymbol}`,
          symbol: chain.nativeSymbol,
          name: chain.nativeName,
          standard: WalletAssetStandard.NATIVE,
          contractAddress: null,
          decimals: chain.nativeDecimals,
          balanceRaw: '0',
          balanceFormatted: '0',
          logoUrl: null,
          isSupportedToken: true,
        });
      }

      const stakedTotalRaw = (delRes?.data.delegation_responses ?? []).reduce(
        (acc, d) => acc + BigInt(d.balance?.amount || '0'),
        0n
      );
      if (stakedTotalRaw > 0n) {
        holdings.push({
          networkCode: chain.networkCode,
          networkName: chain.networkName,
          chainType: ChainEcosystem.COSMOS,
          chainId: null,
          chainIdentifier: chain.chainIdentifier,
          assetKey: `STAKED:${chain.nativeSymbol}`,
          symbol: chain.nativeSymbol,
          name: `${chain.nativeName} (Delegated On-Chain)`,
          standard: WalletAssetStandard.COSMOS_BANK,
          contractAddress: `delegated:${chain.baseDenom}`,
          decimals: chain.nativeDecimals,
          balanceRaw: stakedTotalRaw.toString(),
          balanceFormatted: formatRawUnits(stakedTotalRaw, chain.nativeDecimals),
          logoUrl: null,
          isSupportedToken: true,
        });
      }
    } catch (err) {
      syncError = err instanceof Error ? err.message : 'Cosmos LCD balance query failed';
      coverageStatus = WalletSyncCoverage.UNAVAILABLE;
    }

    // 2. Historical Transactions (message.sender & transfer.recipient with pagination.offset)
    const offset = params.loadMore && typeof prevCursor?.offset === 'number' ? prevCursor.offset : 0;
    const limit = 25;
    try {
      const queries = [
        `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`message.sender='${canonicalAddr}'`)}&pagination.limit=${limit}&pagination.offset=${offset}&order_by=ORDER_BY_DESC`,
        `/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`transfer.recipient='${canonicalAddr}'`)}&pagination.limit=${limit}&pagination.offset=${offset}&order_by=ORDER_BY_DESC`,
      ];

      const responses = await Promise.all(
        queries.map((q) =>
          fetchFromCosmosFailover<{
            tx_responses?: CosmosTxResponseItem[];
            txs?: Array<CosmosTxResponseItem['tx']>;
            total?: string;
          }>(endpoints, q, 8_000).catch(() => null)
        )
      );

      const mergedByHash = new Map<string, CosmosTxResponseItem>();
      let maxTotal = 0;
      for (const r of responses) {
        if (!r) continue;
        providerUsed = providerUsed ?? r.endpointUsed;
        maxTotal = Math.max(maxTotal, Number(r.data.total ?? 0));
        const txList = r.data.tx_responses ?? [];
        for (let i = 0; i < txList.length; i += 1) {
          const item = txList[i]!;
          if (!item.tx && r.data.txs?.[i]) {
            item.tx = r.data.txs[i];
          }
          if (!mergedByHash.has(item.txhash)) {
            mergedByHash.set(item.txhash, item);
          }
        }
      }

      for (const item of mergedByHash.values()) {
        const cls = classifyCosmosTx(item, canonicalAddr, chain);
        const denomInfo = cls.denom
          ? await resolveCosmosDenomInfo(endpoints, cls.denom, chain.nativeSymbol, chain.nativeDecimals)
          : { symbol: chain.nativeSymbol, name: chain.nativeName, decimals: chain.nativeDecimals };

        const feeCoins = item.tx?.auth_info?.fee?.amount ?? [];
        const feeCoin = feeCoins[0];
        const feeInfo = feeCoin?.denom
          ? await resolveCosmosDenomInfo(endpoints, feeCoin.denom, chain.nativeSymbol, chain.nativeDecimals)
          : null;

        const amtFormatted = cls.rawAmount ? formatRawUnits(cls.rawAmount, denomInfo.decimals) : null;
        transactions.push({
          networkCode: chain.networkCode,
          networkName: chain.networkName,
          chainType: ChainEcosystem.COSMOS,
          chainId: null,
          chainIdentifier: chain.chainIdentifier,
          txHash: item.txhash,
          logKey: 'main',
          direction: cls.direction,
          category: cls.category,
          txTypeLabel: cls.txTypeLabel,
          status: Number(item.code ?? 0) === 0 ? WalletTxStatus.SUCCESS : WalletTxStatus.FAILED,
          assetSymbol: denomInfo.symbol,
          assetName: denomInfo.name,
          tokenStandard: cls.denom?.startsWith('ibc/') ? 'IBC' : 'COSMOS_SDK',
          tokenContractAddress: cls.denom === chain.baseDenom ? null : cls.denom,
          tokenDecimals: denomInfo.decimals,
          amountRaw: cls.rawAmount,
          amountFormatted: amtFormatted,
          nativeValueFormatted: cls.denom === chain.baseDenom ? amtFormatted : null,
          fromAddress: cls.fromAddress,
          toAddress: cls.toAddress,
          blockNumberOrSlot: item.height ?? null,
          blockTimestamp: item.timestamp ? new Date(item.timestamp) : null,
          feeFormatted:
            feeCoin?.amount && feeInfo
              ? formatRawUnits(feeCoin.amount, feeInfo.decimals)
              : null,
          feeSymbol: feeInfo?.symbol ?? chain.nativeSymbol,
          gasUsed: item.gas_used ?? null,
          gasPrice: null,
          explorerUrl: resolveChainExplorerTxUrl({
            chainType: 'COSMOS',
            chainIdentifier: chain.chainIdentifier,
            txHash: item.txhash,
          }),
          providerUsed: providerUsed || 'cosmos-lcd',
          metadataJson: {
            memo: item.tx?.body?.memo || null,
            messageCount: item.tx?.body?.messages?.length ?? 0,
            messageTypes: (item.tx?.body?.messages ?? []).map((m) => m['@type']),
            rawLog: Number(item.code ?? 0) !== 0 ? item.raw_log : undefined,
          },
        });
      }

      const nextOffset = offset + limit;
      const hasMore = maxTotal > nextOffset;
      nextCursor = hasMore ? { offset: nextOffset, total: maxTotal } : null;
      coverageStatus = hasMore ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL;
      if (hasMore) {
        coverageNote = `Indexed ${Math.min(nextOffset, maxTotal)} of ${maxTotal} historical transactions on ${chain.networkName}; load older pages on demand.`;
      }
    } catch (err) {
      logger.warn({ err, canonicalAddr, chain: chain.chainIdentifier }, 'Cosmos LCD tx history query degraded');
      if (coverageStatus !== WalletSyncCoverage.UNAVAILABLE) {
        coverageStatus = WalletSyncCoverage.LIMITED;
        coverageNote = 'Live balances retrieved, but public Cosmos LCD tx indexer timed out or did not return historical tx events.';
      }
    }

    outputs.push({
      networkCode: chain.networkCode,
      networkName: dbNet?.name ?? chain.networkName,
      nativeCurrencySymbol: dbNet?.nativeCurrencySymbol ?? chain.nativeSymbol,
      chainType: ChainEcosystem.COSMOS,
      chainId: null,
      chainIdentifier: dbNet?.chainIdentifier ?? chain.chainIdentifier,
      isTestnet: dbNet?.isTestnet ?? false,
      coverageStatus,
      tokenDiscoveryStatus: syncError ? 'UNSUPPORTED' : 'FULL',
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
