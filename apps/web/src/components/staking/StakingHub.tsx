'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Coins, Sparkles } from 'lucide-react';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { Chip } from '@/components/ui/Chip';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { DataTable, type ColumnDef } from '@/components/ui/DataTable';
import { EmptyState } from '@/components/ui/EmptyState';
import { SearchInput } from '@/components/ui/SearchInput';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { StakeModal } from '@/components/ui/StakeModal';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { Tabs } from '@/components/ui/Tabs';
import { apiFetch, EXCHANGE_NAME, REWARD_DISTRIBUTION_UTC } from '@/lib/api';

export interface PublicAssetRow {
  id: string;
  ticker: string;
  name: string;
  logoUrl?: string | null;
  networkCode: string;
  networkName: string;
  networkUnderMaintenance: boolean;
  maintenanceMessage: string | null;
  stakingType: string;
  grossApyBps: number;
  netApyBps: number;
  platformFeeBps: number;
  minStake: string;
  maxStake: string;
  unbondingHours: number;
  rewardPayoutFrequency?: string;
  isPaused: boolean;
  pauseReason: string | null;
  youHoldThis: boolean;
  isPopular: boolean;
}

interface UserPositionRow {
  id: string;
  assetId: string;
  ticker: string;
  assetName: string;
  networkName: string;
  stakedAmount: string;
  unbondingAmount: string;
  usdValue: string;
  rewardsEarned: string;
  pendingRewards: string;
  currentApyBps: number;
  unbondingHours?: number;
  startDate: string;
  status: string;
  unbondingQueue?: Array<{ estimatedReturnAt: string }>;
}

const DURATION_CHOICES: Array<30 | 60 | 90> = [30, 60, 90];

function formatCoinLimit(raw: string): string {
  const num = Number(raw);
  if (!Number.isFinite(num)) return raw;
  return num.toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 6,
  });
}

