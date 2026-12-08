import { ChainEcosystem } from '@prisma/client';
import { Connection, PublicKey } from '@solana/web3.js';
import type { TokenDetectionResult } from '@staking/shared';
import Decimal from 'decimal.js';
import {
  createPublicClient,
  erc20Abi,
  getAddress,
  http,
  isAddress,
  keccak256,
  parseAbi,
  type Address,
} from 'viem';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { getChainAdapter } from './chain-adapter';
import { getActiveRpcUrlForNetwork, withRpcFailover } from './chain-bootstrap.service';

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000' as Address;
const ERC165_ABI = parseAbi(['function supportsInterface(bytes4 interfaceId) view returns (bool)']);

export function sanitizeTokenMetadataText(raw: unknown, maxLen = 64): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return null;
  return cleaned.slice(0, maxLen);
}

function buildContractExplorerUrl(
  explorerTxTemplate: string,
  identifier: string,
  chainType: ChainEcosystem
): string | null {
  if (!explorerTxTemplate) return null;
  const clean = explorerTxTemplate.split('?')[0] ?? explorerTxTemplate;
  if (chainType === 'SOLANA') {
    const suffix = explorerTxTemplate.includes('cluster=devnet') ? '?cluster=devnet' : '';
    return clean.replace('/tx/{txHash}', `/token/${encodeURIComponent(identifier)}`) + suffix;
  }
  if (chainType === 'COSMOS') {
    return clean.replace('/tx/{txHash}', `/assets/${encodeURIComponent(identifier)}`);
  }
  return clean.replace('/tx/{txHash}', `/token/${encodeURIComponent(identifier)}`);
}

async function checkEvmExplorerVerifiedSource(
  chainId: number | null,
  contractAddress: string
): Promise<string | null> {
  if (!chainId) return null;
  const checkJson = async (url: string): Promise<string | null> => {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(4_500) });
      if (!res.ok) return null;
      return (await res.text()).slice(0, 400);
    } catch {
      return null;
    }
  };

  if (env.ETHERSCAN_API_KEY) {
    const snippet = await checkJson(
      `https://api.etherscan.io/v2/api?chainid=${chainId}&module=contract&action=getsourcecode&address=${contractAddress}&apikey=${env.ETHERSCAN_API_KEY}`
    );
    if (snippet && !snippet.includes('"SourceCode":""') && snippet.includes('"status":"1"')) {
      return 'Etherscan Verified';
    }
  }

  const blockscoutHosts: Record<number, string> = {
    1: 'https://eth.blockscout.com',
    10: 'https://optimism.blockscout.com',
    8453: 'https://base.blockscout.com',
    11155111: 'https://eth-sepolia.blockscout.com',
  };
  const bsHost = blockscoutHosts[chainId];
  if (bsHost) {
    const snippet = await checkJson(`${bsHost}/api/v2/smart-contracts/${contractAddress}`);
    if (snippet && snippet.includes('"is_verified":true')) {
      return 'Blockscout Verified';
    }
  }
  return null;
}

