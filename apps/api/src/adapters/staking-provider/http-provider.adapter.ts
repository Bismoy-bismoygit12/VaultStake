import crypto from 'node:crypto';
import { env } from '../../config/env';
import type {
  IStakingProviderAdapter,
  ProviderOperationStatus,
  ProviderRewardBatch,
  ProviderStakeRequest,
  ProviderStakeResult,
  ProviderUnstakeRequest,
  ProviderUnstakeResult,
  ProviderValidatorMetrics,
} from './provider.interface';

/**
 * PRODUCTION STAKING PROVIDER ADAPTER.
 * Integrates with institutional staking provider REST APIs using HMAC/API-key auth.
 */
export class HttpStakingProviderAdapter implements IStakingProviderAdapter {
  readonly mode = 'production' as const;

  private async requestProvider<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = `${env.STAKING_PROVIDER_API_URL}${path}`;
    const timestamp = Date.now().toString();
    const bodyStr = typeof init.body === 'string' ? init.body : '';
    const signature = crypto
      .createHmac('sha256', env.STAKING_PROVIDER_API_SECRET)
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
            'X-Provider-Api-Key': env.STAKING_PROVIDER_API_KEY,
            'X-Provider-Timestamp': timestamp,
            'X-Provider-Signature': signature,
            ...(init.headers ?? {}),
          },
          signal: AbortSignal.timeout(15_000),
        });

        if (res.ok) {
          return (await res.json()) as T;
        }

        const text = await res.text().catch(() => '');
        const retryableStatus = res.status === 429 || res.status >= 502;
        if (attempt < maxAttempts - 1 && retryableStatus) {
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
          continue;
        }
        throw new Error(`Staking Provider API error (${res.status}) on ${path}: ${text}`);
      } catch (err) {
        lastErr = err;
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
          continue;
        }
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(`Staking Provider failure on ${path}`);
  }

  async submitStake(req: ProviderStakeRequest): Promise<ProviderStakeResult> {
    return this.requestProvider<ProviderStakeResult>('/stakes', {
      method: 'POST',
      headers: { 'Idempotency-Key': req.idempotencyKey },
      body: JSON.stringify(req),
    });
  }

  async submitUnstake(req: ProviderUnstakeRequest): Promise<ProviderUnstakeResult> {
    return this.requestProvider<ProviderUnstakeResult>('/unstakes', {
      method: 'POST',
      headers: { 'Idempotency-Key': req.idempotencyKey },
      body: JSON.stringify(req),
    });
  }

  async getOperationStatus(providerRef: string): Promise<ProviderOperationStatus> {
    return this.requestProvider<ProviderOperationStatus>(
      `/operations/${encodeURIComponent(providerRef)}`
    );
  }

  async fetchRewardBatches(ticker: string, sinceIso: string): Promise<ProviderRewardBatch[]> {
    const query = new URLSearchParams({ ticker, since: sinceIso });
    return this.requestProvider<ProviderRewardBatch[]>(`/rewards?${query.toString()}`);
  }

  async fetchValidatorMetrics(
    operatorAddresses: string[]
  ): Promise<ProviderValidatorMetrics[]> {
    return this.requestProvider<ProviderValidatorMetrics[]>('/validators/metrics', {
      method: 'POST',
      body: JSON.stringify({ operatorAddresses }),
    });
  }
}
