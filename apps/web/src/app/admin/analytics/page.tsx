'use client';

import React, { useEffect, useState } from 'react';
import { useAdmin } from '@/components/admin/AdminContext';
import { LazyBarChart } from '@/components/charts/LazyCharts';
import { apiFetch } from '@/lib/api';

interface AnalyticsPayload {
  charts: {
    registrationTrend: Array<{ date: string; count: number }>;
    geographicDistribution: Array<{ countryCode: string; count: number }>;
    accountStatusDistribution: Array<{ status: string; count: number }>;
  };
  stakingStats: {
    totalStakedPerAsset: Array<{ ticker: string; name: string; totalStaked: string }>;
  };
}

export default function AdminAnalyticsPage() {
  const { notify } = useAdmin();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [data, setData] = useState<AnalyticsPayload | null>(null);

  useEffect(() => {
    apiFetch<AnalyticsPayload>(`/admin/ops/overview?period=${period}`)
      .then(setData)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load analytics'));
  }, [period, notify]);

  if (!data) return <div className="panel-card h-64 animate-pulse" />;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">Platform Analytics</h1>
          <p className="text-xs text-[var(--text-muted)]">
            User growth, account status distribution, geography, and asset staking volumes.
          </p>
        </div>
        <div className="flex max-w-full flex-wrap gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1 text-xs">
          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md px-3 py-1 capitalize ${
                period === p
                  ? 'bg-[var(--primary)] text-[var(--primary-text)] font-semibold'
                  : 'text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 overflow-hidden p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">Account Status Distribution</h2>
          <div className="h-52 w-full min-w-0 overflow-hidden sm:h-56">
            <LazyBarChart
              data={data.charts.accountStatusDistribution}
              xKey="status"
              yKey="count"
              fill="#F0B90B"
              allowDecimals={false}
              yAxisWidth={36}
            />
          </div>
        </section>

        <section className="panel-card min-w-0 p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">Staked Volume By Asset</h2>
          <div className="space-y-2.5 text-xs">
            {data.stakingStats.totalStakedPerAsset.map((a) => (
              <div
                key={a.ticker}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3"
              >
                <span className="min-w-0 break-words font-semibold">
                  {a.name} ({a.ticker})
                </span>
                <span className="shrink-0 font-bold tabular-nums text-[var(--positive)]">
                  {a.totalStaked} {a.ticker}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
