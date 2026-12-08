import {
  ChainEcosystem,
  WalletAssetStandard,
  WalletSyncCoverage,
  WalletTxCategory,
  WalletTxDirection,
  WalletTxStatus,
} from '@prisma/client';
import { resolveChainExplorerAddressUrl, resolveChainExplorerTxUrl } from '@staking/shared';
import Decimal from 'decimal.js';
import { prisma } from '../../config/prisma';
import { getActiveRpcUrlsForNetwork } from '../web3/chain-bootstrap.service';
import { sanitizeTokenMetadataText } from '../web3/token-detector.service';
import { fetchJsonWithRetry, formatRawUnits, isNonZeroAmount } from './wallet-http';
import type { IndexedAssetHolding, IndexedWalletTx, NetworkSyncOutput } from './wallet-indexer.types';

/**
 * Bitcoin UTXO Discovery & History Adapter (Mempool.space / Blockstream public REST).
 * Token discovery (BRC-20/Runes) is explicitly flagged UNSUPPORTED; native UTXO is PARTIAL/FULL.
 */
export async function syncBitcoinWalletAddress(params: {
  walletAddress: string;
}): Promise<NetworkSyncOutput[]> {
  const addr = params.walletAddress.trim();
  const baseUrl = 'https://mempool.space/api';
  const holdings: IndexedAssetHolding[] = [];
  const transactions: IndexedWalletTx[] = [];
  let syncError: string | null = null;
  let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.PARTIAL;
  let coverageNote: string | null =
    'Native Bitcoin UTXO balance and recent confirmed transactions synced via Mempool.space. Token standards (BRC-20/Runes) are not indexed.';

  try {
    const [addrInfo, txList] = await Promise.all([
      fetchJsonWithRetry<{
        chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
        mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number };
      }>(`${baseUrl}/address/${encodeURIComponent(addr)}`),
      fetchJsonWithRetry<
        Array<{
          txid: string;
          fee?: number;
          status?: { confirmed?: boolean; block_height?: number; block_time?: number };
          vin?: Array<{ prevout?: { scriptpubkey_address?: string; value?: number } }>;
          vout?: Array<{ scriptpubkey_address?: string; value?: number }>;
        }>
      >(`${baseUrl}/address/${encodeURIComponent(addr)}/txs`).catch(() => []),
    ]);

    const chainSats =
      BigInt(addrInfo.chain_stats?.funded_txo_sum ?? 0) -
      BigInt(addrInfo.chain_stats?.spent_txo_sum ?? 0);
    const mempoolSats =
      BigInt(addrInfo.mempool_stats?.funded_txo_sum ?? 0) -
      BigInt(addrInfo.mempool_stats?.spent_txo_sum ?? 0);
    const totalSats = chainSats + mempoolSats > 0n ? chainSats + mempoolSats : 0n;

    holdings.push({
      networkCode: 'BITCOIN',
      networkName: 'Bitcoin',
      chainType: ChainEcosystem.BITCOIN,
      chainId: null,
      chainIdentifier: 'bitcoin-mainnet',
      assetKey: 'NATIVE:BTC',
      symbol: 'BTC',
      name: 'Bitcoin',
      standard: WalletAssetStandard.BTC_UTXO,
      contractAddress: null,
      decimals: 8,
      balanceRaw: totalSats.toString(),
      balanceFormatted: formatRawUnits(totalSats, 8),
      logoUrl: null,
      isSupportedToken: true,
      discoverySource: 'mempool.space',
      verificationStatus: 'VERIFIED',
      explorerUrl: resolveChainExplorerAddressUrl({ chainType: 'BITCOIN', address: addr }),
      isTestnet: false,
    });

    for (const tx of (Array.isArray(txList) ? txList : []).slice(0, 25)) {
      const sentSats = (tx.vin ?? [])
        .filter((v) => v.prevout?.scriptpubkey_address === addr)
        .reduce((acc, v) => acc + BigInt(v.prevout?.value ?? 0), 0n);
      const receivedSats = (tx.vout ?? [])
        .filter((v) => v.scriptpubkey_address === addr)
        .reduce((acc, v) => acc + BigInt(v.value ?? 0), 0n);

      const isSent = sentSats > receivedSats;
      const netSats = isSent ? sentSats - receivedSats : receivedSats - sentSats;
      transactions.push({
        networkCode: 'BITCOIN',
        networkName: 'Bitcoin',
        chainType: ChainEcosystem.BITCOIN,
        chainId: null,
        chainIdentifier: 'bitcoin-mainnet',
        txHash: tx.txid,
        logKey: 'utxo',
        direction: isSent ? WalletTxDirection.SENT : WalletTxDirection.RECEIVED,
        category: WalletTxCategory.NATIVE_TRANSFER,
        txTypeLabel: isSent ? 'BTC Send' : 'BTC Receive',
        status: tx.status?.confirmed ? WalletTxStatus.SUCCESS : WalletTxStatus.PENDING,
        assetSymbol: 'BTC',
        assetName: 'Bitcoin',
        tokenStandard: 'BTC_UTXO',
        tokenContractAddress: null,
        tokenDecimals: 8,
        amountRaw: netSats.toString(),
        amountFormatted: formatRawUnits(netSats, 8),
        nativeValueFormatted: formatRawUnits(netSats, 8),
        fromAddress: tx.vin?.[0]?.prevout?.scriptpubkey_address ?? null,
        toAddress: tx.vout?.[0]?.scriptpubkey_address ?? null,
        blockNumberOrSlot: tx.status?.block_height ? String(tx.status.block_height) : null,
        blockTimestamp: tx.status?.block_time ? new Date(tx.status.block_time * 1000) : null,
        feeFormatted: tx.fee ? formatRawUnits(tx.fee, 8) : null,
        feeSymbol: 'BTC',
        gasUsed: null,
        gasPrice: null,
        explorerUrl: resolveChainExplorerTxUrl({ chainType: 'BITCOIN', txHash: tx.txid }),
        providerUsed: 'mempool.space',
        metadataJson: null,
      });
    }
  } catch (err) {
    syncError = err instanceof Error ? err.message : 'Bitcoin indexer query failed';
    coverageStatus = WalletSyncCoverage.FAILED;
    coverageNote = syncError;
  }

  return [
    {
      networkCode: 'BITCOIN',
      networkName: 'Bitcoin',
      nativeCurrencySymbol: 'BTC',
      chainType: ChainEcosystem.BITCOIN,
      chainId: null,
      chainIdentifier: 'bitcoin-mainnet',
      isTestnet: false,
      coverageStatus,
      tokenDiscoveryStatus: 'UNSUPPORTED',
      providerUsed: syncError ? null : 'mempool.space',
      cursorJson: null,
      coverageNote,
      syncError,
      holdings,
      transactions,
    },
  ];
}

