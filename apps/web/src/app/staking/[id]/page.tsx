'use client';

import React, { use, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowLeft, ExternalLink } from 'lucide-react';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { Modal } from '@/components/ui/Modal';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { ApiError, apiFetch, createIdempotencyKey, EXCHANGE_NAME } from '@/lib/api';

interface PositionDetail {
  id: string;
  asset: {
    id: string;
    ticker: string;
    name: string;
    networkName: string;
    explorerTxUrlTemplate: string;
    unbondingHours: number;
    partialUnstakeAllowed: boolean;
    rewardAccrualDuringUnbonding: boolean;
    platformFeeBps: number;
    netApyBps: number;
  };
  validator: {
    name: string;
    uptimePct: string;
    commissionBps: number;
    healthStatus: string;
  };
  stakedAmount: string;
  unbondingAmount: string;
  usdValue: string;
  totalRewardsEarned: string;
  pendingRewards: string;
  status: string;
  statusExplanation: string;
  startedAt: string;
  unbondingRecords: Array<{
    id: string;
    amount: string;
    startedAt: string;
    estimatedReturnAt: string;
    status: string;
    progressPct: number;
  }>;
  rewardAllocations: Array<{
    id: string;
    netAmount: string;
    feeAmount: string;
    usdValueAtPay: string;
    paidAt: string;
    txReference: string;
  }>;
  transactions: Array<{
    id: string;
    txType: string;
    amount: string;
    status: string;
    blockchainTxHash: string | null;
    createdAt: string;
  }>;
}

