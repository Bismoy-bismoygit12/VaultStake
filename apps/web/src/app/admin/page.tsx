'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  FileCheck,
  LifeBuoy,
  ShieldAlert,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import { useAdmin } from '@/components/admin/AdminContext';
import { LazyBarChart, LazyLineChart } from '@/components/charts/LazyCharts';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { apiFetch } from '@/lib/api';

interface OverviewPayload {
  period: string;
  overviewCards: {
    totalUsers: number;
    activeUsers: number;
    suspendedUsers: number;
    pendingVerifications: number;
    newRegistrations: number;
    openSupportTickets: number;
    publishedPages: number;
    unreadNotifications: number;
  };
  stakingStats: {
    totalUsersStaking: number;
    totalRewardsPaidUsd: string;
    platformFeeRevenueUsd: string;
    pendingStakes: number;
    pendingUnstakes: number;
    failedTransactions: number;
  };
  charts: {
    registrationTrend: Array<{ date: string; count: number }>;
    geographicDistribution: Array<{ countryCode: string; count: number }>;
    accountStatusDistribution: Array<{ status: string; count: number }>;
  };
  recentActivity: {
    registrations: Array<{
      id: string;
      fullName: string;
      email: string;
      countryCode: string;
      createdAt: string;
    }>;
    tickets: Array<{
      id: string;
      ticketNumber: string;
      subject: string;
      status: string;
      priority: string;
      user: { email: string; fullName: string };
      updatedAt: string;
    }>;
    adminActions: Array<{
      id: string;
      action: string;
      targetType: string;
      createdAt: string;
      admin: { email: string; fullName: string };
    }>;
  };
}

