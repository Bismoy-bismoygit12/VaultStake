import { ChainEcosystem, WalletAssetStandard, WalletSyncCoverage, WalletTxCategory, WalletTxDirection, WalletTxStatus } from '@prisma/client';
import { resolveChainExplorerAddressUrl, resolveChainExplorerTxUrl } from '@staking/shared';
import Decimal from 'decimal.js';
import { createPublicClient, erc20Abi, getAddress, http, isAddress, parseAbiItem, type Address, type Hex } from 'viem';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { getActiveRpcUrlsForNetwork } from '../web3/chain-bootstrap.service';
import { sanitizeTokenMetadataText } from '../web3/token-detector.service';
import { fetchJsonWithRetry, formatRawUnits, isNonZeroAmount } from './wallet-http';
import type { IndexedAssetHolding, IndexedWalletTx, NetworkSyncOutput } from './wallet-indexer.types';

function sanitizeLogoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/assets/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

interface EvmNetworkDescriptor {
  networkCode: string;
  networkName: string;
  chainId: number;
  nativeSymbol: string;
  nativeName: string;
  nativeDecimals: number;
  isTestnet: boolean;
  explorerTxUrlTemplate?: string | null;
  explorerAddressUrlTemplate?: string | null;
  fallbackRpcUrls: string[];
  alchemyNetwork?: string;
  blockscoutBaseUrl?: string;
  routescanKind?: 'mainnet' | 'testnet';
}

const DEFAULT_EVM_NETWORKS: EvmNetworkDescriptor[] = [
  {
    networkCode: 'ETHEREUM',
    networkName: 'Ethereum',
    chainId: 1,
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://ethereum-rpc.publicnode.com'],
    alchemyNetwork: 'eth-mainnet',
    blockscoutBaseUrl: 'https://eth.blockscout.com',
    routescanKind: 'mainnet',
  },
  {
    networkCode: 'BSC',
    networkName: 'BNB Smart Chain',
    chainId: 56,
    nativeSymbol: 'BNB',
    nativeName: 'BNB',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://bsc-rpc.publicnode.com'],
    alchemyNetwork: 'bnb-mainnet',
  },
  {
    networkCode: 'POLYGON',
    networkName: 'Polygon PoS',
    chainId: 137,
    nativeSymbol: 'POL',
    nativeName: 'POL',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://polygon-bor-rpc.publicnode.com'],
    alchemyNetwork: 'polygon-mainnet',
  },
  {
    networkCode: 'ARBITRUM',
    networkName: 'Arbitrum One',
    chainId: 42161,
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://arbitrum-one-rpc.publicnode.com'],
    alchemyNetwork: 'arb-mainnet',
  },
  {
    networkCode: 'OPTIMISM',
    networkName: 'OP Mainnet',
    chainId: 10,
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://optimism-rpc.publicnode.com'],
    alchemyNetwork: 'opt-mainnet',
    blockscoutBaseUrl: 'https://optimism.blockscout.com',
  },
  {
    networkCode: 'AVALANCHE',
    networkName: 'Avalanche C-Chain',
    chainId: 43114,
    nativeSymbol: 'AVAX',
    nativeName: 'AVAX',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://avalanche-c-chain-rpc.publicnode.com'],
    alchemyNetwork: 'avax-mainnet',
    routescanKind: 'mainnet',
  },
  {
    networkCode: 'BASE',
    networkName: 'Base',
    chainId: 8453,
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    nativeDecimals: 18,
    isTestnet: false,
    fallbackRpcUrls: ['https://base-rpc.publicnode.com'],
    alchemyNetwork: 'base-mainnet',
    blockscoutBaseUrl: 'https://base.blockscout.com',
    routescanKind: 'mainnet',
  },
  {
    networkCode: 'ETHEREUM_SEPOLIA',
    networkName: 'Ethereum Sepolia',
    chainId: 11155111,
    nativeSymbol: 'ETH',
    nativeName: 'Sepolia Ether',
    nativeDecimals: 18,
    isTestnet: true,
    fallbackRpcUrls: ['https://ethereum-sepolia-rpc.publicnode.com'],
    alchemyNetwork: 'eth-sepolia',
    blockscoutBaseUrl: 'https://eth-sepolia.blockscout.com',
    routescanKind: 'testnet',
  },
];

// Canonical high-signal ERC-20 contracts used to verify balances directly via RPC
// alongside any discovered token contracts from tx history or DB registry.
const CANONICAL_ERC20_BY_CHAIN_ID: Record<
  number,
  Array<{ address: string; symbol: string; name: string; decimals: number }>
