import { env } from '../config/env';
import { logger } from '../config/logger';
import { prisma } from '../config/prisma';
import { runAutonomousExchangeDiscovery } from '../modules/market-data/exchange-discovery';
import { exchangeManager } from '../modules/market-data/exchange-manager';
import { syncRewardsFromProvider } from '../modules/rewards/reward-sync.service';
import { processMatureUnbondings } from '../modules/staking/staking.service';
import { pollPendingOnChainTransactions } from '../modules/web3/onchain-monitor.service';

let unbondingTimer: NodeJS.Timeout | null = null;
let rewardSyncTimer: NodeJS.Timeout | null = null;
let marketSyncTimer: NodeJS.Timeout | null = null;
let marketHealthTimer: NodeJS.Timeout | null = null;
let marketDiscoveryTimer: NodeJS.Timeout | null = null;
let txMonitorTimer: NodeJS.Timeout | null = null;
let sessionCleanupTimer: NodeJS.Timeout | null = null;

let isMarketSyncRunning = false;
let isMarketHealthRunning = false;
let isMarketDiscoveryRunning = false;
let isTxMonitorRunning = false;
let isSessionCleanupRunning = false;

export async function cleanupExpiredSessionsAndNonces(): Promise<void> {
  const now = new Date();
  const oneHourAgo = new Date(now.getTime() - 3600_000);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 86400_000);

  await Promise.all([
    prisma.walletAuthNonce.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: oneHourAgo } }, { consumedAt: { lt: sevenDaysAgo } }],
      },
    }),
    prisma.ssoSession.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: sevenDaysAgo } }, { revokedAt: { lt: sevenDaysAgo } }],
      },
    }),
    prisma.adminSession.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: sevenDaysAgo } }, { revokedAt: { lt: sevenDaysAgo } }],
      },
    }),
    prisma.adminPasswordReset.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: sevenDaysAgo } }, { usedAt: { lt: sevenDaysAgo } }],
      },
    }),
  ]);
}

let marketSyncIntervalMs = env.MARKET_SYNC_INTERVAL_SEC * 1000;
let marketHealthIntervalMs = env.MARKET_HEALTH_INTERVAL_SEC * 1000;
let marketDiscoveryIntervalMs = env.MARKET_DISCOVERY_INTERVAL_HOURS * 60 * 60 * 1000;

function scheduleMarketTimers(): void {
  if (!env.MARKET_JOBS_ENABLED) return;
  if (marketSyncTimer) {
    clearInterval(marketSyncTimer);
    marketSyncTimer = null;
  }
  marketSyncTimer = setInterval(() => {
    if (isMarketSyncRunning) return;
    isMarketSyncRunning = true;
    void exchangeManager
      .syncTickersNow()
      .catch((err) => logger.error({ err }, 'Background market ticker sync error'))
      .finally(() => {
        isMarketSyncRunning = false;
      });
  }, marketSyncIntervalMs);

  if (marketHealthTimer) {
    clearInterval(marketHealthTimer);
    marketHealthTimer = null;
  }
  marketHealthTimer = setInterval(() => {
    if (isMarketHealthRunning) return;
    isMarketHealthRunning = true;
    void exchangeManager
      .runHealthChecksNow()
      .then(() => exchangeManager.cleanupExpiredHistory())
      .catch((err) => logger.error({ err }, 'Background exchange health check error'))
      .finally(() => {
        isMarketHealthRunning = false;
      });
  }, marketHealthIntervalMs);

  if (marketDiscoveryTimer) {
    clearInterval(marketDiscoveryTimer);
    marketDiscoveryTimer = null;
  }
  marketDiscoveryTimer = setInterval(() => {
    if (isMarketDiscoveryRunning) return;
    isMarketDiscoveryRunning = true;
    void runAutonomousExchangeDiscovery({ includeCatalogExtras: true })
      .catch((err) => logger.error({ err }, 'Background exchange discovery error'))
      .finally(() => {
        isMarketDiscoveryRunning = false;
      });
  }, marketDiscoveryIntervalMs);
}

export function rescheduleMarketJobs(opts: {
  restSyncIntervalSec?: number;
  healthCheckIntervalSec?: number;
  discoveryIntervalHours?: number;
}): void {
  if (opts.restSyncIntervalSec) marketSyncIntervalMs = opts.restSyncIntervalSec * 1000;
  if (opts.healthCheckIntervalSec) marketHealthIntervalMs = opts.healthCheckIntervalSec * 1000;
  if (opts.discoveryIntervalHours) marketDiscoveryIntervalMs = opts.discoveryIntervalHours * 3_600_000;
  scheduleMarketTimers();
}

export function startBackgroundJobs(): void {
  if (!unbondingTimer) {
    // Poll mature unbonding records every 60 seconds so principal returns automatically
    unbondingTimer = setInterval(() => {
      void processMatureUnbondings().catch((err) => {
        logger.error({ err }, 'Background unbonding processor error');
      });
    }, 60_000);
  }

  if (!rewardSyncTimer) {
    // Sync verified provider reward batches every 5 minutes
    rewardSyncTimer = setInterval(() => {
      void syncRewardsFromProvider().catch((err) => {
        logger.error({ err }, 'Background reward sync error');
      });
    }, 300_000);
  }

  if (env.MARKET_JOBS_ENABLED && !marketSyncTimer) {
    void exchangeManager
      .getSettings()
      .then((s) => {
        rescheduleMarketJobs({
          restSyncIntervalSec: s.restSyncIntervalSec,
          healthCheckIntervalSec: s.healthCheckIntervalSec,
          discoveryIntervalHours: s.discoveryIntervalHours,
        });
      })
      .catch(() => scheduleMarketTimers());
  }

  if (!txMonitorTimer) {
    txMonitorTimer = setInterval(() => {
      if (isTxMonitorRunning) return;
      isTxMonitorRunning = true;
      void pollPendingOnChainTransactions()
        .catch((err) => logger.error({ err }, 'Background on-chain tx receipt polling error'))
        .finally(() => {
          isTxMonitorRunning = false;
        });
    }, 15_000);
  }

  if (!sessionCleanupTimer) {
    sessionCleanupTimer = setInterval(() => {
      if (isSessionCleanupRunning) return;
      isSessionCleanupRunning = true;
      void cleanupExpiredSessionsAndNonces()
        .catch((err) => logger.warn({ err }, 'Session & nonce cleanup job failed'))
        .finally(() => {
          isSessionCleanupRunning = false;
        });
    }, 3_600_000);
  }
}

export function stopBackgroundJobs(): void {
  if (unbondingTimer) {
    clearInterval(unbondingTimer);
    unbondingTimer = null;
  }
  if (rewardSyncTimer) {
    clearInterval(rewardSyncTimer);
    rewardSyncTimer = null;
  }
  if (marketSyncTimer) {
    clearInterval(marketSyncTimer);
    marketSyncTimer = null;
  }
  if (marketHealthTimer) {
    clearInterval(marketHealthTimer);
    marketHealthTimer = null;
  }
  if (marketDiscoveryTimer) {
    clearInterval(marketDiscoveryTimer);
    marketDiscoveryTimer = null;
  }
  if (txMonitorTimer) {
    clearInterval(txMonitorTimer);
    txMonitorTimer = null;
  }
  if (sessionCleanupTimer) {
    clearInterval(sessionCleanupTimer);
    sessionCleanupTimer = null;
  }
}