export default function MyloraAdminDashboardPage() {
  const { notify } = useAdmin();
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [data, setData] = useState<OverviewPayload | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<OverviewPayload>(`/admin/ops/overview?period=${period}`)
      .then(setData)
      .catch((e) => notify('error', e instanceof Error ? e.message : 'Failed to load dashboard'))
      .finally(() => setLoading(false));
  }, [period, notify]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="panel-card h-24 animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (!data) return null;

  const cards = [
    {
      label: 'Total Registered Users',
      value: data.overviewCards.totalUsers,
      icon: Users,
      href: '/admin/users',
      tone: 'var(--brand)',
    },
    {
      label: 'Active Users',
      value: data.overviewCards.activeUsers,
      icon: UserCheck,
      href: '/admin/users?accountStatus=ACTIVE',
      tone: 'var(--positive)',
    },
    {
      label: 'Suspended Users',
      value: data.overviewCards.suspendedUsers,
      icon: UserX,
      href: '/admin/users?accountStatus=SUSPENDED',
      tone: 'var(--negative)',
    },
    {
      label: 'Pending Verification',
      value: data.overviewCards.pendingVerifications,
      icon: ShieldAlert,
      href: '/admin/users?kycStatus=PENDING',
      tone: 'var(--warning)',
    },
    {
      label: `New Registrations (${period})`,
      value: data.overviewCards.newRegistrations,
      icon: UserPlus,
      href: '/admin/users',
      tone: 'var(--brand)',
    },
    {
      label: 'Open Support Tickets',
      value: data.overviewCards.openSupportTickets,
      icon: LifeBuoy,
      href: '/admin/support',
      tone: 'var(--warning)',
    },
    {
      label: 'Published CMS Pages',
      value: data.overviewCards.publishedPages,
      icon: FileCheck,
      href: '/admin/cms/pages',
      tone: 'var(--positive)',
    },
    {
      label: 'Unread Notifications',
      value: data.overviewCards.unreadNotifications,
      icon: Bell,
      href: '/admin/notifications',
      tone: 'var(--brand)',
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">MyloraStake Admin Dashboard</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Live database overview of users, verification queues, CMS, support, and staking activity.
          </p>
        </div>

        <div className="flex max-w-full flex-wrap gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-1 text-xs">
          {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              className={`rounded-md px-3 py-1 font-medium capitalize ${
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

      {/* 8 Overview Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.label}
              href={c.href}
              className="panel-card flex items-center justify-between gap-3 p-4 transition hover:border-[var(--brand)]"
            >
              <div className="min-w-0">
                <p className="truncate text-xs text-[var(--text-muted)]">{c.label}</p>
                <p className="mt-1.5 text-2xl font-bold tabular-nums">{c.value}</p>
              </div>
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: 'rgba(240,185,11,0.14)', color: c.tone }}
              >
                <Icon className="h-5 w-5" />
              </div>
            </Link>
          );
        })}
      </div>

      {/* Analytics Charts */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel-card min-w-0 overflow-hidden p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">User Registration Trend ({period})</h2>
          <div className="h-52 w-full min-w-0 overflow-hidden sm:h-56">
            {data.charts.registrationTrend.length > 0 ? (
              <LazyLineChart
                data={data.charts.registrationTrend}
                xKey="date"
                yKey="count"
                stroke="#F0B90B"
                dot={true}
                allowDecimals={false}
                minTickGap={20}
                yAxisWidth={36}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                No user registrations in this window.
              </div>
            )}
          </div>
        </section>

        <section className="panel-card min-w-0 overflow-hidden p-4 sm:p-5">
          <h2 className="mb-3 text-sm font-semibold">Geographic & Status Distribution</h2>
          <div className="h-52 w-full min-w-0 overflow-hidden sm:h-56">
            {data.charts.geographicDistribution.length > 0 ? (
              <LazyBarChart
                data={data.charts.geographicDistribution}
                xKey="countryCode"
                yKey="count"
                seriesName="Users"
                fill="#0ECB81"
                allowDecimals={false}
                yAxisWidth={36}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
                No user geography data recorded yet.
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Staking Snapshot Strip */}
      <section className="panel-card flex flex-wrap items-center justify-between gap-4 p-4 text-xs">
        <div className="flex flex-wrap gap-6">
          <span>
            Stakers: <strong className="tabular-nums">{data.stakingStats.totalUsersStaking}</strong>
          </span>
          <span>
            Rewards Paid:{' '}
            <strong className="tabular-nums text-[var(--positive)]">
              ${data.stakingStats.totalRewardsPaidUsd}
            </strong>
          </span>
          <span>
            Platform Fees:{' '}
            <strong className="tabular-nums text-[var(--brand)]">
              ${data.stakingStats.platformFeeRevenueUsd}
            </strong>
          </span>
          <span>
            Pending / Failed:{' '}
            <strong>
              {data.stakingStats.pendingStakes + data.stakingStats.pendingUnstakes} /{' '}
              <span className="text-[var(--negative)]">
                {data.stakingStats.failedTransactions}
              </span>
            </strong>
          </span>
        </div>
        <Link href="/admin/staking-ops" className="font-semibold text-[var(--brand)] hover:underline">
          Open Staking & Reconciliation →
        </Link>
      </section>

      {/* Recent Activity Feeds */}
      <div className="grid gap-6 lg:grid-cols-3">
        <section className="panel-card min-w-0 p-4 sm:p-5 text-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Recent Users</h2>
            <Link href="/admin/users" className="text-[var(--brand)] hover:underline">
              View All
            </Link>
          </div>
          {data.recentActivity.registrations.length === 0 ? (
            <p className="text-[var(--text-muted)]">No recent registrations.</p>
          ) : (
            <div className="space-y-2">
              {data.recentActivity.registrations.map((u) => (
                <Link
                  key={u.id}
                  href={`/admin/users/${u.id}`}
                  className="block rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 hover:border-[var(--brand)]"
                >
                  <p className="truncate font-semibold">{u.fullName}</p>
                  <p className="truncate text-[11px] text-[var(--text-muted)]">
                    {u.email} • {u.countryCode}
                  </p>
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="panel-card min-w-0 p-4 sm:p-5 text-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Recent Support Tickets</h2>
            <Link href="/admin/support" className="text-[var(--brand)] hover:underline">
              Support Center
            </Link>
          </div>
          {data.recentActivity.tickets.length === 0 ? (
            <p className="text-[var(--text-muted)]">No support tickets yet.</p>
          ) : (
            <div className="space-y-2">
              {data.recentActivity.tickets.map((t) => (
                <Link
                  key={t.id}
                  href={`/admin/support/${t.id}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5 hover:border-[var(--brand)]"
                >
                  <div className="min-w-0 flex-1 pr-2">
                    <p className="truncate font-semibold">{t.subject}</p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {t.ticketNumber} • {t.user.email}
                    </p>
                  </div>
                  <StatusBadge status={t.status} />
                </Link>
              ))}
            </div>
          )}
        </section>

        <section className="panel-card min-w-0 p-4 sm:p-5 text-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Recent Admin Actions</h2>
            <Link href="/admin/audit-logs" className="text-[var(--brand)] hover:underline">
              Audit Logs
            </Link>
          </div>
          {data.recentActivity.adminActions.length === 0 ? (
            <p className="text-[var(--text-muted)]">No admin actions recorded yet.</p>
          ) : (
            <div className="space-y-2">
              {data.recentActivity.adminActions.map((a) => (
                <div
                  key={a.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
                >
                  <p className="break-words font-semibold text-[var(--brand)]">{a.action}</p>
                  <p className="truncate text-[11px] text-[var(--text-muted)]">
                    {a.admin.email} • {new Date(a.createdAt).toLocaleString()}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
