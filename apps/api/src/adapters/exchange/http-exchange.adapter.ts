import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { ExchangeAccountStatus, KycStatus } from '@staking/shared';
import { env } from '../../config/env';
import type {
  ExchangeLedgerEntry,
  ExchangeSsoClaims,
  ExchangeTransferRequest,
  ExchangeTransferResult,
  ExchangeUserProfile,
  ExchangeWalletBalance,
  IExchangeAdapter,
} from './exchange.interface';

/**
 * PRODUCTION EXCHANGE ADAPTER.
 * Communicates with the client's existing exchange over signed JWT/JWKS SSO and authenticated REST APIs.
 */
export class HttpExchangeAdapter implements IExchangeAdapter {
  readonly mode = 'production' as const;

  private jwks = env.SSO_JWKS_URI ? createRemoteJWKSet(new URL(env.SSO_JWKS_URI)) : null;

  private async requestExchange<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${env.EXCHANGE_API_BASE_URL}${path}`;
    const timestamp = Date.now().toString();
    const bodyStr = typeof init.body === 'string' ? init.body : '';
    const signature = crypto
      .createHmac('sha256', env.EXCHANGE_API_SECRET)
      .update(`${timestamp}:${init.method ?? 'GET'}:${path}:${bodyStr}`)
      .digest('hex');

    const headersMap = (init.headers ?? {}) as Record<string, string>;
    const method = (init.method ?? 'GET').toUpperCase();
    const isIdempotent = method === 'GET' || Boolean(headersMap['Idempotency-Key']);
    const maxAttempts = isIdempotent ? 3 : 1;

    let lastErr: unknown;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await fetch(url, {
          ...init,
          headers: {
            'Content-Type': 'application/json',
            'X-Exchange-Api-Key': env.EXCHANGE_API_KEY,
            'X-Exchange-Timestamp': timestamp,
            'X-Exchange-Signature': signature,
            ...(init.headers ?? {}),
          },
          signal: AbortSignal.timeout(10_000),
        });

        if (res.ok) {
          return (await res.json()) as T;
        }

        const text = await res.text().catch(() => '');
        const retryableStatus = res.status === 429 || res.status >= 502;
        if (attempt < maxAttempts - 1 && retryableStatus) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
        throw new Error(`Exchange API error (${res.status}) on ${path}: ${text}`);
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
          continue;
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(`Exchange API failure on ${path}`);
  }

  getSsoRedirectUrl(state: string): string {
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: env.SSO_CLIENT_ID,
      redirect_uri: env.SSO_CALLBACK_URL,
      scope: 'openid profile email staking',
      state,
    });
    return `${env.SSO_ISSUER}/authorize?${params.toString()}`;
  }

  async verifySsoToken(token: string): Promise<ExchangeSsoClaims> {
    const verifyOptions = {
      issuer: env.SSO_ISSUER,
      audience: env.SSO_AUDIENCE,
    };

    const { payload } = this.jwks
      ? await jwtVerify(token, this.jwks, verifyOptions)
      : await jwtVerify(token, new TextEncoder().encode(env.SSO_JWT_SECRET), verifyOptions);

    if (!payload.sub || !payload.jti || !payload.exp) {
      throw new Error('Exchange SSO JWT missing required claims (sub, jti, exp)');
    }

    return {
      exchangeUserId: String(payload.sub),
      email: String(payload.email ?? ''),
      fullName: String(payload.name ?? ''),
      countryCode: String(payload.country ?? 'XX').toUpperCase(),
      kycStatus: (payload.kyc_status as KycStatus) ?? KycStatus.PENDING,
      accountStatus: (payload.account_status as ExchangeAccountStatus) ?? ExchangeAccountStatus.ACTIVE,
      jti: String(payload.jti),
      exp: Number(payload.exp),
    };
  }

  async getUserProfile(exchangeUserId: string): Promise<ExchangeUserProfile> {
    return this.requestExchange<ExchangeUserProfile>(
      `/users/${encodeURIComponent(exchangeUserId)}/profile`
    );
  }

  async getEligibleBalances(
    exchangeUserId: string,
    tickers: string[]
  ): Promise<ExchangeWalletBalance[]> {
    const query = new URLSearchParams({ tickers: tickers.join(',') });
    return this.requestExchange<ExchangeWalletBalance[]>(
      `/users/${encodeURIComponent(exchangeUserId)}/balances?${query.toString()}`
    );
  }

  async verifyTwoFactor(exchangeUserId: string, twoFaCode: string): Promise<boolean> {
    const res = await this.requestExchange<{ verified: boolean }>('/2fa/verify', {
      method: 'POST',
      body: JSON.stringify({ exchangeUserId, code: twoFaCode }),
    });
    return Boolean(res.verified);
  }

  async executeInternalTransfer(req: ExchangeTransferRequest): Promise<ExchangeTransferResult> {
    return this.requestExchange<ExchangeTransferResult>('/transfers/internal', {
      method: 'POST',
      headers: {
        'Idempotency-Key': req.idempotencyKey,
      },
      body: JSON.stringify(req),
    });
  }

  async fetchDailyLedgerEntries(dateIso: string): Promise<ExchangeLedgerEntry[]> {
    return this.requestExchange<ExchangeLedgerEntry[]>(
      `/ledger/staking-transfers?date=${encodeURIComponent(dateIso)}`
    );
  }

  getDepositUrl(ticker?: string): string {
    return ticker
      ? `${env.EXCHANGE_DEPOSIT_URL}?asset=${encodeURIComponent(ticker)}`
      : env.EXCHANGE_DEPOSIT_URL;
  }

  getKycUrl(): string {
    return env.EXCHANGE_KYC_URL;
  }

  getSupportTicketUrl(params: { exchangeUserId: string; txId?: string }): string {
    const q = new URLSearchParams({
      category: 'staking',
      userId: params.exchangeUserId,
    });
    if (params.txId) q.set('transactionId', params.txId);
    return `${env.EXCHANGE_SUPPORT_TICKET_URL}?${q.toString()}`;
  }
}
