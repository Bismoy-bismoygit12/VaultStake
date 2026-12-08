import { Router } from 'express';
import { AdminRoleType } from '@prisma/client';
import { z } from 'zod';
import { assertSafeExternalUrl } from '../../config/crypto';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { requireAdminRole } from '../../middleware/adminAuth';
import { AppError } from '../../middleware/errorHandler';
import { paramStr, validateBody } from '../../middleware/validate';
import { rescheduleMarketJobs } from '../../jobs';
import { exchangeRegistry } from '../market-data/exchange-registry';
import { exchangeManager } from '../market-data/exchange-manager';
import { marketWebSocketManager } from '../market-data/market-websocket.manager';
import {
  probeCustomExchangeCandidate,
  runAutonomousExchangeDiscovery,
} from '../market-data/exchange-discovery';
import { recordAdminAudit } from './admin.service';

export const adminExchangesRouter = Router();

const updateSettingsSchema = z.object({
  activeMode: z.enum(['SINGLE', 'PREFERRED_FALLBACK', 'MULTI_COMPARISON']).optional(),
  preferredProviderSlug: z.string().min(2).max(40).optional(),
  fallbackOrder: z.array(z.string().min(2).max(40)).min(1).optional(),
  aggregateEnabled: z.boolean().optional(),
  aggregateOutlierPct: z.number().min(0.5).max(50).optional(),
  restSyncIntervalSec: z.number().int().min(10).max(3600).optional(),
  candleSyncIntervalSec: z.number().int().min(30).max(86400).optional(),
  healthCheckIntervalSec: z.number().int().min(15).max(3600).optional(),
  discoveryIntervalHours: z.number().int().min(1).max(168).optional(),
  staleThresholdSec: z.number().int().min(15).max(600).optional(),
  retentionDays: z.number().int().min(1).max(90).optional(),
});

const updateProviderSchema = z.object({
  isEnabled: z.boolean().optional(),
  isApproved: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  priority: z.number().int().min(1).max(1000).optional(),
  rateLimitRpm: z.number().int().min(10).max(5000).optional(),
  wsMaxSubscriptions: z.number().int().min(1).max(500).optional(),
});

const probeCustomSchema = z.object({
  slug: z.string().regex(/^[a-z0-9_-]{2,32}$/),
  name: z.string().min(2).max(64),
  docsUrl: z.string().url(),
  restBaseUrl: z.string().url(),
  wsBaseUrl: z.string().url().nullable().optional(),
  probeTickerPath: z.string().startsWith('/'),
  testSymbol: z.string().min(3).max(24),
  rateLimitRpm: z.number().int().min(10).max(5000).default(300),
});

