'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Globe,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { ExchangeCompatibilityReport, ExchangeProviderSummary } from '@staking/shared';
import { useAdmin } from '@/components/admin/AdminContext';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card, StatCard } from '@/components/ui/Card';
import { TableSkeleton } from '@/components/ui/Skeleton';
import { apiFetch } from '@/lib/api';

interface OverviewResponse {
  summary: {
    totalConfigured: number;
    approvedCount: number;
    enabledCount: number;
    onlineCount: number;
    degradedOrOfflineCount: number;
    wsConnectedCount: number;
    totalTrackedPairs: number;
    discoveryRunsLogged: number;
  };
  settings: {
    activeMode: 'SINGLE' | 'PREFERRED_FALLBACK' | 'MULTI_COMPARISON';
    preferredProviderSlug: string;
    aggregateEnabled: boolean;
    aggregateOutlierPct: number;
    restSyncIntervalSec: number;
    candleSyncIntervalSec: number;
    healthCheckIntervalSec: number;
    discoveryIntervalHours: number;
    staleThresholdSec: number;
    retentionDays: number;
  };
  providers: ExchangeProviderSummary[];
  recentLogs: Array<{
    id: string;
    syncType: string;
    status: string;
    pairsSynced: number;
    durationMs: number;
    endpointCalled: string | null;
    errorMessage: string | null;
    createdAt: string;
    provider?: { slug: string; name: string } | null;
  }>;
  discoveryLogs: Array<{
    id: string;
    providerSlug: string;
    providerName: string;
    docsUrl: string;
    restBaseUrl: string;
    wsBaseUrl: string | null;
    classification: string;
    approvalStatus: 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';
    reportJson: ExchangeCompatibilityReport;
    failureReason: string | null;
    discoveredAt: string;
  }>;
}

function classBadgeTone(classification: string): 'success' | 'warning' | 'danger' | 'muted' {
  if (classification === 'FULLY_COMPATIBLE') return 'success';
  if (classification === 'PARTIALLY_COMPATIBLE' || classification === 'REST_ONLY' || classification === 'WEBSOCKET_ONLY') {
    return 'warning';
  }
  return 'danger';
}

function healthTone(health: string): 'success' | 'warning' | 'danger' | 'muted' {
  if (health === 'ONLINE') return 'success';
  if (health === 'DEGRADED' || health === 'RATE_LIMITED') return 'warning';
  return 'danger';
}

interface Web3MarketOverview {
  tokenMarkets: Array<{
    id: string;
    ticker: string;
    name: string;
    networkName: string;
    isTestnet: boolean;
    priceUsd: string;
    priceStatus: string;
    marketDataSource: string | null;
    coingeckoId: string | null;
    marketPairSymbol: string | null;
    priceSyncedAt: string | null;
  }>;
  failedTokenVerifications: Array<{
    id: string;
    contractInput: string;
    message: string;
    createdAt: string;
  }>;
  rpcErrors: Array<{
    id: string;
    networkName: string;
    label: string;
    lastError: string | null;
    lastCheckedAt: string | null;
  }>;
  pendingOrUnsupportedPools: Array<{
    id: string;
    poolName: string;
    contractAddress: string;
    contractVerificationStatus: string;
  }>;
}

