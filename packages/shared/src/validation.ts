import { z } from 'zod';
import { SupportedLocale, ThemePreference } from './enums';

export const positiveAmountStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,18})?$/, 'Amount must be a positive decimal with up to 18 decimal places')
  .refine((val) => Number(val) > 0 || /^0\.\d*[1-9]\d*$/.test(val), {
    message: 'Amount must be greater than zero',
  });

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(16, 'Idempotency key must be at least 16 characters')
  .max(128, 'Idempotency key must be at most 128 characters')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid idempotency key format');

export const stakeRequestSchema = z.object({
  assetId: z.string().uuid(),
  amount: positiveAmountStringSchema,
  twoFaCode: z.string().trim().min(6).max(32),
  acceptedRiskDisclosure: z.literal(true, {
    errorMap: () => ({ message: 'You must acknowledge staking risks before confirming' }),
  }),
  positionId: z.string().uuid().optional(),
});

export const unstakeRequestSchema = z.object({
  amount: positiveAmountStringSchema,
  twoFaCode: z.string().trim().min(6).max(32),
});

export const rewardCalculatorSchema = z.object({
  amount: positiveAmountStringSchema,
  durationDays: z.union([z.literal(30), z.literal(180), z.literal(365)]),
});

export const termsAcceptanceSchema = z.object({
  termsVersion: z.string().trim().min(1).max(32),
  riskVersion: z.string().trim().min(1).max(32),
  accepted: z.literal(true),
});

export const userPreferencesSchema = z.object({
  theme: z.nativeEnum(ThemePreference).optional(),
  locale: z.nativeEnum(SupportedLocale).optional(),
});

export const notificationPreferencesSchema = z.object({
  rewardFrequency: z.enum(['INDIVIDUAL', 'WEEKLY']),
  promotionalEnabled: z.boolean(),
  informationalEnabled: z.boolean(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
