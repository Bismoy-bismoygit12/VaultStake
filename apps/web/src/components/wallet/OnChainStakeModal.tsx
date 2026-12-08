'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import {
  createPublicClient,
  erc20Abi,
  formatUnits,
  http,
  parseUnits,
  type Abi,
  type Address,
} from 'viem';
import {
  useAccount,
  useChainId,
  usePublicClient,
  useSwitchChain,
  useWalletClient,
  useWriteContract,
} from 'wagmi';
import type { BlockchainNetworkView, StakingPoolPublicView } from '@staking/shared';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useKeplrWallet, useSolanaWallet } from '@/components/wallet/Web3Providers';
import { apiFetch } from '@/lib/api';

const FALLBACK_POOL_ABI = [
  {
    type: 'function',
    name: 'stake',
    stateMutability: 'payable',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'unstake',
    stateMutability: 'nonpayable',
    inputs: [{ name: 'amount', type: 'uint256' }],
    outputs: [],
  },
  {
    type: 'function',
    name: 'claimRewards',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [],
  },
] as const;

interface LivePoolStats {
  liveSupported: boolean;
  totalStakedRaw: string | null;
  isPaused: boolean | null;
  lockDurationSec: number | null;
  userStakedRaw: string | null;
  userPendingRewardsRaw: string | null;
  userUnlockTimestamp: number | null;
}

