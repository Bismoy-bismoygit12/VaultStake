import WebSocket from 'ws';
import type { ExchangeCompatibilityReport } from '@staking/shared';
import { assertSafeExternalUrl } from '../../config/crypto';
import { prisma } from '../../config/prisma';
import { logger } from '../../config/logger';
import type { CatalogCandidateSpec, IMarketDataAdapter } from './market-data.types';
import { EXTRA_DISCOVERY_CANDIDATES, exchangeRegistry } from './exchange-registry';

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  async function next() {
    while (cursor < items.length) {
      const idx = cursor++;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => next()));
  return results;
}

async function probeCandidateSpec(spec: CatalogCandidateSpec): Promise<ExchangeCompatibilityReport> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  const start = Date.now();
  let restTested = true;
  let restStatusCode: number | null = null;
  let restLatencyMs: number | null = null;
  let restOk = false;
  let failureReason: string | null = null;

  try {
    const res = await fetch(`${spec.restBaseUrl}${spec.probeTickerPath}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'MyloraStake-Discovery/1.0' },
      signal: controller.signal,
    });
    restStatusCode = res.status;
    restLatencyMs = Date.now() - start;
    if (res.ok) {
      await res.json();
      restOk = true;
    } else {
      failureReason = `REST returned HTTP ${res.status}`;
    }
  } catch (err) {
    restLatencyMs = Date.now() - start;
    failureReason = err instanceof Error ? err.message : String(err);
  } finally {
    clearTimeout(timer);
  }

  let wsConnected = false;
  let wsReceivedMarketData = false;
  let wsLatencyMs: number | null = null;
  const wsTested = Boolean(spec.wsBaseUrl);

  if (spec.wsBaseUrl) {
    const wsStart = Date.now();
    await new Promise<void>((resolve) => {
      let settled = false;
      const ws = new WebSocket(spec.wsBaseUrl!, { handshakeTimeout: 5000 });
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(t);
        try {
          ws.terminate();
        } catch {}
        resolve();
      };
      const t = setTimeout(done, 5000);
      ws.on('open', () => {
        wsConnected = true;
        wsLatencyMs = Date.now() - wsStart;
        if (spec.probeWsSubscribe) {
          ws.send(spec.probeWsSubscribe);
        }
      });
      ws.on('message', () => {
        wsReceivedMarketData = true;
        done();
      });
      ws.on('error', (e) => {
        if (!failureReason) failureReason = e.message;
        done();
      });
    });
  }

  let classification: ExchangeCompatibilityReport['classification'] = 'TEMPORARILY_UNAVAILABLE';
  if (restOk && wsConnected) classification = 'PARTIALLY_COMPATIBLE';
  else if (restOk) classification = 'REST_ONLY';
  else if (wsConnected) classification = 'WEBSOCKET_ONLY';

  return {
    slug: spec.slug,
    name: spec.name,
    docsUrl: spec.docsUrl,
    restBaseUrl: spec.restBaseUrl,
    wsBaseUrl: spec.wsBaseUrl,
    classification,
    approvalStatus: 'PENDING_REVIEW',
    requiresAuth: false,
    rateLimitRpm: spec.rateLimitRpm,
    wsMaxSubscriptions: spec.wsMaxSubscriptions,
    regionRestrictions: spec.regionRestrictions,
    restTested,
    restStatusCode,
    restLatencyMs,
    wsTested,
    wsConnected,
    wsReceivedMarketData,
    wsLatencyMs,
    candlesSupported: false,
    orderBookSupported: false,
    recentTradesSupported: false,
    pairsDiscovered: 0,
    supportedIntervals: [],
    failureReason,
    discoveredAt: new Date().toISOString(),
  };
}

async function probeAdapterReport(adapter: IMarketDataAdapter): Promise<ExchangeCompatibilityReport> {
  const probe = await adapter.probeConnectivity();
  return {
    slug: adapter.slug,
    name: adapter.name,
    docsUrl: adapter.docsUrl,
    restBaseUrl: adapter.restBaseUrl,
    wsBaseUrl: adapter.wsBaseUrl,
    classification: probe.classification,
    approvalStatus: 'PENDING_REVIEW',
    requiresAuth: adapter.capabilities.requiresAuth,
    rateLimitRpm: adapter.rateLimitRpm,
    wsMaxSubscriptions: adapter.wsMaxSubscriptions,
    regionRestrictions: probe.regionRestrictions,
    restTested: true,
    restStatusCode: probe.restStatusCode,
    restLatencyMs: probe.restLatencyMs,
    wsTested: Boolean(adapter.wsBaseUrl),
    wsConnected: probe.wsOk,
    wsReceivedMarketData: probe.wsReceivedData,
    wsLatencyMs: probe.wsLatencyMs,
    candlesSupported: probe.candlesSupported,
    orderBookSupported: probe.orderBookSupported,
    recentTradesSupported: probe.recentTradesSupported,
    pairsDiscovered: probe.pairsCount,
    supportedIntervals: adapter.capabilities.supportedIntervals,
    failureReason: probe.failureReason,
    discoveredAt: new Date().toISOString(),
  };
}

/**
 * Runs autonomous exchange discovery across all registered adapters + extra catalog candidates,
 * validates real REST/WebSocket connectivity, and persists detailed compatibility reports.
 */
export async function runAutonomousExchangeDiscovery(options?: {
  includeCatalogExtras?: boolean;
  targetSlug?: string;
}): Promise<ExchangeCompatibilityReport[]> {
  const start = Date.now();
  const adapters = exchangeRegistry
    .listAll()
    .filter((a) => !options?.targetSlug || a.slug === options.targetSlug);

  const extras =
    options?.includeCatalogExtras === false
      ? []
      : EXTRA_DISCOVERY_CANDIDATES.filter(
          (c) => !options?.targetSlug || c.slug === options.targetSlug,
        );

  const existingProviders = await prisma.exchangeProvider.findMany({
    select: { slug: true, isApproved: true, id: true },
  });
  const approvedMap = new Map(existingProviders.map((p) => [p.slug, p]));

  const adapterReports = await runWithConcurrency(adapters, 5, probeAdapterReport);
  const extraReports = await runWithConcurrency(extras, 4, probeCandidateSpec);
  const reports = [...adapterReports, ...extraReports];

  for (const report of reports) {
    const existing = approvedMap.get(report.slug);
    const approvalStatus = existing?.isApproved
      ? 'APPROVED'
      : existing
        ? 'PENDING_REVIEW'
        : 'PENDING_REVIEW';

    report.approvalStatus = approvalStatus;

    await prisma.exchangeDiscoveryLog.create({
      data: {
        providerSlug: report.slug,
        providerName: report.name,
        docsUrl: report.docsUrl,
        restBaseUrl: report.restBaseUrl,
        wsBaseUrl: report.wsBaseUrl,
        classification: report.classification,
        approvalStatus,
        reportJson: report as unknown as object,
        failureReason: report.failureReason,
      },
    });

    if (existing) {
      await prisma.exchangeProvider.update({
        where: { id: existing.id },
        data: {
          classification: report.classification,
          healthStatus:
            report.classification === 'TEMPORARILY_UNAVAILABLE' || report.classification === 'UNSUPPORTED'
              ? report.regionRestrictions
                ? 'GEO_RESTRICTED'
                : 'OFFLINE'
              : 'ONLINE',
          latencyMs: report.restLatencyMs,
          statusReason: report.failureReason,
          lastHealthCheckAt: new Date(),
        },
      });
    }
  }

  await prisma.exchangeSyncLog.create({
    data: {
      syncType: 'DISCOVERY',
      status: 'SUCCESS',
      pairsSynced: reports.length,
      durationMs: Date.now() - start,
      endpointCalled: 'autonomous-discovery-engine',
    },
  });

  logger.info(
    { evaluatedCount: reports.length, durationMs: Date.now() - start },
    'Autonomous exchange discovery sweep completed',
  );

  return reports;
}

/**
 * Evaluates a brand-new official public REST/WebSocket endpoint specification entered by Super Admin.
 */
export async function probeCustomExchangeCandidate(
  spec: CatalogCandidateSpec,
): Promise<ExchangeCompatibilityReport> {
  await assertSafeExternalUrl(spec.restBaseUrl, { allowHttp: process.env.NODE_ENV !== 'production' });
  if (spec.wsBaseUrl) {
    const wsAsHttp = spec.wsBaseUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
    await assertSafeExternalUrl(wsAsHttp, { allowHttp: process.env.NODE_ENV !== 'production' });
  }
  const report = await probeCandidateSpec(spec);
  await prisma.exchangeDiscoveryLog.create({
    data: {
      providerSlug: report.slug,
      providerName: report.name,
      docsUrl: report.docsUrl,
      restBaseUrl: report.restBaseUrl,
      wsBaseUrl: report.wsBaseUrl,
      classification: report.classification,
      approvalStatus: 'PENDING_REVIEW',
      reportJson: report as unknown as object,
      failureReason: report.failureReason,
    },
  });
  return report;
}
