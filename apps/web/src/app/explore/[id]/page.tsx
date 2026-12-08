'use client';

import React, { use, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ExternalLink, Globe, Shield, ShieldCheck } from 'lucide-react';
import type { StakingPoolPublicView } from '@staking/shared';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { LazyLineChart } from '@/components/charts/LazyCharts';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { GlossaryTooltip } from '@/components/ui/GlossaryTooltip';
import { RewardCalculatorCard } from '@/components/ui/RewardCalculatorCard';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { StakeModal, type StakeModalAssetDetail } from '@/components/ui/StakeModal';
import { OnChainStakeModal } from '@/components/wallet/OnChainStakeModal';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface AssetDetail extends StakeModalAssetDetail {
  description: string;
  summary: StakeModalAssetDetail['summary'] & {
    change24hPct?: string | null;
    volume24hUsd?: string | null;
    marketCapUsd?: string | null;
    marketDataSource?: string | null;
    contractAddress?: string | null;
    tokenStandard?: string | null;
    tokenDecimals?: number | null;
    explorerContractUrl?: string | null;
    websiteUrl?: string | null;
    allowNewStaking?: boolean;
  };
  provider: {
    name: string;
    custodyModel: string;
    custodyNotes: string;
  };
  validator: {
    id: string;
    name: string;
    uptimePct: string;
    commissionBps: number;
    healthStatus: string;
  } | null;
  earningsAndFees: StakeModalAssetDetail['earningsAndFees'] & {
    apyHistory: Array<{
      grossApyBps: number;
      netApyBps: number;
      source?: string;
      dataOrigin?: 'SEEDED_BASELINE' | 'RECORDED';
      recordedAt: string;
    }>;
  };
  risks: {
    slashingRisk: string;
    priceRisk: string;
    liquidityRisk: string;
  };
}