/**
 * Cardano Discovery Adapter via public Koios REST API (native ADA + CIP-25/CIP-68 native assets).
 */
export async function syncCardanoWalletAddress(params: {
  walletAddress: string;
}): Promise<NetworkSyncOutput[]> {
  const addr = params.walletAddress.trim();
  const baseUrl = 'https://api.koios.rest/api/v1';
  const holdings: IndexedAssetHolding[] = [];
  let syncError: string | null = null;
  let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.PARTIAL;
  let coverageNote: string | null =
    'Native ADA and Cardano native token quantities synced via Koios public REST. Configure Blockfrost for full historical metadata.';

  try {
    const [infoRes, assetRes] = await Promise.all([
      fetchJsonWithRetry<Array<{ balance?: string }>>(`${baseUrl}/address_info`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _addresses: [addr] }),
      }),
      fetchJsonWithRetry<
        Array<{
          asset_list?: Array<{
            policy_id: string;
            asset_name?: string;
            asset_name_ascii?: string;
            decimals?: number;
            quantity?: string;
          }>;
        }>
      >(`${baseUrl}/address_assets`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ _addresses: [addr] }),
      }).catch(() => []),
    ]);

    const lovelace = infoRes?.[0]?.balance ?? '0';
    holdings.push({
      networkCode: 'CARDANO',
      networkName: 'Cardano',
      chainType: ChainEcosystem.CARDANO,
      chainId: null,
      chainIdentifier: 'cardano-mainnet',
      assetKey: 'NATIVE:ADA',
      symbol: 'ADA',
      name: 'Cardano',
      standard: WalletAssetStandard.ADA_NATIVE,
      contractAddress: null,
      decimals: 6,
      balanceRaw: lovelace,
      balanceFormatted: formatRawUnits(lovelace, 6),
      logoUrl: null,
      isSupportedToken: true,
      discoverySource: 'koios',
      verificationStatus: 'VERIFIED',
      explorerUrl: resolveChainExplorerAddressUrl({ chainType: 'CARDANO', address: addr }),
      isTestnet: false,
    });

    for (const a of assetRes?.[0]?.asset_list ?? []) {
      const dec = Number(a.decimals ?? 0);
      const raw = String(a.quantity ?? '0');
      const formatted = formatRawUnits(raw, dec);
      if (!isNonZeroAmount(formatted)) continue;
      const cleanName = sanitizeTokenMetadataText(a.asset_name_ascii || a.asset_name || 'CNT', 48) || 'Cardano Token';
      const unitId = `${a.policy_id}${a.asset_name ? '.' + a.asset_name : ''}`;
      holdings.push({
        networkCode: 'CARDANO',
        networkName: 'Cardano',
        chainType: ChainEcosystem.CARDANO,
        chainId: null,
        chainIdentifier: 'cardano-mainnet',
        assetKey: `ADA_CNT:${unitId}`,
        symbol: cleanName.slice(0, 12).toUpperCase(),
        name: cleanName,
        standard: WalletAssetStandard.ADA_CNT,
        contractAddress: unitId,
        decimals: dec,
        balanceRaw: raw,
        balanceFormatted: formatted,
        logoUrl: null,
        isSupportedToken: true,
        discoverySource: 'koios',
        verificationStatus: 'DETECTED',
        explorerUrl: resolveChainExplorerAddressUrl({ chainType: 'CARDANO', address: addr }),
        isTestnet: false,
      });
    }
  } catch (err) {
    syncError = err instanceof Error ? err.message : 'Cardano Koios API failed';
    coverageStatus = WalletSyncCoverage.FAILED;
    coverageNote = syncError;
  }

  return [
    {
      networkCode: 'CARDANO',
      networkName: 'Cardano',
      nativeCurrencySymbol: 'ADA',
      chainType: ChainEcosystem.CARDANO,
      chainId: null,
      chainIdentifier: 'cardano-mainnet',
      isTestnet: false,
      coverageStatus,
      tokenDiscoveryStatus: syncError ? 'UNSUPPORTED' : 'PARTIAL',
      providerUsed: syncError ? null : 'koios',
      cursorJson: null,
      coverageNote,
      syncError,
      holdings,
      transactions: [],
    },
  ];
}