export default function AdminExchangesPage() {
  const { notify } = useAdmin();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [web3Overview, setWeb3Overview] = useState<Web3MarketOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'directory' | 'discovery' | 'logs' | 'custom' | 'integrations'>('directory');
  const [search, setSearch] = useState('');
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [runningDiscovery, setRunningDiscovery] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  const [settingsForm, setSettingsForm] = useState<OverviewResponse['settings'] | null>(null);
  const [customForm, setCustomForm] = useState({
    slug: '',
    name: '',
    docsUrl: '',
    restBaseUrl: '',
    wsBaseUrl: '',
    probeTickerPath: '',
    testSymbol: 'BTCUSDT',
    rateLimitRpm: 300,
  });

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [res, web3Res] = await Promise.all([
        apiFetch<OverviewResponse>('/admin/exchanges/overview'),
        apiFetch<Web3MarketOverview>('/admin/web3/market-overview').catch(() => null),
      ]);
      setData(res);
      setWeb3Overview(web3Res);
      setSettingsForm(res.settings);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load exchange control center');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function saveGlobalSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      await apiFetch('/admin/exchanges/settings', {
        method: 'PATCH',
        body: JSON.stringify(settingsForm),
      });
      notify('success', 'Global market routing & synchronization settings updated.');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to update settings');
    } finally {
      setSavingSettings(false);
    }
  }

  async function toggleProvider(p: ExchangeProviderSummary) {
    setBusySlug(p.slug);
    try {
      await apiFetch(`/admin/exchanges/providers/${p.slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ isEnabled: !p.isEnabled }),
      });
      notify('success', `${p.name} ${p.isEnabled ? 'disabled' : 'enabled'}.`);
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Update failed');
    } finally {
      setBusySlug(null);
    }
  }

  async function setDefaultProvider(p: ExchangeProviderSummary) {
    setBusySlug(p.slug);
    try {
      await apiFetch(`/admin/exchanges/providers/${p.slug}`, {
        method: 'PATCH',
        body: JSON.stringify({ isDefault: true, isEnabled: true, isApproved: true }),
      });
      notify('success', `${p.name} is now the default preferred exchange.`);
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to set default');
    } finally {
      setBusySlug(null);
    }
  }

  async function testProvider(slug: string) {
    setBusySlug(slug);
    try {
      const res = await apiFetch<{ classification: string; restLatencyMs: number | null; wsOk: boolean }>(
        `/admin/exchanges/providers/${slug}/test`,
        { method: 'POST' },
      );
      notify(
        'success',
        `${slug.toUpperCase()} probed: ${res.classification} (${res.restLatencyMs ?? '—'}ms REST, WS ${res.wsOk ? 'OK' : 'N/A'})`,
      );
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Connectivity test failed');
    } finally {
      setBusySlug(null);
    }
  }

  async function syncProvider(slug: string) {
    setBusySlug(slug);
    try {
      const res = await apiFetch<{ pairsCount: number; tickersUpdated: number }>(
        `/admin/exchanges/providers/${slug}/sync`,
        { method: 'POST' },
      );
      notify('success', `Synced ${res.tickersUpdated} tickers and ${res.pairsCount} pairs for ${slug.toUpperCase()}.`);
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setBusySlug(null);
    }
  }

  async function runDiscoverySweep() {
    setRunningDiscovery(true);
    try {
      const res = await apiFetch<{ count: number }>('/admin/exchanges/discover', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      notify('success', `Autonomous discovery tested ${res.count} exchanges with live REST/WS validation.`);
      setTab('discovery');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Discovery run failed');
    } finally {
      setRunningDiscovery(false);
    }
  }

  async function reviewDiscovery(id: string, decision: 'APPROVE' | 'REJECT', enableImmediately: boolean) {
    try {
      await apiFetch(`/admin/exchanges/discovery/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, enableImmediately }),
      });
      notify('success', `Discovery report ${decision === 'APPROVE' ? 'approved' : 'rejected'}.`);
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Review action failed');
    }
  }

  async function submitCustomCandidate(e: React.FormEvent) {
    e.preventDefault();
    try {
      const report = await apiFetch<ExchangeCompatibilityReport>('/admin/exchanges/discover/custom', {
        method: 'POST',
        body: JSON.stringify({
          ...customForm,
          wsBaseUrl: customForm.wsBaseUrl.trim() || null,
        }),
      });
      notify('success', `Probed ${report.name}: ${report.classification}`);
      setTab('discovery');
      await loadOverview();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Custom candidate probe failed');
    }
  }

  const filteredProviders = (data?.providers ?? []).filter((p) => {
    const q = search.trim().toLowerCase();
    return !q || p.name.toLowerCase().includes(q) || p.slug.includes(q) || p.classification.toLowerCase().includes(q);
  });

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--primary)]/30 bg-[var(--primary)]/10 px-3 py-0.5 text-[11px] font-medium text-[var(--primary)]">
            <Globe className="h-3.5 w-3.5" />
            <span>Multi-Exchange Control Center</span>
          </div>
          <h1 className="mt-2 text-2xl font-bold tracking-tight">Exchange APIs & Discovery</h1>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Manage real-time public market feeds, preferred/fallback routing, WebSocket streams, and autonomous exchange discovery.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void apiFetch('/admin/exchanges/sync-all', { method: 'POST' }).then(() => loadOverview())}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Sync All Now</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={runningDiscovery}
            onClick={() => void runDiscoverySweep()}
          >
            <Play className="h-3.5 w-3.5" />
            <span>{runningDiscovery ? 'Probing Exchanges...' : 'Run Exchange Discovery'}</span>
          </Button>
        </div>
      </div>

      {/* Overview KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <StatCard
          label="Configured Providers"
          value={data?.summary.totalConfigured ?? '—'}
          hint={`${data?.summary.approvedCount ?? 0} approved`}
        />
        <StatCard
          label="Enabled Feeds"
          value={data?.summary.enabledCount ?? '—'}
          valueTone="primary"
        />
        <StatCard
          label="Online / Healthy"
          value={data?.summary.onlineCount ?? '—'}
          valueTone="success"
          hint={`${data?.summary.degradedOrOfflineCount ?? 0} degraded/offline`}
        />
        <StatCard
          label="Live WebSockets"
          value={data?.summary.wsConnectedCount ?? '—'}
          valueTone="success"
        />
        <StatCard
          label="Tracked Pairs"
          value={data?.summary.totalTrackedPairs ?? '—'}
          hint={`${data?.summary.discoveryRunsLogged ?? 0} discovery logs`}
        />
      </div>

      {/* Global Routing & Intervals Config */}
      {settingsForm ? (
        <Card className="p-4">
          <form onSubmit={saveGlobalSettings} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-[var(--primary)]" />
                <h2 className="text-sm font-semibold">Global Market Routing & Sync Policy</h2>
              </div>
              <Button type="submit" variant="primary" size="sm" disabled={savingSettings}>
                {savingSettings ? 'Saving...' : 'Save Policy'}
              </Button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block text-xs">
                <span className="text-[var(--text-muted)]">Routing Mode</span>
                <select
                  value={settingsForm.activeMode}
                  onChange={(e) =>
                    setSettingsForm({
                      ...settingsForm,
                      activeMode: e.target.value as OverviewResponse['settings']['activeMode'],
                    })
                  }
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs"
                >
                  <option value="PREFERRED_FALLBACK">Preferred + Fallback</option>
                  <option value="SINGLE">Single Exchange</option>
                  <option value="MULTI_COMPARISON">Multi-Exchange Compare</option>
                </select>
              </label>

              <label className="block text-xs">
                <span className="text-[var(--text-muted)]">Preferred Exchange</span>
                <select
                  value={settingsForm.preferredProviderSlug}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, preferredProviderSlug: e.target.value })
                  }
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs"
                >
                  {(data?.providers ?? []).map((p) => (
                    <option key={p.slug} value={p.slug}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs">
                <span className="text-[var(--text-muted)]">REST Sync Interval (sec)</span>
                <input
                  type="number"
                  min={10}
                  max={3600}
                  value={settingsForm.restSyncIntervalSec}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, restSyncIntervalSec: Number(e.target.value) })
                  }
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs"
                />
              </label>

              <label className="block text-xs">
                <span className="text-[var(--text-muted)]">Outlier Filter (%)</span>
                <input
                  type="number"
                  step="0.5"
                  min={0.5}
                  max={50}
                  value={settingsForm.aggregateOutlierPct}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, aggregateOutlierPct: Number(e.target.value) })
                  }
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2.5 text-xs"
                />
              </label>

              <label className="flex items-center gap-2 pt-5 text-xs">
                <input
                  type="checkbox"
                  checked={settingsForm.aggregateEnabled}
                  onChange={(e) =>
                    setSettingsForm({ ...settingsForm, aggregateEnabled: e.target.checked })
                  }
                />
                <span>Enable Reference Aggregate</span>
              </label>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Section Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2">
        {[
          { id: 'directory', label: 'Exchange Directory' },
          { id: 'discovery', label: 'Discovery & Compatibility' },
          { id: 'logs', label: 'Sync & Health Logs' },
          { id: 'custom', label: 'Probe New Candidate' },
          { id: 'integrations', label: 'Token Markets & Web3 Health' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              tab === t.id
                ? 'bg-[var(--primary)] text-[var(--primary-text)]'
                : 'bg-[var(--chip)] text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: Exchange Directory */}
      {tab === 'directory' ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Registered Exchange Adapters ({filteredProviders.length})</h2>
            <div className="relative w-full sm:w-auto">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[var(--text-muted)]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter exchange..."
                className="h-9 sm:h-8 w-full sm:w-52 rounded-md border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 text-xs outline-none focus:border-[var(--primary)]"
              />
            </div>
          </div>

          {loading ? (
            <TableSkeleton rows={6} />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th className="py-2.5 pr-3 font-normal">Exchange</th>
                    <th className="px-2 py-2.5 font-normal">Classification</th>
                    <th className="px-2 py-2.5 font-normal">Health / WS</th>
                    <th className="px-2 py-2.5 text-right font-normal">Latency</th>
                    <th className="px-2 py-2.5 text-right font-normal">Pairs</th>
                    <th className="px-2 py-2.5 text-right font-normal">Priority</th>
                    <th className="py-2.5 pl-3 text-right font-normal">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {filteredProviders.map((p) => (
                    <tr key={p.id} className="hover:bg-[var(--panel-hover)]">
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[var(--text)]">{p.name}</span>
                          {p.isDefault ? <Badge tone="primary">Default</Badge> : null}
                        </div>
                        <a
                          href={p.docsUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--primary)]"
                        >
                          <span className="break-all">{p.restBaseUrl}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      </td>

                      <td className="whitespace-nowrap px-2 py-3">
                        <Badge tone={classBadgeTone(p.classification)}>
                          {p.classification.replace(/_/g, ' ')}
                        </Badge>
                      </td>

                      <td className="px-2 py-3">
                        <div className="flex flex-wrap gap-1">
                          <Badge tone={healthTone(p.healthStatus)} dot>
                            {p.healthStatus}
                          </Badge>
                          <Badge tone={p.wsStatus === 'LIVE' ? 'success' : 'muted'}>
                            WS: {p.wsStatus}
                          </Badge>
                        </div>
                      </td>

                      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">
                        {p.latencyMs !== null ? `${p.latencyMs}ms` : '—'}
                      </td>

                      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">{p.pairsCount}</td>

                      <td className="whitespace-nowrap px-2 py-3 text-right tabular-nums">#{p.priority}</td>

                      <td className="py-3 pl-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            variant={p.isEnabled ? 'secondary' : 'primary'}
                            size="sm"
                            disabled={busySlug === p.slug}
                            onClick={() => void toggleProvider(p)}
                          >
                            {p.isEnabled ? 'Disable' : 'Enable'}
                          </Button>
                          {!p.isDefault ? (
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={busySlug === p.slug}
                              onClick={() => void setDefaultProvider(p)}
                            >
                              Set Default
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busySlug === p.slug}
                            onClick={() => void testProvider(p.slug)}
                          >
                            Test
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={busySlug === p.slug}
                            onClick={() => void syncProvider(p.slug)}
                          >
                            Sync
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      ) : null}

      {/* TAB 2: Autonomous Discovery & Compatibility Reports */}
      {tab === 'discovery' ? (
        <Card className="p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Latest Autonomous Discovery Reports ({data?.discoveryLogs.length ?? 0})
            </h2>
            <span className="text-xs text-[var(--text-muted)]">
              Newly discovered providers require explicit Super Admin approval before entering production pool.
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Exchange</th>
                  <th className="px-2 py-2 font-normal">Classification</th>
                  <th className="px-2 py-2 font-normal">REST / WS Verified</th>
                  <th className="px-2 py-2 font-normal">Governance</th>
                  <th className="px-2 py-2 font-normal">Notes / Failure Reason</th>
                  <th className="py-2 pl-3 text-right font-normal">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(data?.discoveryLogs ?? []).map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--panel-hover)]">
                    <td className="py-3 pr-3">
                      <div className="font-semibold">{log.providerName}</div>
                      <div className="break-all text-[11px] text-[var(--text-muted)]">{log.restBaseUrl}</div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <Badge tone={classBadgeTone(log.classification)}>
                        {log.classification.replace(/_/g, ' ')}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3 tabular-nums">
                      <div>
                        REST: {log.reportJson?.restStatusCode ?? '—'} ({log.reportJson?.restLatencyMs ?? '—'}ms)
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        WS: {log.reportJson?.wsConnected ? 'OK' : 'N/A'} · Pairs: {log.reportJson?.pairsDiscovered ?? 0}
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      <Badge
                        tone={
                          log.approvalStatus === 'APPROVED'
                            ? 'success'
                            : log.approvalStatus === 'REJECTED'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {log.approvalStatus}
                      </Badge>
                    </td>
                    <td className="px-2 py-3 text-[11px] text-[var(--text-muted)]" title={log.failureReason ?? ''}>
                      <div className="max-w-xs truncate">
                        {log.failureReason || 'Verified clean response'}
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void reviewDiscovery(log.id, 'APPROVE', true)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Approve</span>
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          onClick={() => void reviewDiscovery(log.id, 'REJECT', false)}
                        >
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Reject</span>
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* TAB 3: Sync & Health Logs */}
      {tab === 'logs' ? (
        <Card className="p-4">
          <div className="mb-3 flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--primary)]" />
            <h2 className="text-sm font-semibold">Recent Synchronization & Health Check Logs</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[740px] text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                  <th className="py-2 pr-3 font-normal">Timestamp</th>
                  <th className="px-2 py-2 font-normal">Provider</th>
                  <th className="px-2 py-2 font-normal">Type</th>
                  <th className="px-2 py-2 font-normal">Status</th>
                  <th className="px-2 py-2 text-right font-normal">Count</th>
                  <th className="px-2 py-2 text-right font-normal">Duration</th>
                  <th className="py-2 pl-3 font-normal">Message</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {(data?.recentLogs ?? []).map((log) => (
                  <tr key={log.id} className="hover:bg-[var(--panel-hover)]">
                    <td className="whitespace-nowrap py-2.5 pr-3 tabular-nums text-[var(--text-muted)]">
                      {new Date(log.createdAt).toLocaleString()}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 font-medium">{log.provider?.name ?? 'System Discovery'}</td>
                    <td className="whitespace-nowrap px-2 py-2.5">{log.syncType}</td>
                    <td className="whitespace-nowrap px-2 py-2.5">
                      <Badge tone={log.status === 'SUCCESS' ? 'success' : 'danger'}>{log.status}</Badge>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">{log.pairsSynced}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums">{log.durationMs}ms</td>
                    <td className="py-2.5 pl-3 text-[var(--text-muted)]">
                      <div className="max-w-xs truncate">
                        {log.errorMessage || log.endpointCalled || 'OK'}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {/* TAB 4: Probe Custom Candidate */}
      {tab === 'custom' ? (
        <Card className="p-5">
          <form onSubmit={submitCustomCandidate} className="max-w-2xl space-y-4">
            <div className="flex items-center gap-2">
              <Plus className="h-4 w-4 text-[var(--primary)]" />
              <h2 className="text-sm font-semibold">Evaluate Official Public Exchange Endpoint Candidate</h2>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Enter official public documentation and market ticker endpoint details to validate compatibility before approving an integration.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs">
                <span>Slug (e.g. deribit)</span>
                <input
                  required
                  value={customForm.slug}
                  onChange={(e) => setCustomForm({ ...customForm, slug: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
              <label className="text-xs">
                <span>Display Name</span>
                <input
                  required
                  value={customForm.name}
                  onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
              <label className="text-xs sm:col-span-2">
                <span>Official API Docs URL</span>
                <input
                  required
                  type="url"
                  value={customForm.docsUrl}
                  onChange={(e) => setCustomForm({ ...customForm, docsUrl: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
              <label className="text-xs">
                <span>REST Base URL</span>
                <input
                  required
                  type="url"
                  value={customForm.restBaseUrl}
                  onChange={(e) => setCustomForm({ ...customForm, restBaseUrl: e.target.value })}
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
              <label className="text-xs">
                <span>Ticker Probe Path (starts with /)</span>
                <input
                  required
                  value={customForm.probeTickerPath}
                  onChange={(e) => setCustomForm({ ...customForm, probeTickerPath: e.target.value })}
                  placeholder="/api/v1/ticker?symbol=BTCUSDT"
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
              <label className="text-xs sm:col-span-2">
                <span>Optional Public WebSocket URL</span>
                <input
                  value={customForm.wsBaseUrl}
                  onChange={(e) => setCustomForm({ ...customForm, wsBaseUrl: e.target.value })}
                  placeholder="wss://ws.exchange.com/public"
                  className="mt-1 h-9 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-3"
                />
              </label>
            </div>
            <Button type="submit" variant="primary" size="md">
              <ShieldCheck className="h-4 w-4" />
              <span>Run Live Compatibility Probe</span>
            </Button>
          </form>
        </Card>
      ) : null}

      {/* TAB 5: Token Market Data, RPC Errors & Pool Health */}
      {tab === 'integrations' ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-4">
              <h2 className="text-sm font-semibold">RPC Endpoints with Recent Errors</h2>
              {web3Overview?.rpcErrors.length ? (
                <div className="mt-3 space-y-2 text-xs">
                  {web3Overview.rpcErrors.map((err) => (
                    <div
                      key={err.id}
                      className="rounded border border-[var(--danger)]/30 bg-[var(--danger)]/10 p-2.5"
                    >
                      <p className="font-semibold">
                        {err.networkName} ({err.label})
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--danger)]">{err.lastError}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs text-[var(--success)]">
                  All configured blockchain RPC endpoints are healthy.
                </p>
              )}
            </Card>

            <Card className="p-4">
              <h2 className="text-sm font-semibold">Pending / Unsupported Staking Pools</h2>
              {web3Overview?.pendingOrUnsupportedPools.length ? (
                <div className="mt-3 space-y-2 text-xs">
                  {web3Overview.pendingOrUnsupportedPools.map((pool) => (
                    <div
                      key={pool.id}
                      className="rounded border border-[var(--border)] bg-[var(--bg)] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold">{pool.poolName}</span>
                        <Badge tone="warning">{pool.contractVerificationStatus}</Badge>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                        {pool.contractAddress}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs text-[var(--success)]">
                  No pending or incompatible staking contracts flagged.
                </p>
              )}
            </Card>

            <Card className="p-4">
              <h2 className="text-sm font-semibold">Failed Token Verifications</h2>
              {web3Overview?.failedTokenVerifications.length ? (
                <div className="mt-3 space-y-2 text-xs">
                  {web3Overview.failedTokenVerifications.map((log) => (
                    <div
                      key={log.id}
                      className="rounded border border-[var(--border)] bg-[var(--bg)] p-2.5"
                    >
                      <p className="font-mono text-[11px] text-[var(--primary)]">
                        {log.contractInput}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{log.message}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-xs text-[var(--text-muted)]">
                  No recent token verification failures logged.
                </p>
              )}
            </Card>
          </div>

          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold">
              Dynamic Token Market Feeds ({web3Overview?.tokenMarkets.length ?? 0})
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[var(--text-muted)]">
                    <th className="py-2 pr-3 font-normal">Token</th>
                    <th className="px-2 py-2 font-normal">Network</th>
                    <th className="px-2 py-2 font-normal">Market Status</th>
                    <th className="px-2 py-2 text-right font-normal">Price USD</th>
                    <th className="px-2 py-2 font-normal">Mapping (Pair / CG ID)</th>
                    <th className="py-2 pl-3 font-normal">Source / Synced</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {(web3Overview?.tokenMarkets ?? []).map((t) => (
                    <tr key={t.id} className="hover:bg-[var(--panel-hover)]">
                      <td className="py-2.5 pr-3 font-semibold">
                        {t.ticker} <span className="font-normal text-[var(--text-muted)]">· {t.name}</span>
                      </td>
                      <td className="px-2 py-2.5">
                        {t.networkName} {t.isTestnet ? <Badge tone="warning">Testnet</Badge> : null}
                      </td>
                      <td className="px-2 py-2.5">
                        <Badge tone={t.priceStatus === 'LIVE' ? 'success' : 'muted'}>
                          {t.priceStatus}
                        </Badge>
                      </td>
                      <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                        {t.priceStatus === 'LIVE' && Number(t.priceUsd) > 0
                          ? `$${Number(t.priceUsd).toLocaleString(undefined, { maximumFractionDigits: 6 })}`
                          : 'Unavailable'}
                      </td>
                      <td className="px-2 py-2.5 font-mono text-[11px] text-[var(--text-muted)]">
                        {t.marketPairSymbol ?? t.coingeckoId ?? 'Contract Lookup'}
                      </td>
                      <td className="py-2.5 pl-3 text-[11px] text-[var(--text-muted)]">
                        {t.marketDataSource ?? '—'}{' '}
                        {t.priceSyncedAt ? `· ${new Date(t.priceSyncedAt).toLocaleString()}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}
    </div>
  );
}
