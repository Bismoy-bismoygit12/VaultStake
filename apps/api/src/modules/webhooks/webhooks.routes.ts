import { Router } from 'express';
import {
  AdminRoleType,
  ExchangeAccountStatus,
  KycStatus,
  OperationState,
  PositionStatus,
  TransactionStatus,
} from '@prisma/client';
import { z } from 'zod';
import { SOCKET_EVENTS } from '@staking/shared';
import { verifyHmacSignature } from '../../config/crypto';
import { env } from '../../config/env';
import { prisma } from '../../config/prisma';
import { AppError } from '../../middleware/errorHandler';
import { emitToAdminRoles, emitToUser } from '../../sockets';
import { syncRewardsFromProvider } from '../rewards/reward-sync.service';

export const webhooksRouter = Router();

const providerWebhookSchema = z.object({
  event: z.enum(['stake.confirmed', 'stake.failed', 'unstake.confirmed', 'reward.distributed']),
  providerRef: z.string().optional(),
  txHash: z.string().optional(),
  reason: z.string().optional(),
});

const exchangeWebhookSchema = z.object({
  event: z.enum(['user.profile_updated']),
  exchangeUserId: z.string().min(1),
  kycStatus: z.nativeEnum(KycStatus).optional(),
  accountStatus: z.nativeEnum(ExchangeAccountStatus).optional(),
  countryCode: z.string().length(2).optional(),
});

webhooksRouter.post('/provider', async (req, res, next) => {
  try {
    const sig = req.headers['x-provider-signature'];
    if (typeof sig !== 'string' || !sig) {
      throw new AppError(401, 'WEBHOOK_SIGNATURE_MISSING', 'Missing X-Provider-Signature header.');
    }

    const payloadString = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {});
    if (!verifyHmacSignature(payloadString, sig, env.STAKING_WEBHOOK_SECRET)) {
      throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Invalid provider webhook signature.');
    }

    const parsed = providerWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      throw parsed.error;
    }
    const { event, providerRef, txHash, reason } = parsed.data;

    if (event === 'reward.distributed') {
      const syncRes = await syncRewardsFromProvider();
      res.json({ success: true, data: { handled: event, ...syncRes } });
      return;
    }

    if (!providerRef) {
      res.json({ success: true, data: { handled: event, skipped: true } });
      return;
    }

    if (event === 'stake.confirmed' || event === 'stake.failed') {
      const reqRecord = await prisma.stakingRequest.findFirst({
        where: { providerRef },
        include: { asset: true, position: true },
      });

      // Idempotent ignore if already finalized
      if (!reqRecord || reqRecord.state === OperationState.CONFIRMED) {
        res.json({ success: true, data: { idempotent: true } });
        return;
      }

      if (event === 'stake.confirmed') {
        await prisma.$transaction(async (tx) => {
          await tx.stakingRequest.update({
            where: { id: reqRecord.id },
            data: { state: OperationState.CONFIRMED, txHash: txHash ?? reqRecord.txHash },
          });
          if (reqRecord.positionId && reqRecord.position?.status === PositionStatus.PENDING) {
            await tx.stakingPosition.update({
              where: { id: reqRecord.positionId },
              data: { status: PositionStatus.ACTIVE, startedAt: new Date() },
            });
            await tx.positionStatusHistory.create({
              data: {
                positionId: reqRecord.positionId,
                fromStatus: PositionStatus.PENDING,
                toStatus: PositionStatus.ACTIVE,
                reason: 'Confirmed via provider webhook',
              },
            });
          }
          await tx.stakingTransaction.updateMany({
            where: { referenceEntityId: reqRecord.id },
            data: {
              status: TransactionStatus.CONFIRMED,
              blockchainTxHash: txHash ?? reqRecord.txHash,
            },
          });
        });

        emitToUser(reqRecord.userRefId, SOCKET_EVENTS.STAKING_STATUS_UPDATED, {
          requestId: reqRecord.id,
          positionId: reqRecord.positionId,
          ticker: reqRecord.asset.ticker,
          state: OperationState.CONFIRMED,
          positionStatus: PositionStatus.ACTIVE,
          timestamp: new Date().toISOString(),
        });
      } else {
        await prisma.stakingRequest.update({
          where: { id: reqRecord.id },
          data: {
            state: OperationState.REQUIRES_RECONCILIATION,
            failureReason: reason ?? 'Provider webhook reported stake failure',
          },
        });
        emitToAdminRoles(
          [AdminRoleType.SUPER_ADMIN, AdminRoleType.OPS_FINANCE],
          SOCKET_EVENTS.ADMIN_OPERATION_FAILED,
          { requestId: reqRecord.id, type: 'STAKE', reason: 'WEBHOOK_FAILED' }
        );
      }
    }

    res.json({ success: true, data: { handled: event } });
  } catch (err) {
    next(err);
  }
});

webhooksRouter.post('/exchange', async (req, res, next) => {
  try {
    const sig = req.headers['x-exchange-signature'];
    if (typeof sig !== 'string' || !sig) {
      throw new AppError(401, 'WEBHOOK_SIGNATURE_MISSING', 'Missing X-Exchange-Signature header.');
    }

    const payloadString = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body ?? {});
    if (!verifyHmacSignature(payloadString, sig, env.EXCHANGE_WEBHOOK_SECRET)) {
      throw new AppError(401, 'WEBHOOK_SIGNATURE_INVALID', 'Invalid exchange webhook signature.');
    }

    const parsed = exchangeWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      throw parsed.error;
    }

    const data = parsed.data;
    await prisma.exchangeUserReference.updateMany({
      where: { exchangeUserId: data.exchangeUserId },
      data: {
        ...(data.kycStatus ? { kycStatus: data.kycStatus } : {}),
        ...(data.accountStatus ? { accountStatus: data.accountStatus } : {}),
        ...(data.countryCode ? { countryCode: data.countryCode.toUpperCase() } : {}),
        lastSyncedAt: new Date(),
      },
    });

    res.json({ success: true, data: { handled: data.event } });
  } catch (err) {
    next(err);
  }
});
