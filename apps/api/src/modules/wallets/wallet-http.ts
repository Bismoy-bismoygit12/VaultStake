import Decimal from 'decimal.js';
import { env } from '../../config/env';

export interface RetryFetchOptions {
  timeoutMs?: number;
  maxRetries?: number;
}

/**
 * Fetches JSON with timeout and bounded exponential backoff on 429 / 5xx responses.
 */
export async function fetchJsonWithRetry<T>(
  url: string,
  init?: RequestInit,
  opts?: RetryFetchOptions
): Promise<T> {
  const timeoutMs = opts?.timeoutMs ?? env.WALLET_INDEXER_TIMEOUT_MS;
  const maxRetries = opts?.maxRetries ?? 2;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          Accept: 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });

      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfterSec = Number(res.headers.get('retry-after') || '0');
        const backoffMs =
          retryAfterSec > 0 && retryAfterSec <= 5
            ? retryAfterSec * 1000
            : Math.min(2500, 350 * 2 ** attempt);
        await new Promise((r) => setTimeout(r, backoffMs));
        continue;
      }

      if (!res.ok) {
        const bodySnippet = await res.text().catch(() => '');
        throw new Error(`HTTP ${res.status} from ${new URL(url).hostname}: ${bodySnippet.slice(0, 140)}`);
      }

      return (await res.json()) as T;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 350 * 2 ** attempt));
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export function formatRawUnits(raw: string | bigint | number, decimals: number): string {
  try {
    const rawStr = typeof raw === 'bigint' ? raw.toString() : String(raw).trim() || '0';
    if (!/^-?\d+$/.test(rawStr)) return '0';
    if (decimals <= 0) return rawStr;
    const scale = new Decimal(10).pow(decimals);
    return new Decimal(rawStr).div(scale).toFixed();
  } catch {
    return '0';
  }
}

export function isNonZeroAmount(rawOrFormatted: string | null | undefined): boolean {
  if (!rawOrFormatted) return false;
  try {
    return !new Decimal(rawOrFormatted).isZero();
  } catch {
    return false;
  }
}