// Overview & Directory
adminExchangesRouter.get('/overview', async (_req, res, next) => {
  try {
    const [providers, settings, pairCount, discoveryCount, recentLogs, discoveryLogs] = await Promise.all([
      exchangeManager.listProviders(false),
      exchangeManager.getSettings(),
      prisma.exchangeTradingPair.count({ where: { isEnabled: true } }),
      prisma.exchangeDiscoveryLog.count(),
      prisma.exchangeSyncLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 40,
        include: { provider: { select: { slug: true, name: true } } },
      }),
      prisma.exchangeDiscoveryLog.findMany({
        orderBy: { discoveredAt: 'desc' },
        take: 50,
      }),
    ]);

    const summary = {
      totalConfigured: providers.length,
      approvedCount: providers.filter((p) => p.isApproved).length,
      enabledCount: providers.filter((p) => p.isEnabled).length,
      onlineCount: providers.filter((p) => p.healthStatus === 'ONLINE').length,
      degradedOrOfflineCount: providers.filter((p) => p.healthStatus !== 'ONLINE').length,
      wsConnectedCount: marketWebSocketManager.getStates().filter((s) => s.status === 'LIVE').length,
      totalTrackedPairs: pairCount,
      discoveryRunsLogged: discoveryCount,
    };

    res.json({
      success: true,
      data: {
        summary,
        settings: {
          activeMode: settings.activeMode,
          preferredProviderSlug: settings.preferredProviderSlug,
          fallbackOrder: settings.fallbackOrderJson,
          aggregateEnabled: settings.aggregateEnabled,
          aggregateOutlierPct: Number(settings.aggregateOutlierPct),
          restSyncIntervalSec: settings.restSyncIntervalSec,
          candleSyncIntervalSec: settings.candleSyncIntervalSec,
          healthCheckIntervalSec: settings.healthCheckIntervalSec,
          discoveryIntervalHours: settings.discoveryIntervalHours,
          staleThresholdSec: settings.staleThresholdSec,
          retentionDays: settings.retentionDays,
        },
        providers,
        wsStates: marketWebSocketManager.getStates(),
        recentLogs,
        discoveryLogs,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Update global routing/sync settings (SUPER_ADMIN / OPS_FINANCE)
adminExchangesRouter.patch(
  '/settings',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(updateSettingsSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof updateSettingsSchema>;
      const updated = await prisma.exchangeProviderSettings.upsert({
        where: { id: 'default' },
        update: {
          activeMode: body.activeMode,
          preferredProviderSlug: body.preferredProviderSlug,
          fallbackOrderJson: body.fallbackOrder,
          aggregateEnabled: body.aggregateEnabled,
          aggregateOutlierPct: body.aggregateOutlierPct,
          restSyncIntervalSec: body.restSyncIntervalSec,
          candleSyncIntervalSec: body.candleSyncIntervalSec,
          healthCheckIntervalSec: body.healthCheckIntervalSec,
          discoveryIntervalHours: body.discoveryIntervalHours,
          staleThresholdSec: body.staleThresholdSec,
          retentionDays: body.retentionDays,
          updatedByAdminId: req.adminAuth!.adminId,
        },
        create: {
          id: 'default',
          activeMode: body.activeMode ?? 'PREFERRED_FALLBACK',
          preferredProviderSlug: body.preferredProviderSlug ?? 'binance',
          fallbackOrderJson: body.fallbackOrder ?? ['binance', 'coinbase', 'okx', 'bybit', 'kraken'],
          updatedByAdminId: req.adminAuth!.adminId,
        },
      });

      await exchangeManager.refreshWebSocketConnections();
      rescheduleMarketJobs({
        restSyncIntervalSec: updated.restSyncIntervalSec,
        healthCheckIntervalSec: updated.healthCheckIntervalSec,
        discoveryIntervalHours: updated.discoveryIntervalHours,
      });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'EXCHANGE_SETTINGS_UPDATED',
        targetType: 'exchange_provider_settings',
        targetId: 'default',
        newValue: body,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  },
);

// Configure / enable / disable / prioritize an exchange provider
adminExchangesRouter.patch(
  '/providers/:slug',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  validateBody(updateProviderSchema),
  async (req, res, next) => {
    try {
      const slug = paramStr(req.params.slug);
      const body = req.body as z.infer<typeof updateProviderSchema>;
      const existing = await prisma.exchangeProvider.findUnique({ where: { slug } });
      if (!existing) throw new AppError(404, 'EXCHANGE_NOT_FOUND', 'Exchange provider not found');

      if (body.isDefault) {
        await prisma.exchangeProvider.updateMany({ data: { isDefault: false } });
        await prisma.exchangeProviderSettings.update({
          where: { id: 'default' },
          data: { preferredProviderSlug: slug, updatedByAdminId: req.adminAuth!.adminId },
        });
      }

      const updated = await prisma.exchangeProvider.update({
        where: { id: existing.id },
        data: {
          isEnabled: body.isEnabled ?? existing.isEnabled,
          isApproved: body.isApproved ?? existing.isApproved,
          isDefault: body.isDefault ?? existing.isDefault,
          priority: body.priority ?? existing.priority,
          rateLimitRpm: body.rateLimitRpm ?? existing.rateLimitRpm,
          wsMaxSubscriptions: body.wsMaxSubscriptions ?? existing.wsMaxSubscriptions,
        },
      });

      await exchangeManager.refreshWebSocketConnections();
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'EXCHANGE_PROVIDER_UPDATED',
        targetType: 'exchange_provider',
        targetId: slug,
        newValue: body,
      });

      res.json({ success: true, data: updated });
    } catch (err) {
      next(err);
    }
  },
);

// Live test connectivity on a single provider
adminExchangesRouter.post(
  '/providers/:slug/test',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const slug = paramStr(req.params.slug);
      const adapter = exchangeRegistry.get(slug);
      if (!adapter) throw new AppError(404, 'ADAPTER_NOT_FOUND', 'No built-in adapter for provider');

      const probe = await adapter.probeConnectivity();
      await prisma.exchangeProvider.updateMany({
        where: { slug },
        data: {
          classification: probe.classification,
          healthStatus: probe.healthStatus,
          latencyMs: probe.restLatencyMs,
          regionRestrictions: probe.regionRestrictions,
          statusReason: probe.failureReason,
          lastHealthCheckAt: new Date(),
        },
      });

      await prisma.exchangeSyncLog.create({
        data: {
          syncType: 'HEALTH_TEST',
          status: probe.restOk || probe.wsOk ? 'SUCCESS' : 'FAILED',
          pairsSynced: probe.pairsCount,
          durationMs: probe.restLatencyMs ?? 0,
          endpointCalled: adapter.restBaseUrl,
          errorMessage: probe.failureReason,
        },
      });

      res.json({ success: true, data: probe });
    } catch (err) {
      next(err);
    }
  },
);

