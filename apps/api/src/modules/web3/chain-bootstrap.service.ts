import { ChainEcosystem, ChainNetworkStatus } from '@prisma/client';
import { decryptSensitiveValue, encryptSensitiveValue } from '../../config/crypto';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';

const CANDIDATE_NETWORKS: Array<{
  code: string;
  name: string;
  chainId: number | null;
  chainIdentifier?: string | null;
  bech32Prefix?: string | null;
  networkType: ChainEcosystem;
  nativeCurrencyName: string;
  nativeCurrencySymbol: string;
  nativeDecimals: number;
  explorerTxUrlTemplate: string;
  confirmationsRequired: number;
  isTestnet: boolean;
  defaultStatus: ChainNetworkStatus;
  supportedWallets: string[];
  publicRpcUrl: string;
}> = [
  {
    code: 'ETHEREUM',
    name: 'Ethereum',
    chainId: 1,
    networkType: 'EVM',
    nativeCurrencyName: 'Ether',
    nativeCurrencySymbol: 'ETH',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://etherscan.io/tx/{txHash}',
    confirmationsRequired: 3,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://ethereum-rpc.publicnode.com',
  },
  {
    code: 'ETHEREUM_SEPOLIA',
    name: 'Ethereum Sepolia (Testnet)',
    chainId: 11155111,
    networkType: 'EVM',
    nativeCurrencyName: 'Sepolia Ether',
    nativeCurrencySymbol: 'ETH',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://sepolia.etherscan.io/tx/{txHash}',
    confirmationsRequired: 1,
    isTestnet: true,
    defaultStatus: 'TESTING',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://ethereum-sepolia-rpc.publicnode.com',
  },
  {
    code: 'BSC',
    name: 'BNB Smart Chain',
    chainId: 56,
    networkType: 'EVM',
    nativeCurrencyName: 'BNB',
    nativeCurrencySymbol: 'BNB',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://bscscan.com/tx/{txHash}',
    confirmationsRequired: 3,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://bsc-rpc.publicnode.com',
  },
  {
    code: 'POLYGON',
    name: 'Polygon PoS',
    chainId: 137,
    networkType: 'EVM',
    nativeCurrencyName: 'POL',
    nativeCurrencySymbol: 'POL',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://polygonscan.com/tx/{txHash}',
    confirmationsRequired: 5,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://polygon-bor-rpc.publicnode.com',
  },
  {
    code: 'ARBITRUM',
    name: 'Arbitrum One',
    chainId: 42161,
    networkType: 'EVM',
    nativeCurrencyName: 'Ether',
    nativeCurrencySymbol: 'ETH',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://arbiscan.io/tx/{txHash}',
    confirmationsRequired: 2,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://arbitrum-one-rpc.publicnode.com',
  },
  {
    code: 'OPTIMISM',
    name: 'OP Mainnet',
    chainId: 10,
    networkType: 'EVM',
    nativeCurrencyName: 'Ether',
    nativeCurrencySymbol: 'ETH',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://optimistic.etherscan.io/tx/{txHash}',
    confirmationsRequired: 2,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://optimism-rpc.publicnode.com',
  },
  {
    code: 'AVALANCHE',
    name: 'Avalanche C-Chain',
    chainId: 43114,
    networkType: 'EVM',
    nativeCurrencyName: 'AVAX',
    nativeCurrencySymbol: 'AVAX',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://snowtrace.io/tx/{txHash}',
    confirmationsRequired: 2,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'walletconnect'],
    publicRpcUrl: 'https://avalanche-c-chain-rpc.publicnode.com',
  },
  {
    code: 'BASE',
    name: 'Base',
    chainId: 8453,
    networkType: 'EVM',
    nativeCurrencyName: 'Ether',
    nativeCurrencySymbol: 'ETH',
    nativeDecimals: 18,
    explorerTxUrlTemplate: 'https://basescan.org/tx/{txHash}',
    confirmationsRequired: 2,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['metamask', 'trustwallet', 'safepal', 'coinbase', 'rabby', 'okx', 'walletconnect'],
    publicRpcUrl: 'https://base-rpc.publicnode.com',
  },
  {
    code: 'SOLANA',
    name: 'Solana',
    chainId: null,
    networkType: 'SOLANA',
    nativeCurrencyName: 'Solana',
    nativeCurrencySymbol: 'SOL',
    nativeDecimals: 9,
    explorerTxUrlTemplate: 'https://solscan.io/tx/{txHash}',
    confirmationsRequired: 1,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['phantom', 'solflare'],
    publicRpcUrl: 'https://api.mainnet-beta.solana.com',
  },
  {
    code: 'SOLANA_DEVNET',
    name: 'Solana Devnet',
    chainId: null,
    networkType: 'SOLANA',
    nativeCurrencyName: 'Solana (Devnet)',
    nativeCurrencySymbol: 'SOL',
    nativeDecimals: 9,
    explorerTxUrlTemplate: 'https://solscan.io/tx/{txHash}?cluster=devnet',
    confirmationsRequired: 1,
    isTestnet: true,
    defaultStatus: 'TESTING',
    supportedWallets: ['phantom', 'solflare'],
    publicRpcUrl: 'https://api.devnet.solana.com',
  },
  {
    code: 'COSMOS',
    name: 'Cosmos Hub',
    chainId: null,
    chainIdentifier: 'cosmoshub-4',
    bech32Prefix: 'cosmos',
    networkType: 'COSMOS',
    nativeCurrencyName: 'Cosmos ATOM',
    nativeCurrencySymbol: 'ATOM',
    nativeDecimals: 6,
    explorerTxUrlTemplate: 'https://www.mintscan.io/cosmos/tx/{txHash}',
    confirmationsRequired: 1,
    isTestnet: false,
    defaultStatus: 'INACTIVE',
    supportedWallets: ['keplr'],
    publicRpcUrl: 'https://cosmos-rest.publicnode.com',
  },
];

