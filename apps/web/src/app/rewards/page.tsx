'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useApp } from '@/components/Providers';
import { LazyBarChart } from '@/components/charts/LazyCharts';
import { Badge } from '@/components/ui/Badge';
import { Card, StatCard } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { CopyableText } from '@/components/ui/CopyableText';
import { DataTable, type ColumnDef } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { GlossaryTooltip } from '@/components/ui/GlossaryTooltip';
import { RewardCalculatorCard } from '@/components/ui/RewardCalculatorCard';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface RewardsSummary {
  cards: {
    allTimeUsd: string;
    thisMonthUsd: string;
    lastMonthUsd: string;
    pendingUsd: string;
  };
  byAsset: Array<{ ticker: string; name: string; coin: string; usd: string }>;
  payoutSchedule: Array<{
    assetId: string;
    ticker: string;
    name: string;
    frequency: string;
    destination: string;
  }>;
}

interface RewardHistoryEntry {
  id: string;
  paidAt: string;
  ticker: string;
  assetName: string;
  netAmount: string;
  feeAmount: string;
  usdValueAtPay: string;
  positionId: string;
  txReference: string;
  payoutStatus: string;
}

interface RewardsHistory {
  grouping: string;
  chartSeries: Array<{ period: string; totalUsd: string }>;
  entries: RewardHistoryEntry[];
}

