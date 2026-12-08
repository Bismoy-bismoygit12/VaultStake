import { Router } from 'express';
import { z } from 'zod';
import {
  idempotencyKeySchema,
  positiveAmountStringSchema,
  stakeRequestSchema,
  unstakeRequestSchema,
} from '@staking/shared';
import { requireEligibleStaker, requireUserAuth } from '../../middleware/auth';
import { AppError } from '../../middleware/errorHandler';
import { sensitiveFinancialRateLimiter } from '../../middleware/rateLimit';
import { paramStr, validateBody } from '../../middleware/validate';
import { executeStake, executeUnstake, getStakeQuote } from './staking.service';

export const stakingRouter = Router();

const quoteSchema = z.object({
  assetId: z.string().uuid(),
  amount: positiveAmountStringSchema,
});

stakingRouter.post(
  '/quote',
  requireUserAuth,
  validateBody(quoteSchema),
  async (req, res, next) => {
    try {
      const { assetId, amount } = req.body as z.infer<typeof quoteSchema>;
      const quote = await getStakeQuote({
        assetId,
        amount,
        exchangeUserId: req.userAuth!.exchangeUserId,
      });
      res.json({ success: true, data: quote });
    } catch (err) {
      next(err);
    }
  }
);

stakingRouter.post(
  '/stake',
  requireUserAuth,
  requireEligibleStaker,
  sensitiveFinancialRateLimiter,
  validateBody(stakeRequestSchema),
  async (req, res, next) => {
    try {
      const headerKey = req.headers['idempotency-key'];
      const parsedKey = idempotencyKeySchema.safeParse(headerKey);
      if (!parsedKey.success) {
        throw new AppError(
          400,
          'MISSING_IDEMPOTENCY_KEY',
          'A valid Idempotency-Key header (16-128 alphanumeric/-/_ chars) is required.'
        );
      }

      const body = req.body as z.infer<typeof stakeRequestSchema>;
      const result = await executeStake({
        idempotencyKey: parsedKey.data,
        userRefId: req.userAuth!.userRefId,
        exchangeUserId: req.userAuth!.exchangeUserId,
        email: req.userAuth!.email,
        assetId: body.assetId,
        amount: body.amount,
        twoFaCode: body.twoFaCode,
        positionId: body.positionId,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);

stakingRouter.post(
  '/positions/:id/unstake',
  requireUserAuth,
  sensitiveFinancialRateLimiter,
  validateBody(unstakeRequestSchema),
  async (req, res, next) => {
    try {
      const headerKey = req.headers['idempotency-key'];
      const parsedKey = idempotencyKeySchema.safeParse(headerKey);
      if (!parsedKey.success) {
        throw new AppError(
          400,
          'MISSING_IDEMPOTENCY_KEY',
          'A valid Idempotency-Key header is required.'
        );
      }

      const body = req.body as z.infer<typeof unstakeRequestSchema>;
      const result = await executeUnstake({
        idempotencyKey: parsedKey.data,
        userRefId: req.userAuth!.userRefId,
        exchangeUserId: req.userAuth!.exchangeUserId,
        email: req.userAuth!.email,
        positionId: paramStr(req.params.id),
        amount: body.amount,
        twoFaCode: body.twoFaCode,
      });

      res.status(result.idempotentReplay ? 200 : 201).json({
        success: true,
        data: result,
      });
    } catch (err) {
      next(err);
    }
  }
);