export default function PositionDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { account, loadingAuth, t, lastSocketTick } = useApp();
  const [position, setPosition] = useState<PositionDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const [unstakeOpen, setUnstakeOpen] = useState(false);
  const [unstakeAmount, setUnstakeAmount] = useState('');
  const [twoFaCode, setTwoFaCode] = useState('');
  const [unstakeKey, setUnstakeKey] = useState(() => createIdempotencyKey('unstk'));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [stakeMoreOpen, setStakeMoreOpen] = useState(false);
  const [moreAmount, setMoreAmount] = useState('');
  const [more2fa, setMore2fa] = useState('');
  const [moreKey, setMoreKey] = useState(() => createIdempotencyKey('stkmore'));

  function loadPosition() {
    if (!account) {
      setLoading(false);
      return;
    }
    setLoading(true);
    apiFetch<PositionDetail>(`/positions/${id}`)
      .then(setPosition)
      .catch(() => setPosition(null))
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    loadPosition();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, account, lastSocketTick]);

  async function submitUnstake() {
    if (!position || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch(`/staking/positions/${position.id}/unstake`, {
        method: 'POST',
        headers: { 'Idempotency-Key': unstakeKey },
        body: JSON.stringify({
          amount: unstakeAmount.trim(),
          twoFaCode: twoFaCode.trim(),
        }),
      });
      setUnstakeOpen(false);
      loadPosition();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Unstake request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  async function submitStakeMore() {
    if (!position || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch('/staking/stake', {
        method: 'POST',
        headers: { 'Idempotency-Key': moreKey },
        body: JSON.stringify({
          assetId: position.asset.id,
          positionId: position.id,
          amount: moreAmount.trim(),
          twoFaCode: more2fa.trim(),
          acceptedRiskDisclosure: true,
        }),
      });
      setStakeMoreOpen(false);
      loadPosition();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Stake More request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  if (loadingAuth || loading) return <CardSkeleton count={4} />;
  if (!account) {
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState
          title="Sign in to view position"
          description={`Sign in with your ${EXCHANGE_NAME} account to manage staking positions.`}
          actionLabel={t.nav.loginWithExchange}
          onAction={() => router.push('/sso-sandbox')}
        />
      </Card>
    );
  }
  if (!position) {
    return (
      <Card>
        <EmptyState title="Position not found." />
      </Card>
    );
  }

  const canModify = position.status === 'ACTIVE';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/staking"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--primary)] hover:underline"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to My Staking</span>
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <CoinIcon ticker={position.asset.ticker} name={position.asset.name} size={36} />
            <h1 className="text-xl font-bold text-[var(--text)] sm:text-2xl">
              {position.asset.name} ({position.asset.ticker}) Position
            </h1>
            <StatusBadge status={position.status} />
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{position.statusExplanation}</p>
        </div>

        {canModify ? (
          <div className="flex w-full gap-2 sm:w-auto">
            <Button
              variant="primary"
              size="sm"
              className="flex-1 sm:flex-none"
              onClick={() => {
                setMoreKey(createIdempotencyKey('stkmore'));
                setMoreAmount('');
                setMore2fa('');
                setError(null);
                setStakeMoreOpen(true);
              }}
            >
              {t.staking.stakeMore}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              className="flex-1 sm:flex-none"
              onClick={() => {
                setUnstakeKey(createIdempotencyKey('unstk'));
                setUnstakeAmount(
                  position.asset.partialUnstakeAllowed ? '' : position.stakedAmount
                );
                setTwoFaCode('');
                setError(null);
                setUnstakeOpen(true);
              }}
            >
              {t.staking.unstake}
            </Button>
          </div>
        ) : null}
      </div>

      {/* Metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Staked Amount"
          value={`${position.stakedAmount} ${position.asset.ticker}`}
          hint={`$${position.usdValue} USD`}
        />
        <StatCard
          label="Unbonding Amount"
          value={`${position.unbondingAmount} ${position.asset.ticker}`}
          valueTone="primary"
          hint="Auto-returns to exchange wallet"
        />
        <StatCard
          label="Rewards Earned"
          value={`${position.totalRewardsEarned} ${position.asset.ticker}`}
          valueTone="success"
          hint={`Est. Net APY: ${bpsToPercent(position.asset.netApyBps)}%`}
        />
        <StatCard
          label="Validator"
          value={<span className="text-base">{position.validator.name}</span>}
          hint={`Uptime: ${position.validator.uptimePct}% • Comm: ${bpsToPercent(position.validator.commissionBps)}%`}
        />
      </div>

      {/* Unbonding Tracker */}
      {position.unbondingRecords.length > 0 ? (
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Unbonding Tracker</h2>
          <div className="space-y-3">
            {position.unbondingRecords.map((u) => (
              <div
                key={u.id}
                className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold tabular-nums">
                    {u.amount} {position.asset.ticker}
                  </span>
                  <span className="text-[var(--text-muted)]">
                    Requested: {new Date(u.startedAt).toLocaleString()} • Est. Return:{' '}
                    {new Date(u.estimatedReturnAt).toLocaleString()}
                  </span>
                  <StatusBadge status={u.status} />
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--chip)]">
                  <div
                    className="h-full rounded-full bg-[var(--primary)] transition-all"
                    style={{ width: `${u.progressPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Transactions & Rewards */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Related Transactions</h2>
          {position.transactions.length === 0 ? (
            <EmptyState title="No transactions recorded." />
          ) : (
            <div className="space-y-2 text-xs">
              {position.transactions.map((tx) => (
                <div
                  key={tx.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold tabular-nums">
                      {tx.txType} • {tx.amount} {position.asset.ticker}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {new Date(tx.createdAt).toLocaleString()}
                    </p>
                    {tx.blockchainTxHash ? (
                      <a
                        href={position.asset.explorerTxUrlTemplate.replace(
                          '{txHash}',
                          tx.blockchainTxHash
                        )}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-[var(--primary)] hover:underline"
                      >
                        <span>
                          {tx.blockchainTxHash.slice(0, 8)}…{tx.blockchainTxHash.slice(-6)}
                        </span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </div>
                  <StatusBadge status={tx.status} />
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-sm font-semibold">Reward Payouts</h2>
          {position.rewardAllocations.length === 0 ? (
            <EmptyState title="No reward payouts yet." />
          ) : (
            <div className="space-y-2 text-xs">
              {position.rewardAllocations.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--success)] tabular-nums">
                      +{r.netAmount} {position.asset.ticker}
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Fee: {r.feeAmount} • {new Date(r.paidAt).toLocaleString()}
                    </p>
                  </div>
                  <span className="shrink-0 font-medium tabular-nums">${r.usdValueAtPay} USD</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Unstake Modal (Bottom sheet on mobile, centered on desktop) */}
      <Modal
        open={unstakeOpen}
        onClose={() => setUnstakeOpen(false)}
        title={`Unstake ${position.asset.ticker}`}
        maxWidthClass="md:max-w-md"
      >
        <div className="space-y-3 text-xs">
          <div className="flex flex-wrap justify-between gap-2">
            <span className="text-[var(--text-muted)]">Currently Staked</span>
            <span className="font-semibold tabular-nums">
              {position.stakedAmount} {position.asset.ticker}
            </span>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              inputMode="decimal"
              disabled={!position.asset.partialUnstakeAllowed}
              value={unstakeAmount}
              onChange={(e) => setUnstakeAmount(e.target.value)}
              placeholder="Amount to unstake"
              className="min-h-[44px] min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-base sm:text-sm tabular-nums focus:border-[var(--primary)] focus:outline-none"
            />
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0"
              onClick={() => setUnstakeAmount(position.stakedAmount)}
            >
              MAX
            </Button>
          </div>

          <div className="space-y-1 rounded-lg border border-[#F0B90B]/30 bg-[#F0B90B]/10 p-3 text-[11px] text-[var(--primary)]">
            <p>Unbonding Duration: {position.asset.unbondingHours} hours</p>
            <p>
              Expected Return:{' '}
              {new Date(
                Date.now() + position.asset.unbondingHours * 3600 * 1000
              ).toLocaleString()}
            </p>
            <p>
              Note: Unbonding assets{' '}
              {position.asset.rewardAccrualDuringUnbonding
                ? 'continue earning subject to protocol rules.'
                : 'stop earning staking rewards during unbonding.'}
            </p>
          </div>

          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={twoFaCode}
            onChange={(e) => setTwoFaCode(e.target.value)}
            placeholder="Exchange 2FA Code (sandbox: 123456)"
            className="min-h-[44px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm tracking-widest tabular-nums focus:border-[var(--primary)] focus:outline-none"
          />

          {error ? (
            <p className="flex items-center gap-1.5 text-[var(--danger)]">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </p>
          ) : null}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="sm" onClick={() => setUnstakeOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={submitting || !unstakeAmount || twoFaCode.length < 6}
              onClick={() => void submitUnstake()}
            >
              {submitting ? 'Submitting...' : 'Confirm Unstake'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Stake More Modal */}
      <Modal
        open={stakeMoreOpen}
        onClose={() => setStakeMoreOpen(false)}
        title={`Stake More ${position.asset.ticker}`}
        maxWidthClass="md:max-w-md"
      >
        <div className="space-y-3 text-xs">
          <input
            type="text"
            inputMode="decimal"
            value={moreAmount}
            onChange={(e) => setMoreAmount(e.target.value)}
            placeholder={`Additional ${position.asset.ticker} amount`}
            className="min-h-[44px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm tabular-nums focus:border-[var(--primary)] focus:outline-none"
          />
          <input
            type="text"
            inputMode="numeric"
            maxLength={6}
            value={more2fa}
            onChange={(e) => setMore2fa(e.target.value)}
            placeholder="Exchange 2FA Code (sandbox: 123456)"
            className="min-h-[44px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm tracking-widest tabular-nums focus:border-[var(--primary)] focus:outline-none"
          />
          {error ? <p className="text-[var(--danger)]">{error}</p> : null}
          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button variant="secondary" size="sm" onClick={() => setStakeMoreOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={submitting || !moreAmount || more2fa.length < 6}
              onClick={() => void submitStakeMore()}
            >
              {submitting ? 'Submitting...' : 'Confirm Stake More'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
