'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowUpRight, Gift, PlusCircle, Wallet } from 'lucide-react';
import { bpsToPercent, type WalletPortfolioSummaryView } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { LazyLineChart } from '@/components/charts/LazyCharts';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { CopyableText } from '@/components/ui/CopyableText';
import { EmptyState } from '@/components/ui/EmptyState';
import { OnboardingModal } from '@/components/ui/OnboardingModal';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface DashboardSummary {
  cards: {
    totalStakedUsd: string;
    totalRewardsUsd: string;
    rewardsBreakdown: Array<{ ticker: string; coinAmount: string; usdValue: string }>;
    availableToStakeUsd: string;
    pendingRewardsUsd: string;
    unstakingInProgress: {
      totalUsd: string;
      count: number;
      nextExpectedReturnAt: string | null;
    } | null;
  };
  positionsPreview: Array<{
    id: string;
    assetId: string;
    ticker: string;
    name: string;
    stakedAmount: string;
    usdValue: string;
    currentApyBps: number;
    status: string;
  }>;
  recentActivity: Array<{
    id: string;
    txType: string;
    ticker: string;
    amount: string;
    status: string;
    createdAt: string;
  }>;
  isEmptyFirstTime: boolean;
  topAssetsForOnboarding: Array<{
    id: string;
    ticker: string;
    name: string;
    netApyBps: number;
    minStake: string;
  }>;
  notices: Array<{ type: string; title: string; message: string }>;
  balancesDegraded?: boolean;
  adapterMode?: 'sandbox' | 'production';
  priceMeta?: Array<{
    ticker: string;
    referenceUsdPrice: string;
    priceSource: string | null;
    priceSyncedAt: string | null;
    priceStatus: string;
  }>;
}

interface RewardsChartData {
  range: string;
  series: Array<{ date: string; rewardsUsd: string }>;
}