> = {
  1: [
    { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', name: 'Tether USD', decimals: 6 },
    { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18 },
    { address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', symbol: 'WBTC', name: 'Wrapped BTC', decimals: 8 },
    { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
    { address: '0x514910771AF9Ca656af840dff83E8264EcF986CA', symbol: 'LINK', name: 'Chainlink', decimals: 18 },
    { address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', symbol: 'UNI', name: 'Uniswap', decimals: 18 },
  ],
  56: [
    { address: '0x55d398326f99059fF775485246999027B3197955', symbol: 'USDT', name: 'Tether USD (BSC)', decimals: 18 },
    { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', symbol: 'USDC', name: 'USD Coin (BSC)', decimals: 18 },
    { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB', name: 'Wrapped BNB', decimals: 18 },
    { address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', symbol: 'ETH', name: 'Binance-Peg Ethereum', decimals: 18 },
  ],
  137: [
    { address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', symbol: 'USDT', name: 'Tether USD (PoS)', decimals: 6 },
    { address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  ],
  42161: [
    { address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', symbol: 'USDT', name: 'Tether USD', decimals: 6 },
    { address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  ],
  10: [
    { address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', symbol: 'USDT', name: 'Tether USD', decimals: 6 },
    { address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  ],
  43114: [
    { address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', symbol: 'USDT', name: 'TetherToken', decimals: 6 },
    { address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', symbol: 'WAVAX', name: 'Wrapped AVAX', decimals: 18 },
  ],
  8453: [
    { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', name: 'USD Coin', decimals: 6 },
    { address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18 },
  ],
  11155111: [],
};

const TRANSFER_EVENT = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');

async function resolveEvmNetworks(targetNetworkCode?: string): Promise<EvmNetworkDescriptor[]> {
  const dbNetworks = await prisma.stakingNetwork.findMany({
    where: { networkType: ChainEcosystem.EVM, status: { not: 'DEPRECATED' } },
    orderBy: [{ isTestnet: 'asc' }, { chainId: 'asc' }],
  });

  const byCode = new Map<string, EvmNetworkDescriptor>();
  for (const def of DEFAULT_EVM_NETWORKS) {
    byCode.set(def.networkCode, { ...def, fallbackRpcUrls: [...def.fallbackRpcUrls] });
  }

  for (const dbNet of dbNetworks) {
    if (!dbNet.chainId) continue;
    const activeRpcs = await getActiveRpcUrlsForNetwork(dbNet.id);
    const existing = byCode.get(dbNet.code);
    if (existing) {
      if (activeRpcs.length > 0) {
        existing.fallbackRpcUrls = [...activeRpcs.map((r) => r.url), ...existing.fallbackRpcUrls];
      }
      existing.networkName = dbNet.name;
      existing.isTestnet = dbNet.isTestnet;
      existing.explorerTxUrlTemplate = dbNet.explorerTxUrlTemplate;
      existing.explorerAddressUrlTemplate = dbNet.explorerAddressUrlTemplate;
    } else if (activeRpcs.length > 0) {
      byCode.set(dbNet.code, {
        networkCode: dbNet.code,
        networkName: dbNet.name,
        chainId: dbNet.chainId,
        nativeSymbol: dbNet.nativeCurrencySymbol,
        nativeName: dbNet.nativeCurrencyName,
        nativeDecimals: dbNet.nativeDecimals,
        isTestnet: dbNet.isTestnet,
        explorerTxUrlTemplate: dbNet.explorerTxUrlTemplate,
        explorerAddressUrlTemplate: dbNet.explorerAddressUrlTemplate,
        fallbackRpcUrls: activeRpcs.map((r) => r.url),
      });
    }
  }

  const all = Array.from(byCode.values());
  if (targetNetworkCode) {
    return all.filter((n) => n.networkCode === targetNetworkCode.toUpperCase());
  }
  return all;
}

function getAlchemyRpcUrl(net: EvmNetworkDescriptor): string | null {
  if (!env.ALCHEMY_API_KEY || !net.alchemyNetwork) return null;
  return `https://${net.alchemyNetwork}.g.alchemy.com/v2/${env.ALCHEMY_API_KEY}`;
}

async function createWorkingEvmClient(net: EvmNetworkDescriptor) {
  const urls = Array.from(
    new Set([getAlchemyRpcUrl(net), ...net.fallbackRpcUrls].filter((u): u is string => Boolean(u)))
  );
  for (const url of urls) {
    try {
      const client = createPublicClient({
        transport: http(url, { timeout: 8_000, retryCount: 1 }),
      });
      await client.getBlockNumber();
      return { client, rpcUrl: url };
    } catch {
      continue;
    }
  }
  return null;
}

function classifyDirection(walletLower: string, fromAddr: string | null, toAddr: string | null): WalletTxDirection {
  const fromL = fromAddr?.toLowerCase() ?? '';
  const toL = toAddr?.toLowerCase() ?? '';
  if (fromL === walletLower && toL === walletLower) return WalletTxDirection.SELF;
  if (fromL === walletLower) return WalletTxDirection.SENT;
  if (toL === walletLower) return WalletTxDirection.RECEIVED;
  return WalletTxDirection.OTHER;
}

async function readErc20BalanceSafe(
  client: ReturnType<typeof createPublicClient>,
  owner: Address,
  contractAddr: string,
  hint?: { symbol?: string; name?: string; decimals?: number }
): Promise<{
  contractAddress: string;
  symbol: string;
  name: string;
  decimals: number;
  balanceRaw: string;
  balanceFormatted: string;
} | null> {
  if (!isAddress(contractAddr)) return null;
  const addr = getAddress(contractAddr) as Address;
  try {
    const raw = await client.readContract({
      address: addr,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [owner],
    });
    if (raw === 0n) return null;

    let symbol = hint?.symbol;
    let name = hint?.name;
    let decimals = hint?.decimals;
    if (!symbol || decimals === undefined) {
      const [symRes, nameRes, decRes] = await Promise.all([
        symbol ? Promise.resolve(symbol) : client.readContract({ address: addr, abi: erc20Abi, functionName: 'symbol' }).catch(() => 'ERC20'),
        name ? Promise.resolve(name) : client.readContract({ address: addr, abi: erc20Abi, functionName: 'name' }).catch(() => 'Unknown Token'),
        decimals !== undefined ? Promise.resolve(decimals) : client.readContract({ address: addr, abi: erc20Abi, functionName: 'decimals' }).catch(() => 18),
      ]);
      symbol = String(symRes || 'ERC20').slice(0, 32);
      name = String(nameRes || symbol).slice(0, 64);
      decimals = Number(decRes ?? 18);
    }

    return {
      contractAddress: addr,
      symbol,
      name: (name || symbol).slice(0, 64),
      decimals,
      balanceRaw: raw.toString(),
      balanceFormatted: formatRawUnits(raw, decimals),
    };
  } catch {
    return null;
  }
}

async function syncViaAlchemy(
  net: EvmNetworkDescriptor,
  address: Address,
  alchemyUrl: string,
  prevCursor: Record<string, unknown> | null,
  loadMore: boolean
): Promise<{
  txs: IndexedWalletTx[];
  holdings: Array<{ contractAddress: string; symbol: string; name: string; decimals: number; balanceRaw: string; balanceFormatted: string; logoUrl?: string | null }>;
  nextCursor: Record<string, unknown> | null;
  coverage: WalletSyncCoverage;
}> {
  const walletLower = address.toLowerCase();
  const categories =
    net.chainId === 10 || net.chainId === 42161 || net.chainId === 56 || net.chainId === 8453
      ? ['external', 'erc20', 'erc721', 'erc1155']
      : ['external', 'internal', 'erc20', 'erc721', 'erc1155'];

  const outKey = loadMore && typeof prevCursor?.outPageKey === 'string' ? prevCursor.outPageKey : undefined;
  const inKey = loadMore && typeof prevCursor?.inPageKey === 'string' ? prevCursor.inPageKey : undefined;

  const fetchDirection = async (filterKey: 'fromAddress' | 'toAddress', pageKey?: string) => {
    const body = {
      jsonrpc: '2.0',
      id: 1,
      method: 'alchemy_getAssetTransfers',
      params: [
        {
          fromBlock: '0x0',
          toBlock: 'latest',
          [filterKey]: address,
          category: categories,
          withMetadata: true,
          excludeZeroValue: false,
          maxCount: '0x32',
          order: 'desc',
          ...(pageKey ? { pageKey } : {}),
        },
      ],
    };
    const json = await fetchJsonWithRetry<{
      result?: {
        transfers?: Array<{
          uniqueId?: string;
          hash: string;
          blockNum: string;
          from: string;
          to: string | null;
          value: number | null;
          asset: string | null;
          category: string;
          rawContract?: { value?: string | null; address?: string | null; decimal?: string | null };
          metadata?: { blockTimestamp?: string };
        }>;
        pageKey?: string;
      };
    }>(alchemyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return json.result ?? { transfers: [] };
  };

  const [outRes, inRes, tokenBalRes] = await Promise.all([
    fetchDirection('fromAddress', outKey),
    fetchDirection('toAddress', inKey),
    fetchJsonWithRetry<{
      result?: {
        tokenBalances?: Array<{ contractAddress: string; tokenBalance: string | null }>;
      };
    }>(alchemyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'alchemy_getTokenBalances',
        params: [address, 'erc20'],
      }),
    }).catch(() => ({ result: { tokenBalances: [] } })),
  ]);

  const nonZeroBalances = (tokenBalRes.result?.tokenBalances ?? []).filter(
    (b) => b.tokenBalance && BigInt(b.tokenBalance) > 0n
  );
  const holdings: Array<{
    contractAddress: string;
    symbol: string;
    name: string;
    decimals: number;
    balanceRaw: string;
    balanceFormatted: string;
    logoUrl?: string | null;
  }> = [];

  for (const b of nonZeroBalances.slice(0, 80)) {
    try {
      const meta = await fetchJsonWithRetry<{
        result?: { decimals?: number | null; name?: string | null; symbol?: string | null; logo?: string | null };
      }>(alchemyUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'alchemy_getTokenMetadata',
          params: [b.contractAddress],
        }),
      });
      const decimals = Number(meta.result?.decimals ?? 18);
      const raw = BigInt(b.tokenBalance!).toString();
      holdings.push({
        contractAddress: getAddress(b.contractAddress),
        symbol: String(meta.result?.symbol || 'ERC20').slice(0, 32),
        name: String(meta.result?.name || meta.result?.symbol || 'Token').slice(0, 64),
        decimals,
        balanceRaw: raw,
        balanceFormatted: formatRawUnits(raw, decimals),
        logoUrl: meta.result?.logo ?? null,
      });
    } catch {
      continue;
    }
  }

  const allTransfers = [...(outRes.transfers ?? []), ...(inRes.transfers ?? [])];
  const client = createPublicClient({ transport: http(alchemyUrl, { timeout: 8_000 }) });

  // Fetch exact receipt status & fee for up to 25 unique hashes per sync pass
  const uniqueHashes = Array.from(new Set(allTransfers.map((t) => t.hash))).slice(0, 25);
  const receiptMap = new Map<string, { status: WalletTxStatus; feeFormatted: string | null; gasUsed: string | null; gasPrice: string | null }>();
  await Promise.all(
    uniqueHashes.map(async (h) => {
      try {
        const rec = await client.getTransactionReceipt({ hash: h as Hex });
        const gasUsed = rec.gasUsed.toString();
        const effectiveGas = rec.effectiveGasPrice ?? 0n;
        receiptMap.set(h.toLowerCase(), {
          status: rec.status === 'reverted' ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
          feeFormatted: formatRawUnits(rec.gasUsed * effectiveGas, net.nativeDecimals),
          gasUsed,
          gasPrice: effectiveGas > 0n ? formatRawUnits(effectiveGas, 9) : null,
        });
      } catch {
        // Leave fee/status unknown if RPC receipt lookup times out
      }
    })
  );

  const txs: IndexedWalletTx[] = allTransfers.map((t, idx) => {
    const recInfo = receiptMap.get(t.hash.toLowerCase());
    const decimals = t.rawContract?.decimal ? Number(BigInt(t.rawContract.decimal)) : net.nativeDecimals;
    const rawHex = t.rawContract?.value;
    const rawDec = rawHex && rawHex.startsWith('0x') ? BigInt(rawHex).toString() : null;
    const amountFormatted =
      t.value !== null && t.value !== undefined
        ? new Decimal(t.value).toFixed()
        : rawDec
          ? formatRawUnits(rawDec, decimals)
          : null;

    const dir = classifyDirection(walletLower, t.from, t.to);
    const isNft = t.category === 'erc721' || t.category === 'erc1155';
    const isToken = t.category === 'erc20';
    const isInternal = t.category === 'internal';
    const failed = recInfo?.status === WalletTxStatus.FAILED;

    let category: WalletTxCategory = WalletTxCategory.NATIVE_TRANSFER;
    let txTypeLabel = dir === WalletTxDirection.SENT ? 'Send' : dir === WalletTxDirection.RECEIVED ? 'Receive' : 'Native Transfer';
    if (failed) {
      category = WalletTxCategory.FAILED;
      txTypeLabel = 'Failed Transaction';
    } else if (isNft) {
      category = WalletTxCategory.NFT_TRANSFER;
      txTypeLabel = t.category.toUpperCase() + ' Transfer';
    } else if (isToken) {
      category = WalletTxCategory.TOKEN_TRANSFER;
      txTypeLabel = dir === WalletTxDirection.SENT ? 'Token Send (ERC-20)' : dir === WalletTxDirection.RECEIVED ? 'Token Receive (ERC-20)' : 'ERC-20 Transfer';
    } else if (isInternal) {
      category = WalletTxCategory.CONTRACT_INTERACTION;
      txTypeLabel = 'Internal Transfer';
    }

    return {
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: t.hash,
      logKey: t.uniqueId || `${t.category}:${idx}`,
      direction: failed ? WalletTxDirection.FAILED : dir,
      category,
      txTypeLabel,
      status: recInfo?.status ?? WalletTxStatus.SUCCESS,
      assetSymbol: t.asset || net.nativeSymbol,
      assetName: isToken || isNft ? t.asset || 'Token' : net.nativeName,
      tokenStandard: isNft ? t.category.toUpperCase() : isToken ? 'ERC20' : 'NATIVE',
      tokenContractAddress: t.rawContract?.address ? getAddress(t.rawContract.address) : null,
      tokenDecimals: decimals,
      amountRaw: rawDec,
      amountFormatted,
      nativeValueFormatted: !isToken && !isNft ? amountFormatted : null,
      fromAddress: t.from,
      toAddress: t.to,
      blockNumberOrSlot: t.blockNum ? BigInt(t.blockNum).toString() : null,
      blockTimestamp: t.metadata?.blockTimestamp ? new Date(t.metadata.blockTimestamp) : null,
      feeFormatted: recInfo?.feeFormatted ?? null,
      feeSymbol: net.nativeSymbol,
      gasUsed: recInfo?.gasUsed ?? null,
      gasPrice: recInfo?.gasPrice ?? null,
      explorerUrl: resolveChainExplorerTxUrl({
        chainType: 'EVM',
        chainId: net.chainId,
        txHash: t.hash,
      }),
      providerUsed: 'alchemy',
      metadataJson: { alchemyCategory: t.category, uniqueId: t.uniqueId },
    };
  });

  const nextCursor =
    outRes.pageKey || inRes.pageKey
      ? { outPageKey: outRes.pageKey ?? null, inPageKey: inRes.pageKey ?? null }
      : null;

  return {
    txs,
    holdings,
    nextCursor,
    coverage: nextCursor ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL,
  };
}

interface EtherscanLikeTx {
  hash: string;
  blockNumber: string;
  timeStamp: string;
  from: string;
  to: string;
  value: string;
  gasUsed?: string;
  gasPrice?: string;
  isError?: string;
  txreceipt_status?: string;
  functionName?: string;
  input?: string;
  contractAddress?: string;
  tokenName?: string;
  tokenSymbol?: string;
  tokenDecimal?: string;
  tokenID?: string;
  tokenValue?: string;
  traceId?: string;
}

async function syncViaEtherscanCompatible(
  net: EvmNetworkDescriptor,
  address: Address,
  baseApiUrl: string,
  providerName: 'etherscan-v2' | 'routescan',
  apiKey: string | undefined,
  prevCursor: Record<string, unknown> | null,
  loadMore: boolean
): Promise<{
  txs: IndexedWalletTx[];
  discoveredContracts: Map<string, { symbol?: string; name?: string; decimals?: number }>;
  nextCursor: Record<string, unknown> | null;
  coverage: WalletSyncCoverage;
}> {
  const walletLower = address.toLowerCase();
  const page = loadMore && typeof prevCursor?.page === 'number' ? prevCursor.page : 1;
  const offset = 25;

  const buildUrl = (action: string) => {
    const u = new URL(baseApiUrl);
    if (providerName === 'etherscan-v2') {
      u.searchParams.set('chainid', String(net.chainId));
    }
    u.searchParams.set('module', 'account');
    u.searchParams.set('action', action);
    u.searchParams.set('address', address);
    u.searchParams.set('page', String(page));
    u.searchParams.set('offset', String(offset));
    u.searchParams.set('sort', 'desc');
    if (apiKey) u.searchParams.set('apikey', apiKey);
    return u.toString();
  };

  const safeAction = async (action: string): Promise<EtherscanLikeTx[]> => {
    try {
      const json = await fetchJsonWithRetry<{ status: string; message: string; result: EtherscanLikeTx[] | string }>(
        buildUrl(action)
      );
      if (!Array.isArray(json.result)) return [];
      return json.result;
    } catch {
      return [];
    }
  };

  const [normal, internal, erc20, erc721, erc1155] = await Promise.all([
    safeAction('txlist'),
    safeAction('txlistinternal'),
    safeAction('tokentx'),
    safeAction('tokennfttx'),
    safeAction('token1155tx'),
  ]);

  const txs: IndexedWalletTx[] = [];
  const discoveredContracts = new Map<string, { symbol?: string; name?: string; decimals?: number }>();

  for (const row of normal) {
    const failed = row.isError === '1' || row.txreceipt_status === '0';
    const hasInput = Boolean(row.input && row.input !== '0x' && row.input.length > 10);
    const zeroVal = row.value === '0';
    const dir = classifyDirection(walletLower, row.from, row.to);
    const feeWei =
      row.gasUsed && row.gasPrice ? (BigInt(row.gasUsed) * BigInt(row.gasPrice)).toString() : null;

    let category: WalletTxCategory = WalletTxCategory.NATIVE_TRANSFER;
    let txTypeLabel = dir === WalletTxDirection.SENT ? 'Send' : dir === WalletTxDirection.RECEIVED ? 'Receive' : 'Native Transfer';

    if (failed) {
      category = WalletTxCategory.FAILED;
      txTypeLabel = 'Failed Transaction';
    } else if (hasInput && zeroVal) {
      category = WalletTxCategory.CONTRACT_INTERACTION;
      const fnShort = row.functionName?.split('(')[0]?.trim();
      txTypeLabel = fnShort ? `Contract (${fnShort})` : 'Contract Interaction';
    }

    const nativeFormatted = formatRawUnits(row.value || '0', net.nativeDecimals);
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: row.hash,
      logKey: 'main',
      direction: failed ? WalletTxDirection.FAILED : hasInput && zeroVal ? WalletTxDirection.CONTRACT : dir,
      category,
      txTypeLabel,
      status: failed ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
      assetSymbol: net.nativeSymbol,
      assetName: net.nativeName,
      tokenStandard: hasInput && zeroVal ? 'CONTRACT_CALL' : 'NATIVE',
      tokenContractAddress: row.to || row.contractAddress || null,
      tokenDecimals: net.nativeDecimals,
      amountRaw: row.value || '0',
      amountFormatted: nativeFormatted,
      nativeValueFormatted: nativeFormatted,
      fromAddress: row.from,
      toAddress: row.to || row.contractAddress || null,
      blockNumberOrSlot: row.blockNumber || null,
      blockTimestamp: row.timeStamp ? new Date(Number(row.timeStamp) * 1000) : null,
      feeFormatted: feeWei ? formatRawUnits(feeWei, net.nativeDecimals) : null,
      feeSymbol: net.nativeSymbol,
      gasUsed: row.gasUsed ?? null,
      gasPrice: row.gasPrice ? formatRawUnits(row.gasPrice, 9) : null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: row.hash }),
      providerUsed: providerName,
      metadataJson: row.functionName ? { functionName: row.functionName } : null,
    });
  }

  for (const [idx, row] of internal.entries()) {
    const dir = classifyDirection(walletLower, row.from, row.to);
    const failed = row.isError === '1';
    const valFormatted = formatRawUnits(row.value || '0', net.nativeDecimals);
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: row.hash,
      logKey: `internal:${row.traceId ?? idx}`,
      direction: failed ? WalletTxDirection.FAILED : dir,
      category: failed ? WalletTxCategory.FAILED : WalletTxCategory.CONTRACT_INTERACTION,
      txTypeLabel: 'Internal Transfer',
      status: failed ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
      assetSymbol: net.nativeSymbol,
      assetName: net.nativeName,
      tokenStandard: 'INTERNAL',
      tokenContractAddress: null,
      tokenDecimals: net.nativeDecimals,
      amountRaw: row.value || '0',
      amountFormatted: valFormatted,
      nativeValueFormatted: valFormatted,
      fromAddress: row.from,
      toAddress: row.to || row.contractAddress || null,
      blockNumberOrSlot: row.blockNumber || null,
      blockTimestamp: row.timeStamp ? new Date(Number(row.timeStamp) * 1000) : null,
      feeFormatted: null,
      feeSymbol: net.nativeSymbol,
      gasUsed: row.gasUsed ?? null,
      gasPrice: null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: row.hash }),
      providerUsed: providerName,
      metadataJson: { internalTraceId: row.traceId ?? idx },
    });
  }

  for (const [idx, row] of erc20.entries()) {
    const dec = Number(row.tokenDecimal || 18);
    if (row.contractAddress && isAddress(row.contractAddress)) {
      discoveredContracts.set(row.contractAddress.toLowerCase(), {
        symbol: row.tokenSymbol,
        name: row.tokenName,
        decimals: dec,
      });
    }
    const dir = classifyDirection(walletLower, row.from, row.to);
    const feeWei =
      row.gasUsed && row.gasPrice ? (BigInt(row.gasUsed) * BigInt(row.gasPrice)).toString() : null;
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: row.hash,
      logKey: `erc20:${row.contractAddress || 'unknown'}:${idx}`,
      direction: dir,
      category: WalletTxCategory.TOKEN_TRANSFER,
      txTypeLabel: dir === WalletTxDirection.SENT ? 'Token Send (ERC-20)' : dir === WalletTxDirection.RECEIVED ? 'Token Receive (ERC-20)' : 'ERC-20 Transfer',
      status: WalletTxStatus.SUCCESS,
      assetSymbol: row.tokenSymbol || 'ERC20',
      assetName: row.tokenName || row.tokenSymbol || 'ERC-20 Token',
      tokenStandard: 'ERC20',
      tokenContractAddress: row.contractAddress || null,
      tokenDecimals: dec,
      amountRaw: row.value || '0',
      amountFormatted: formatRawUnits(row.value || '0', dec),
      nativeValueFormatted: null,
      fromAddress: row.from,
      toAddress: row.to,
      blockNumberOrSlot: row.blockNumber || null,
      blockTimestamp: row.timeStamp ? new Date(Number(row.timeStamp) * 1000) : null,
      feeFormatted: feeWei ? formatRawUnits(feeWei, net.nativeDecimals) : null,
      feeSymbol: net.nativeSymbol,
      gasUsed: row.gasUsed ?? null,
      gasPrice: row.gasPrice ? formatRawUnits(row.gasPrice, 9) : null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: row.hash }),
      providerUsed: providerName,
      metadataJson: null,
    });
  }

  for (const [idx, row] of erc721.entries()) {
    const dir = classifyDirection(walletLower, row.from, row.to);
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: row.hash,
      logKey: `erc721:${row.contractAddress || 'nft'}:${row.tokenID ?? idx}`,
      direction: dir,
      category: WalletTxCategory.NFT_TRANSFER,
      txTypeLabel: 'NFT Transfer (ERC-721)',
      status: WalletTxStatus.SUCCESS,
      assetSymbol: row.tokenSymbol || 'NFT',
      assetName: `${row.tokenName || 'ERC-721'} #${row.tokenID ?? ''}`.trim(),
      tokenStandard: 'ERC721',
      tokenContractAddress: row.contractAddress || null,
      tokenDecimals: 0,
      amountRaw: '1',
      amountFormatted: '1',
      nativeValueFormatted: null,
      fromAddress: row.from,
      toAddress: row.to,
      blockNumberOrSlot: row.blockNumber || null,
      blockTimestamp: row.timeStamp ? new Date(Number(row.timeStamp) * 1000) : null,
      feeFormatted: null,
      feeSymbol: net.nativeSymbol,
      gasUsed: row.gasUsed ?? null,
      gasPrice: row.gasPrice ? formatRawUnits(row.gasPrice, 9) : null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: row.hash }),
      providerUsed: providerName,
      metadataJson: { tokenId: row.tokenID },
    });
  }

  for (const [idx, row] of erc1155.entries()) {
    const dir = classifyDirection(walletLower, row.from, row.to);
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: row.hash,
      logKey: `erc1155:${row.contractAddress || 'nft'}:${row.tokenID ?? idx}:${idx}`,
      direction: dir,
      category: WalletTxCategory.NFT_TRANSFER,
      txTypeLabel: 'NFT Transfer (ERC-1155)',
      status: WalletTxStatus.SUCCESS,
      assetSymbol: row.tokenSymbol || 'ERC1155',
      assetName: `${row.tokenName || 'ERC-1155'} #${row.tokenID ?? ''}`.trim(),
      tokenStandard: 'ERC1155',
      tokenContractAddress: row.contractAddress || null,
      tokenDecimals: 0,
      amountRaw: row.tokenValue || '1',
      amountFormatted: row.tokenValue || '1',
      nativeValueFormatted: null,
      fromAddress: row.from,
      toAddress: row.to,
      blockNumberOrSlot: row.blockNumber || null,
      blockTimestamp: row.timeStamp ? new Date(Number(row.timeStamp) * 1000) : null,
      feeFormatted: null,
      feeSymbol: net.nativeSymbol,
      gasUsed: row.gasUsed ?? null,
      gasPrice: row.gasPrice ? formatRawUnits(row.gasPrice, 9) : null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: row.hash }),
      providerUsed: providerName,
      metadataJson: { tokenId: row.tokenID },
    });
  }

  const hasMore = normal.length >= offset || erc20.length >= offset || internal.length >= offset;
  return {
    txs,
    discoveredContracts,
    nextCursor: hasMore ? { page: page + 1 } : null,
    coverage: hasMore ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL,
  };
}