export function StakingHub({
  showHero = true,
  initialTab = 'available',
}: {
  showHero?: boolean;
  initialTab?: 'available' | 'my-staking';
}) {
  const router = useRouter();
  const { account, lastSocketTick } = useApp();

  const [tab, setTab] = useState<'available' | 'my-staking'>(initialTab);
  const [assets, setAssets] = useState<PublicAssetRow[]>([]);
  const [loadingAssets, setLoadingAssets] = useState(true);
  const [assetsError, setAssetsError] = useState<string | null>(null);

  const [positions, setPositions] = useState<UserPositionRow[]>([]);
  const [loadingPositions, setLoadingPositions] = useState(false);
  const [positionsError, setPositionsError] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [selectedDurationByAsset, setSelectedDurationByAsset] = useState<
    Record<string, 30 | 60 | 90>
  >({});

  const [stakeModalAssetId, setStakeModalAssetId] = useState<string | null>(null);
  const [stakeModalDuration, setStakeModalDuration] = useState<30 | 60 | 90>(30);

  const loadAssets = useCallback(() => {
    setLoadingAssets(true);
    setAssetsError(null);
    apiFetch<PublicAssetRow[]>('/assets?sort=apy_desc')
      .then(setAssets)
      .catch((e) => setAssetsError(e instanceof Error ? e.message : 'Unable to load staking products.'))
      .finally(() => setLoadingAssets(false));
  }, []);

  const loadPositions = useCallback(() => {
    if (!account) {
      setPositions([]);
      return;
    }
    setLoadingPositions(true);
    setPositionsError(null);
    Promise.all([
      apiFetch<UserPositionRow[]>('/positions?tab=active'),
      apiFetch<UserPositionRow[]>('/positions?tab=history'),
    ])
      .then(([activeList, historyList]) => {
        setPositions([...activeList, ...historyList]);
      })
      .catch((e) =>
        setPositionsError(e instanceof Error ? e.message : 'Unable to load your staking positions.')
      )
      .finally(() => setLoadingPositions(false));
  }, [account]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets, lastSocketTick]);

  useEffect(() => {
    loadPositions();
  }, [loadPositions, lastSocketTick]);

  const maxApyPercent = useMemo(() => {
    if (assets.length === 0) return '0.00';
    const maxBps = Math.max(...assets.map((a) => a.netApyBps));
    return bpsToPercent(maxBps);
  }, [assets]);

  const rewardsScheduleLabel = useMemo(() => {
    const hasDaily = assets.some((a) =>
      (a.rewardPayoutFrequency ?? '').toLowerCase().includes('daily')
    );
    return hasDaily ? REWARD_DISTRIBUTION_UTC : (assets[0]?.rewardPayoutFrequency ?? REWARD_DISTRIBUTION_UTC);
  }, [assets]);

  const filteredAssets = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return assets;
    return assets.filter(
      (a) =>
        a.ticker.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        a.networkName.toLowerCase().includes(q)
    );
  }, [assets, debouncedSearch]);

  const filteredPositions = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return positions;
    return positions.filter(
      (p) =>
        p.ticker.toLowerCase().includes(q) ||
        p.assetName.toLowerCase().includes(q) ||
        p.status.toLowerCase().includes(q)
    );
  }, [positions, debouncedSearch]);

  function openStake(asset: PublicAssetRow) {
    const chosenDays = selectedDurationByAsset[asset.id] ?? 30;
    setStakeModalDuration(chosenDays);
    setStakeModalAssetId(asset.id);
  }

  const assetColumns: Array<ColumnDef<PublicAssetRow>> = [
    {
      key: 'coin',
      header: 'Coin',
      render: (asset) => (
        <Link href={`/explore/${asset.id}`} className="flex min-w-0 items-center gap-3 group">
          <CoinIcon ticker={asset.ticker} name={asset.name} logoUrl={asset.logoUrl} size={32} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-semibold text-[var(--text)] group-hover:text-[var(--primary)]">
                {asset.ticker}
              </span>
              {asset.youHoldThis ? (
                <Badge tone="success">Held</Badge>
              ) : null}
              {asset.isPaused || asset.networkUnderMaintenance ? (
                <Badge tone="warning">Paused</Badge>
              ) : null}
            </div>
            <p className="truncate text-xs text-[var(--text-muted)]">{asset.name}</p>
          </div>
        </Link>
      ),
    },
    {
      key: 'apy',
      header: 'Est. APY',
      render: (asset) => (
        <div>
          <p className="text-[11px] text-[var(--text-muted)]">Up to</p>
          <p className="font-bold text-[var(--success)] tabular-nums">
            {bpsToPercent(asset.netApyBps)}%
          </p>
        </div>
      ),
    },
    {
      key: 'duration',
      header: 'Duration (days)',
      render: (asset) => {
        const selected = selectedDurationByAsset[asset.id] ?? 30;
        return (
          <div className="flex flex-wrap items-center gap-1.5">
            {DURATION_CHOICES.map((days) => (
              <Chip
                key={days}
                active={selected === days}
                onClick={(e?: React.MouseEvent) => {
                  e?.stopPropagation();
                  setSelectedDurationByAsset((prev) => ({ ...prev, [asset.id]: days }));
                }}
              >
                {days}
              </Chip>
            ))}
          </div>
        );
      },
    },
    {
      key: 'minmax',
      header: 'Min / Max',
      render: (asset) => (
        <span className="font-medium text-[var(--text)] tabular-nums">
          {formatCoinLimit(asset.minStake)} / {formatCoinLimit(asset.maxStake)} {asset.ticker}
        </span>
      ),
    },
    {
      key: 'action',
      header: 'Action',
      align: 'right',
      render: (asset) => {
        const disabled = asset.isPaused || asset.networkUnderMaintenance;
        return (
          <Button
            variant="primary"
            size="sm"
            disabled={disabled}
            onClick={() => openStake(asset)}
            className="whitespace-nowrap"
          >
            {disabled ? 'Paused' : 'Stake Now'}
          </Button>
        );
      },
    },
  ];

  const positionColumns: Array<ColumnDef<UserPositionRow>> = [
    {
      key: 'coin',
      header: 'Coin',
      render: (pos) => (
        <Link href={`/staking/${pos.id}`} className="flex items-center gap-3 group">
          <CoinIcon ticker={pos.ticker} name={pos.assetName} size={32} />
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
      key: 'amount',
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
      key: 'duration',
      header: 'Duration',
      render: (pos) => (
        <span className="text-xs text-[var(--text-muted)]">
          Flexible ({Math.round((pos.unbondingHours ?? 24) / 24)}d unbond)
        </span>
      ),
    },
    {
      key: 'dates',
      header: 'Start / End Date',
      render: (pos) => {
        const endIso = pos.unbondingQueue?.[0]?.estimatedReturnAt;
        return (
          <div className="text-xs tabular-nums">
            <p>{new Date(pos.startDate).toLocaleDateString()}</p>
            <p className="text-[var(--text-muted)]">
              {endIso ? new Date(endIso).toLocaleDateString() : 'Flexible'}
            </p>
          </div>
        );
      },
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
            {pos.status === 'ACTIVE' ? 'Redeem' : 'Details'}
          </Button>
        </Link>
      ),
    },
  ];

  return (
    <div>
      <StakeModal
        open={Boolean(stakeModalAssetId)}
        assetId={stakeModalAssetId}
        initialDurationDays={stakeModalDuration}
        onClose={() => setStakeModalAssetId(null)}
        onSuccess={() => {
          loadAssets();
          loadPositions();
        }}
      />

      {/* A) HERO HEADER SECTION */}
      {showHero ? (
        <section
          className="relative overflow-hidden border-b border-[var(--border)]"
          style={{
            background:
              'radial-gradient(ellipse 55% 85% at 92% 25%, rgba(240, 185, 11, 0.14), transparent 70%), linear-gradient(180deg, var(--header-bg) 0%, var(--bg) 100%)',
          }}
        >
          <div className="mx-auto max-w-7xl px-4 py-8 sm:py-11 md:px-6 lg:px-8">
            <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-xl">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F0B90B]/30 bg-[#F0B90B]/15 px-3 py-1 text-xs font-semibold text-[var(--primary)]">
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Earn</span>
                </span>
                <h1 className="mt-3 text-[clamp(1.75rem,4vw,2.5rem)] font-bold tracking-tight text-[var(--text)]">
                  Staking
                </h1>
                <p className="mt-2 text-sm text-[var(--text-muted)] sm:text-base">
                  Earn rewards by staking your crypto assets
                </p>
              </div>

              {/* Right Side: 3 Stat Cards (2+1 grid on small phones, 3 columns from 480px+) */}
              <div className="grid grid-cols-2 gap-3 min-[480px]:grid-cols-3 lg:w-[400px] lg:shrink-0 xl:w-[440px]">
                <StatCard
                  transparent
                  label="Products"
                  value={loadingAssets ? '—' : assets.length}
                />
                <StatCard
                  transparent
                  label="Max APY"
                  value={loadingAssets ? '—' : `${maxApyPercent}%`}
                  valueTone="success"
                />
                <StatCard
                  transparent
                  label="Rewards"
                  value={rewardsScheduleLabel}
                  className="col-span-2 min-[480px]:col-span-1"
                />
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* B) MAIN CARD */}
      <div
        className={
          showHero
            ? 'mx-auto max-w-7xl px-4 pb-6 pt-5 md:px-6 lg:px-8'
            : ''
        }
      >
        <Card className="overflow-hidden">
          {/* Top Bar: Tabs left + Search right */}
          <div className="flex flex-col gap-3 border-b border-[var(--border)] px-4 pt-2 sm:px-6 md:flex-row md:items-center md:justify-between md:py-0">
            <Tabs
              className="border-b-0"
              active={tab}
              onChange={setTab}
              items={[
                { key: 'available', label: 'Available Coins', count: assets.length },
                { key: 'my-staking', label: 'My Staking', count: account ? positions.length : undefined },
              ]}
            />
            <div className="pb-3 md:w-64 md:py-2.5">
              <SearchInput
                value={searchText}
                onChange={setSearchText}
                onDebouncedChange={setDebouncedSearch}
                placeholder="Search coin"
              />
            </div>
          </div>

          {/* C) AVAILABLE COINS TAB */}
          {tab === 'available' ? (
            loadingAssets ? (
              <TableSkeleton rows={5} />
            ) : assetsError ? (
              <EmptyState
                icon="error"
                title="Failed to load staking products"
                description={assetsError}
                actionLabel="Retry"
                onAction={loadAssets}
              />
            ) : filteredAssets.length === 0 ? (
              <EmptyState
                title="No coins found"
                description={
                  debouncedSearch
                    ? `No staking products matched "${debouncedSearch}".`
                    : 'No active staking products are currently available.'
                }
                actionLabel={debouncedSearch ? 'Clear Search' : undefined}
                onAction={
                  debouncedSearch
                    ? () => {
                        setSearchText('');
                        setDebouncedSearch('');
                      }
                    : undefined
                }
              />
            ) : (
              <DataTable
                rows={filteredAssets}
                columns={assetColumns}
                getKey={(a) => a.id}
                renderMobileCard={(asset) => {
                  const selected = selectedDurationByAsset[asset.id] ?? 30;
                  const disabled = asset.isPaused || asset.networkUnderMaintenance;
                  return (
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <Link href={`/explore/${asset.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                          <CoinIcon
                            ticker={asset.ticker}
                            name={asset.name}
                            logoUrl={asset.logoUrl}
                            size={34}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate font-semibold text-[var(--text)]">
                                {asset.ticker}
                              </span>
                            </div>
                            <p className="truncate text-xs text-[var(--text-muted)]">{asset.name}</p>
                          </div>
                        </Link>
                        <div className="shrink-0 text-right">
                          <p className="text-[11px] text-[var(--text-muted)]">Up to</p>
                          <p className="text-base font-bold text-[var(--success)] tabular-nums">
                            {bpsToPercent(asset.netApyBps)}%
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[var(--text-muted)]">Duration (days):</span>
                        <div className="flex gap-1.5">
                          {DURATION_CHOICES.map((days) => (
                            <Chip
                              key={days}
                              active={selected === days}
                              onClick={() =>
                                setSelectedDurationByAsset((prev) => ({
                                  ...prev,
                                  [asset.id]: days,
                                }))
                              }
                            >
                              {days}
                            </Chip>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="text-[var(--text-muted)]">Min / Max:</span>
                        <span className="min-w-0 text-right break-words font-medium text-[var(--text)] tabular-nums">
                          {formatCoinLimit(asset.minStake)} / {formatCoinLimit(asset.maxStake)}{' '}
                          {asset.ticker}
                        </span>
                      </div>

                      <Button
                        variant="primary"
                        fullWidth
                        disabled={disabled}
                        onClick={() => openStake(asset)}
                      >
                        {disabled ? 'Paused' : 'Stake Now'}
                      </Button>
                    </div>
                  );
                }}
              />
            )
          ) : null}

          {/* D) MY STAKING TAB */}
          {tab === 'my-staking' ? (
            !account ? (
              <EmptyState
                title="Log in to view your staking"
                description={`Connect your ${EXCHANGE_NAME} account to inspect active positions, earned rewards, and unbonding timers.`}
                actionLabel="Log In"
                onAction={() => router.push('/sso-sandbox')}
              />
            ) : loadingPositions ? (
              <TableSkeleton rows={4} />
            ) : positionsError ? (
              <EmptyState
                icon="error"
                title="Unable to load positions"
                description={positionsError}
                actionLabel="Retry"
                onAction={loadPositions}
              />
            ) : filteredPositions.length === 0 ? (
              <EmptyState
                title="No staking positions yet"
                description="Choose any coin from Available Coins to start earning daily staking rewards."
                actionLabel="Start Staking"
                onAction={() => setTab('available')}
              />
            ) : (
              <DataTable
                rows={filteredPositions}
                columns={positionColumns}
                getKey={(p) => p.id}
                renderMobileCard={(pos) => (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <CoinIcon ticker={pos.ticker} name={pos.assetName} size={32} />
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[var(--text)]">{pos.ticker}</p>
                          <p className="truncate text-[var(--text-muted)]">{pos.assetName}</p>
                        </div>
                      </div>
                      <StatusBadge status={pos.status} showHint />
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] p-3">
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Staked</p>
                        <p className="break-words font-semibold tabular-nums">
                          {pos.stakedAmount} {pos.ticker}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Est. APY</p>
                        <p className="font-semibold text-[var(--success)] tabular-nums">
                          {bpsToPercent(pos.currentApyBps)}%
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Rewards Earned</p>
                        <p className="break-words font-semibold text-[var(--success)] tabular-nums">
                          {pos.rewardsEarned} {pos.ticker}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Started</p>
                        <p className="tabular-nums">
                          {new Date(pos.startDate).toLocaleDateString()}
                        </p>
                      </div>
                    </div>

                    <Link href={`/staking/${pos.id}`} className="block">
                      <Button variant="secondary" fullWidth>
                        {pos.status === 'ACTIVE' ? 'Redeem / Manage' : 'View Details'}
                      </Button>
                    </Link>
                  </div>
                )}
              />
            )
          ) : null}
        </Card>

        {/* Sub-feature highlights */}
        {showHero ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            <Card className="p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--primary)]">
                <Coins className="h-4 w-4" />
                <span>Exchange Custody Security</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Assets stay protected under your existing {EXCHANGE_NAME} account with 2FA
                confirmation on every stake and unstake.
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--success)]">
                <span>Daily Protocol Yield</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Rewards accrue directly from institutional validators with transparent fee and
                commission tracking.
              </p>
            </Card>
            <Card className="p-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
                <span>Full On-Chain & Audit Logs</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                Inspect live validator uptime, explorer hashes, and unbonding queues anytime from{' '}
                <Link href="/transparency" className="text-[var(--primary)] hover:underline">
                  Transparency
                </Link>
                .
              </p>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  );
}