export default function RewardsPage() {
  const router = useRouter();
  const { account, loadingAuth, t, lastSocketTick } = useApp();
  const [summary, setSummary] = useState<RewardsSummary | null>(null);
  const [grouping, setGrouping] = useState<'daily' | 'monthly' | 'yearly'>('daily');
  const [history, setHistory] = useState<RewardsHistory | null>(null);
  const [assetsList, setAssetsList] = useState<Array<{ id: string; ticker: string; name: string }>>(
    []
  );
  const [calcAssetId, setCalcAssetId] = useState<string>('');
  const [calcAssetDetail, setCalcAssetDetail] = useState<{
    ticker: string;
    summary: {
      grossApyBps: number;
      referenceUsdPrice: string;
      priceStatus?: string | null;
      priceSource?: string | null;
      priceSyncedAt?: string | null;
      minStake: string;
    };
    earningsAndFees: { platformFeeBps: number; providerCommissionBps: number };
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<Array<{ id: string; ticker: string; name: string }>>('/assets')
      .then((list) => {
        setAssetsList(list);
        if (list[0]) setCalcAssetId(list[0].id);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!calcAssetId) return;
    apiFetch<{
      ticker: string;
      summary: {
        grossApyBps: number;
        referenceUsdPrice: string;
        priceStatus?: string | null;
        priceSource?: string | null;
        priceSyncedAt?: string | null;
        minStake: string;
      };
      earningsAndFees: { platformFeeBps: number; providerCommissionBps: number };
    }>(`/assets/${calcAssetId}`)
      .then(setCalcAssetDetail)
      .catch(() => undefined);
  }, [calcAssetId]);

  useEffect(() => {
    if (!account) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    Promise.all([
      apiFetch<RewardsSummary>('/rewards/summary'),
      apiFetch<RewardsHistory>(`/rewards/history?grouping=${grouping}`),
    ])
      .then(([s, h]) => {
        setSummary(s);
        setHistory(h);
      })
      .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Unable to load rewards data.'))
      .finally(() => setLoading(false));
  }, [account, grouping, lastSocketTick]);

  if (loadingAuth || loading) return <CardSkeleton count={4} />;

  if (errorMsg) {
    return (
      <Card>
        <EmptyState
          icon="error"
          title="Unable to load rewards"
          description={`${errorMsg} (No funds were affected.)`}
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
          title={t.nav.rewards}
          description={`Sign in with your ${EXCHANGE_NAME} account to view your automatic reward distributions.`}
          actionLabel={t.nav.loginWithExchange}
          onAction={() => router.push('/sso-sandbox')}
        />
      </Card>
    );
  }

  const historyColumns: Array<ColumnDef<RewardHistoryEntry>> = [
    {
      key: 'date',
      header: 'Date',
      render: (e) => (
        <span className="text-xs text-[var(--text-muted)]">
          {new Date(e.paidAt).toLocaleString()}
        </span>
      ),
    },
    {
      key: 'asset',
      header: 'Asset',
      render: (e) => (
        <div className="flex items-center gap-2">
          <CoinIcon ticker={e.ticker} name={e.assetName} size={24} />
          <span className="font-semibold">{e.ticker}</span>
        </div>
      ),
    },
    {
      key: 'net',
      header: 'Net Amount',
      render: (e) => (
        <span className="font-semibold text-[var(--success)] tabular-nums">
          +{e.netAmount} {e.ticker}
        </span>
      ),
    },
    {
      key: 'usd',
      header: 'USD Value',
      render: (e) => <span className="tabular-nums">${e.usdValueAtPay}</span>,
    },
    {
      key: 'ref',
      header: 'Tx Reference',
      align: 'right',
      render: (e) => <CopyableText value={e.txReference} />,
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {t.nav.rewards}
          </h1>
          <span className="inline-flex items-center text-xs text-[var(--text-muted)]">
            APR <GlossaryTooltip term="apr" /> / APY <GlossaryTooltip term="apy" />
          </span>
        </div>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Rewards are automatically distributed according to protocol schedules—no manual claim required.
        </p>
      </div>

      {/* 4 Summary Stat Cards */}
      {summary ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Total Rewards (All Time)"
            value={`$${summary.cards.allTimeUsd}`}
            valueTone="success"
          />
          <StatCard label="This Month" value={`$${summary.cards.thisMonthUsd}`} />
          <StatCard label="Last Month" value={`$${summary.cards.lastMonthUsd}`} />
          <StatCard
            label="Pending Rewards"
            value={`$${summary.cards.pendingUsd}`}
            valueTone="primary"
          />
        </div>
      ) : null}

      {/* Bar Chart */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-[var(--text)]">Reward Distributions</h2>
          <div className="flex gap-1.5">
            {(['daily', 'monthly', 'yearly'] as const).map((g) => (
              <Chip
                key={g}
                active={grouping === g}
                onClick={() => setGrouping(g)}
                className="capitalize"
              >
                {g}
              </Chip>
            ))}
          </div>
        </div>

        <div className="h-52 w-full min-w-0 overflow-hidden sm:h-64 lg:h-72">
          {history && history.chartSeries.length > 0 ? (
            <LazyBarChart
              data={history.chartSeries.map((c) => ({
                period: c.period,
                usd: Number(c.totalUsd),
              }))}
              xKey="period"
              yKey="usd"
              seriesName="Rewards (USD)"
              fill="#0ECB81"
              minTickGap={24}
            />
          ) : (
            <div className="flex h-full items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-xs text-[var(--text-muted)]">
              No reward payouts recorded yet.
            </div>
          )}
        </div>
      </Card>

      {/* Rewards By Asset + Payout Schedule */}
      {summary ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="min-w-0 p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold">Rewards by Asset</h2>
            {summary.byAsset.length === 0 ? (
              <EmptyState title="No asset rewards earned yet." />
            ) : (
              <div className="divide-y divide-[var(--border)] text-xs">
                {summary.byAsset.map((r) => (
                  <div key={r.ticker} className="flex items-center justify-between gap-2 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <CoinIcon ticker={r.ticker} name={r.name} size={28} />
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{r.ticker}</p>
                        <p className="truncate text-[var(--text-muted)]">{r.name}</p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="font-semibold text-[var(--success)]">
                        {r.coin} {r.ticker}
                      </p>
                      <p className="text-[var(--text-muted)]">${r.usd}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="min-w-0 p-4 sm:p-5">
            <h2 className="mb-3 text-sm font-semibold">Payout Schedule & Destination</h2>
            <div className="space-y-2.5 text-xs">
              {summary.payoutSchedule.map((p) => (
                <div
                  key={p.assetId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3"
                >
                  <div>
                    <p className="font-semibold">
                      {p.name} ({p.ticker})
                    </p>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      Schedule: {p.frequency}
                    </p>
                  </div>
                  <Badge tone="primary">
                    {p.destination === 'PROTOCOL_COMPOUND'
                      ? 'Compounded'
                      : `Sent to ${EXCHANGE_NAME}`}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {/* Reward History Table / Mobile Cards */}
      <Card className="overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold">Reward History</h2>
        </div>
        {!history || history.entries.length === 0 ? (
          <EmptyState title="No reward distributions recorded yet." />
        ) : (
          <DataTable
            rows={history.entries}
            columns={historyColumns}
            getKey={(e) => e.id}
            renderMobileCard={(e) => (
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CoinIcon ticker={e.ticker} name={e.assetName} size={26} />
                    <span className="truncate font-semibold">{e.ticker}</span>
                  </div>
                  <span className="shrink-0 font-semibold text-[var(--success)] tabular-nums">
                    +{e.netAmount} {e.ticker}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--text-muted)]">
                  <span>{new Date(e.paidAt).toLocaleString()}</span>
                  <span className="tabular-nums">${e.usdValueAtPay}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-[var(--text-muted)]">Reference:</span>
                  <CopyableText value={e.txReference} />
                </div>
              </div>
            )}
          />
        )}
      </Card>

      {assetsList.length > 0 && calcAssetDetail ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
            <span className="text-[var(--text-muted)]">Calculator Asset:</span>
            <select
              value={calcAssetId}
              onChange={(e) => setCalcAssetId(e.target.value)}
              className="min-h-[40px] w-full sm:w-auto max-w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--panel)] px-3 py-1.5 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
            >
              {assetsList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({a.ticker})
                </option>
              ))}
            </select>
          </div>
          <RewardCalculatorCard
            ticker={calcAssetDetail.ticker}
            grossApyBps={calcAssetDetail.summary.grossApyBps}
            providerCommissionBps={calcAssetDetail.earningsAndFees.providerCommissionBps}
            platformFeeBps={calcAssetDetail.earningsAndFees.platformFeeBps}
            usdPrice={calcAssetDetail.summary.referenceUsdPrice}
            priceStatus={calcAssetDetail.summary.priceStatus}
            priceSource={calcAssetDetail.summary.priceSource}
            priceSyncedAt={calcAssetDetail.summary.priceSyncedAt}
            defaultAmount={calcAssetDetail.summary.minStake}
          />
        </div>
      ) : null}
    </div>
  );
}
