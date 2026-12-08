'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import type { BlockchainNetworkView, StakingPoolPublicView } from '@staking/shared';
import { bpsToPercent } from '@staking/shared';
import { useApp } from '@/components/Providers';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CoinIcon } from '@/components/ui/CoinIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { GlossaryTooltip } from '@/components/ui/GlossaryTooltip';
import { SearchInput } from '@/components/ui/SearchInput';
import { CardSkeleton } from '@/components/ui/Skeleton';
import { StakeModal } from '@/components/ui/StakeModal';
import { OnChainStakeModal } from '@/components/wallet/OnChainStakeModal';
import { apiFetch } from '@/lib/api';

interface ExploreAsset {
  id: string;
  ticker: string;
  name: string;
  logoUrl?: string | null;
  networkCode: string;
  networkName: string;
  networkUnderMaintenance: boolean;
  maintenanceMessage: string | null;
  stakingType: string;
  netApyBps: number;
  minStake: string;
  unbondingHours: number;
  referenceUsdPrice?: string | null;
  priceStatus?: string | null;
  priceSource?: string | null;
  change24hPct?: string | null;
  tokenType?: 'NATIVE' | 'CONTRACT';
  tokenStandard?: string;
  allowNewStaking?: boolean;
  activePoolCount?: number;
  isPaused: boolean;
  pauseReason: string | null;
  youHoldThis: boolean;
  isPopular: boolean;
}

