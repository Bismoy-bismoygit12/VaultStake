'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ExternalLink, PlusCircle } from 'lucide-react';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { DataTable, type ColumnDef } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Tabs } from '@/components/ui/Tabs';
import { apiFetch, EXCHANGE_NAME } from '@/lib/api';

interface PositionItem {
  id: string;
  assetId: string;
  ticker: string;
  assetName: string;
  networkName: string;
  stakedAmount: string;
  unbondingAmount: string;
  usdValue: string;
  rewardsEarned: string;
  currentApyBps: number;
  startDate: string;
  status: string;
  statusExplanation: string;
}

interface AssetBalanceBucket {
  assetId: string;
  ticker: string;
  name: string;
  available: string;
  staked: string;
  pendingRewards: string;
  unbonding: string;
  returned: string;
  depositUrl: string;
}

export default function MyStakingPage() {
  const router = useRouter();
  const { account, loadingAuth, t, lastSocketTick } = useApp();
  const [tab, setTab] = useState<'active' | 'history'>('active');
  const [positions, setPositions] = useState<PositionItem[]>([]);
  const [balances, setBalances] = useState<AssetBalanceBucket[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!account) {
      setLoading(false);
      return;
    }
    setLoading(true);
    Promise.all([
      apiFetch<PositionItem[]>(`/positions?tab=${tab}`),
      apiFetch<AssetBalanceBucket[]>('/balances'),
    ])
      .then(([pos, bals]) => {
        setPositions(pos);
        setBalances(bals);
      })
      .catch(() => {
        setPositions([]);
        setBalances([]);
      })
      .finally(() => setLoading(false));
  }, [account, tab, lastSocketTick]);

  if (loadingAuth || loading) {
    return (
      <Card>
        <TableSkeleton rows={5} />
      </Card>
    );
  }

  if (!account) {
    return (
      <Card className="mx-auto max-w-lg">
        <EmptyState
          title={t.nav.myStaking}
          description={`Sign in with your ${EXCHANGE_NAME} account to view your positions and separated asset balances.`}
          actionLabel={t.nav.loginWithExchange}
          onAction={() => router.push('/sso-sandbox')}
        />
      </Card>
    );
  }

  const balanceColumns: Array<ColumnDef<AssetBalanceBucket>> = [
    {
      key: 'asset',
      header: 'Asset',
      render: (b) => (
        <div className="flex items-center gap-2.5">
          <CoinIcon ticker={b.ticker} name={b.name} size={28} />
          <div>
            <p className="font-semibold text-[var(--text)]">{b.ticker}</p>
            <p className="text-xs text-[var(--text-muted)]">{b.name}</p>
          </div>
        </div>
      ),
    },
    {
      key: 'available',
      header: 'Available',
      render: (b) => <span className="tabular-nums">{b.available} {b.ticker}</span>,
    },
    {
      key: 'staked',
      header: 'Staked',
      render: (b) => (
        <span className="font-semibold text-[var(--success)] tabular-nums">
          {b.staked} {b.ticker}
        </span>
      ),
    },
    {
      key: 'pending',
      header: 'Pending Rewards',
      render: (b) => <span className="tabular-nums">{b.pendingRewards} {b.ticker}</span>,
    },
    {
      key: 'unbonding',
      header: 'Unbonding',
      render: (b) => (
        <span className="text-[var(--primary)] tabular-nums">
          {b.unbonding} {b.ticker}
        </span>
      ),
    },
    {
      key: 'returned',
      header: 'Returned',
      render: (b) => <span className="tabular-nums">{b.returned} {b.ticker}</span>,
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (b) => (
        <a
          href={b.depositUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--primary)] hover:underline"
        >
          <span>Deposit</span>
          <ExternalLink className="h-3 w-3" />
        </a>
      ),
    },
  ];

  const positionColumns: Array<ColumnDef<PositionItem>> = [
    {
      key: 'asset',
      header: 'Coin',
      render: (pos) => (
        <Link href={`/staking/${pos.id}`} className="flex items-center gap-2.5 group">
          <CoinIcon ticker={pos.ticker} name={pos.assetName} size={30} />
          <div>
            <p className="font-semibold text-[var(--text)] group-hover:text-[var(--primary)]">
              {pos.ticker}
            </p>
            <p className="text-xs text-[var(--text-muted)]">{pos.assetName}</p>
          </div>
        </Link>
      ),
    },
    {
      key: 'staked',
      header: 'Amount Staked',
      render: (pos) => (
        <div>
          <p className="font-medium tabular-nums">
            {pos.stakedAmount} {pos.ticker}
          </p>
          <p className="text-[11px] text-[var(--text-muted)] tabular-nums">${pos.usdValue}</p>
        </div>
      ),
    },
    {
      key: 'apy',
      header: 'APY',
      render: (pos) => (
        <span className="font-semibold text-[var(--success)] tabular-nums">
          {bpsToPercent(pos.currentApyBps)}%
        </span>
      ),
    },
    {
      key: 'rewards',
      header: 'Rewards Earned',
      render: (pos) => (
        <span className="font-semibold text-[var(--success)] tabular-nums">
          {pos.rewardsEarned} {pos.ticker}
        </span>
      ),
    },
    {
      key: 'start',
      header: 'Start Date',
      render: (pos) => (
        <span className="text-xs text-[var(--text-muted)] tabular-nums">
          {new Date(pos.startDate).toLocaleDateString()}
        </span>
      ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (pos) => <StatusBadge status={pos.status} showHint />,
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (pos) => (
        <Link href={`/staking/${pos.id}`}>
          <Button variant="secondary" size="sm">
            {pos.status === 'ACTIVE' ? 'Manage / Redeem' : 'Details'}
          </Button>
        </Link>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
            {t.nav.myStaking}
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Manage active positions, track unbonding queues, and inspect separated asset balances.
          </p>
        </div>
        <Link href="/explore">
          <Button variant="primary" size="sm">
            <PlusCircle className="h-4 w-4" />
            <span>New Stake</span>
          </Button>
        </Link>
      </div>

      {/* Balances Overview */}
      <Card className="overflow-hidden">
        <div className="border-b border-[var(--border)] px-5 py-4">
          <h2 className="text-sm font-semibold text-[var(--text)]">
            Wallet & Staking Balances ({EXCHANGE_NAME} + Staking)
          </h2>
        </div>
        <DataTable
          rows={balances}
          columns={balanceColumns}
          getKey={(b) => b.assetId}
          renderMobileCard={(b) => (
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <CoinIcon ticker={b.ticker} name={b.name} size={30} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text)]">{b.ticker}</p>
                    <p className="truncate text-[var(--text-muted)]">{b.name}</p>
                  </div>
                </div>
                <a
                  href={b.depositUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap font-semibold text-[var(--primary)]"
                >
                  <span>Deposit</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-2.5 tabular-nums">
                <div className="min-w-0">
                  <span className="text-[var(--text-muted)]">Available: </span>
                  <strong className="break-words">{b.available}</strong>
                </div>
                <div className="min-w-0">
                  <span className="text-[var(--text-muted)]">Staked: </span>
                  <strong className="break-words text-[var(--success)]">{b.staked}</strong>
                </div>
                <div className="min-w-0">
                  <span className="text-[var(--text-muted)]">Pending: </span>
                  <strong className="break-words">{b.pendingRewards}</strong>
                </div>
                <div className="min-w-0">
                  <span className="text-[var(--text-muted)]">Unbonding: </span>
                  <strong className="break-words text-[var(--primary)]">{b.unbonding}</strong>
                </div>
              </div>
            </div>
          )}
        />
      </Card>

      {/* Active & History Positions */}
      <Card className="overflow-hidden">
        <div className="px-4 pt-2 sm:px-6">
          <Tabs
            active={tab}
            onChange={setTab}
            items={[
              { key: 'active', label: t.staking.activeTab },
              { key: 'history', label: t.staking.historyTab },
            ]}
          />
        </div>

        {positions.length === 0 ? (
          <EmptyState
            title={
              tab === 'active'
                ? 'You have no active staking positions.'
                : 'You have no completed or historical positions yet.'
            }
            actionLabel="Start Staking"
            onAction={() => router.push('/explore')}
          />
        ) : (
          <DataTable
            rows={positions}
            columns={positionColumns}
            getKey={(pos) => pos.id}
            renderMobileCard={(pos) => (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <CoinIcon ticker={pos.ticker} name={pos.assetName} size={32} />
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-[var(--text)]">{pos.ticker}</p>
                      <p className="truncate text-[var(--text-muted)]">{pos.assetName}</p>
                    </div>
                  </div>
                  <StatusBadge status={pos.status} showHint />
                </div>

                <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3 tabular-nums">
                  <div className="min-w-0">
                    <p className="text-[var(--text-muted)]">Staked</p>
                    <p className="break-words font-semibold">
                      {pos.stakedAmount} {pos.ticker}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[var(--text-muted)]">Est. APY</p>
                    <p className="font-semibold text-[var(--success)]">
                      {bpsToPercent(pos.currentApyBps)}%
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[var(--text-muted)]">Rewards</p>
                    <p className="break-words font-semibold text-[var(--success)]">
                      {pos.rewardsEarned} {pos.ticker}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-[var(--text-muted)]">Start Date</p>
                    <p>{new Date(pos.startDate).toLocaleDateString()}</p>
                  </div>
                </div>

                <Link href={`/staking/${pos.id}`} className="block">
                  <Button variant="secondary" fullWidth>
                    {pos.status === 'ACTIVE' ? 'Manage / Redeem' : 'View Details'}
                  </Button>
                </Link>
              </div>
            )}
          />
        )}
      </Card>
    </div>
  );
}
