import { bech32 } from '@scure/base';
import { ChainEcosystem } from '@prisma/client';
import { Connection, PublicKey } from '@solana/web3.js';
import { Decimal } from '@staking/shared';
import {
  createPublicClient,
  erc20Abi,
  formatEther,
  formatUnits,
  getAddress,
  http,
  isAddress,
  parseAbiItem,
  type Address,
  type Hex,
} from 'viem';

export interface RpcProbeResult {
  ok: boolean;
  chainId: number | null;
  chainIdentifier?: string | null;
  blockNumber: string | null;
  latencyMs: number;
  version?: string;
  error?: string;
}

export interface TokenVerificationResult {
  valid: boolean;
  contractExists: boolean;
  symbol?: string;
  name?: string;
  decimals?: number;
  standard: 'ERC20' | 'SPL' | 'IBC';
  error?: string;
}

export interface PoolContractVerificationResult {
  valid: boolean;
  contractExists: boolean;
  bytecodeSize?: number;
  error?: string;
}

export interface WalletBalanceResult {
  balanceFormatted: string;
  balanceRaw: string;
  decimals: number;
  allowanceFormatted?: string;
  allowanceRaw?: string;
}

export interface VerifiedTxReceipt {
  found: boolean;
  status: 'PENDING' | 'CONFIRMED' | 'FAILED';
  confirmations: number;
  blockNumber: bigint | null;
  gasUsed: string | null;
  feePaidNative: string | null;
  fromAddress: string | null;
  toAddress: string | null;
  errorReason: string | null;
  events: Array<{
    logIndex: number;
    eventName: string;
    contractAddress: string;
    decodedJson: Record<string, unknown>;
  }>;
}

function createEvmClient(rpcUrl: string) {
  return createPublicClient({
    transport: http(rpcUrl, { timeout: 8_000, retryCount: 1 }),
  });
}