async function syncViaBlockscout(
  net: EvmNetworkDescriptor,
  address: Address,
  baseUrl: string,
  prevCursor: Record<string, unknown> | null,
  loadMore: boolean
): Promise<{
  txs: IndexedWalletTx[];
  discoveredContracts: Map<string, { symbol?: string; name?: string; decimals?: number }>;
  nextCursor: Record<string, unknown> | null;
  coverage: WalletSyncCoverage;
}> {
  const walletLower = address.toLowerCase();
  const buildQs = (paramsObj: Record<string, unknown> | undefined) => {
    if (!paramsObj) return '';
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(paramsObj)) {
      if (v !== undefined && v !== null) qs.set(k, String(v));
    }
    const str = qs.toString();
    return str ? `?${str}` : '';
  };

  const txParams = loadMore && prevCursor?.txNext ? (prevCursor.txNext as Record<string, unknown>) : undefined;
  const xferParams = loadMore && prevCursor?.xferNext ? (prevCursor.xferNext as Record<string, unknown>) : undefined;

  const [txPage, xferPage, tokenBalList] = await Promise.all([
    fetchJsonWithRetry<{
      items?: Array<{
        hash: string;
        block_number: number | null;
        timestamp: string | null;
        status: string;
        from?: { hash?: string };
        to?: { hash?: string; is_contract?: boolean } | null;
        value?: string;
        fee?: { value?: string };
        gas_used?: string;
        gas_price?: string;
        method?: string | null;
      }>;
      next_page_params?: Record<string, unknown> | null;
    }>(`${baseUrl}/api/v2/addresses/${address}/transactions${buildQs(txParams)}`).catch(() => ({
      items: [],
      next_page_params: null,
    })),
    fetchJsonWithRetry<{
      items?: Array<{
        transaction_hash: string;
        block_number?: number | null;
        timestamp?: string | null;
        log_index?: number;
        from?: { hash?: string };
        to?: { hash?: string };
        total?: { value?: string; decimals?: string | null; token_id?: string | null };
        token?: { address?: string; address_hash?: string; symbol?: string; name?: string; decimals?: string | null; type?: string };
      }>;
      next_page_params?: Record<string, unknown> | null;
    }>(`${baseUrl}/api/v2/addresses/${address}/token-transfers${buildQs(xferParams)}`).catch(() => ({
      items: [],
      next_page_params: null,
    })),
    fetchJsonWithRetry<
      Array<{
        value?: string;
        token?: {
          address?: string;
          address_hash?: string;
          symbol?: string;
          name?: string;
          decimals?: string | null;
          type?: string;
          icon_url?: string | null;
        };
      }>
    >(`${baseUrl}/api/v2/addresses/${address}/token-balances`).catch(() => []),
  ]);

  const discoveredContracts = new Map<
    string,
    { symbol?: string; name?: string; decimals?: number; logoUrl?: string | null }
  >();
  if (Array.isArray(tokenBalList)) {
    for (const tb of tokenBalList) {
      const cAddr = tb.token?.address || tb.token?.address_hash;
      const tType = tb.token?.type || 'ERC-20';
      if (!cAddr || !isAddress(cAddr) || tType.includes('721') || tType.includes('1155')) continue;
      if (!tb.value || BigInt(tb.value) <= 0n) continue;
      discoveredContracts.set(cAddr.toLowerCase(), {
        symbol: sanitizeTokenMetadataText(tb.token?.symbol, 24) ?? undefined,
        name: sanitizeTokenMetadataText(tb.token?.name, 64) ?? undefined,
        decimals: Number(tb.token?.decimals ?? 18),
        logoUrl: sanitizeLogoUrl(tb.token?.icon_url),
      });
    }
  }

  const txs: IndexedWalletTx[] = [];

  for (const item of txPage.items ?? []) {
    const failed = item.status === 'error';
    const dir = classifyDirection(walletLower, item.from?.hash ?? null, item.to?.hash ?? null);
    const valFormatted = formatRawUnits(item.value || '0', net.nativeDecimals);
    const isContractCall = Boolean(item.to?.is_contract && item.value === '0');
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: item.hash,
      logKey: 'main',
      direction: failed ? WalletTxDirection.FAILED : isContractCall ? WalletTxDirection.CONTRACT : dir,
      category: failed
        ? WalletTxCategory.FAILED
        : isContractCall
          ? WalletTxCategory.CONTRACT_INTERACTION
          : WalletTxCategory.NATIVE_TRANSFER,
      txTypeLabel: failed
        ? 'Failed Transaction'
        : isContractCall
          ? item.method
            ? `Contract (${item.method})`
            : 'Contract Interaction'
          : dir === WalletTxDirection.SENT
            ? 'Send'
            : dir === WalletTxDirection.RECEIVED
              ? 'Receive'
              : 'Native Transfer',
      status: failed ? WalletTxStatus.FAILED : WalletTxStatus.SUCCESS,
      assetSymbol: net.nativeSymbol,
      assetName: net.nativeName,
      tokenStandard: isContractCall ? 'CONTRACT_CALL' : 'NATIVE',
      tokenContractAddress: item.to?.hash ?? null,
      tokenDecimals: net.nativeDecimals,
      amountRaw: item.value || '0',
      amountFormatted: valFormatted,
      nativeValueFormatted: valFormatted,
      fromAddress: item.from?.hash ?? null,
      toAddress: item.to?.hash ?? null,
      blockNumberOrSlot: item.block_number !== null ? String(item.block_number) : null,
      blockTimestamp: item.timestamp ? new Date(item.timestamp) : null,
      feeFormatted: item.fee?.value ? formatRawUnits(item.fee.value, net.nativeDecimals) : null,
      feeSymbol: net.nativeSymbol,
      gasUsed: item.gas_used ?? null,
      gasPrice: item.gas_price ? formatRawUnits(item.gas_price, 9) : null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: item.hash }),
      providerUsed: 'blockscout-v2',
      metadataJson: item.method ? { method: item.method } : null,
    });
  }

  for (const [idx, item] of (xferPage.items ?? []).entries()) {
    const contractAddr = item.token?.address || item.token?.address_hash || null;
    const tokenType = item.token?.type || 'ERC-20';
    const isNft = tokenType.includes('721') || tokenType.includes('1155');
    const dec = Number(item.total?.decimals ?? item.token?.decimals ?? (isNft ? 0 : 18));
    if (contractAddr && !isNft && isAddress(contractAddr)) {
      discoveredContracts.set(contractAddr.toLowerCase(), {
        symbol: item.token?.symbol,
        name: item.token?.name,
        decimals: dec,
      });
    }
    const dir = classifyDirection(walletLower, item.from?.hash ?? null, item.to?.hash ?? null);
    const raw = item.total?.value || (isNft ? '1' : '0');
    txs.push({
      networkCode: net.networkCode,
      networkName: net.networkName,
      chainType: ChainEcosystem.EVM,
      chainId: net.chainId,
      chainIdentifier: null,
      txHash: item.transaction_hash,
      logKey: `${tokenType}:${item.log_index ?? idx}`,
      direction: dir,
      category: isNft ? WalletTxCategory.NFT_TRANSFER : WalletTxCategory.TOKEN_TRANSFER,
      txTypeLabel: isNft ? `NFT Transfer (${tokenType})` : dir === WalletTxDirection.SENT ? 'Token Send (ERC-20)' : 'Token Receive (ERC-20)',
      status: WalletTxStatus.SUCCESS,
      assetSymbol: item.token?.symbol || (isNft ? 'NFT' : 'ERC20'),
      assetName: item.token?.name || item.token?.symbol || 'Token',
      tokenStandard: tokenType.replace('-', ''),
      tokenContractAddress: contractAddr,
      tokenDecimals: dec,
      amountRaw: raw,
      amountFormatted: formatRawUnits(raw, dec),
      nativeValueFormatted: null,
      fromAddress: item.from?.hash ?? null,
      toAddress: item.to?.hash ?? null,
      blockNumberOrSlot: item.block_number ? String(item.block_number) : null,
      blockTimestamp: item.timestamp ? new Date(item.timestamp) : null,
      feeFormatted: null,
      feeSymbol: net.nativeSymbol,
      gasUsed: null,
      gasPrice: null,
      explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: item.transaction_hash }),
      providerUsed: 'blockscout-v2',
      metadataJson: item.total?.token_id ? { tokenId: item.total.token_id } : null,
    });
  }

  const nextCursor =
    txPage.next_page_params || xferPage.next_page_params
      ? { txNext: txPage.next_page_params ?? null, xferNext: xferPage.next_page_params ?? null }
      : null;

  return {
    txs,
    discoveredContracts,
    nextCursor,
    coverage: nextCursor ? WalletSyncCoverage.PARTIAL : WalletSyncCoverage.FULL,
  };
}

