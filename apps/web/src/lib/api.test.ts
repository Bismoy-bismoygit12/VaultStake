import { describe, expect, it } from 'vitest';
import { idempotencyKeySchema } from '@staking/shared';
import { ApiError, createIdempotencyKey } from './api';

describe('Frontend API Helpers', () => {
  it('generates valid idempotency keys accepted by backend schema', () => {
    const key = createIdempotencyKey('stk');
    expect(idempotencyKeySchema.safeParse(key).success).toBe(true);
  });

  it('preserves financial error metadata on ApiError', () => {
    const err = new ApiError(504, 'PROVIDER_TIMEOUT_RECONCILING', 'Timeout', {
      fundsMoved: true,
      operationPending: true,
    });
    expect(err.status).toBe(504);
    expect(err.details?.fundsMoved).toBe(true);
    expect(err.details?.operationPending).toBe(true);
  });
});