export default function ExplorePage() {
  const { t } = useApp();
  const [networks, setNetworks] = useState<BlockchainNetworkView[]>([]);
  const [assets, setAssets] = useState<ExploreAsset[]>([]);
  const [pools, setPools] = useState<StakingPoolPublicView[]>([]);
  const [selectedPool, setSelectedPool] = useState<StakingPoolPublicView | null>(null);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [network, setNetwork] = useState('');
  const [poolModel, setPoolModel] = useState<'ALL' | 'FLEXIBLE' | 'FIXED'>('ALL');
  const [poolDurationDays, setPoolDurationDays] = useState('');
  const [sort, setSort] = useState('apy_desc');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stakeAssetId, setStakeAssetId] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<BlockchainNetworkView[]>('/web3/networks')
      .then(setNetworks)
      .catch(() => setNetworks([]));
  }, []);

  const loadAssets = useCallback(() => {
    setLoading(true);
    setError(null);

    const assetParams = new URLSearchParams();
    if (debouncedSearch.trim()) assetParams.set('search', debouncedSearch.trim());
    if (network) assetParams.set('network', network);
    if (poolModel !== 'ALL') assetParams.set('type', poolModel);
    assetParams.set('sort', sort);

    const poolParams = new URLSearchParams();
    if (debouncedSearch.trim()) poolParams.set('search', debouncedSearch.trim());
    if (network) poolParams.set('network', network);
    if (poolModel !== 'ALL') poolParams.set('lock', poolModel.toLowerCase());
    if (poolDurationDays) poolParams.set('durationDays', poolDurationDays);
    if (sort === 'apy_desc') poolParams.set('sort', 'apy_desc');

    Promise.all([
      apiFetch<ExploreAsset[]>(`/assets?${assetParams.toString()}`),
      apiFetch<StakingPoolPublicView[]>(`/web3/pools?${poolParams.toString()}`).catch(() => []),
    ])
      .then(([a, p]) => {
        setAssets(a);
        setPools(p);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Unable to load assets.'))
      .finally(() => setLoading(false));
  }, [debouncedSearch, network, poolModel, poolDurationDays, sort]);

  useEffect(() => {
    loadAssets();
  }, [loadAssets]);

  return (
    <div className="space-y-6">
      <StakeModal
        open={Boolean(stakeAssetId)}
        assetId={stakeAssetId}
        onClose={() => setStakeAssetId(null)}
        onSuccess={loadAssets}
      />
      <OnChainStakeModal
        open={Boolean(selectedPool)}
        pool={selectedPool}
        action="STAKE"
        onClose={() => setSelectedPool(null)}
        onSubmitted={loadAssets}
      />

      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[var(--text)] sm:text-3xl">
          {t.explore.title}
        </h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{t.explore.subtitle}</p>
      </div>

      {/* Dynamic Search, Network, Pool Model, Duration & Sort */}
      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
        <div className="sm:col-span-2">
          <SearchInput
            value={search}
            onChange={setSearch}
            onDebouncedChange={setDebouncedSearch}
            placeholder={t.explore.searchPlaceholder}
          />
        </div>

        <select
          aria-label="Filter by blockchain network"
          value={network}
          onChange={(e) => setNetwork(e.target.value)}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="">All Networks ({networks.length})</option>
          {networks.map((n) => (
            <option key={n.id} value={n.code}>
              {n.name} ({n.networkType}){n.isTestnet ? ' · Testnet' : ''}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by staking model"
          value={poolModel}
          onChange={(e) => setPoolModel(e.target.value as 'ALL' | 'FLEXIBLE' | 'FIXED')}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="ALL">All Models</option>
          <option value="FLEXIBLE">Flexible Pools</option>
          <option value="FIXED">Fixed-Term Pools</option>
        </select>

        <select
          aria-label="Filter by lock duration"
          value={poolDurationDays}
          onChange={(e) => setPoolDurationDays(e.target.value)}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="">Any Duration</option>
          <option value="0">Flexible (0d)</option>
          <option value="7">7 Days</option>
          <option value="30">30 Days</option>
          <option value="90">90 Days</option>
        </select>

        <select
          aria-label="Sort staking products"
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          className="min-h-[44px] sm:min-h-[38px] w-full min-w-0 rounded-md border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)] focus:border-[var(--primary)] focus:outline-none"
        >
          <option value="apy_desc">Sort: Highest Est. APY</option>
          <option value="min_asc">Sort: Lowest Min Stake</option>
          <option value="unbonding_asc">Sort: Shortest Unbonding</option>
        </select>
      </Card>

      {/* Non-Custodial Dynamic Smart-Contract Staking Pools */}
      {pools.length > 0 ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--primary)]">
              Non-Custodial On-Chain Staking Pools ({pools.length})
            </h2>
            <span className="text-[11px] text-[var(--text-muted)]">
              Connected directly to admin-verified smart contracts
            </span>
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {pools.map((pool) => {
              const lockDays = Math.round(pool.lockDurationSec / 86400);
              const canOpenStake =
                pool.allowNewStaking &&
                pool.status === 'ACTIVE' &&
                pool.networkStatus !== 'MAINTENANCE';
              return (
                <Card key={pool.id} hover className="flex flex-col justify-between p-5">
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <CoinIcon
                          ticker={pool.tokenSymbol}
                          name={pool.tokenName}
                          logoUrl={pool.poolLogoUrl ?? pool.tokenLogoUrl}
                          size={36}
                        />
                        <div className="min-w-0">
                          <h3 className="break-words text-base font-bold">{pool.poolName}</h3>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {pool.tokenSymbol} · {pool.networkName}{' '}
                            {pool.isTestnet ? '(Testnet)' : ''}
                          </p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1">
                        <Badge tone={pool.status === 'ACTIVE' ? 'success' : 'warning'}>
                          {pool.status}
                        </Badge>
                        <Badge tone="muted">{pool.stakingModel}</Badge>
                      </div>
                    </div>

                    {pool.poolDescription ? (
                      <p className="mt-2 line-clamp-2 text-[11px] text-[var(--text-muted)]">
                        {pool.poolDescription}
                      </p>
                    ) : null}

                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <Badge
                        tone={
                          pool.contractVerificationStatus === 'COMPATIBLE'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {pool.contractVerificationStatus === 'COMPATIBLE'
                          ? 'Contract Verified'
                          : pool.contractVerificationStatus}
                      </Badge>
                      {pool.tiers.length > 0 ? (
                        <Badge tone="primary">{pool.tiers.length} Tiers</Badge>
                      ) : null}
                    </div>

                    <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[var(--border)] pt-3 text-xs min-[380px]:grid-cols-3">
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Est. APY</p>
                        <p className="font-bold text-[var(--success)] tabular-nums">
                          {bpsToPercent(pool.estimatedApyBps)}%
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">Term</p>
                        <p className="break-words font-semibold">
                          {lockDays > 0 ? `${lockDays}d Fixed` : 'Flexible'}
                        </p>
                      </div>
                      <div className="min-w-0 col-span-2 min-[380px]:col-span-1">
                        <p className="text-[var(--text-muted)]">Rewards</p>
                        <p className="break-words font-semibold">
                          {pool.rewardTokenSymbol ?? pool.tokenSymbol}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Link href={`/explore/${pool.assetId}`}>
                      <Button variant="secondary" size="sm" fullWidth>
                        Coin & Rules
                      </Button>
                    </Link>
                    <Button
                      variant="primary"
                      size="sm"
                      fullWidth
                      disabled={!canOpenStake}
                      onClick={() => setSelectedPool(pool)}
                    >
                      {canOpenStake ? 'Stake On-Chain' : 'Paused'}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Published Coins Directory */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--text)]">
            Supported Coins & Staking Markets ({assets.length})
          </h2>
        </div>

        {loading ? (
          <CardSkeleton count={6} />
        ) : error ? (
          <Card>
            <EmptyState
              icon="error"
              title="Failed to load staking assets"
              description={error}
              actionLabel="Retry"
              onAction={loadAssets}
            />
          </Card>
        ) : assets.length === 0 ? (
          <Card>
            <EmptyState
              title="No coins found"
              description="No staking assets matched your search. Clear filters to view all supported assets."
              actionLabel="Clear Filters"
              onAction={() => {
                setSearch('');
                setDebouncedSearch('');
                setNetwork('');
                setPoolModel('ALL');
                setPoolDurationDays('');
              }}
            />
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {assets.map((asset) => {
              const stakingAllowed = asset.allowNewStaking !== false;
              const disabled = asset.isPaused || asset.networkUnderMaintenance || !stakingAllowed;
              const hasLivePrice =
                asset.priceStatus === 'LIVE' &&
                asset.referenceUsdPrice &&
                Number(asset.referenceUsdPrice) > 0;
              const changeNum =
                asset.change24hPct !== null && asset.change24hPct !== undefined
                  ? Number(asset.change24hPct)
                  : null;

              return (
                <Card
                  key={asset.id}
                  hover={!asset.networkUnderMaintenance}
                  className={`flex flex-col justify-between p-5 ${
                    asset.isPaused || asset.networkUnderMaintenance ? 'opacity-70' : ''
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/explore/${asset.id}`}
                        className="flex min-w-0 flex-1 items-center gap-3 group"
                      >
                        <CoinIcon
                          ticker={asset.ticker}
                          name={asset.name}
                          logoUrl={asset.logoUrl}
                          size={40}
                        />
                        <div className="min-w-0">
                          <h2 className="truncate text-base font-bold text-[var(--text)] group-hover:text-[var(--primary)]">
                            {asset.name}
                          </h2>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {asset.ticker} • {asset.networkName}
                          </p>
                        </div>
                      </Link>
                      <Badge tone="muted">{asset.tokenStandard ?? asset.stakingType}</Badge>
                    </div>

                    {/* Market Quote Row */}
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs">
                      <span className="text-[var(--text-muted)]">Market Price</span>
                      {hasLivePrice ? (
                        <div className="flex items-center gap-1.5 tabular-nums">
                          <span className="font-semibold text-[var(--text)]">
                            ${Number(asset.referenceUsdPrice).toLocaleString(undefined, {
                              maximumFractionDigits: 6,
                            })}
                          </span>
                          {changeNum !== null && Number.isFinite(changeNum) ? (
                            <span
                              className={
                                changeNum >= 0
                                  ? 'text-[11px] font-semibold text-[var(--success)]'
                                  : 'text-[11px] font-semibold text-[var(--danger)]'
                              }
                            >
                              {changeNum >= 0 ? '+' : ''}
                              {changeNum.toFixed(2)}%
                            </span>
                          ) : null}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">
                          Market Data Unavailable
                        </span>
                      )}
                    </div>

                    {/* Badges */}
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {asset.youHoldThis ? (
                        <Badge tone="success">{t.explore.youHoldThis}</Badge>
                      ) : null}
                      {asset.isPopular ? (
                        <Badge tone="primary">{t.explore.popular}</Badge>
                      ) : null}
                      {(asset.activePoolCount ?? 0) > 0 ? (
                        <Badge tone="success">{asset.activePoolCount} On-Chain Pool(s)</Badge>
                      ) : null}
                      {!stakingAllowed ? (
                        <Badge tone="warning">No Staking Enabled</Badge>
                      ) : asset.isPaused || asset.networkUnderMaintenance ? (
                        <Badge tone="warning">{t.explore.paused}</Badge>
                      ) : null}
                    </div>

                    {/* Core Metrics */}
                    <div className="mt-4 grid grid-cols-2 gap-2.5 border-t border-[var(--border)] pt-3 text-xs min-[380px]:grid-cols-3">
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-0.5 text-[var(--text-muted)]">
                          <span>{t.explore.estApy}</span>
                          <GlossaryTooltip term="apy" />
                        </p>
                        <p className="mt-0.5 text-base font-bold tabular-nums text-[var(--success)]">
                          {bpsToPercent(asset.netApyBps)}%
                        </p>
                      </div>
                      <div className="min-w-0">
                        <p className="text-[var(--text-muted)]">{t.explore.minStake}</p>
                        <p className="mt-0.5 break-words font-semibold tabular-nums">
                          {Number(asset.minStake).toLocaleString(undefined, {
                            maximumFractionDigits: 4,
                          })}{' '}
                          {asset.ticker}
                        </p>
                      </div>
                      <div className="min-w-0 col-span-2 min-[380px]:col-span-1">
                        <p className="flex flex-wrap items-center gap-0.5 text-[var(--text-muted)]">
                          <span>{t.explore.unbondingPeriod}</span>
                          <GlossaryTooltip term="unbonding" />
                        </p>
                        <p className="mt-0.5 break-words font-semibold tabular-nums">
                          {Math.round(asset.unbondingHours / 24)}d ({asset.unbondingHours}h)
                        </p>
                      </div>
                    </div>

                    {asset.isPaused || asset.networkUnderMaintenance ? (
                      <p className="mt-3 rounded-md border border-[#F0B90B]/30 bg-[#F0B90B]/10 p-2 text-[11px] text-[var(--primary)]">
                        {asset.pauseReason ?? asset.maintenanceMessage ?? 'Temporarily unavailable.'}
                      </p>
                    ) : null}
                  </div>

                  <div className="mt-4 grid grid-cols-2 gap-2">
                    <Link href={`/explore/${asset.id}`}>
                      <Button variant="secondary" size="sm" fullWidth>
                        Details & Pools
                      </Button>
                    </Link>
                    <Button
                      variant="primary"
                      size="sm"
                      fullWidth
                      disabled={disabled}
                      onClick={() => setStakeAssetId(asset.id)}
                    >
                      {!stakingAllowed
                        ? 'Explore Only'
                        : asset.isPaused || asset.networkUnderMaintenance
                          ? 'Paused'
                          : t.explore.stakeNow}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