export async function bootstrapMultiChainCatalog(): Promise<void> {
  try {
    for (const c of CANDIDATE_NETWORKS) {
      const existing = await prisma.stakingNetwork.findUnique({ where: { code: c.code } });
      let networkId: string;

      if (!existing) {
        const created = await prisma.stakingNetwork.create({
          data: {
            code: c.code,
            name: c.name,
            chainId: c.chainId,
            chainIdentifier: c.chainIdentifier ?? null,
            bech32Prefix: c.bech32Prefix ?? null,
            networkType: c.networkType,
            nativeCurrencyName: c.nativeCurrencyName,
            nativeCurrencySymbol: c.nativeCurrencySymbol,
            nativeDecimals: c.nativeDecimals,
            explorerTxUrlTemplate: c.explorerTxUrlTemplate,
            confirmationsRequired: c.confirmationsRequired,
            isTestnet: c.isTestnet,
            status: c.defaultStatus,
            supportedWalletsJson: c.supportedWallets,
          },
        });
        networkId = created.id;
      } else {
        networkId = existing.id;
        // Backfill missing or mismatched multi-chain metadata if row pre-dated Migration 0005/0007
        if (
          (existing.chainId === null && c.chainId !== null) ||
          existing.networkType !== c.networkType ||
          (!existing.chainIdentifier && Boolean(c.chainIdentifier)) ||
          (!existing.bech32Prefix && Boolean(c.bech32Prefix))
        ) {
          await prisma.stakingNetwork.update({
            where: { id: existing.id },
            data: {
              chainId: c.chainId,
              chainIdentifier: c.chainIdentifier ?? existing.chainIdentifier,
              bech32Prefix: c.bech32Prefix ?? existing.bech32Prefix,
              networkType: c.networkType,
              nativeCurrencyName: c.nativeCurrencyName,
              nativeCurrencySymbol: c.nativeCurrencySymbol,
              nativeDecimals: c.nativeDecimals,
              confirmationsRequired: c.confirmationsRequired,
              supportedWalletsJson: c.supportedWallets,
            },
          });
        }
      }

      const rpcCount = await prisma.blockchainRpcConfig.count({ where: { networkId } });
      if (rpcCount === 0) {
        await prisma.blockchainRpcConfig.create({
          data: {
            networkId,
            label: 'Default Public RPC',
            rpcUrlEnc: encryptSensitiveValue(c.publicRpcUrl),
            priority: 1,
            isActive: true,
          },
        });
      }

      if (c.code === 'COSMOS') {
        await prisma.stakingAsset.updateMany({
          where: { networkId, tokenType: 'NATIVE', tokenDecimals: 18 },
          data: { tokenDecimals: c.nativeDecimals },
        });
      }
    }
  } catch (err) {
    logger.error({ err }, 'Multi-chain catalog bootstrap error');
  }
}

export async function getActiveRpcUrlForNetwork(networkId: string): Promise<string | null> {
  const rpc = await prisma.blockchainRpcConfig.findFirst({
    where: { networkId, isActive: true },
    orderBy: { priority: 'asc' },
  });
  if (!rpc) return null;
  return decryptSensitiveValue(rpc.rpcUrlEnc);
}

export async function getActiveRpcUrlsForNetwork(
  networkId: string
): Promise<Array<{ id: string; url: string }>> {
  const rpcs = await prisma.blockchainRpcConfig.findMany({
    where: { networkId, isActive: true },
    orderBy: { priority: 'asc' },
  });
  return rpcs.map((r) => ({ id: r.id, url: decryptSensitiveValue(r.rpcUrlEnc) }));
}

/**
 * Executes an RPC operation across all active endpoints in priority order with failover
 * and updates latency/error telemetry best-effort.
 */
export async function withRpcFailover<T>(
  networkId: string,
  operation: (rpcUrl: string) => Promise<T>
): Promise<T> {
  const endpoints = await getActiveRpcUrlsForNetwork(networkId);
  if (endpoints.length === 0) {
    throw new Error(`No active RPC configured for network ${networkId}`);
  }

  let lastError: unknown;
  for (const endpoint of endpoints) {
    const start = Date.now();
    try {
      const result = await operation(endpoint.url);
      void prisma.blockchainRpcConfig
        .update({
          where: { id: endpoint.id },
          data: {
            lastLatencyMs: Date.now() - start,
            lastCheckedAt: new Date(),
            lastError: null,
          },
        })
        .catch(() => undefined);
      return result;
    } catch (err) {
      lastError = err;
      const errMsg = err instanceof Error ? err.message : String(err);
      void prisma.blockchainRpcConfig
        .update({
          where: { id: endpoint.id },
          data: {
            lastLatencyMs: Date.now() - start,
            lastCheckedAt: new Date(),
            lastError: errMsg.slice(0, 300),
          },
        })
        .catch(() => undefined);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('All RPC endpoints failed');
}