// Trigger immediate ticker + pairs sync for one or all providers
adminExchangesRouter.post(
  '/providers/:slug/sync',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (req, res, next) => {
    try {
      const slug = paramStr(req.params.slug);
      const [pairsCount, tickerRes] = await Promise.all([
        exchangeManager.syncPairsForProvider(slug).catch(() => 0),
        exchangeManager.syncTickersNow(slug),
      ]);
      res.json({ success: true, data: { slug, pairsCount, ...tickerRes } });
    } catch (err) {
      next(err);
    }
  },
);

// Trigger full global ticker sync
adminExchangesRouter.post(
  '/sync-all',
  requireAdminRole(AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE),
  async (_req, res, next) => {
    try {
      const result = await exchangeManager.syncTickersNow();
      await exchangeManager.runHealthChecksNow();
      res.json({ success: true, data: result });
    } catch (err) {
      next(err);
    }
  },
);

// Run autonomous exchange discovery engine
adminExchangesRouter.post(
  '/discover',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(z.object({ slug: z.string().trim().regex(/^[a-z0-9_-]{2,32}$/).optional() })),
  async (req, res, next) => {
    try {
      const { slug } = req.body as { slug?: string };
      const targetSlug = slug ? slug.toLowerCase() : undefined;
      const reports = await runAutonomousExchangeDiscovery({ targetSlug, includeCatalogExtras: true });
      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: 'EXCHANGE_DISCOVERY_RUN',
        targetType: 'exchange_discovery',
        targetId: targetSlug || 'all',
        newValue: { count: reports.length },
      });
      res.json({ success: true, data: { count: reports.length, reports } });
    } catch (err) {
      next(err);
    }
  },
);

// Probe custom candidate official public API specification
adminExchangesRouter.post(
  '/discover/custom',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(probeCustomSchema),
  async (req, res, next) => {
    try {
      const body = req.body as z.infer<typeof probeCustomSchema>;
      try {
        await assertSafeExternalUrl(body.docsUrl, { allowHttp: env.NODE_ENV !== 'production' });
        await assertSafeExternalUrl(body.restBaseUrl, { allowHttp: env.NODE_ENV !== 'production' });
        if (body.wsBaseUrl) {
          const wsAsHttps = body.wsBaseUrl.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
          await assertSafeExternalUrl(wsAsHttps, { allowHttp: env.NODE_ENV !== 'production' });
        }
      } catch (err) {
        throw new AppError(400, 'SSRF_BLOCKED', err instanceof Error ? err.message : 'Unsafe external endpoint URL.');
      }
      const report = await probeCustomExchangeCandidate({
        slug: body.slug,
        name: body.name,
        docsUrl: body.docsUrl,
        restBaseUrl: body.restBaseUrl,
        wsBaseUrl: body.wsBaseUrl ?? null,
        adapterKey: body.slug,
        rateLimitRpm: body.rateLimitRpm,
        wsMaxSubscriptions: 20,
        regionRestrictions: null,
        testSymbol: body.testSymbol,
        probeTickerPath: body.probeTickerPath,
      });
      res.json({ success: true, data: report });
    } catch (err) {
      next(err);
    }
  },
);

