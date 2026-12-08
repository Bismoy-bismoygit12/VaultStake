import { Router } from 'express';
import type { MarketSourceMode, SupportedCandleInterval } from '@staking/shared';
import { STANDARD_CANDLE_INTERVALS } from '@staking/shared';
import { exchangeManager } from './exchange-manager';
import { marketWebSocketManager } from './market-websocket.manager';

export const marketsRouter = Router();

function decodePairParam(raw: string): string {
  const clean = decodeURIComponent(raw).trim().toUpperCase();
  if (clean.includes('/')) return clean;
  if (clean.includes('-')) return clean.replace('-', '/');
  if (clean.includes('_')) return clean.replace('_', '/');
  return clean;
}

marketsRouter.get('/', async (req, res, next) => {
  try {
    const modeRaw = typeof req.query.mode === 'string' ? req.query.mode.toUpperCase() : undefined;
    const mode: MarketSourceMode | undefined =
      modeRaw === 'SINGLE' || modeRaw === 'PREFERRED_FALLBACK' || modeRaw === 'MULTI_COMPARISON'
        ? modeRaw
        : undefined;
    const providerSlug = typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : undefined;
    const onlyStakingSupported = req.query.stakingOnly === 'true';

    const data = await exchangeManager.getMarketsOverview({
      mode,
      providerSlug,
      search,
      onlyStakingSupported,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get('/providers', async (_req, res, next) => {
  try {
    const [providers, settings] = await Promise.all([
      exchangeManager.listProviders(true),
      exchangeManager.getSettings(),
    ]);
    res.json({
      success: true,
      data: {
        settings: {
          activeMode: settings.activeMode,
          preferredProviderSlug: settings.preferredProviderSlug,
          aggregateEnabled: settings.aggregateEnabled,
          staleThresholdSec: settings.staleThresholdSec,
        },
        providers,
        wsStates: marketWebSocketManager.getStates(),
      },
    });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get('/:pair/candles', async (req, res, next) => {
  try {
    const normalizedSymbol = decodePairParam(req.params.pair);
    const intervalRaw = typeof req.query.interval === 'string' ? req.query.interval : '1h';
    const interval: SupportedCandleInterval = STANDARD_CANDLE_INTERVALS.includes(
      intervalRaw as SupportedCandleInterval,
    )
      ? (intervalRaw as SupportedCandleInterval)
      : '1h';
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 80;
    const providerSlug =
      typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : undefined;

    const data = await exchangeManager.getCandles({
      normalizedSymbol,
      interval,
      limit: Number.isFinite(limit) ? limit : 80,
      providerSlug,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

marketsRouter.get('/:pair', async (req, res, next) => {
  try {
    const normalizedSymbol = decodePairParam(req.params.pair);
    const providerSlug =
      typeof req.query.provider === 'string' ? req.query.provider.trim().toLowerCase() : undefined;
    const modeRaw = typeof req.query.mode === 'string' ? req.query.mode.toUpperCase() : undefined;
    const mode: MarketSourceMode | undefined =
      modeRaw === 'SINGLE' || modeRaw === 'PREFERRED_FALLBACK' || modeRaw === 'MULTI_COMPARISON'
        ? modeRaw
        : undefined;

    const data = await exchangeManager.getMarketDetail({
      normalizedSymbol,
      providerSlug,
      mode,
    });
    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});