export default function DashboardPage() {
  const router = useRouter();
  const { account, loadingAuth, t, lastSocketTick } = useApp();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [walletPortfolios, setWalletPortfolios] = useState<WalletPortfolioSummaryView[]>([]);
  const [range, setRange] = useState<'7d' | '1m' | '1y' | 'all'>('1m');
  const [chart, setChart] = useState<RewardsChartData | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showOnboarding, setShowOnboarding] = useState(false);

  useEffect(() => {
    if (!account) {
      setLoading(false);
      return;
    }
    if (!account.preferences.onboardingCompleted) {
      setShowOnboarding(true);
    }
    setLoading(true);
    setErrorMsg(null);
    Promise.all([
      apiFetch<DashboardSummary>('/dashboard/summary'),
      apiFetch<RewardsChartData>(`/dashboard/rewards-chart?range=${range}`),
      apiFetch<{ wallets: WalletPortfolioSummaryView[] }>('/wallets').catch(() => ({ wallets: [] })),
    ])
      .then(([sum, ch, wp]) => {
        setSummary(sum);
        setChart(ch);
        setWalletPortfolios(wp.wallets ?? []);
      })
      .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Unable to load dashboard.'))
      .finally(() => setLoading(false));
  }, [account, range, lastSocketTick]);

  if (loadingAuth || loading) return <CardSkeleton count={4} />;

  if (errorMsg) {
    return (
      <Card>
        <EmptyState
          icon="error"
          title="Unable to load dashboard"
          description={`${errorMsg} (No funds were moved.)`}
          actionLabel="Retry"
          onAction={() => router.refresh()}
        />
      </Card>
    );
  }

  if (!account) {
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState
          title={t.dashboard.title}
          description="Sign in with your exchange account to view your staked balances, earned rewards, and active positions."
          actionLabel={t.nav.loginWithExchange}
          onAction={() => router.push('/sso-sandbox')}
        />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <OnboardingModal open={showOnboarding} onClose={() => setShowOnboarding(false)} />

      {/* Header & Quick Actions */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {t.dashboard.title}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">{t.dashboard.subtitle}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/explore">
            <Button variant="primary" size="sm">
              <PlusCircle className="h-4 w-4" />
              <span>{t.dashboard.stakeAction}</span>
            </Button>
          </Link>
          <Link href="/staking">
            <Button variant="secondary" size="sm">
              <ArrowUpRight className="h-4 w-4" />
              <span>{t.dashboard.unstakeAction}</span>
            </Button>
          </Link>
          <Link href="/rewards">
            <Button variant="secondary" size="sm">
              <Gift className="h-4 w-4" />
              <span>{t.dashboard.viewRewardsAction}</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Notices */}
      {summary && summary.notices.length > 0 ? (
        <div className="space-y-2">
          {summary.notices.map((notice, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2.5 rounded-xl border border-[#F0B90B]/35 bg-[#F0B90B]/10 p-3.5 text-xs text-[var(--primary)]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-semibold">{notice.title}</p>
                <p className="mt-0.5 opacity-90">{notice.message}</p>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Summary Stat Cards */}
      {summary ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label={t.dashboard.totalStakedValue}
            value={`$${summary.cards.totalStakedUsd}`}
            hint="USD equivalent (active)"
          />
          <StatCard
            label={t.dashboard.totalRewardsEarned}
            value={`$${summary.cards.totalRewardsUsd}`}
            valueTone="success"
            hint={
              summary.cards.rewardsBreakdown.length > 0
                ? summary.cards.rewardsBreakdown
                    .slice(0, 2)
                    .map((b) => `${b.coinAmount} ${b.ticker}`)
                    .join(', ')
                : 'No payouts yet'
            }
          />
          <StatCard
            label={t.dashboard.availableToStake}
            value={`$${summary.cards.availableToStakeUsd}`}
            hint={
              summary.adapterMode === 'sandbox'
                ? 'Sandbox Demo Custody (Dev Mode)'
                : 'Eligible exchange spot custody'
            }
          />
          <StatCard
            label={t.dashboard.pendingRewards}
            value={`$${summary.cards.pendingRewardsUsd}`}
            valueTone="primary"
            hint="Auto-distributed per network schedule"
          />

          {summary.cards.unstakingInProgress ? (
            <Card className="border-[#F0B90B]/35 p-4 sm:col-span-2 lg:col-span-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[var(--primary)]">
                    {t.dashboard.unstakingInProgress}
                  </p>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">
                    ${summary.cards.unstakingInProgress.totalUsd} USD (
                    {summary.cards.unstakingInProgress.count} request
                    {summary.cards.unstakingInProgress.count > 1 ? 's' : ''})
                  </p>
                </div>
                {summary.cards.unstakingInProgress.nextExpectedReturnAt ? (
                  <p className="text-xs text-[var(--text-muted)]">
                    Next expected return:{' '}
                    <span className="font-medium text-[var(--text)]">
                      {new Date(
                        summary.cards.unstakingInProgress.nextExpectedReturnAt
                      ).toLocaleDateString()}
                    </span>
                  </p>
                ) : null}
              </div>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* Connected Blockchain Wallets Portfolio Snapshot */}
      {walletPortfolios.length > 0 ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Connected On-Chain Wallets ({walletPortfolios.length})</h2>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/assets"
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] hover:underline"
              >
                <span>View All Assets</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/wallets"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--primary)]"
              >
                <span>Inspect Wallets &amp; Tx History</span>
              </Link>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {walletPortfolios.map((wp) => {
              const heldAssets = wp.balances.filter((b) => Number(b.balanceFormatted || '0') > 0);
              return (
                <Link
                  key={wp.wallet.id}
                  href="/assets"
                  className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs transition hover:border-[var(--primary)]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Badge tone="primary">{wp.wallet.chainType}</Badge>
                    <span className="text-[11px] font-semibold tabular-nums">
                      {wp.totalUsdValue !== null
                        ? `$${Number(wp.totalUsdValue).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : wp.hasUnpricedAssets
                          ? 'Unpriced / Custom Tokens'
                          : 'Price unavailable'}
                    </span>
                  </div>
                  <div className="mt-2 font-mono text-[11px]" onClick={(e) => e.preventDefault()}>
                    <CopyableText value={wp.wallet.checksumAddress} />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>
                      {heldAssets.length} held asset(s)
                      {heldAssets.length > 0
                        ? ` · ${heldAssets.slice(0, 3).map((a) => a.symbol).join(', ')}${heldAssets.length > 3 ? '...' : ''}`
                        : ''}
                    </span>
                    <span>{wp.totalSyncedTransactions} on-chain txs</span>
                  </div>
                </Link>
              );
            })}
          </div>
        </Card>
      ) : null}

      {/* First-Time Empty State */}
      {summary?.isEmptyFirstTime ? (
        <Card className="p-6">
          <h2 className="text-lg font-bold text-[var(--text)]">
            {t.dashboard.emptyWelcomeTitle}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-[var(--text-muted)]">
            {t.dashboard.emptyWelcomeDesc}
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {summary.topAssetsForOnboarding.map((asset) => (
              <Link
                key={asset.id}
                href={`/explore/${asset.id}`}
                className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 transition hover:border-[var(--primary)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CoinIcon ticker={asset.ticker} name={asset.name} size={28} />
                    <span className="truncate font-bold">{asset.ticker}</span>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-[var(--success)] tabular-nums">
                    {bpsToPercent(asset.netApyBps)}% APY
                  </span>
                </div>
                <p className="mt-2 text-xs text-[var(--text-muted)]">{asset.name}</p>
                <p className="mt-1 text-[11px] text-[var(--text-muted)] tabular-nums">
                  Min: {asset.minStake} {asset.ticker}
                </p>
              </Link>
            ))}
          </div>
          <div className="mt-4">
            <Link href="/explore">
              <Button variant="primary" size="sm">
                {t.dashboard.startStaking}
              </Button>
            </Link>
          </div>
        </Card>
      ) : null}

      {/* Rewards Line Chart */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[var(--text)]">
              {t.dashboard.rewardsChartTitle}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">{t.dashboard.rewardsChartSubtitle}</p>
          </div>
          <div className="flex gap-1.5">
            {(['7d', '1m', '1y', 'all'] as const).map((r) => (
              <Chip
                key={r}
                active={range === r}
                onClick={() => setRange(r)}
                className="uppercase"
              >
                {r}
              </Chip>
            ))}
          </div>
        </div>

        <div className="h-52 w-full min-w-0 overflow-hidden sm:h-64 lg:h-72">
          {chart && chart.series.length > 0 ? (
            <LazyLineChart
              data={chart.series.map((d) => ({ date: d.date, val: Number(d.rewardsUsd) }))}
              xKey="date"
              yKey="val"
              seriesName="Rewards (USD)"
              stroke="#0ECB81"
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--text-muted)]">
              No distributed staking rewards recorded in this period yet.
            </div>
          )}
        </div>
      </Card>

      {/* Positions Preview & Recent Activity */}
      {summary ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="min-w-0 p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">{t.dashboard.myPositionsPreview}</h2>
              <Link
                href="/staking"
                className="shrink-0 text-xs font-medium text-[var(--primary)] hover:underline"
              >
                {t.common.viewAll}
              </Link>
            </div>
            {summary.positionsPreview.length === 0 ? (
              <EmptyState title="No active staking positions yet." />
            ) : (
              <div className="space-y-2.5">
                {summary.positionsPreview.map((p) => (
                  <Link
                    key={p.id}
                    href={`/staking/${p.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <CoinIcon ticker={p.ticker} name={p.name} size={30} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold tabular-nums">
                          {p.stakedAmount} {p.ticker}
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                          ${p.usdValue} USD • {bpsToPercent(p.currentApyBps)}% APY
                        </p>
                      </div>
                    </div>
                    <StatusBadge status={p.status} />
                  </Link>
                ))}
              </div>
            )}
          </Card>

          <Card className="min-w-0 p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">{t.dashboard.recentActivity}</h2>
              <Link
                href="/transactions"
                className="text-xs font-medium text-[var(--primary)] hover:underline"
              >
                {t.common.viewAll}
              </Link>
            </div>
            {summary.recentActivity.length === 0 ? (
              <EmptyState title="No staking transactions yet." />
            ) : (
              <div className="space-y-2.5">
                {summary.recentActivity.map((tx) => (
                  <Link
                    key={tx.id}
                    href={`/transactions?highlight=${tx.id}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 transition hover:border-[var(--primary)] hover:bg-[var(--panel-hover)]"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium tabular-nums">
                        {tx.txType} • {tx.amount} {tx.ticker}
                      </p>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        {new Date(tx.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <StatusBadge status={tx.status} />
                  </Link>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
