import { Router } from 'express';
import { notificationPreferencesSchema } from '@staking/shared';
import { prisma } from '../../config/prisma';
import { requireUserAuth } from '../../middleware/auth';
import { paramStr, validateBody } from '../../middleware/validate';

export const notificationsRouter = Router();

notificationsRouter.get('/', requireUserAuth, async (req, res, next) => {
  try {
    const userRefId = req.userAuth!.userRefId;
    const [items, unreadCount, preferences] = await Promise.all([
      prisma.notification.findMany({
        where: { userRefId },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      prisma.notification.count({ where: { userRefId, isRead: false } }),
      prisma.notificationPreference.findUnique({ where: { userRefId } }),
    ]);

    res.json({
      success: true,
      data: {
        items,
        unreadCount,
        preferences: preferences ?? {
          rewardFrequency: 'INDIVIDUAL',
          promotionalEnabled: false,
          informationalEnabled: true,
        },
        mandatorySecurityNotice:
          'Security-critical and fund-related notifications remain enabled at all times.',
      },
    });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.patch('/:id/read', requireUserAuth, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { id: paramStr(req.params.id), userRefId: req.userAuth!.userRefId },
      data: { isRead: true },
    });
    res.json({ success: true, data: { updated: true } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post('/read-all', requireUserAuth, async (req, res, next) => {
  try {
    await prisma.notification.updateMany({
      where: { userRefId: req.userAuth!.userRefId, isRead: false },
      data: { isRead: true },
    });
    res.json({ success: true, data: { updated: true } });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.put(
  '/preferences',
  requireUserAuth,
  validateBody(notificationPreferencesSchema),
  async (req, res, next) => {
    try {
      const body = req.body as {
        rewardFrequency: 'INDIVIDUAL' | 'WEEKLY';
        promotionalEnabled: boolean;
        informationalEnabled: boolean;
      };
      const pref = await prisma.notificationPreference.upsert({
        where: { userRefId: req.userAuth!.userRefId },
        update: body,
        create: {
          userRefId: req.userAuth!.userRefId,
          ...body,
        },
      });
      res.json({ success: true, data: pref });
    } catch (err) {
      next(err);
    }
  }
);