export async function detectAndVerifyTokenOnChain(params: {
  networkId: string;
  identifier: string;
  assetId?: string;
  adminId?: string;
}): Promise<TokenDetectionResult> {
  const network = await prisma.stakingNetwork.findUnique({ where: { id: params.networkId } });
  if (!network) {
    throw new Error('Blockchain network not found.');
  }

  const trimmed = params.identifier.trim();
  const isNative = trimmed.toUpperCase().startsWith('NATIVE:');

  if (isNative) {
    const sym = sanitizeTokenMetadataText(trimmed.slice(7), 20)?.toUpperCase() || network.nativeCurrencySymbol;
    const normalizedIdentifier = `NATIVE:${sym}`;
    const existing = await prisma.stakingAsset.findFirst({
      where: { networkId: network.id, normalizedIdentifier },
      select: { id: true },
    });
    return {
      validFormat: true,
      isContract: false,
      isStandardCompliant: true,
      duplicateAssetId: existing && existing.id !== params.assetId ? existing.id : null,
      networkId: network.id,
      networkCode: network.code,
      networkName: network.name,
      chainId: network.chainId,
      normalizedIdentifier,
      contractAddress: null,
      tokenStandard: 'NATIVE',
      detectedName: network.nativeCurrencyName,
      detectedSymbol: network.nativeCurrencySymbol,
      detectedDecimals: network.nativeDecimals,
      detectedTotalSupply: null,
      bytecodeHash: null,
      contractVerifiedSource: 'native-currency',
      explorerContractUrl: null,
      checks: { formatValid: true, isNativeCurrency: true },
      error: null,
    };
  }

  const rpcUrl = await getActiveRpcUrlForNetwork(network.id);
  if (!rpcUrl) {
    throw new Error(`No active RPC configured for network ${network.name}.`);
  }

  let normalizedIdentifier = trimmed.toLowerCase();
  let canonicalAddress = trimmed;
  let tokenStandard: 'ERC20' | 'SPL' | 'IBC' =
    network.networkType === 'SOLANA' ? 'SPL' : network.networkType === 'COSMOS' ? 'IBC' : 'ERC20';

  if (network.networkType === ChainEcosystem.EVM) {
    if (!isAddress(trimmed)) {
      return {
        validFormat: false,
        isContract: false,
        isStandardCompliant: false,
        duplicateAssetId: null,
        networkId: network.id,
        networkCode: network.code,
        networkName: network.name,
        chainId: network.chainId,
        normalizedIdentifier,
        contractAddress: null,
        tokenStandard: 'ERC20',
        detectedName: null,
        detectedSymbol: null,
        detectedDecimals: null,
        detectedTotalSupply: null,
        bytecodeHash: null,
        contractVerifiedSource: null,
        explorerContractUrl: null,
        checks: { formatValid: false },
        error: 'Invalid EVM contract address format.',
      };
    }
    canonicalAddress = getAddress(trimmed);
    normalizedIdentifier = canonicalAddress.toLowerCase();
  } else if (network.networkType === ChainEcosystem.SOLANA) {
    try {
      const pk = new PublicKey(trimmed);
      canonicalAddress = pk.toBase58();
      normalizedIdentifier = canonicalAddress;
    } catch {
      return {
        validFormat: false,
        isContract: false,
        isStandardCompliant: false,
        duplicateAssetId: null,
        networkId: network.id,
        networkCode: network.code,
        networkName: network.name,
        chainId: null,
        normalizedIdentifier,
        contractAddress: null,
        tokenStandard: 'SPL',
        detectedName: null,
        detectedSymbol: null,
        detectedDecimals: null,
        detectedTotalSupply: null,
        bytecodeHash: null,
        contractVerifiedSource: null,
        explorerContractUrl: null,
        checks: { formatValid: false },
        error: 'Invalid Solana SPL mint address.',
      };
    }
  } else {
    canonicalAddress = trimmed;
    normalizedIdentifier = trimmed.toLowerCase();
  }

  const existingDuplicate = await prisma.stakingAsset.findFirst({
    where: { networkId: network.id, normalizedIdentifier },
    select: { id: true },
  });
  const duplicateAssetId =
    existingDuplicate && existingDuplicate.id !== params.assetId ? existingDuplicate.id : null;

  let result: TokenDetectionResult;

  if (network.networkType === ChainEcosystem.EVM) {
    result = await withRpcFailover<TokenDetectionResult>(network.id, async (url): Promise<TokenDetectionResult> => {
      const client = createPublicClient({ transport: http(url, { timeout: 8_000, retryCount: 1 }) });
      const addr = canonicalAddress as Address;
      const [code, rpcChainId] = await Promise.all([
        client.getBytecode({ address: addr }),
        client.getChainId(),
      ]);

      if (network.chainId && rpcChainId !== network.chainId) {
        return {
          validFormat: true,
          isContract: false,
          isStandardCompliant: false,
          duplicateAssetId,
          networkId: network.id,
          networkCode: network.code,
          networkName: network.name,
          chainId: rpcChainId,
          normalizedIdentifier,
          contractAddress: canonicalAddress,
          tokenStandard: 'ERC20',
          detectedName: null,
          detectedSymbol: null,
          detectedDecimals: null,
          detectedTotalSupply: null,
          bytecodeHash: null,
          contractVerifiedSource: null,
          explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
          checks: { formatValid: true, chainIdMatch: false, contractDeployed: false },
          error: `RPC chain ID (${rpcChainId}) does not match configured network (${network.chainId}).`,
        };
      }

      if (!code || code === '0x') {
        return {
          validFormat: true,
          isContract: false,
          isStandardCompliant: false,
          duplicateAssetId,
          networkId: network.id,
          networkCode: network.code,
          networkName: network.name,
          chainId: rpcChainId,
          normalizedIdentifier,
          contractAddress: canonicalAddress,
          tokenStandard: 'ERC20',
          detectedName: null,
          detectedSymbol: null,
          detectedDecimals: null,
          detectedTotalSupply: null,
          bytecodeHash: null,
          contractVerifiedSource: null,
          explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
          checks: { formatValid: true, chainIdMatch: true, contractDeployed: false },
          error: 'No smart contract bytecode exists at this address (EOA or undeployed address).',
        };
      }

      const bytecodeHash = keccak256(code);

      // Guard against classifying ERC-721 / ERC-1155 NFTs as ERC-20 fungible tokens
      const [isErc721, isErc1155] = await Promise.all([
        client.readContract({ address: addr, abi: ERC165_ABI, functionName: 'supportsInterface', args: ['0x80ac58cd'] }).catch(() => false),
        client.readContract({ address: addr, abi: ERC165_ABI, functionName: 'supportsInterface', args: ['0xd9b67a26'] }).catch(() => false),
      ]);

      if (isErc721 || isErc1155) {
        return {
          validFormat: true,
          isContract: true,
          isStandardCompliant: false,
          duplicateAssetId,
          networkId: network.id,
          networkCode: network.code,
          networkName: network.name,
          chainId: rpcChainId,
          normalizedIdentifier,
          contractAddress: canonicalAddress,
          tokenStandard: 'ERC20',
          detectedName: null,
          detectedSymbol: null,
          detectedDecimals: null,
          detectedTotalSupply: null,
          bytecodeHash,
          contractVerifiedSource: null,
          explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
          checks: {
            formatValid: true,
            chainIdMatch: true,
            contractDeployed: true,
            isNftContract: true,
            erc20Compliant: false,
          },
          error: `Contract implements ${isErc721 ? 'ERC-721' : 'ERC-1155'} NFT interface, not ERC-20.`,
        };
      }

      // Probe optional/standard ERC-20 functions independently so partial metadata doesn't crash detection
      const [rawName, rawSymbol, rawDecimals, rawTotalSupply, zeroBalanceOk, allowanceOk] =
        await Promise.all([
          client.readContract({ address: addr, abi: erc20Abi, functionName: 'name' }).catch(() => null),
          client.readContract({ address: addr, abi: erc20Abi, functionName: 'symbol' }).catch(() => null),
          client.readContract({ address: addr, abi: erc20Abi, functionName: 'decimals' }).catch(() => null),
          client.readContract({ address: addr, abi: erc20Abi, functionName: 'totalSupply' }).catch(() => null),
          client
            .readContract({ address: addr, abi: erc20Abi, functionName: 'balanceOf', args: [ZERO_ADDRESS] })
            .then(() => true)
            .catch(() => false),
          client
            .readContract({ address: addr, abi: erc20Abi, functionName: 'allowance', args: [ZERO_ADDRESS, ZERO_ADDRESS] })
            .then(() => true)
            .catch(() => false),
        ]);

      const detectedDecimals = rawDecimals !== null ? Number(rawDecimals) : null;
      const detectedSymbol = sanitizeTokenMetadataText(rawSymbol, 20)?.toUpperCase() ?? null;
      const detectedName = sanitizeTokenMetadataText(rawName, 64) ?? null;
      const detectedTotalSupply =
        rawTotalSupply !== null && detectedDecimals !== null
          ? new Decimal(String(rawTotalSupply)).div(new Decimal(10).pow(detectedDecimals)).toFixed()
          : rawTotalSupply !== null
            ? String(rawTotalSupply)
            : null;

      const erc20Compliant = Boolean(
        zeroBalanceOk && allowanceOk && detectedDecimals !== null && rawTotalSupply !== null
      );
      const contractVerifiedSource = await checkEvmExplorerVerifiedSource(rpcChainId, canonicalAddress);

      return {
        validFormat: true,
        isContract: true,
        isStandardCompliant: erc20Compliant,
        duplicateAssetId,
        networkId: network.id,
        networkCode: network.code,
        networkName: network.name,
        chainId: rpcChainId,
        normalizedIdentifier,
        contractAddress: canonicalAddress,
        tokenStandard: 'ERC20',
        detectedName,
        detectedSymbol,
        detectedDecimals,
        detectedTotalSupply,
        bytecodeHash,
        contractVerifiedSource,
        explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
        checks: {
          formatValid: true,
          chainIdMatch: true,
          contractDeployed: true,
          nameReadable: detectedName !== null,
          symbolReadable: detectedSymbol !== null,
          decimalsReadable: detectedDecimals !== null,
          totalSupplyReadable: rawTotalSupply !== null,
          balanceOfCompliant: zeroBalanceOk,
          allowanceCompliant: allowanceOk,
          erc20Compliant,
        },
        error: erc20Compliant
          ? null
          : 'Contract bytecode exists but required ERC-20 functions (totalSupply, decimals, balanceOf, allowance) failed.',
      };
    });
  } else if (network.networkType === ChainEcosystem.SOLANA) {
    result = await withRpcFailover<TokenDetectionResult>(network.id, async (url): Promise<TokenDetectionResult> => {
      const conn = new Connection(url, 'confirmed');
      const mintKey = new PublicKey(canonicalAddress);
      const info = await conn.getParsedAccountInfo(mintKey);
      const parsed = (info.value?.data as any)?.parsed;
      const isMint = Boolean(info.value && parsed?.type === 'mint');
      const decimals = isMint ? Number(parsed.info?.decimals ?? 9) : null;
      const rawSupply = isMint && parsed.info?.supply ? String(parsed.info.supply) : null;
      const detectedTotalSupply =
        rawSupply && decimals !== null
          ? new Decimal(rawSupply).div(new Decimal(10).pow(decimals)).toFixed()
          : rawSupply;

      return {
        validFormat: true,
        isContract: isMint,
        isStandardCompliant: isMint,
        duplicateAssetId,
        networkId: network.id,
        networkCode: network.code,
        networkName: network.name,
        chainId: null,
        normalizedIdentifier,
        contractAddress: canonicalAddress,
        tokenStandard: 'SPL',
        detectedName: null,
        detectedSymbol: null,
        detectedDecimals: decimals,
        detectedTotalSupply,
        bytecodeHash: null,
        contractVerifiedSource: isMint ? 'solana-mint-account' : null,
        explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
        checks: { formatValid: true, mintInitialized: isMint, decimalsReadable: decimals !== null },
        error: isMint ? null : 'Address is not an initialized SPL token mint on this cluster.',
      };
    });
  } else {
    const res = await getChainAdapter(ChainEcosystem.COSMOS).verifyToken(rpcUrl, canonicalAddress);
    result = {
      validFormat: true,
      isContract: res.contractExists,
      isStandardCompliant: res.valid,
      duplicateAssetId,
      networkId: network.id,
      networkCode: network.code,
      networkName: network.name,
      chainId: null,
      normalizedIdentifier,
      contractAddress: canonicalAddress,
      tokenStandard,
      detectedName: sanitizeTokenMetadataText(res.name, 64),
      detectedSymbol: sanitizeTokenMetadataText(res.symbol, 20)?.toUpperCase() ?? null,
      detectedDecimals: res.decimals ?? null,
      detectedTotalSupply: null,
      bytecodeHash: null,
      contractVerifiedSource: res.valid ? 'cosmos-bank-supply' : null,
      explorerContractUrl: buildContractExplorerUrl(network.explorerTxUrlTemplate, canonicalAddress, network.networkType),
      checks: { formatValid: true, supplyVerified: res.valid },
      error: res.valid ? null : (res.error ?? 'Cosmos denom verification failed.'),
    };
  }

  await prisma.tokenVerificationLog.create({
    data: {
      assetId: params.assetId ?? null,
      networkId: network.id,
      identifier: normalizedIdentifier,
      stepStatus: result.isStandardCompliant ? 'VERIFIED' : 'FAILED',
      checksJson: result.checks as object,
      detectedJson: {
        detectedName: result.detectedName,
        detectedSymbol: result.detectedSymbol,
        detectedDecimals: result.detectedDecimals,
        detectedTotalSupply: result.detectedTotalSupply,
        bytecodeHash: result.bytecodeHash,
        contractVerifiedSource: result.contractVerifiedSource,
      },
      errorReason: result.error,
      checkedByAdminId: params.adminId ?? null,
    },
  });

  return result;
}
