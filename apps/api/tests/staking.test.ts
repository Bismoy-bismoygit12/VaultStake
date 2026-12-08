import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TransferDirection } from '@staking/shared';
import { SandboxExchangeAdapter } from '../src/adapters/exchange/sandbox-exchange.adapter';
import { decryptSensitiveValue, encryptSensitiveValue } from '../src/config/crypto';
import { requireAdminRole } from '../src/middleware/adminAuth';

describe('Crypto & Security Helpers', () => {
  it('encrypts and decrypts sensitive tokens with AES-256-GCM', () => {
    const secret = 'provider-api-secret-value-123';
    const encrypted = encryptSensitiveValue(secret);
    expect(encrypted).not.toContain(secret);
    expect(decryptSensitiveValue(encrypted)).toBe(secret);
  });

  it('enforces backend Admin RBAC roles', () => {
    const middleware = requireAdminRole('SUPER_ADMIN' as never);
    const next = vi.fn();
    middleware(
      {
        adminAuth: {
          adminId: 'a1',
          email: 'support@vaultstake.local',
          fullName: 'Support User',
          role: 'SUPPORT_CONTENT' as never,
        },
      } as never,
      {} as never,
      next
    );
    expect(next).toHaveBeenCalledTimes(1);
    const err = next.mock.calls[0]?.[0] as { statusCode?: number; code?: string };
    expect(err.statusCode).toBe(403);
    expect(err.code).toBe('ADMIN_FORBIDDEN');
  });
});

describe('Sandbox Exchange Adapter Financial Integrity', () => {
  let adapter: SandboxExchangeAdapter;

  beforeEach(() => {
    adapter = new SandboxExchangeAdapter();
  });

  it('prevents double-deduction on duplicate idempotencyKey internal transfers', async () => {
    const req = {
      idempotencyKey: 'idem_stake_key_00000001',
      exchangeUserId: 'usr_verified_001',
      ticker: 'ETH',
      amount: '1.000000000000000000',
      direction: TransferDirection.EXCHANGE_TO_STAKING,
    };

    const first = await adapter.executeInternalTransfer(req);
    const second = await adapter.executeInternalTransfer(req);

    expect(first.status).toBe('CONFIRMED');
    expect(second.exchangeRef).toBe(first.exchangeRef);

    const balances = await adapter.getEligibleBalances('usr_verified_001', ['ETH']);
    // Started with 4.5 ETH -> only 1.0 deducted, leaving 3.5 ETH
    expect(balances[0]?.availableBalance).toBe('3.500000000000000000');
  });

  it('rejects transfers exceeding available exchange balance', async () => {
    const res = await adapter.executeInternalTransfer({
      idempotencyKey: 'idem_overdraw_00000001',
      exchangeUserId: 'usr_verified_001',
      ticker: 'ETH',
      amount: '99.000000000000000000',
      direction: TransferDirection.EXCHANGE_TO_STAKING,
    });
    expect(res.status).toBe('FAILED');
    expect(res.failureReason).toContain('Insufficient');
  });

  it('validates 2FA codes and rejects 000000', async () => {
    expect(await adapter.verifyTwoFactor('usr_verified_001', '123456')).toBe(true);
    expect(await adapter.verifyTwoFactor('usr_verified_001', '000000')).toBe(false);
    expect(await adapter.verifyTwoFactor('usr_verified_001', 'abc')).toBe(false);
  });
});