async function syncErc20LogsFallback(
  net: EvmNetworkDescriptor,
  address: Address,
  client: ReturnType<typeof createPublicClient>
): Promise<{
  txs: IndexedWalletTx[];
  discoveredContracts: Map<string, { symbol?: string; name?: string; decimals?: number }>;
}> {
  const walletLower = address.toLowerCase();
  const txs: IndexedWalletTx[] = [];
  const discoveredContracts = new Map<string, { symbol?: string; name?: string; decimals?: number }>();

  try {
    const latestBlock = await client.getBlockNumber();
    const fromBlock = latestBlock > 6_000n ? latestBlock - 6_000n : 0n;
    const [outLogs, inLogs] = await Promise.all([
      client.getLogs({ event: TRANSFER_EVENT, args: { from: address }, fromBlock, toBlock: latestBlock }).catch(() => []),
      client.getLogs({ event: TRANSFER_EVENT, args: { to: address }, fromBlock, toBlock: latestBlock }).catch(() => []),
    ]);

    const allLogs = [...outLogs, ...inLogs].slice(0, 40);
    const metaCache = new Map<string, { symbol: string; name: string; decimals: number }>();

    for (const lg of allLogs) {
      const contractAddr = lg.address;
      let meta = metaCache.get(contractAddr.toLowerCase());
      if (!meta) {
        const [sym, name, dec] = await Promise.all([
          client.readContract({ address: contractAddr, abi: erc20Abi, functionName: 'symbol' }).catch(() => 'ERC20'),
          client.readContract({ address: contractAddr, abi: erc20Abi, functionName: 'name' }).catch(() => 'ERC-20 Token'),
          client.readContract({ address: contractAddr, abi: erc20Abi, functionName: 'decimals' }).catch(() => 18),
        ]);
        meta = { symbol: String(sym || 'ERC20'), name: String(name || 'Token'), decimals: Number(dec ?? 18) };
        metaCache.set(contractAddr.toLowerCase(), meta);
        discoveredContracts.set(contractAddr.toLowerCase(), meta);
      }
      const fromAddr = (lg.args.from as string | undefined) ?? null;
      const toAddr = (lg.args.to as string | undefined) ?? null;
      const rawVal = (lg.args.value as bigint | undefined)?.toString() ?? '0';
      const dir = classifyDirection(walletLower, fromAddr, toAddr);
      txs.push({
        networkCode: net.networkCode,
        networkName: net.networkName,
        chainType: ChainEcosystem.EVM,
        chainId: net.chainId,
        chainIdentifier: null,
        txHash: lg.transactionHash,
        logKey: `rpc-erc20:${lg.logIndex}`,
        direction: dir,
        category: WalletTxCategory.TOKEN_TRANSFER,
        txTypeLabel: dir === WalletTxDirection.SENT ? 'Token Send (ERC-20)' : 'Token Receive (ERC-20)',
        status: WalletTxStatus.SUCCESS,
        assetSymbol: meta.symbol,
        assetName: meta.name,
        tokenStandard: 'ERC20',
        tokenContractAddress: contractAddr,
        tokenDecimals: meta.decimals,
        amountRaw: rawVal,
        amountFormatted: formatRawUnits(rawVal, meta.decimals),
        nativeValueFormatted: null,
        fromAddress: fromAddr,
        toAddress: toAddr,
        blockNumberOrSlot: lg.blockNumber?.toString() ?? null,
        blockTimestamp: null,
        feeFormatted: null,
        feeSymbol: net.nativeSymbol,
        gasUsed: null,
        gasPrice: null,
        explorerUrl: resolveChainExplorerTxUrl({ chainType: 'EVM', chainId: net.chainId, txHash: lg.transactionHash }),
        providerUsed: 'rpc-logs',
        metadataJson: { scannedBlockWindow: 'latest-6000' },
      });
    }
  } catch (err) {
    logger.debug({ err, networkCode: net.networkCode }, 'EVM RPC log fallback scan skipped');
  }

  return { txs, discoveredContracts };
}

