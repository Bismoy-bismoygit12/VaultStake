import { Router } from 'express';
import { CmsStatus } from '@prisma/client';
import { Decimal, formatUsd } from '@staking/shared';
import { mediaStorageAdapter } from '../../adapters/media';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { paramStr } from '../../middleware/validate';

export const cmsRouter = Router();

cmsRouter.get('/homepage', async (_req, res, next) => {
  try {
    const config = await prisma.cmsHomepageConfig.findUnique({ where: { id: 'default' } });
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    res.json({ success: true, data: config });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/navigation', async (_req, res, next) => {
  try {
    const items = await prisma.cmsNavigationItem.findMany({
      where: { isVisible: true },
      orderBy: { sortOrder: 'asc' },
    });
    res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
    res.json({ success: true, data: items });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/blog', async (_req, res, next) => {
  try {
    const posts = await prisma.blogPost.findMany({
      where: { status: CmsStatus.PUBLISHED },
      orderBy: { publishedAt: 'desc' },
      take: 30,
    });
    res.json({ success: true, data: posts });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/site-settings', async (_req, res, next) => {
  try {
    const settings = await prisma.siteSettings.findUnique({ where: { id: 'default' } });
    res.json({ success: true, data: settings });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/media/:key', async (req, res, next) => {
  try {
    const key = paramStr(req.params.key);
    const asset = await prisma.mediaAsset.findUnique({ where: { storageKey: key } });
    if (!asset || !mediaStorageAdapter.readLocal) {
      throw new AppError(404, 'MEDIA_NOT_FOUND', 'Media asset not found.');
    }
    const buf = await mediaStorageAdapter.readLocal(key);
    if (!buf) {
      throw new AppError(404, 'MEDIA_FILE_MISSING', 'Media file unavailable.');
    }
    res.setHeader('Content-Type', asset.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    if (asset.mimeType.includes('svg')) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asset.fileName.replace(/[^a-zA-Z0-9._-]/g, '_')}"`
      );
    }
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/pages/:slug', async (req, res, next) => {
  try {
    const page = await prisma.cmsPage.findFirst({
      where: { slug: paramStr(req.params.slug), status: CmsStatus.PUBLISHED },
    });
    if (!page) {
      throw new AppError(404, 'CMS_PAGE_NOT_FOUND', 'Page not found.');
    }
    res.json({ success: true, data: page });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/help', async (_req, res, next) => {
  try {
    const articles = await prisma.helpArticle.findMany({
      where: { status: CmsStatus.PUBLISHED },
      orderBy: { sortOrder: 'asc' },
    });
    res.json({ success: true, data: articles });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/faq', async (req, res, next) => {
  try {
    const search = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const items = await prisma.faqItem.findMany({
      where: { status: CmsStatus.PUBLISHED, isPublished: true },
      orderBy: { sortOrder: 'asc' },
    });

    const filtered = search
      ? items.filter(
          (i) =>
            i.questionEn.toLowerCase().includes(search) ||
            i.answerEn.toLowerCase().includes(search) ||
            i.questionBn.toLowerCase().includes(search) ||
            i.answerBn.toLowerCase().includes(search)
        )
      : items;

    res.json({ success: true, data: filtered });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/announcements', async (_req, res, next) => {
  try {
    const [announcements, maintenance] = await Promise.all([
      prisma.announcement.findMany({
        where: { status: CmsStatus.PUBLISHED },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
      prisma.maintenanceEvent.findMany({
        where: { isActive: true },
        include: { network: true, asset: true },
        orderBy: { startsAt: 'desc' },
      }),
    ]);

    res.json({ success: true, data: { announcements, maintenance } });
  } catch (err) {
    next(err);
  }
});

cmsRouter.get('/transparency', async (_req, res, next) => {
  try {
    const [providers, validators, assets, positionGroups] = await Promise.all([
      prisma.stakingProvider.findMany({ where: { isActive: true } }),
      prisma.validator.findMany({ include: { network: true, provider: true } }),
      prisma.stakingAsset.findMany({ where: { isActive: true }, include: { network: true } }),
      prisma.stakingPosition.groupBy({
        by: ['assetId'],
        where: { status: { in: ['ACTIVE', 'PENDING'] } },
        _sum: { stakedAmount: true },
      }),
    ]);

    const assetById = new Map(assets.map((a) => [a.id, a]));
    let totalPlatformTvlUsd = new Decimal(0);
    const stakedByAsset = new Map<string, Decimal>();

    for (const g of positionGroups) {
      const asset = assetById.get(g.assetId);
      if (!asset) continue;
      const amt = new Decimal(g._sum.stakedAmount?.toString() ?? '0');
      const usd = amt.times(new Decimal(asset.referenceUsdPrice.toString()));
      totalPlatformTvlUsd = totalPlatformTvlUsd.plus(usd);
      stakedByAsset.set(
        asset.ticker,
        (stakedByAsset.get(asset.ticker) ?? new Decimal(0)).plus(amt)
      );
    }

    res.json({
      success: true,
      data: {
        totalPlatformTvlUsd: formatUsd(totalPlatformTvlUsd),
        providers,
        validators: validators.map((v) => ({
          id: v.id,
          name: v.name,
          network: v.network.name,
          provider: v.provider.name,
          uptimePct: v.uptimePct.toString(),
          commissionBps: v.commissionBps,
          healthStatus: v.healthStatus,
        })),
        assetTotals: assets.map((a) => ({
          ticker: a.ticker,
          name: a.name,
          network: a.network.name,
          platformFeeBps: a.platformFeeBps,
          totalPlatformStakedCoin: (stakedByAsset.get(a.ticker) ?? new Decimal(0)).toFixed(6),
        })),
        methodology: {
          rewards:
            'Net User Reward = Gross Protocol Reward - Validator Commission - Transparent Platform Fee. Rewards originate strictly from verified provider/network distributions.',
          custody:
            'Exchange remains the primary custodian of user accounts; delegated assets are routed through institutional HSM-backed validators.',
        },
      },
    });
  } catch (err) {
    next(err);
  }
});