export default function AssetDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  const router = useRouter();
  const { account, t } = useApp();

  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [pools, setPools] = useState<StakingPoolPublicView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stakeModalOpen, setStakeModalOpen] = useState(false);
  const [onChainModal, setOnChainModal] = useState<{
    pool: StakingPoolPublicView;
    action: 'STAKE' | 'UNSTAKE' | 'CLAIM';
  } | null>(null);

  const loadData = useCallback(() => {
    setLoading(true);
    setError(null);
    Promise.all([
      apiFetch<AssetDetail>(`/assets/${id}`),
      apiFetch<StakingPoolPublicView[]>(`/web3/pools?assetId=${encodeURIComponent(id)}`).catch(() => []),
    ])
      .then(([assetRes, poolsRes]) => {
        setAsset(assetRes);
        setPools(poolsRes);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load asset.'))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (loading) return <CardSkeleton count={4} />;
  if (error || !asset) {
    return (
      <Card>
        <EmptyState
          icon="error"
          title="Staking asset not found"
          description={error ?? 'This product is unavailable or inactive.'}
          actionLabel="Back to Explore"
          onAction={() => router.push('/explore')}
        />
      </Card>
    );
  }

  const stakingAllowed = asset.summary.allowNewStaking !== false;
  const disabled = asset.summary.isPaused || asset.network.isUnderMaintenance || !stakingAllowed;
  const hasLivePrice =
    asset.summary.priceStatus === 'LIVE' &&
    asset.summary.referenceUsdPrice &&
    Number(asset.summary.referenceUsdPrice) > 0;
  const change24h =
    asset.summary.change24hPct !== null && asset.summary.change24hPct !== undefined
      ? Number(asset.summary.change24hPct)
      : null;

  return (
    <div className="space-y-6">
      <StakeModal
        open={stakeModalOpen}
        assetId={asset.id}
        initialAsset={asset}
        onClose={() => setStakeModalOpen(false)}
      />
      <OnChainStakeModal
        open={Boolean(onChainModal)}
        pool={onChainModal?.pool ?? null}
        action={onChainModal?.action ?? 'STAKE'}
        onClose={() => setOnChainModal(null)}
        onSubmitted={loadData}
      />

      <Link
        href="/explore"
        className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--primary)]"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Back to Available Coins</span>
      </Link>

      {/* Top Banner */}
      <Card className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:p-6">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <CoinIcon ticker={asset.ticker} name={asset.name} logoUrl={asset.logoUrl} size={44} />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="break-words text-xl font-bold text-[var(--text)] sm:text-2xl">
                  {asset.name} ({asset.ticker})
                </h1>
                {asset.summary.tokenStandard ? (
                  <Badge tone="muted">{asset.summary.tokenStandard}</Badge>
                ) : null}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Network: {asset.network.name} • {asset.summary.stakingType}
                {asset.summary.tokenDecimals != null ? ` • ${asset.summary.tokenDecimals} decimals` : ''}
              </p>
            </div>
          </div>

          <p className="mt-3 max-w-2xl text-xs leading-relaxed text-[var(--text-muted)]">
            {asset.description}
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs">
            {asset.summary.contractAddress ? (
              <span className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1 font-mono text-[11px] text-[var(--text-muted)]">
                Contract: {asset.summary.contractAddress.slice(0, 10)}...
                {asset.summary.contractAddress.slice(-6)}
              </span>
            ) : null}
            {asset.summary.explorerContractUrl ? (
              <a
                href={asset.summary.explorerContractUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--primary)] hover:underline"
              >
                <span>View Contract</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : null}
            {asset.summary.websiteUrl ? (
              <a
                href={asset.summary.websiteUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--primary)]"
              >
                <Globe className="h-3 w-3" />
                <span>Website</span>
              </a>
            ) : null}
          </div>
        </div>

        <div className="flex flex-col items-stretch gap-2 sm:items-end">
          <div className="text-left sm:text-right">
            <p className="text-xs text-[var(--text-muted)]">Estimated Net APY</p>
            <p className="text-2xl font-bold tabular-nums text-[var(--success)]">
              {bpsToPercent(asset.summary.netApyBps)}%
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            disabled={disabled || (account ? !account.eligibleToStake : false)}
            onClick={() => {
              if (!account) {
                router.push('/sso-sandbox');
                return;
              }
              setStakeModalOpen(true);
            }}
          >
            {!stakingAllowed
              ? 'Custodial Staking Disabled'
              : disabled
                ? 'Staking Paused'
                : t.explore.stakeNow}
          </Button>
          {account && !account.eligibleToStake ? (
            <span className="text-[11px] text-[var(--primary)]">
              Eligibility check required before custodial staking.
            </span>
          ) : null}
        </div>
      </Card>

      {/* Market Data Strip */}
      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text)]">Live Market Data</h2>
          <span className="text-[11px] text-[var(--text-muted)]">
            {hasLivePrice
              ? `Source: ${asset.summary.marketDataSource ?? asset.summary.priceSource ?? 'Market Feed'}${
                  asset.summary.priceSyncedAt
                    ? ` · Synced ${new Date(asset.summary.priceSyncedAt).toLocaleString()}`
                    : ''
                }`
              : 'Market Data Unavailable'}
          </span>
        </div>
        {hasLivePrice ? (
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
              <dt className="text-[var(--text-muted)]">Price (USD)</dt>
              <dd className="mt-1 text-base font-bold tabular-nums">
                ${Number(asset.summary.referenceUsdPrice).toLocaleString(undefined, {
                  maximumFractionDigits: 6,
                })}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
              <dt className="text-[var(--text-muted)]">24h Change</dt>
              <dd
                className={`mt-1 text-base font-bold tabular-nums ${
                  change24h === null
                    ? 'text-[var(--text-muted)]'
                    : change24h >= 0
                      ? 'text-[var(--success)]'
                      : 'text-[var(--danger)]'
                }`}
              >
                {change24h !== null && Number.isFinite(change24h)
                  ? `${change24h >= 0 ? '+' : ''}${change24h.toFixed(2)}%`
                  : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
              <dt className="text-[var(--text-muted)]">24h Volume</dt>
              <dd className="mt-1 text-base font-bold tabular-nums">
                {asset.summary.volume24hUsd
                  ? `$${Number(asset.summary.volume24hUsd).toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}`
                  : '—'}
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
              <dt className="text-[var(--text-muted)]">Market Cap</dt>
              <dd className="mt-1 text-base font-bold tabular-nums">
                {asset.summary.marketCapUsd
                  ? `$${Number(asset.summary.marketCapUsd).toLocaleString(undefined, {
                      maximumFractionDigits: 0,
                    })}`
                  : '—'}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 text-xs text-[var(--text-muted)]">
            Market Data Unavailable — this coin does not currently have an active verified spot or DEX quote (or is a testnet token). Prices are never simulated.
          </p>
        )}
      </Card>

      {/* Non-Custodial Smart-Contract Staking Pools */}
      <Card className="p-4 sm:p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">
              On-Chain Staking Pools ({pools.length})
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Verified non-custodial staking smart contracts configured for {asset.ticker}
            </p>
          </div>
          <Link href="/wallets" className="text-xs font-medium text-[var(--primary)] hover:underline">
            View Wallet Positions →
          </Link>
        </div>

        {pools.length === 0 ? (
          <p className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-4 text-xs text-[var(--text-muted)]">
            No on-chain smart-contract staking pools are published for {asset.ticker} yet.
          </p>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {pools.map((pool) => {
              const lockDays = Math.round(pool.lockDurationSec / 86400);
              const unbondHours = Math.round(pool.unbondingDurationSec / 3600);
              const poolStakeEnabled =
                pool.allowNewStaking &&
                pool.status === 'ACTIVE' &&
                pool.networkStatus !== 'MAINTENANCE';

              return (
                <div
                  key={pool.id}
                  className="flex flex-col justify-between rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4"
                >
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[var(--text)]">{pool.poolName}</h3>
                        <p className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                          Contract: {pool.contractAddress.slice(0, 10)}...
                          {pool.contractAddress.slice(-6)} · Adapter: {pool.adapterKey}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={pool.status === 'ACTIVE' ? 'success' : 'warning'}>
                          {pool.status}
                        </Badge>
                        <Badge tone="muted">{pool.stakingModel}</Badge>
                        {pool.contractVerificationStatus === 'COMPATIBLE' ? (
                          <Badge tone="success">
                            <ShieldCheck className="mr-1 h-3 w-3 inline" />
                            Compatible
                          </Badge>
                        ) : null}
                      </div>
                    </div>

                    {pool.poolDescription ? (
                      <p className="mt-2 text-xs text-[var(--text-muted)]">{pool.poolDescription}</p>
                    ) : null}

                    <dl className="mt-3 grid grid-cols-2 gap-2.5 border-t border-[var(--border)] pt-3 text-xs sm:grid-cols-4">
                      <div>
                        <dt className="text-[var(--text-muted)]">Est. APY</dt>
                        <dd className="font-bold text-[var(--success)] tabular-nums">
                          {bpsToPercent(pool.estimatedApyBps)}%
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Term</dt>
                        <dd className="font-semibold">
                          {lockDays > 0 ? `${lockDays}d Lock` : 'Flexible'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Unbonding</dt>
                        <dd className="font-semibold">
                          {unbondHours > 0 ? `${unbondHours}h` : 'Instant'}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[var(--text-muted)]">Reward</dt>
                        <dd className="font-semibold">
                          {pool.rewardTokenSymbol ?? pool.tokenSymbol}
                        </dd>
                      </div>
                    </dl>

                    {pool.tiers.length > 0 ? (
                      <div className="mt-3 rounded-lg border border-[var(--border)] bg-[var(--card)] p-2.5 text-[11px]">
                        <p className="mb-1.5 font-semibold text-[var(--text)]">Staking Tiers</p>
                        <div className="space-y-1">
                          {pool.tiers.map((tier, idx) => (
                            <div
                              key={`${tier.name}-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-muted)]"
                            >
                              <span className="font-medium text-[var(--text)]">{tier.name}</span>
                              <span className="tabular-nums">
                                {tier.minAmount} – {tier.maxAmount ?? '∞'} {pool.tokenSymbol}
                              </span>
                              <span className="font-semibold text-[var(--success)] tabular-nums">
                                {bpsToPercent(tier.rewardRateBps)}% APY ·{' '}
                                {tier.lockDurationSec > 0
                                  ? `${Math.round(tier.lockDurationSec / 86400)}d`
                                  : 'Flex'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    {pool.earlyWithdrawalRules ? (
                      <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                        Early Withdrawal: {pool.earlyWithdrawalRules}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 flex flex-wrap gap-2">
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={!poolStakeEnabled}
                      onClick={() => setOnChainModal({ pool, action: 'STAKE' })}
                    >
                      Stake
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!pool.allowUnstaking}
                      onClick={() => setOnChainModal({ pool, action: 'UNSTAKE' })}
                    >
                      Unstake
                    </Button>
                    {pool.claimMethod ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={!pool.allowRewardClaim}
                        onClick={() => setOnChainModal({ pool, action: 'CLAIM' })}
                      >
                        Claim Rewards
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Section A: Summary & Section C: Conditions */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--text)]">A. Summary</h2>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Network</dt>
              <dd className="mt-0.5 break-words font-medium">{asset.network.name}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Staking Type</dt>
              <dd className="mt-0.5 break-words font-medium">{asset.summary.stakingType}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Minimum Stake</dt>
              <dd className="mt-0.5 break-words font-medium tabular-nums">
                {asset.summary.minStake} {asset.ticker}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Maximum Stake</dt>
              <dd className="mt-0.5 break-words font-medium tabular-nums">
                {asset.summary.maxStake} {asset.ticker}
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold text-[var(--text)]">C. Conditions & Validator</h2>
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="min-w-0">
              <dt className="flex flex-wrap items-center gap-0.5 text-[var(--text-muted)]">
                <span>Unbonding Period</span> <GlossaryTooltip term="unbonding" />
              </dt>
              <dd className="mt-0.5 break-words font-medium">
                {Math.round(asset.conditions.unbondingHours / 24)} days (
                {asset.conditions.unbondingHours}h)
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Partial Unstaking</dt>
              <dd className="mt-0.5 font-medium">
                {asset.conditions.partialUnstakeAllowed ? 'Supported' : 'Full only'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-[var(--text-muted)]">Rewards During Unbonding</dt>
              <dd className="mt-0.5 font-medium">
                {asset.conditions.rewardAccrualDuringUnbonding ? 'Yes' : 'No (Protocol Rule)'}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="flex flex-wrap items-center gap-0.5 text-[var(--text-muted)]">
                <span>Platform Validator</span> <GlossaryTooltip term="validator" />
              </dt>
              <dd className="mt-0.5 break-words font-medium">
                {asset.validator
                  ? `${asset.validator.name} (${asset.validator.uptimePct}% uptime)`
                  : asset.provider.name}
              </dd>
            </div>
          </dl>
        </Card>
      </div>

      {/* Section B: Earnings, Fees & APY History */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">
              B. Earnings, Fees & 90-Day APY History
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Payout Frequency: {asset.earningsAndFees.rewardPayoutFrequency} • Destination:{' '}
              {asset.earningsAndFees.rewardDestination === 'PROTOCOL_COMPOUND'
                ? 'Compounded in Staked Position'
                : `Credited to ${EXCHANGE_NAME} Wallet`}
            </p>
            {asset.earningsAndFees.apyHistory.some((h) => h.dataOrigin === 'SEEDED_BASELINE') ? (
              <p className="mt-1 text-[11px] text-[var(--primary)]">
                Includes seeded historical platform baseline snapshots alongside recorded protocol APY checkpoints (not external spot price feeds).
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap gap-4 text-xs text-[var(--text-muted)] tabular-nums">
            <span>
              Validator Commission: {bpsToPercent(asset.earningsAndFees.providerCommissionBps)}%
            </span>
            <span>Platform Fee: {bpsToPercent(asset.earningsAndFees.platformFeeBps)}%</span>
          </div>
        </div>
        <div className="h-52 w-full min-w-0 overflow-hidden sm:h-64 lg:h-72">
          <LazyLineChart
            data={asset.earningsAndFees.apyHistory.map((h) => ({
              date: h.recordedAt.slice(0, 10),
              netApy: Number(bpsToPercent(h.netApyBps)),
            }))}
            xKey="date"
            yKey="netApy"
            seriesName="Net APY %"
            stroke="#0ECB81"
            unit="%"
            dot={false}
          />
        </div>
      </Card>

      {/* Reward Calculator */}
      <RewardCalculatorCard
        ticker={asset.ticker}
        grossApyBps={asset.summary.grossApyBps}
        providerCommissionBps={asset.earningsAndFees.providerCommissionBps}
        platformFeeBps={asset.earningsAndFees.platformFeeBps}
        usdPrice={asset.summary.referenceUsdPrice}
        priceStatus={asset.summary.priceStatus}
        priceSource={asset.summary.priceSource}
        priceSyncedAt={asset.summary.priceSyncedAt}
        defaultAmount={asset.summary.minStake}
      />

      {/* Section D: Risks & Custody */}
      <Card className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text)]">
            D. Risks & Custody Transparency
          </h2>
          <Link href="/help" className="shrink-0 text-xs font-medium text-[var(--primary)] hover:underline">
            {t.common.learnMore} →
          </Link>
        </div>
        <div className="grid gap-4 text-xs md:grid-cols-3">
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5">
            <p className="flex items-center font-semibold text-[var(--primary)]">
              Slashing Risk <GlossaryTooltip term="slashing" />
            </p>
            <p className="mt-1 leading-relaxed text-[var(--text-muted)]">
              {asset.risks.slashingRisk}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5">
            <p className="font-semibold text-[var(--text)]">Price Risk</p>
            <p className="mt-1 leading-relaxed text-[var(--text-muted)]">
              {asset.risks.priceRisk}
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3.5">
            <p className="font-semibold text-[var(--text)]">Liquidity Risk</p>
            <p className="mt-1 leading-relaxed text-[var(--text-muted)]">
              {asset.risks.liquidityRisk}
            </p>
          </div>
        </div>
        <p className="mt-3 flex items-start gap-2 text-[11px] text-[var(--text-muted)]">
          <Shield className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--primary)]" />
          <span className="min-w-0 break-words">Custody: {asset.provider.custodyNotes}</span>
        </p>
      </Card>
    </div>
  );
}