export async function syncEvmWalletAddress(params: {
  walletAddress: string;
  targetNetworkCode?: string;
  prevCursors?: Map<string, Record<string, unknown> | null>;
  loadMore?: boolean;
}): Promise<NetworkSyncOutput[]> {
  if (!isAddress(params.walletAddress)) {
    throw new Error(`Invalid EVM wallet address: ${params.walletAddress}`);
  }
  const owner = getAddress(params.walletAddress) as Address;
  const networks = await resolveEvmNetworks(params.targetNetworkCode);

  const dbTokens = await prisma.stakingAsset.findMany({
    where: {
      tokenType: 'CONTRACT',
      contractAddress: { not: null },
      network: { networkType: ChainEcosystem.EVM },
    },
    include: { network: { select: { chainId: true, code: true } } },
  });

  const results: NetworkSyncOutput[] = [];
  const batchSize = 3;

  for (let i = 0; i < networks.length; i += batchSize) {
    const slice = networks.slice(i, i + batchSize);
    const batchResults = await Promise.all(
      slice.map(async (net): Promise<NetworkSyncOutput> => {
        const prevCursor = params.prevCursors?.get(net.networkCode) ?? null;
        const working = await createWorkingEvmClient(net);
        const holdings: IndexedAssetHolding[] = [];
        let txs: IndexedWalletTx[] = [];
        let providerUsed: string | null = null;
        let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.LIMITED;
        let cursorJson: Record<string, unknown> | null = null;
        let coverageNote: string | null = null;
        let syncError: string | null = null;

        if (!working) {
          return {
            networkCode: net.networkCode,
            networkName: net.networkName,
            nativeCurrencySymbol: net.nativeSymbol,
            chainType: ChainEcosystem.EVM,
            chainId: net.chainId,
            chainIdentifier: null,
            isTestnet: net.isTestnet,
            coverageStatus: WalletSyncCoverage.UNAVAILABLE,
            tokenDiscoveryStatus: 'UNSUPPORTED',
            providerUsed: null,
            cursorJson: null,
            coverageNote: 'All RPC endpoints for this network failed health check.',
            syncError: 'RPC unavailable',
            holdings: [],
            transactions: [],
          };
        }

        const tokenStandardForChain =
          net.chainId === 56 ? WalletAssetStandard.BEP20 : WalletAssetStandard.ERC20;

        // 1. Native balance directly via EVM RPC (never fails silently or fabricated)
        try {
          const nativeRaw = await working.client.getBalance({ address: owner });
          const nativeFormatted = formatRawUnits(nativeRaw, net.nativeDecimals);
          holdings.push({
            networkCode: net.networkCode,
            networkName: net.networkName,
            chainType: ChainEcosystem.EVM,
            chainId: net.chainId,
            chainIdentifier: null,
            assetKey: `NATIVE:${net.nativeSymbol}`,
            symbol: net.nativeSymbol,
            name: net.nativeName,
            standard: WalletAssetStandard.NATIVE,
            contractAddress: null,
            decimals: net.nativeDecimals,
            balanceRaw: nativeRaw.toString(),
            balanceFormatted: nativeFormatted,
            logoUrl: null,
            isSupportedToken: true,
            discoverySource: 'native-rpc',
            verificationStatus: 'VERIFIED',
            explorerUrl: resolveChainExplorerAddressUrl({
              chainType: 'EVM',
              chainId: net.chainId,
              address: owner,
              addressTemplate: net.explorerAddressUrlTemplate,
            }),
            isTestnet: net.isTestnet,
          });
        } catch (err) {
          syncError = err instanceof Error ? err.message : 'Native balance fetch failed';
        }

        const discoveredContracts = new Map<
          string,
          {
            symbol?: string;
            name?: string;
            decimals?: number;
            logoUrl?: string | null;
            stakingAssetId?: string | null;
            isVerified?: boolean;
          }
        >();
        for (const canon of CANONICAL_ERC20_BY_CHAIN_ID[net.chainId] ?? []) {
          discoveredContracts.set(canon.address.toLowerCase(), {
            symbol: canon.symbol,
            name: canon.name,
            decimals: canon.decimals,
            isVerified: true,
          });
        }
        for (const t of dbTokens) {
          const sameChain = t.network.code === net.networkCode || t.network.chainId === net.chainId;
          if (sameChain && t.contractAddress && isAddress(t.contractAddress)) {
            discoveredContracts.set(t.contractAddress.toLowerCase(), {
              symbol: t.ticker,
              name: t.name,
              decimals: t.tokenDecimals,
              logoUrl: sanitizeLogoUrl(t.logoUrl),
              stakingAssetId: t.id,
              isVerified: t.isVerified,
            });
          }
        }

        // 2. Historical transaction retrieval (Alchemy -> Etherscan v2 -> Routescan -> Blockscout v2 -> RPC Logs)
        const alchemyUrl = getAlchemyRpcUrl(net);
        let historyHandled = false;

        if (alchemyUrl) {
          try {
            const alch = await syncViaAlchemy(net, owner, alchemyUrl, prevCursor, Boolean(params.loadMore));
            txs = alch.txs;
            cursorJson = alch.nextCursor;
            providerUsed = 'alchemy';
            coverageStatus = alch.coverage;
            historyHandled = true;
            for (const h of alch.holdings) {
              holdings.push({
                networkCode: net.networkCode,
                networkName: net.networkName,
                chainType: ChainEcosystem.EVM,
                chainId: net.chainId,
                chainIdentifier: null,
                assetKey: `ERC20:${h.contractAddress.toLowerCase()}`,
                symbol: h.symbol,
                name: h.name,
                standard: WalletAssetStandard.ERC20,
                contractAddress: h.contractAddress,
                decimals: h.decimals,
                balanceRaw: h.balanceRaw,
                balanceFormatted: h.balanceFormatted,
                logoUrl: h.logoUrl ?? null,
                isSupportedToken: true,
              });
            }
          } catch (err) {
            logger.warn({ err, networkCode: net.networkCode }, 'Alchemy sync failed, trying next EVM indexer');
          }
        }

        if (!historyHandled && env.ETHERSCAN_API_KEY) {
          try {
            const ethScan = await syncViaEtherscanCompatible(
              net,
              owner,
              'https://api.etherscan.io/v2/api',
              'etherscan-v2',
              env.ETHERSCAN_API_KEY,
              prevCursor,
              Boolean(params.loadMore)
            );
            txs = ethScan.txs;
            cursorJson = ethScan.nextCursor;
            providerUsed = 'etherscan-v2';
            coverageStatus = ethScan.coverage;
            historyHandled = true;
            for (const [k, v] of ethScan.discoveredContracts.entries()) discoveredContracts.set(k, v);
          } catch (err) {
            logger.warn({ err, networkCode: net.networkCode }, 'Etherscan v2 sync failed, trying keyless indexer');
          }
        }

        if (!historyHandled && net.routescanKind && net.chainId !== 8453) {
          try {
            const rs = await syncViaEtherscanCompatible(
              net,
              owner,
              `https://api.routescan.io/v2/network/${net.routescanKind}/evm/${net.chainId}/etherscan/api`,
              'routescan',
              undefined,
              prevCursor,
              Boolean(params.loadMore)
            );
            txs = rs.txs;
            cursorJson = rs.nextCursor;
            providerUsed = 'routescan';
            coverageStatus = rs.coverage;
            historyHandled = true;
            for (const [k, v] of rs.discoveredContracts.entries()) discoveredContracts.set(k, v);
          } catch {
            // Fall through to Blockscout or RPC logs
          }
        }

        if (!historyHandled && net.blockscoutBaseUrl) {
          try {
            const bs = await syncViaBlockscout(
              net,
              owner,
              net.blockscoutBaseUrl,
              prevCursor,
              Boolean(params.loadMore)
            );
            txs = bs.txs;
            cursorJson = bs.nextCursor;
            providerUsed = 'blockscout-v2';
            coverageStatus = bs.coverage;
            historyHandled = true;
            for (const [k, v] of bs.discoveredContracts.entries()) discoveredContracts.set(k, v);
          } catch {
            // Fall through to RPC log scan
          }
        }

        if (!historyHandled) {
          const fallback = await syncErc20LogsFallback(net, owner, working.client);
          txs = fallback.txs;
          for (const [k, v] of fallback.discoveredContracts.entries()) discoveredContracts.set(k, v);
          providerUsed = 'rpc-logs';
          coverageStatus = WalletSyncCoverage.PARTIAL;
          coverageNote = `Keyless RPC mode covers live native/ERC-20 balances and recent ERC-20 Transfer logs on ${net.networkName}. Add ETHERSCAN_API_KEY or ALCHEMY_API_KEY in .env for complete historical normal & internal transactions.`;
        }

        // 3. Verify live ERC-20/BEP-20 balances via authoritative RPC in batches of 10
        const existingContracts = new Set(holdings.map((h) => h.contractAddress?.toLowerCase()).filter(Boolean));
        const contractEntries = Array.from(discoveredContracts.entries())
          .filter(([addr]) => !existingContracts.has(addr.toLowerCase()))
          .slice(0, 100);

        const tokenBalances: Array<{
          tb: NonNullable<Awaited<ReturnType<typeof readErc20BalanceSafe>>>;
          hint: { symbol?: string; name?: string; decimals?: number; logoUrl?: string | null; stakingAssetId?: string | null; isVerified?: boolean };
        }> = [];
        for (let idx = 0; idx < contractEntries.length; idx += 10) {
          const chunk = contractEntries.slice(idx, idx + 10);
          const batchRes = await Promise.all(
            chunk.map(async ([contractAddr, hint]) => {
              const tb = await readErc20BalanceSafe(working.client, owner, contractAddr, hint);
              return tb ? { tb, hint } : null;
            })
          );
          for (const item of batchRes) {
            if (item) tokenBalances.push(item);
          }
        }

        for (const { tb, hint } of tokenBalances) {
          if (!isNonZeroAmount(tb.balanceFormatted)) continue;
          const cleanSym = sanitizeTokenMetadataText(tb.symbol, 24) || 'TOKEN';
          const cleanName = sanitizeTokenMetadataText(tb.name, 64) || cleanSym;
          holdings.push({
            networkCode: net.networkCode,
            networkName: net.networkName,
            chainType: ChainEcosystem.EVM,
            chainId: net.chainId,
            chainIdentifier: null,
            assetKey: `${tokenStandardForChain}:${tb.contractAddress.toLowerCase()}`,
            symbol: cleanSym,
            name: cleanName,
            standard: tokenStandardForChain,
            contractAddress: tb.contractAddress,
            decimals: tb.decimals,
            balanceRaw: tb.balanceRaw,
            balanceFormatted: tb.balanceFormatted,
            logoUrl: hint.logoUrl ?? null,
            isSupportedToken: true,
            discoverySource: hint.stakingAssetId ? `${providerUsed || 'rpc'}+registry` : (providerUsed || 'rpc'),
            verificationStatus: hint.isVerified ? 'VERIFIED' : 'DETECTED',
            explorerUrl: resolveChainExplorerAddressUrl({
              chainType: 'EVM',
              chainId: net.chainId,
              address: tb.contractAddress,
              addressTemplate: net.explorerAddressUrlTemplate,
            }),
            isTestnet: net.isTestnet,
            stakingAssetId: hint.stakingAssetId ?? null,
          });
        }

        const hasFullTokenEnum = providerUsed === 'alchemy' || providerUsed === 'blockscout-v2';

        return {
          networkCode: net.networkCode,
          networkName: net.networkName,
          nativeCurrencySymbol: net.nativeSymbol,
          chainType: ChainEcosystem.EVM,
          chainId: net.chainId,
          chainIdentifier: null,
          isTestnet: net.isTestnet,
          coverageStatus,
          tokenDiscoveryStatus: hasFullTokenEnum ? 'FULL' : 'PARTIAL',
          providerUsed,
          cursorJson,
          coverageNote,
          syncError,
          holdings,
          transactions: txs,
        };
      })
    );
    results.push(...batchResults);
  }

  return results;
}
