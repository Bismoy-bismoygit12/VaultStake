'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertTriangle, CheckCircle2, ExternalLink, Lock, ShieldCheck } from 'lucide-react';
import { bpsToPercent, calculateEstimatedRewards } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { Modal } from '@/components/ui/Modal';
import { TermsModal } from '@/components/ui/TermsModal';
import { ApiError, apiFetch, createIdempotencyKey, EXCHANGE_NAME } from '@/lib/api';

export interface StakeModalAssetDetail {
  id: string;
  ticker: string;
  name: string;
  logoUrl?: string | null;
  network: {
    code: string;
    name: string;
    isUnderMaintenance: boolean;
    maintenanceMessage: string | null;
  };
  summary: {
    stakingType: string;
    grossApyBps: number;
    netApyBps: number;
    minStake: string;
    maxStake: string;
    referenceUsdPrice: string;
    priceSource?: string | null;
    priceSyncedAt?: string | null;
    priceStatus?: string | null;
    isPaused: boolean;
    pauseReason: string | null;
  };
  earningsAndFees: {
    platformFeeBps: number;
    providerCommissionBps: number;
    rewardPayoutFrequency: string;
    rewardDestination: string;
  };
  conditions: {
    lockupPeriodHours: number;
    unbondingHours: number;
    partialUnstakeAllowed: boolean;
    rewardAccrualDuringUnbonding: boolean;
  };
  availableBalance: string;
  adapterMode?: 'sandbox' | 'production';
}

const DURATION_OPTIONS: Array<{ days: 30 | 60 | 90 | 365; label: string }> = [
  { days: 30, label: '30 Days' },
  { days: 60, label: '60 Days' },
  { days: 90, label: '90 Days' },
  { days: 365, label: '365 Days' },
];