export function OnChainStakeModal({
  open,
  pool,
  action: initialAction = 'STAKE',
  onClose,
  onSubmitted,
}: {
  open: boolean;
  pool: StakingPoolPublicView | null;
  action?: 'STAKE' | 'UNSTAKE' | 'CLAIM';
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const { account, openConnectWallet } = useApp();
  const { address: evmAddress, isConnected: isEvmConnected } = useAccount();
  const solana = useSolanaWallet();
  const keplr = useKeplrWallet();
  const currentChainId = useChainId();
  const wagmiPublicClient = usePublicClient({ chainId: pool?.chainId ?? undefined });
  const { data: walletClient } = useWalletClient();
  const { switchChainAsync } = useSwitchChain();
  const { writeContractAsync } = useWriteContract();

  const [action, setAction] = useState<'STAKE' | 'UNSTAKE' | 'CLAIM'>(initialAction);
  const [networkMeta, setNetworkMeta] = useState<BlockchainNetworkView | null>(null);
  const [liveStats, setLiveStats] = useState<LivePoolStats | null>(null);
  const [amount, setAmount] = useState('');
  const [balanceFormatted, setBalanceFormatted] = useState<string>('0');
  const [allowanceRaw, setAllowanceRaw] = useState<string>('0');
  const [loadingBal, setLoadingBal] = useState(false);
  const [step, setStep] = useState<'form' | 'review' | 'approving' | 'simulating' | 'signing' | 'submitted'>('form');
  const [txHash, setTxHash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAction(initialAction);
  }, [initialAction, pool?.id, open]);

  const activeWalletAddress =
    pool?.networkType === 'COSMOS'
      ? (keplr.connectedAddress ??
          account?.wallets?.find((w) => w.chainType === 'COSMOS')?.checksumAddress ??
          null)
      : pool?.networkType === 'SOLANA'
        ? (solana.connectedAddress ??
            account?.wallets?.find((w) => w.chainType === 'SOLANA')?.checksumAddress ??
            null)
        : (evmAddress ?? null);

  const isConnected =
    pool?.networkType === 'COSMOS'
      ? Boolean(activeWalletAddress)
      : pool?.networkType === 'SOLANA'
        ? Boolean(activeWalletAddress)
        : isEvmConnected;

  useEffect(() => {
    if (!open || !pool) return;
    apiFetch<BlockchainNetworkView[]>('/web3/networks')
      .then((nets) => {
        setNetworkMeta(nets.find((n) => n.id === pool.networkId) ?? null);
      })
      .catch(() => setNetworkMeta(null));
  }, [open, pool]);

  useEffect(() => {
    if (!open || !pool) return;
    setAmount('');
    setStep('form');
    setTxHash(null);
    setError(null);

    const statsUrl = activeWalletAddress
      ? `/web3/pools/${pool.id}/stats?walletAddress=${encodeURIComponent(activeWalletAddress)}`
      : `/web3/pools/${pool.id}/stats`;

    apiFetch<LivePoolStats>(statsUrl)
      .then(setLiveStats)
      .catch(() => setLiveStats(null));

    if (!account || !activeWalletAddress) return;
    setLoadingBal(true);

    const qs = new URLSearchParams({
      networkId: pool.networkId,
      assetId: pool.assetId,
      walletAddress: activeWalletAddress,
      spender: pool.contractAddress,
    });
    apiFetch<{ balanceFormatted: string; allowanceRaw?: string }>(`/web3/balance?${qs.toString()}`)
      .then((res) => {
        setBalanceFormatted(res.balanceFormatted);
        setAllowanceRaw(res.allowanceRaw ?? '0');
      })
      .catch(() => setBalanceFormatted('0'))
      .finally(() => setLoadingBal(false));
  }, [open, pool, account, activeWalletAddress]);

  const userStakedFormatted = useMemo(() => {
    if (!pool || !liveStats?.userStakedRaw) return null;
    try {
      return formatUnits(BigInt(liveStats.userStakedRaw), pool.tokenDecimals);
    } catch {
      return null;
    }
  }, [pool, liveStats]);

  const userRewardsFormatted = useMemo(() => {
    if (!pool || !liveStats?.userPendingRewardsRaw) return null;
    try {
      return formatUnits(
        BigInt(liveStats.userPendingRewardsRaw),
        pool.rewardTokenDecimals ?? pool.tokenDecimals
      );
    } catch {
      return null;
    }
  }, [pool, liveStats]);

  const matchedTier = useMemo(() => {
    if (!pool || pool.tiers.length === 0) return null;
    const numeric = Number(amount);
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
    return (
      pool.tiers.find((tier) => {
        const minOk = numeric >= Number(tier.minAmount);
        const maxOk =
          tier.maxAmount === null || tier.maxAmount === ''
            ? true
            : numeric <= Number(tier.maxAmount);
        return minOk && maxOk;
      }) ?? null
    );
  }, [pool, amount]);

  if (!pool) return null;

  const activeFnName =
    action === 'STAKE'
      ? pool.stakeMethod
      : action === 'UNSTAKE'
        ? pool.unstakeMethod
        : (pool.claimMethod ?? 'claimRewards');

  async function ensureCustomOrConfiguredChain() {
    if (!pool || !pool.chainId || currentChainId === pool.chainId) return;
    try {
      await switchChainAsync({ chainId: pool.chainId });
    } catch (switchErr) {
      // Attempt EIP-3085 wallet_addEthereumChain when a custom admin EVM network is not yet configured in the user's wallet
      const eip1193 =
        walletClient ??
        (typeof window !== 'undefined'
          ? (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum
          : undefined);
      const rpcFallback = networkMeta?.rpcUrlPublicFallback;
      if (!eip1193 || !rpcFallback) {
        throw switchErr;
      }
      let explorerOrigin: string[] | undefined;
      try {
        explorerOrigin = pool.explorerTxUrlTemplate
          ? [new URL(pool.explorerTxUrlTemplate.replace('{txHash}', '')).origin]
          : undefined;
      } catch {
        explorerOrigin = undefined;
      }
      await eip1193.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: `0x${pool.chainId.toString(16)}`,
            chainName: pool.networkName,
            nativeCurrency: {
              name: networkMeta?.nativeCurrencyName ?? pool.nativeCurrencySymbol ?? pool.tokenSymbol,
              symbol: networkMeta?.nativeCurrencySymbol ?? pool.nativeCurrencySymbol ?? pool.tokenSymbol,
              decimals: networkMeta?.nativeDecimals ?? pool.nativeDecimals ?? 18,
            },
            rpcUrls: [rpcFallback],
            ...(explorerOrigin ? { blockExplorerUrls: explorerOrigin } : {}),
          },
        ],
      });
      await switchChainAsync({ chainId: pool.chainId });
    }
  }

  function handleReviewSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pool) return;
    setError(null);
    if (!account || !isConnected || !activeWalletAddress) {
      openConnectWallet();
      return;
    }
    if (action !== 'CLAIM') {
      const numeric = Number(amount);
      if (!Number.isFinite(numeric) || numeric <= 0) {
        setError('Please enter a valid positive token amount.');
        return;
      }
      if (action === 'STAKE' && numeric < Number(pool.minAmount)) {
        setError(`Minimum stake for this pool is ${pool.minAmount} ${pool.tokenSymbol}.`);
        return;
      }
      if (action === 'STAKE' && pool.maxAmount && numeric > Number(pool.maxAmount)) {
        setError(`Maximum stake for this pool is ${pool.maxAmount} ${pool.tokenSymbol}.`);
        return;
      }
    }
    setStep('review');
  }

  async function handleExecuteConfirmed() {
    if (!pool) return;
    setError(null);

    if (!account || !isConnected || !activeWalletAddress) {
      openConnectWallet();
      return;
    }

    if (pool.networkType !== 'EVM') {
      setError(
        pool.networkType === 'COSMOS'
          ? 'Keplr ADR-036 authentication and live Cosmos balance tracking are active; direct on-chain MsgDelegate broadcasting requires a Cosmos governance-verified validator pool endpoint.'
          : 'Non-custodial contract execution is currently enabled for EVM smart contracts. Solana instruction adapter requires verified Anchor IDL.'
      );
      setStep('form');
      return;
    }

    try {
      await ensureCustomOrConfiguredChain();

      const rawAmount = action === 'CLAIM' ? 0n : parseUnits(amount.trim(), pool.tokenDecimals);

      // 1. Request ERC-20 Token Approval if staking a contract token & allowance insufficient
      if (
        action === 'STAKE' &&
        pool.tokenType === 'CONTRACT' &&
        pool.tokenContractAddress &&
        BigInt(allowanceRaw || '0') < rawAmount
      ) {
        setStep('approving');
        const approveHash = await writeContractAsync({
          address: pool.tokenContractAddress as Address,
          abi: erc20Abi,
          functionName: 'approve',
          args: [pool.contractAddress as Address, rawAmount],
        });

        await apiFetch('/web3/transactions/submit', {
          method: 'POST',
          body: JSON.stringify({
            networkId: pool.networkId,
            assetId: pool.assetId,
            poolId: pool.id,
            walletAddress: evmAddress,
            txHash: approveHash,
            actionType: 'APPROVE',
            amount: amount.trim(),
          }),
        });
      }

      const abi = (
        Array.isArray(pool.abiJson) && pool.abiJson.length > 0
          ? pool.abiJson
          : FALLBACK_POOL_ABI
      ) as Abi;

      // 2. Pre-flight smart-contract call simulation before opening wallet prompt
      setStep('simulating');
      const simClient =
        wagmiPublicClient ??
        (networkMeta?.rpcUrlPublicFallback
          ? createPublicClient({ transport: http(networkMeta.rpcUrlPublicFallback) })
          : null);

      if (simClient && evmAddress) {
        await simClient.simulateContract({
          account: evmAddress as Address,
          address: pool.contractAddress as Address,
          abi,
          functionName: activeFnName,
          args: action === 'CLAIM' ? [] : [rawAmount],
          ...(action === 'STAKE' && pool.tokenType === 'NATIVE' ? { value: rawAmount } : {}),
        });
      }

      // 3. Request Staking/Unstaking/Claim Transaction Signature
      setStep('signing');
      const hash = await writeContractAsync({
        address: pool.contractAddress as Address,
        abi,
        functionName: activeFnName,
        args: action === 'CLAIM' ? [] : [rawAmount],
        ...(action === 'STAKE' && pool.tokenType === 'NATIVE' ? { value: rawAmount } : {}),
      });

      await apiFetch('/web3/transactions/submit', {
        method: 'POST',
        body: JSON.stringify({
          networkId: pool.networkId,
          assetId: pool.assetId,
          poolId: pool.id,
          walletAddress: evmAddress,
          txHash: hash,
          actionType: action,
          amount: action === 'CLAIM' ? '0' : amount.trim(),
        }),
      });

      setTxHash(hash);
      setStep('submitted');
      onSubmitted?.();
    } catch (err) {
      setStep('form');
      setError(err instanceof Error ? err.message : 'Transaction simulation failed or was cancelled.');
    }
  }

  const maxSelectable =
    action === 'UNSTAKE' && userStakedFormatted !== null
      ? userStakedFormatted
      : balanceFormatted;

  const isLocked =
    liveStats?.userUnlockTimestamp != null &&
    liveStats.userUnlockTimestamp * 1000 > Date.now();

  return (
    <Modal
      open={open}
      onClose={onClose}
      headerSlot={
        <div className="min-w-0">
          <h2 className="break-words text-base font-bold">
            {action === 'STAKE' ? 'Stake On-Chain' : action === 'UNSTAKE' ? 'Unstake On-Chain' : 'Claim Rewards'} —{' '}
            {pool.poolName}
          </h2>
          <p className="break-words text-xs text-[var(--text-muted)]">
            {pool.networkName} ({pool.tokenSymbol}) · {pool.stakingModel} Pool · Adapter: {pool.adapterKey}
          </p>
        </div>
      }
    >
      {step === 'submitted' && txHash ? (
        <div className="space-y-4 py-4 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--success)]" />
          <div>
            <h3 className="text-base font-semibold">Transaction Submitted</h3>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Backend confirmation monitor is verifying blockchain receipts on {pool.networkName}.
            </p>
          </div>
          <code className="block truncate rounded bg-[var(--bg)] p-2 text-xs text-[var(--primary)]">
            {txHash}
          </code>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/transactions" onClick={onClose}>
              <Button variant="primary" size="sm">Track Confirmations</Button>
            </Link>
            <Button variant="secondary" size="sm" onClick={onClose}>Close</Button>
          </div>
        </div>
      ) : step === 'review' ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 text-xs space-y-2">
            <p className="font-semibold text-[var(--text)]">Transaction Summary</p>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Action</span>
              <span className="font-semibold">{action} via {activeFnName}()</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Network</span>
              <span className="font-medium">{pool.networkName}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Contract</span>
              <span className="font-mono">
                {pool.contractAddress.slice(0, 10)}...{pool.contractAddress.slice(-6)}
              </span>
            </div>
            {action !== 'CLAIM' ? (
              <div className="flex justify-between gap-2">
                <span className="text-[var(--text-muted)]">Amount</span>
                <span className="font-bold text-[var(--primary)] tabular-nums">
                  {amount} {pool.tokenSymbol}
                </span>
              </div>
            ) : null}
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Reward Token</span>
              <span>{pool.rewardTokenSymbol ?? pool.tokenSymbol}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Est. APY</span>
              <span className="text-[var(--success)] font-semibold tabular-nums">
                {bpsToPercent(matchedTier?.rewardRateBps ?? pool.estimatedApyBps)}%
                {matchedTier ? ` (${matchedTier.name})` : ''}
              </span>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
            <span>
              MyloraStake runs a pre-flight smart contract simulation before requesting your wallet signature.
            </span>
          </div>

          <div className="flex gap-2">
            <Button variant="secondary" fullWidth onClick={() => setStep('form')}>
              Back
            </Button>
            <Button variant="primary" fullWidth onClick={handleExecuteConfirmed}>
              Simulate & Sign in Wallet
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleReviewSubmit} className="space-y-4">
          {/* Action Switcher */}
          <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-1 text-xs">
            <button
              type="button"
              onClick={() => setAction('STAKE')}
              disabled={!pool.allowNewStaking}
              className={`rounded-md py-1.5 font-medium transition ${
                action === 'STAKE'
                  ? 'bg-[var(--primary)] text-black'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40'
              }`}
            >
              Stake
            </button>
            <button
              type="button"
              onClick={() => setAction('UNSTAKE')}
              disabled={!pool.allowUnstaking}
              className={`rounded-md py-1.5 font-medium transition ${
                action === 'UNSTAKE'
                  ? 'bg-[var(--primary)] text-black'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40'
              }`}
            >
              Unstake
            </button>
            <button
              type="button"
              onClick={() => setAction('CLAIM')}
              disabled={!pool.allowRewardClaim || !pool.claimMethod}
              className={`rounded-md py-1.5 font-medium transition ${
                action === 'CLAIM'
                  ? 'bg-[var(--primary)] text-black'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)] disabled:opacity-40'
              }`}
            >
              Claim
            </button>
          </div>

          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-xs space-y-1.5">
            <div className="flex justify-between gap-3">
              <span className="text-[var(--text-muted)]">Contract Address</span>
              <span className="shrink-0 font-mono text-[var(--text)]">
                {pool.contractAddress.slice(0, 8)}...{pool.contractAddress.slice(-6)}
              </span>
            </div>
            <div className="flex justify-between gap-3">
              <span className="text-[var(--text-muted)]">Wallet Balance</span>
              <span className="min-w-0 text-right break-words font-semibold tabular-nums">
                {loadingBal ? 'Reading RPC...' : `${Number(balanceFormatted).toFixed(4)} ${pool.tokenSymbol}`}
              </span>
            </div>
            {userStakedFormatted !== null ? (
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">Your Staked Position</span>
                <span className="font-semibold tabular-nums">
                  {Number(userStakedFormatted).toFixed(4)} {pool.tokenSymbol}
                </span>
              </div>
            ) : null}
            {userRewardsFormatted !== null ? (
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">Pending Rewards</span>
                <span className="font-semibold text-[var(--success)] tabular-nums">
                  {Number(userRewardsFormatted).toFixed(6)} {pool.rewardTokenSymbol ?? pool.tokenSymbol}
                </span>
              </div>
            ) : null}
            <div className="flex justify-between gap-3">
              <span className="text-[var(--text-muted)]">Lock / Unbonding</span>
              <span className="text-right">
                {pool.lockDurationSec > 0 ? `${Math.round(pool.lockDurationSec / 86400)}d Fixed` : 'Flexible'} ·{' '}
                {pool.unbondingDurationSec > 0 ? `${Math.round(pool.unbondingDurationSec / 3600)}h unbond` : 'Instant'}
              </span>
            </div>
          </div>

          {isLocked && action === 'UNSTAKE' && liveStats?.userUnlockTimestamp ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--primary)]/40 bg-[var(--primary)]/10 p-3 text-xs text-[var(--primary)]">
              <Clock className="h-4 w-4 shrink-0" />
              <span>
                Position locked on-chain until {new Date(liveStats.userUnlockTimestamp * 1000).toLocaleString()}.
              </span>
            </div>
          ) : null}

          {action !== 'CLAIM' ? (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="text-[var(--text-muted)]">Amount ({pool.tokenSymbol})</label>
                <button
                  type="button"
                  onClick={() => setAmount(maxSelectable)}
                  className="text-[var(--primary)] hover:underline"
                >
                  Max: {Number(maxSelectable).toFixed(4)}
                </button>
              </div>
              <input
                required
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={action === 'STAKE' ? `Min ${pool.minAmount}` : 'Enter amount to unstake'}
                className="mt-1 h-11 sm:h-10 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 text-base sm:text-sm tabular-nums"
              />
              {matchedTier ? (
                <p className="mt-1 text-[11px] text-[var(--success)]">
                  Matched Tier: {matchedTier.name} ({bpsToPercent(matchedTier.rewardRateBps)}% APY)
                </p>
              ) : null}
            </div>
          ) : null}

          {pool.networkStatus === 'MAINTENANCE' && action === 'STAKE' ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--primary)]/40 bg-[var(--primary)]/10 p-3 text-xs text-[var(--primary)]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>Network is in maintenance. New staking paused; withdrawals remain open.</span>
            </div>
          ) : null}

          {error ? (
            <div className="break-words rounded-lg border border-[var(--danger)]/40 bg-[var(--danger)]/10 p-3 text-xs text-[var(--danger)]">
              {error}
            </div>
          ) : null}

          <div className="flex items-start gap-2 text-[11px] text-[var(--text-muted)]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--success)]" />
            <span>Transaction signed inside your connected wallet; never processed without explicit approval.</span>
          </div>

          <Button
            type="submit"
            variant="primary"
            fullWidth
            disabled={step === 'approving' || step === 'simulating' || step === 'signing'}
          >
            {step === 'approving' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Approving Token Spending...</span>
              </>
            ) : step === 'simulating' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Simulating Contract Call...</span>
              </>
            ) : step === 'signing' ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Confirm inside Wallet...</span>
              </>
            ) : !account || !isConnected ? (
              <span>Connect Wallet to Continue</span>
            ) : (
              <span>Review {action} Transaction</span>
            )}
          </Button>
        </form>
      )}
    </Modal>
  );
}