// Approve or reject discovered integration
adminExchangesRouter.post(
  '/discovery/:id/review',
  requireAdminRole(AdminRoleType.SUPER_ADMIN),
  validateBody(
    z.object({
      decision: z.enum(['APPROVE', 'REJECT']),
      enableImmediately: z.boolean().default(false),
    }),
  ),
  async (req, res, next) => {
    try {
      const id = paramStr(req.params.id);
      const body = req.body as { decision: 'APPROVE' | 'REJECT'; enableImmediately: boolean };
      const decision = body.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      const enableImmediately = body.enableImmediately;

      const logRow = await prisma.exchangeDiscoveryLog.findUnique({ where: { id } });
      if (!logRow) throw new AppError(404, 'DISCOVERY_LOG_NOT_FOUND', 'Discovery report not found');

      const updatedLog = await prisma.exchangeDiscoveryLog.update({
        where: { id },
        data: {
          approvalStatus: decision,
          reviewedByAdminId: req.adminAuth!.adminId,
          reviewedAt: new Date(),
        },
      });

      if (decision === 'APPROVED') {
        await prisma.exchangeProvider.upsert({
          where: { slug: logRow.providerSlug },
          update: {
            isApproved: true,
            isEnabled: enableImmediately,
            classification: logRow.classification,
          },
          create: {
            slug: logRow.providerSlug,
            name: logRow.providerName,
            docsUrl: logRow.docsUrl,
            restBaseUrl: logRow.restBaseUrl,
            wsBaseUrl: logRow.wsBaseUrl,
            classification: logRow.classification,
            healthStatus: 'ONLINE',
            adapterKey: logRow.providerSlug,
            isApproved: true,
            isEnabled: enableImmediately,
          },
        });
        await exchangeManager.refreshWebSocketConnections();
      } else {
        await prisma.exchangeProvider.updateMany({
          where: { slug: logRow.providerSlug },
          data: { isEnabled: false, isApproved: false },
        });
      }

      await recordAdminAudit({
        adminUserId: req.adminAuth!.adminId,
        action: `EXCHANGE_DISCOVERY_${decision}`,
        targetType: 'exchange_discovery_log',
        targetId: id,
        newValue: { slug: logRow.providerSlug, enableImmediately },
      });

      res.json({ success: true, data: updatedLog });
    } catch (err) {
      next(err);
    }
  },
);

// Health & redacted error logs per provider
adminExchangesRouter.get('/logs', async (req, res, next) => {
  try {
    const slug = typeof req.query.provider === 'string' ? req.query.provider.trim() : undefined;
    const provider = slug ? await prisma.exchangeProvider.findUnique({ where: { slug } }) : null;

    const [syncLogs, healthLogs] = await Promise.all([
      prisma.exchangeSyncLog.findMany({
        where: provider ? { providerId: provider.id } : undefined,
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: { provider: { select: { slug: true, name: true } } },
      }),
      prisma.exchangeHealthLog.findMany({
        where: provider ? { providerId: provider.id } : undefined,
        orderBy: { checkedAt: 'desc' },
        take: 100,
        include: { provider: { select: { slug: true, name: true } } },
      }),
    ]);

    res.json({ success: true, data: { syncLogs, healthLogs } });
  } catch (err) {
    next(err);
  }
});