export function StakeModal({
  open,
  assetId,
  initialAsset,
  initialDurationDays = 30,
  onClose,
  onSuccess,
}: {
  open: boolean;
  assetId: string | null;
  initialAsset?: StakeModalAssetDetail | null;
  initialDurationDays?: 30 | 60 | 90 | 365;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const router = useRouter();
  const { account, refreshAccount, t } = useApp();

  const [asset, setAsset] = useState<StakeModalAssetDetail | null>(initialAsset ?? null);
  const [loadingAsset, setLoadingAsset] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [durationDays, setDurationDays] = useState<30 | 60 | 90 | 365>(initialDurationDays);
  const [amount, setAmount] = useState('');
  const [riskAck, setRiskAck] = useState(false);
  const [twoFaCode, setTwoFaCode] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => createIdempotencyKey('stk'));
  const [submitting, setSubmitting] = useState(false);
  const [termsOpen, setTermsOpen] = useState(false);
  const [createdPositionId, setCreatedPositionId] = useState<string | null>(null);
  const [stakeError, setStakeError] = useState<{
    message: string;
    fundsMoved?: boolean;
    operationPending?: boolean;
    depositUrl?: string;
  } | null>(null);

  useEffect(() => {
    setDurationDays(initialDurationDays);
  }, [initialDurationDays, assetId]);

  useEffect(() => {
    if (!open || !assetId) return;
    setAmount('');
    setRiskAck(false);
    setTwoFaCode('');
    setStakeError(null);
    setCreatedPositionId(null);
    setIdempotencyKey(createIdempotencyKey('stk'));

    if (initialAsset && initialAsset.id === assetId) {
      setAsset(initialAsset);
      return;
    }

    setLoadingAsset(true);
    setLoadError(null);
    apiFetch<StakeModalAssetDetail>(`/assets/${assetId}`)
      .then(setAsset)
      .catch((e) => setLoadError(e instanceof Error ? e.message : 'Unable to load asset details.'))
      .finally(() => setLoadingAsset(false));
  }, [open, assetId, initialAsset]);

  const liveEstimate = useMemo(() => {
    if (!asset) return null;
    try {
      return calculateEstimatedRewards({
        principal: amount || '0',
        grossApyBps: asset.summary.grossApyBps,
        providerCommissionBps: asset.earningsAndFees.providerCommissionBps,
        platformFeeBps: asset.earningsAndFees.platformFeeBps,
        durationDays,
        usdPrice: asset.summary.referenceUsdPrice,
      });
    } catch {
      return null;
    }
  }, [asset, amount, durationDays]);

  async function handleConfirmStake(e: React.FormEvent) {
    e.preventDefault();
    if (!asset || submitting) return;

    if (!account) {
      onClose();
      router.push('/sso-sandbox');
      return;
    }

    if (!account.termsAccepted) {
      setTermsOpen(true);
      return;
    }

    setSubmitting(true);
    setStakeError(null);
    try {
      const res = await apiFetch<{ position?: { id: string } }>('/staking/stake', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          assetId: asset.id,
          amount: amount.trim(),
          twoFaCode: twoFaCode.trim(),
          acceptedRiskDisclosure: riskAck,
        }),
      });
      setCreatedPositionId(res.position?.id ?? 'created');
      onSuccess?.();
    } catch (err) {
      if (err instanceof ApiError) {
        setStakeError({
          message: err.message,
          fundsMoved: Boolean(err.details?.fundsMoved),
          operationPending: Boolean(err.details?.operationPending),
          depositUrl:
            typeof err.details?.depositUrl === 'string' ? err.details.depositUrl : undefined,
        });
      } else {
        setStakeError({
          message: 'Unexpected error while submitting stake.',
          fundsMoved: false,
          operationPending: false,
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  const parsedNum = Number(amount);
  const amountValid = Number.isFinite(parsedNum) && parsedNum > 0;
  const minVal = asset ? Number(asset.summary.minStake) : 0;
  const maxVal = asset ? Number(asset.summary.maxStake) : Number.MAX_SAFE_INTEGER;
  const limitWarning =
    asset && amountValid && (parsedNum < minVal || parsedNum > maxVal)
      ? `Amount must be between ${asset.summary.minStake} and ${asset.summary.maxStake} ${asset.ticker}.`
      : null;

  return (
    <>
      <TermsModal
        open={termsOpen}
        onClose={() => setTermsOpen(false)}
        onAccepted={() => {
          setTermsOpen(false);
          void refreshAccount();
        }}
      />

      <Modal
        open={open}
        onClose={onClose}
        headerSlot={
          asset ? (
            <div className="flex min-w-0 items-center gap-3">
              <CoinIcon ticker={asset.ticker} name={asset.name} logoUrl={asset.logoUrl} size={36} />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-base font-bold text-[var(--text)]">
                    Stake {asset.name}
                  </h2>
                  <span className="shrink-0 rounded bg-[var(--chip)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                    {asset.ticker}
                  </span>
                </div>
                <p className="truncate text-xs text-[var(--text-muted)]">
                  Est. Net APY:{' '}
                  <span className="font-semibold text-[var(--success)] tabular-nums">
                    {bpsToPercent(asset.summary.netApyBps)}%
                  </span>{' '}
                  • {asset.network.name}
                </p>
              </div>
            </div>
          ) : (
            <div>
              <h2 className="text-base font-bold text-[var(--text)]">Stake Crypto</h2>
              <p className="text-xs text-[var(--text-muted)]">Loading product details...</p>
            </div>
          )
        }
      >
        {loadingAsset ? (
          <div className="space-y-3 py-4">
            <div className="h-10 animate-pulse rounded-md bg-[var(--chip)]" />
            <div className="h-12 animate-pulse rounded-md bg-[var(--chip)]" />
            <div className="h-24 animate-pulse rounded-md bg-[var(--chip)]" />
          </div>
        ) : loadError || !asset ? (
          <div className="py-6 text-center text-xs text-[var(--danger)]">
            {loadError ?? 'Asset unavailable.'}
          </div>
        ) : createdPositionId ? (
          <div className="space-y-4 py-2">
            <div className="rounded-xl border border-[#0ECB81]/35 bg-[#0ECB81]/10 p-4">
              <div className="flex items-center gap-2 text-[var(--success)]">
                <CheckCircle2 className="h-5 w-5" />
                <span className="text-sm font-bold">Stake Confirmed!</span>
              </div>
              <p className="mt-2 text-xs text-[var(--text)]">
                {amount} {asset.ticker} has been staked with {asset.network.name} validators.
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" size="sm" onClick={onClose}>
                Done
              </Button>
              {createdPositionId !== 'created' ? (
                <Link href={`/staking/${createdPositionId}`} onClick={onClose}>
                  <Button variant="primary" size="sm">
                    {t.staking.viewPosition}
                  </Button>
                </Link>
              ) : (
                <Link href="/staking" onClick={onClose}>
                  <Button variant="primary" size="sm">
                    Go to My Staking
                  </Button>
                </Link>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={(e) => void handleConfirmStake(e)} className="space-y-4 text-xs">
            {/* Auth prompt banner if signed out */}
            {!account ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/10 p-3 text-[var(--text)]">
                <span className="text-xs">
                  Sign in with {EXCHANGE_NAME} to submit your staking order.
                </span>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    onClose();
                    router.push('/sso-sandbox');
                  }}
                >
                  Login
                </Button>
              </div>
            ) : !account.termsAccepted ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F0B90B]/35 bg-[#F0B90B]/10 p-3">
                <span>Accept Staking Terms & Risk Disclosure before first stake.</span>
                <Button size="sm" variant="primary" onClick={() => setTermsOpen(true)}>
                  Review Terms
                </Button>
              </div>
            ) : null}

            {/* Duration Horizon Chips */}
            <div>
              <label className="mb-1.5 block font-medium text-[var(--text-muted)]">
                Duration Horizon (Flexible Unbonding: {Math.round(asset.conditions.unbondingHours / 24)}d)
              </label>
              <div className="flex flex-wrap gap-2">
                {DURATION_OPTIONS.map((opt) => (
                  <Chip
                    key={opt.days}
                    active={durationDays === opt.days}
                    onClick={() => setDurationDays(opt.days)}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </div>
            </div>

            {/* Amount Input + Max */}
            <div>
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label className="font-medium text-[var(--text-muted)]">Stake Amount</label>
                <span className="text-[var(--text-muted)] tabular-nums">
                  {t.staking.availableBalance}:{' '}
                  <strong className="text-[var(--text)]">
                    {asset.availableBalance} {asset.ticker}
                  </strong>
                  {asset.adapterMode === 'sandbox' ? (
                    <span className="ml-1.5 rounded bg-[var(--chip)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--primary)]">
                      Sandbox Demo
                    </span>
                  ) : null}
                </span>
              </div>
              <div className="flex min-h-[46px] items-center gap-2 rounded-md border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-2 focus-within:border-[var(--primary)]">
                <input
                  type="text"
                  inputMode="decimal"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder={`Min ${asset.summary.minStake}`}
                  className="min-w-0 flex-1 bg-transparent py-2 text-base sm:text-sm font-medium text-[var(--text)] tabular-nums placeholder:text-[var(--text-muted)] focus:outline-none"
                />
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {asset.ticker}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAmount(asset.availableBalance)}
                    className="min-h-[34px] rounded px-2 text-xs font-bold text-[var(--primary)] hover:bg-[var(--panel-hover)]"
                  >
                    {t.common.max}
                  </button>
                </div>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                <span className="tabular-nums">
                  Min: {asset.summary.minStake} • Max: {asset.summary.maxStake} {asset.ticker}
                </span>
                {account ? (
                  <a
                    href={`${account.exchangeLinks.depositUrl}?asset=${asset.ticker}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--primary)] hover:underline"
                  >
                    Deposit on {EXCHANGE_NAME}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                ) : null}
              </div>
              {limitWarning ? (
                <p className="mt-1 text-[11px] text-[var(--danger)]">{limitWarning}</p>
              ) : null}
            </div>

            {/* Live Estimated Rewards Summary */}
            <div className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">Est. Net APY</span>
                <span className="shrink-0 font-bold text-[var(--success)] tabular-nums">
                  {bpsToPercent(asset.summary.netApyBps)}%
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">
                  Est. {durationDays}-Day Net Rewards
                </span>
                <span className="min-w-0 text-right break-words font-semibold text-[var(--success)] tabular-nums">
                  {liveEstimate ? `${liveEstimate.netCoin} ${asset.ticker} ($${liveEstimate.netUsd})` : '—'}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">Validator / Platform Fee</span>
                <span className="shrink-0 tabular-nums">
                  {bpsToPercent(asset.earningsAndFees.providerCommissionBps)}% /{' '}
                  {bpsToPercent(asset.earningsAndFees.platformFeeBps)}%
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--text-muted)]">Unbonding Period</span>
                <span className="shrink-0">{asset.conditions.unbondingHours} hours</span>
              </div>
              <div className="flex justify-between gap-3 text-[11px]">
                <span className="text-[var(--text-muted)]">Reference Rate</span>
                <span className="text-right text-[var(--text-muted)] tabular-nums">
                  ${Number(asset.summary.referenceUsdPrice).toLocaleString('en-US', { maximumFractionDigits: 4 })}{' '}
                  ({asset.summary.priceStatus ?? 'SYNCED'}
                  {asset.summary.priceSource ? ` · ${asset.summary.priceSource}` : ''})
                </span>
              </div>
              <p className="border-t border-[var(--border)] pt-2 text-[10px] text-[var(--text-muted)]">
                {t.common.estimateNotGuaranteed}
              </p>
            </div>

            {/* Exchange 2FA Verification */}
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 font-medium text-[var(--text)]">
                <Lock className="h-3.5 w-3.5 text-[var(--primary)]" />
                <span>{t.staking.twoFaLabel}</span>
              </label>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                required={Boolean(account)}
                value={twoFaCode}
                onChange={(e) => setTwoFaCode(e.target.value)}
                placeholder="6-digit 2FA code (sandbox: 123456)"
                className="min-h-[44px] w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3.5 text-base sm:text-sm tracking-widest text-[var(--text)] tabular-nums placeholder:tracking-normal placeholder:text-[var(--text-muted)] focus:border-[var(--primary)] focus:outline-none"
              />
            </div>

            {/* Risk Disclosure Checkbox */}
            <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-[var(--border)] bg-[var(--bg)] p-3 text-xs text-[var(--text)]">
              <input
                type="checkbox"
                checked={riskAck}
                onChange={(e) => setRiskAck(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--primary)]"
              />
              <span>{t.staking.riskCheckLabel}</span>
            </label>

            {/* Backend Errors */}
            {stakeError ? (
              <div className="rounded-lg border border-[#F6465D]/35 bg-[#F6465D]/10 p-3 text-[var(--danger)]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div className="min-w-0 break-words">
                    <p className="font-semibold">{stakeError.message}</p>
                    <p className="mt-1 text-[11px] opacity-90">
                      Funds moved: {stakeError.fundsMoved ? 'Yes' : 'No'} • Operation pending:{' '}
                      {stakeError.operationPending ? 'Yes' : 'No'}
                    </p>
                    {stakeError.depositUrl ? (
                      <a
                        href={stakeError.depositUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="mt-2 inline-flex items-center gap-1 font-semibold text-[var(--primary)] underline"
                      >
                        Deposit on {EXCHANGE_NAME}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={onClose}>
                {t.common.cancel}
              </Button>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  submitting ||
                  !amountValid ||
                  Boolean(limitWarning) ||
                  !riskAck ||
                  (Boolean(account) && twoFaCode.trim().length < 6) ||
                  asset.summary.isPaused ||
                  asset.network.isUnderMaintenance
                }
              >
                <ShieldCheck className="h-4 w-4" />
                <span>
                  {submitting
                    ? 'Submitting...'
                    : account
                      ? 'Confirm Stake'
                      : `Login & Confirm Stake`}
                </span>
              </Button>
            </div>
          </form>
        )}
      </Modal>
    </>
  );
}