export const EvmChainAdapter = {
  async testRpcConnectivity(rpcUrl: string, expectedChainId?: number | null): Promise<RpcProbeResult> {
    const start = Date.now();
    try {
      const client = createEvmClient(rpcUrl);
      const [chainId, blockNumber] = await Promise.all([
        client.getChainId(),
        client.getBlockNumber(),
      ]);
      const latencyMs = Date.now() - start;

      if (expectedChainId && chainId !== expectedChainId) {
        return {
          ok: false,
          chainId,
          blockNumber: blockNumber.toString(),
          latencyMs,
          error: `Chain ID mismatch: RPC returned ${chainId}, expected ${expectedChainId}`,
        };
      }

      return {
        ok: true,
        chainId,
        blockNumber: blockNumber.toString(),
        latencyMs,
      };
    } catch (err) {
      return {
        ok: false,
        chainId: null,
        blockNumber: null,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async verifyErc20Token(rpcUrl: string, contractAddress: string): Promise<TokenVerificationResult> {
    if (!isAddress(contractAddress)) {
      return {
        valid: false,
        contractExists: false,
        standard: 'ERC20',
        error: 'Invalid EVM contract address format.',
      };
    }
    const addr = getAddress(contractAddress) as Address;
    try {
      const client = createEvmClient(rpcUrl);
      const code = await client.getBytecode({ address: addr });
      if (!code || code === '0x') {
        return {
          valid: false,
          contractExists: false,
          standard: 'ERC20',
          error: 'No smart contract bytecode found at address on selected network.',
        };
      }

      const [symbol, name, decimals] = await Promise.all([
        client.readContract({ address: addr, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({ address: addr, abi: erc20Abi, functionName: 'name' }),
        client.readContract({ address: addr, abi: erc20Abi, functionName: 'decimals' }),
      ]);

      return {
        valid: true,
        contractExists: true,
        symbol: String(symbol),
        name: String(name),
        decimals: Number(decimals),
        standard: 'ERC20',
      };
    } catch (err) {
      return {
        valid: false,
        contractExists: false,
        standard: 'ERC20',
        error: err instanceof Error ? err.message : 'Failed ERC-20 metadata verification calls',
      };
    }
  },

  async verifyPoolContract(rpcUrl: string, contractAddress: string): Promise<PoolContractVerificationResult> {
    if (!isAddress(contractAddress)) {
      return { valid: false, contractExists: false, error: 'Invalid EVM staking contract address.' };
    }
    try {
      const client = createEvmClient(rpcUrl);
      const code = await client.getBytecode({ address: getAddress(contractAddress) });
      if (!code || code === '0x') {
        return {
          valid: false,
          contractExists: false,
          error: 'No deployed contract bytecode exists at this address.',
        };
      }
      return {
        valid: true,
        contractExists: true,
        bytecodeSize: (code.length - 2) / 2,
      };
    } catch (err) {
      return {
        valid: false,
        contractExists: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async getWalletBalance(params: {
    rpcUrl: string;
    walletAddress: string;
    contractAddress?: string | null;
    decimals: number;
    spenderAddress?: string | null;
  }): Promise<WalletBalanceResult> {
    const client = createEvmClient(params.rpcUrl);
    const owner = getAddress(params.walletAddress) as Address;

    if (!params.contractAddress) {
      const bal = await client.getBalance({ address: owner });
      return {
        balanceRaw: bal.toString(),
        balanceFormatted: formatUnits(bal, params.decimals),
        decimals: params.decimals,
      };
    }

    const tokenAddr = getAddress(params.contractAddress) as Address;
    const bal = await client.readContract({
      address: tokenAddr,
      abi: erc20Abi,
      functionName: 'balanceOf',
      args: [owner],
    });

    let allowanceRaw: string | undefined;
    let allowanceFormatted: string | undefined;
    if (params.spenderAddress && isAddress(params.spenderAddress)) {
      const allow = await client.readContract({
        address: tokenAddr,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner, getAddress(params.spenderAddress) as Address],
      });
      allowanceRaw = allow.toString();
      allowanceFormatted = formatUnits(allow, params.decimals);
    }

    return {
      balanceRaw: bal.toString(),
      balanceFormatted: formatUnits(bal, params.decimals),
      decimals: params.decimals,
      allowanceRaw,
      allowanceFormatted,
    };
  },

  async verifyTransactionReceipt(
    rpcUrl: string,
    txHash: string,
    confirmationsRequired: number,
  ): Promise<VerifiedTxReceipt> {
    try {
      const client = createEvmClient(rpcUrl);
      const [receipt, latestBlock] = await Promise.all([
        client.getTransactionReceipt({ hash: txHash as Hex }).catch(() => null),
        client.getBlockNumber(),
      ]);

      if (!receipt) {
        // Check if tx still exists in mempool before declaring unknown/expired
        const pendingTx = await client.getTransaction({ hash: txHash as Hex }).catch(() => null);
        return {
          found: Boolean(pendingTx),
          status: 'PENDING',
          confirmations: 0,
          blockNumber: null,
          gasUsed: null,
          feePaidNative: null,
          fromAddress: pendingTx?.from ?? null,
          toAddress: pendingTx?.to ?? null,
          errorReason: null,
          events: [],
        };
      }

      const confs = Number(latestBlock >= receipt.blockNumber ? latestBlock - receipt.blockNumber + 1n : 0n);
      const gasUsed = receipt.gasUsed.toString();
      const effectivePrice = receipt.effectiveGasPrice ?? 0n;
      const feePaidNative = formatEther(receipt.gasUsed * effectivePrice);

      const events = receipt.logs.slice(0, 20).map((log) => ({
        logIndex: Number(log.logIndex ?? 0),
        eventName: log.topics[0] ?? 'LogEvent',
        contractAddress: log.address,
        decodedJson: {
          topics: log.topics,
          data: log.data,
        },
      }));

      if (receipt.status === 'reverted') {
        return {
          found: true,
          status: 'FAILED',
          confirmations: confs,
          blockNumber: receipt.blockNumber,
          gasUsed,
          feePaidNative,
          fromAddress: receipt.from,
          toAddress: receipt.to,
          errorReason: 'EVM transaction reverted on-chain',
          events,
        };
      }

      return {
        found: true,
        status: confs >= confirmationsRequired ? 'CONFIRMED' : 'PENDING',
        confirmations: confs,
        blockNumber: receipt.blockNumber,
        gasUsed,
        feePaidNative,
        fromAddress: receipt.from,
        toAddress: receipt.to,
        errorReason: null,
        events,
      };
    } catch (err) {
      return {
        found: false,
        status: 'PENDING',
        confirmations: 0,
        blockNumber: null,
        gasUsed: null,
        feePaidNative: null,
        fromAddress: null,
        toAddress: null,
        errorReason: err instanceof Error ? err.message : String(err),
        events: [],
      };
    }
  },
};

function withSolanaTimeout<T>(promise: Promise<T>, label: string, timeoutMs = 8_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Solana RPC timeout (${label})`)), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const SolanaChainAdapter = {
  async testRpcConnectivity(rpcUrl: string): Promise<RpcProbeResult> {
    const start = Date.now();
    try {
      const conn = new Connection(rpcUrl, 'confirmed');
      const [version, slot] = await withSolanaTimeout(
        Promise.all([conn.getVersion(), conn.getSlot()]),
        'testRpcConnectivity'
      );
      return {
        ok: true,
        chainId: null,
        blockNumber: String(slot),
        latencyMs: Date.now() - start,
        version: version['solana-core'],
      };
    } catch (err) {
      return {
        ok: false,
        chainId: null,
        blockNumber: null,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },

  async verifySplToken(rpcUrl: string, mintAddress: string): Promise<TokenVerificationResult> {
    try {
      const mintKey = new PublicKey(mintAddress);
      const conn = new Connection(rpcUrl, 'confirmed');
      const info = await withSolanaTimeout(conn.getParsedAccountInfo(mintKey), 'verifySplToken');
      const parsed = (info.value?.data as any)?.parsed;
      if (!info.value || parsed?.type !== 'mint') {
        return {
          valid: false,
          contractExists: false,
          standard: 'SPL',
          error: 'Address is not an initialized SPL token mint on this Solana cluster.',
        };
      }
      return {
        valid: true,
        contractExists: true,
        decimals: Number(parsed.info?.decimals ?? 9),
        standard: 'SPL',
      };
    } catch (err) {
      return {
        valid: false,
        contractExists: false,
        standard: 'SPL',
        error: err instanceof Error ? err.message : 'Invalid Solana mint address',
      };
    }
  },

  async getWalletBalance(params: {
    rpcUrl: string;
    walletAddress: string;
    mintAddress?: string | null;
    decimals: number;
  }): Promise<WalletBalanceResult> {
    const conn = new Connection(params.rpcUrl, 'confirmed');
    const owner = new PublicKey(params.walletAddress);

    if (!params.mintAddress) {
      const lamports = await withSolanaTimeout(conn.getBalance(owner), 'getBalance');
      return {
        balanceRaw: String(lamports),
        balanceFormatted: new Decimal(String(lamports)).div('1000000000').toFixed(),
        decimals: 9,
      };
    }

    const accounts = await withSolanaTimeout(
      conn.getParsedTokenAccountsByOwner(owner, {
        mint: new PublicKey(params.mintAddress),
      }),
      'getParsedTokenAccountsByOwner'
    );
    const first = accounts.value[0]?.account.data.parsed?.info?.tokenAmount;
    return {
      balanceRaw: String(first?.amount ?? '0'),
      balanceFormatted: String(first?.uiAmountString ?? '0'),
      decimals: Number(first?.decimals ?? params.decimals),
    };
  },

  async verifyTransactionReceipt(rpcUrl: string, signature: string): Promise<VerifiedTxReceipt> {
    try {
      const conn = new Connection(rpcUrl, 'confirmed');
      const statuses = await withSolanaTimeout(
        conn.getSignatureStatuses([signature], { searchTransactionHistory: true }),
        'getSignatureStatuses'
      );
      const st = statuses.value[0];
      if (!st) {
        return {
          found: false,
          status: 'PENDING',
          confirmations: 0,
          blockNumber: null,
          gasUsed: null,
          feePaidNative: null,
          fromAddress: null,
          toAddress: null,
          errorReason: null,
          events: [],
        };
      }

      if (st.err) {
        return {
          found: true,
          status: 'FAILED',
          confirmations: Number(st.confirmations ?? 0),
          blockNumber: BigInt(st.slot),
          gasUsed: null,
          feePaidNative: null,
          fromAddress: null,
          toAddress: null,
          errorReason: JSON.stringify(st.err),
          events: [],
        };
      }

      const confirmed = st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized';
      const txDetail = confirmed
        ? await withSolanaTimeout(
            conn.getTransaction(signature, { maxSupportedTransactionVersion: 0 }),
            'getTransaction'
          ).catch(() => null)
        : null;
      const feeLamports = txDetail?.meta?.fee;

      return {
        found: true,
        status: confirmed ? 'CONFIRMED' : 'PENDING',
        confirmations: st.confirmationStatus === 'finalized' ? 32 : Number(st.confirmations ?? 1),
        blockNumber: BigInt(st.slot),
        gasUsed: null,
        feePaidNative:
          feeLamports !== undefined
            ? new Decimal(String(feeLamports)).div('1000000000').toFixed()
            : null,
        fromAddress: null,
        toAddress: null,
        errorReason: null,
        events: [],
      };
    } catch (err) {
      return {
        found: false,
        status: 'PENDING',
        confirmations: 0,
        blockNumber: null,
        gasUsed: null,
        feePaidNative: null,
        fromAddress: null,
        toAddress: null,
        errorReason: err instanceof Error ? err.message : String(err),
        events: [],
      };
    }
  },
};

export const STANDARD_EVM_STAKING_ABI = [
  parseAbiItem('function stake(uint256 amount) external'),
  parseAbiItem('function unstake(uint256 amount) external'),
  parseAbiItem('function claimRewards() external'),
  parseAbiItem('function balanceOf(address account) external view returns (uint256)'),
  parseAbiItem('function earned(address account) external view returns (uint256)'),
] as const;

async function fetchCosmosJson<T>(url: string, timeoutMs = 8_000): Promise<T> {
  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Cosmos LCD HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export const CosmosChainAdapter = {
  async testRpcConnectivity(
    rpcUrl: string,
    expectedChainIdentifier?: string | null
  ): Promise<RpcProbeResult> {
    const start = Date.now();
    const base = rpcUrl.replace(/\/+$/, '');
    try {
      // Prefer Cosmos REST/LCD endpoint; fall back to Tendermint RPC /status if admin configured RPC
      let chainIdentifier: string | null = null;
      let blockNumber: string | null = null;

      try {
        const lcd = await fetchCosmosJson<{
          block?: { header?: { chain_id?: string; height?: string } };
        }>(`${base}/cosmos/base/tendermint/v1beta1/blocks/latest`);
        chainIdentifier = lcd.block?.header?.chain_id ?? null;
        blockNumber = lcd.block?.header?.height ?? null;
      } catch {
        const tm = await fetchCosmosJson<{
          result?: {
            node_info?: { network?: string };
            sync_info?: { latest_block_height?: string };
          };
        }>(`${base}/status`);
        chainIdentifier = tm.result?.node_info?.network ?? null;
        blockNumber = tm.result?.sync_info?.latest_block_height ?? null;
      }

      const latencyMs = Date.now() - start;
      if (!chainIdentifier || !blockNumber) {
        return {
          ok: false,
          chainId: null,
          chainIdentifier,
          blockNumber,
          latencyMs,
          error: 'Endpoint did not return Cosmos chain_id and latest block height.',
        };
      }

      if (expectedChainIdentifier && chainIdentifier !== expectedChainIdentifier) {
        return {
          ok: false,
          chainId: null,
          chainIdentifier,
          blockNumber,
          latencyMs,
          error: `Chain ID mismatch: endpoint returned "${chainIdentifier}", expected "${expectedChainIdentifier}"`,
        };
      }

      return {
        ok: true,
        chainId: null,
        chainIdentifier,
        blockNumber,
        latencyMs,
        version: chainIdentifier,
      };
    } catch (err) {
      return {
        ok: false,
        chainId: null,
        blockNumber: null,
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : 'Cosmos LCD/RPC connection failed',
      };
    }
  },

  async verifyIbcToken(rpcUrl: string, denom: string): Promise<TokenVerificationResult> {
    const base = rpcUrl.replace(/\/+$/, '');
    const cleanDenom = denom.trim();
    if (!cleanDenom) {
      return {
        valid: false,
        contractExists: false,
        standard: 'IBC',
        error: 'Cosmos token denom cannot be empty.',
      };
    }
    try {
      const supply = await fetchCosmosJson<{ amount?: { denom?: string; amount?: string } }>(
        `${base}/cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(cleanDenom)}`
      );
      if (!supply?.amount) {
        return {
          valid: false,
          contractExists: false,
          standard: 'IBC',
          error: `Denom "${cleanDenom}" not found on Cosmos bank supply.`,
        };
      }
      const meta = await fetchCosmosJson<{
        metadata?: { symbol?: string; name?: string; denom_units?: Array<{ exponent?: number }> };
      }>(`${base}/cosmos/bank/v1beta1/denoms_metadata/${encodeURIComponent(cleanDenom)}`).catch(
        () => null
      );
      const maxExp = meta?.metadata?.denom_units?.reduce(
        (acc, u) => Math.max(acc, Number(u.exponent ?? 0)),
        0
      );
      return {
        valid: true,
        contractExists: true,
        symbol: meta?.metadata?.symbol || cleanDenom.toUpperCase().slice(0, 12),
        name: meta?.metadata?.name || cleanDenom,
        decimals: maxExp && maxExp > 0 ? maxExp : 6,
        standard: 'IBC',
      };
    } catch (err) {
      return {
        valid: false,
        contractExists: false,
        standard: 'IBC',
        error: err instanceof Error ? err.message : 'Cosmos denom verification failed',
      };
    }
  },

  async getWalletBalance(params: {
    rpcUrl: string;
    walletAddress: string;
    denom?: string | null;
    decimals: number;
  }): Promise<WalletBalanceResult> {
    const decoded = bech32.decode(params.walletAddress.trim().toLowerCase() as `${string}1${string}`);
    const address = bech32.encode(decoded.prefix, decoded.words);
    const targetDenom = params.denom?.trim() || 'uatom';
    const base = params.rpcUrl.replace(/\/+$/, '');

    const res = await fetchCosmosJson<{
      balance?: { denom?: string; amount?: string };
    }>(`${base}/cosmos/bank/v1beta1/balances/${encodeURIComponent(address)}/by_denom?denom=${encodeURIComponent(targetDenom)}`);

    const raw = res.balance?.amount ?? '0';
    const scale = new Decimal(10).pow(params.decimals);
    return {
      balanceRaw: raw,
      balanceFormatted: new Decimal(raw).div(scale).toFixed(),
      decimals: params.decimals,
    };
  },

  async verifyTransactionReceipt(rpcUrl: string, txHash: string): Promise<VerifiedTxReceipt> {
    const base = rpcUrl.replace(/\/+$/, '');
    const cleanHash = txHash.trim().replace(/^0x/i, '').toUpperCase();
    try {
      const res = await fetchCosmosJson<{
        tx_response?: {
          code?: number;
          height?: string;
          gas_used?: string;
          raw_log?: string;
        };
        tx?: {
          auth_info?: { fee?: { amount?: Array<{ denom?: string; amount?: string }> } };
          body?: {
            messages?: Array<{
              '@type'?: string;
              delegator_address?: string;
              validator_address?: string;
              from_address?: string;
              to_address?: string;
            }>;
          };
        };
      }>(`${base}/cosmos/tx/v1beta1/txs/${encodeURIComponent(cleanHash)}`);

      const txr = res.tx_response;
      if (!txr) {
        return {
          found: false,
          status: 'PENDING',
          confirmations: 0,
          blockNumber: null,
          gasUsed: null,
          feePaidNative: null,
          fromAddress: null,
          toAddress: null,
          errorReason: null,
          events: [],
        };
      }

      const code = Number(txr.code ?? 0);
      const msgs = res.tx?.body?.messages ?? [];
      const firstMsg = msgs[0];
      const feeCoin = res.tx?.auth_info?.fee?.amount?.[0];
      const feePaidNative =
        feeCoin?.amount && feeCoin.denom?.startsWith('u')
          ? new Decimal(feeCoin.amount).div('1000000').toFixed()
          : feeCoin?.amount ?? null;

      return {
        found: true,
        status: code === 0 ? 'CONFIRMED' : 'FAILED',
        confirmations: code === 0 ? 1 : 0,
        blockNumber: txr.height ? BigInt(txr.height) : null,
        gasUsed: txr.gas_used ? String(txr.gas_used) : null,
        feePaidNative,
        fromAddress: firstMsg?.delegator_address ?? firstMsg?.from_address ?? null,
        toAddress: firstMsg?.validator_address ?? firstMsg?.to_address ?? null,
        errorReason: code === 0 ? null : (txr.raw_log || `Cosmos tx failed with code ${code}`),
        events: msgs.slice(0, 10).map((m, idx) => ({
          logIndex: idx,
          eventName: m['@type']?.split('.').pop() || 'CosmosMessage',
          contractAddress: m.validator_address || m.to_address || 'cosmos-staking',
          decodedJson: m as Record<string, unknown>,
        })),
      };
    } catch (err) {
      return {
        found: false,
        status: 'PENDING',
        confirmations: 0,
        blockNumber: null,
        gasUsed: null,
        feePaidNative: null,
        fromAddress: null,
        toAddress: null,
        errorReason: err instanceof Error ? err.message : String(err),
        events: [],
      };
    }
  },
};

export interface UnifiedChainAdapter {
  ecosystem: ChainEcosystem;
  testRpcConnectivity(
    rpcUrl: string,
    opts?: { expectedChainId?: number | null; expectedChainIdentifier?: string | null }
  ): Promise<RpcProbeResult>;
  verifyToken(rpcUrl: string, contractAddress: string): Promise<TokenVerificationResult>;
  getWalletBalance(params: {
    rpcUrl: string;
    walletAddress: string;
    contractAddress?: string | null;
    decimals: number;
    spenderAddress?: string;
    denom?: string | null;
  }): Promise<WalletBalanceResult>;
  verifyTransactionReceipt(
    rpcUrl: string,
    txHash: string,
    confirmationsRequired?: number
  ): Promise<VerifiedTxReceipt>;
  verifyPoolContract(
    rpcUrl: string,
    contractAddress: string
  ): Promise<PoolContractVerificationResult>;
}

const CHAIN_ADAPTER_REGISTRY: Partial<Record<ChainEcosystem, UnifiedChainAdapter>> = {
  [ChainEcosystem.EVM]: {
    ecosystem: ChainEcosystem.EVM,
    testRpcConnectivity: (rpcUrl, opts) =>
      EvmChainAdapter.testRpcConnectivity(rpcUrl, opts?.expectedChainId),
    verifyToken: (rpcUrl, addr) => EvmChainAdapter.verifyErc20Token(rpcUrl, addr),
    getWalletBalance: (params) => EvmChainAdapter.getWalletBalance(params),
    verifyTransactionReceipt: (rpcUrl, hash, confs) =>
      EvmChainAdapter.verifyTransactionReceipt(rpcUrl, hash, confs ?? 2),
    verifyPoolContract: (rpcUrl, addr) => EvmChainAdapter.verifyPoolContract(rpcUrl, addr),
  },
  [ChainEcosystem.SOLANA]: {
    ecosystem: ChainEcosystem.SOLANA,
    testRpcConnectivity: (rpcUrl) => SolanaChainAdapter.testRpcConnectivity(rpcUrl),
    verifyToken: (rpcUrl, mint) => SolanaChainAdapter.verifySplToken(rpcUrl, mint),
    getWalletBalance: (params) =>
      SolanaChainAdapter.getWalletBalance({
        rpcUrl: params.rpcUrl,
        walletAddress: params.walletAddress,
        mintAddress: params.contractAddress,
        decimals: params.decimals,
      }),
    verifyTransactionReceipt: (rpcUrl, sig) =>
      SolanaChainAdapter.verifyTransactionReceipt(rpcUrl, sig),
    verifyPoolContract: async () => ({ valid: true, contractExists: true }),
  },
  [ChainEcosystem.COSMOS]: {
    ecosystem: ChainEcosystem.COSMOS,
    testRpcConnectivity: (rpcUrl, opts) =>
      CosmosChainAdapter.testRpcConnectivity(rpcUrl, opts?.expectedChainIdentifier),
    verifyToken: (rpcUrl, denom) => CosmosChainAdapter.verifyIbcToken(rpcUrl, denom),
    getWalletBalance: (params) =>
      CosmosChainAdapter.getWalletBalance({
        rpcUrl: params.rpcUrl,
        walletAddress: params.walletAddress,
        denom: params.denom ?? params.contractAddress,
        decimals: params.decimals,
      }),
    verifyTransactionReceipt: (rpcUrl, hash) =>
      CosmosChainAdapter.verifyTransactionReceipt(rpcUrl, hash),
    verifyPoolContract: async (_rpcUrl, validatorOrAddr) => ({
      valid: validatorOrAddr.startsWith('cosmosvaloper1') || validatorOrAddr.length >= 20,
      contractExists: true,
    }),
  },
};

export function getChainAdapter(ecosystem: ChainEcosystem): UnifiedChainAdapter {
  const adapter = CHAIN_ADAPTER_REGISTRY[ecosystem];
  if (!adapter) {
    throw new Error(`No chain adapter registered for ecosystem ${ecosystem}`);
  }
  return adapter;
}