/**
 * Polkadot Native Discovery Adapter via Subscan / DB-configured Polkadot endpoints.
 */
export async function syncPolkadotWalletAddress(params: {
  walletAddress: string;
}): Promise<NetworkSyncOutput[]> {
  const addr = params.walletAddress.trim();
  const holdings: IndexedAssetHolding[] = [];
  let syncError: string | null = null;
  let coverageStatus: WalletSyncCoverage = WalletSyncCoverage.PARTIAL;
  let coverageNote: string | null =
    'Native Polkadot (DOT) balance synced cleanly. Cross-chain parachain assets require dedicated XCM/Subscan indexing.';

  const dbNet = await prisma.stakingNetwork.findUnique({ where: { code: 'POLKADOT' } });
  const dbRpcs = dbNet ? await getActiveRpcUrlsForNetwork(dbNet.id) : [];

  try {
    const res = await fetchJsonWithRetry<{
      code?: number;
      data?: { account?: { balance?: string } };
    }>('https://polkadot.api.subscan.io/api/v2/scan/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: addr }),
    });

    const formatted = res?.data?.account?.balance
      ? new Decimal(res.data.account.balance).toFixed()
      : '0';
    const rawPlanck = new Decimal(formatted).times(new Decimal(10).pow(10)).toFixed(0);

    holdings.push({
      networkCode: 'POLKADOT',
      networkName: dbNet?.name ?? 'Polkadot',
      chainType: ChainEcosystem.POLKADOT,
      chainId: null,
      chainIdentifier: 'polkadot',
      assetKey: 'NATIVE:DOT',
      symbol: 'DOT',
      name: 'Polkadot',
      standard: WalletAssetStandard.DOT_NATIVE,
      contractAddress: null,
      decimals: 10,
      balanceRaw: rawPlanck,
      balanceFormatted: formatted,
      logoUrl: null,
      isSupportedToken: true,
      discoverySource: 'subscan',
      verificationStatus: 'VERIFIED',
      explorerUrl: resolveChainExplorerAddressUrl({ chainType: 'POLKADOT', address: addr }),
      isTestnet: false,
    });
  } catch (err) {
    syncError =
      dbRpcs.length > 0
        ? `Polkadot explorer unavailable (${err instanceof Error ? err.message : 'failed'}).`
        : err instanceof Error
          ? err.message
          : 'Polkadot balance lookup failed';
    coverageStatus = WalletSyncCoverage.FAILED;
    coverageNote = syncError;
  }

  return [
    {
      networkCode: 'POLKADOT',
      networkName: dbNet?.name ?? 'Polkadot',
      nativeCurrencySymbol: 'DOT',
      chainType: ChainEcosystem.POLKADOT,
      chainId: null,
      chainIdentifier: 'polkadot',
      isTestnet: false,
      coverageStatus,
      tokenDiscoveryStatus: 'UNSUPPORTED',
      providerUsed: syncError ? null : 'subscan',
      cursorJson: null,
      coverageNote,
      syncError,
      holdings,
      transactions: [],
    },
  ];
}
