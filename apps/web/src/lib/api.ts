export const API_BASE_URL =
  typeof window !== 'undefined'
    ? '/api/v1'
    : process.env.NEXT_PUBLIC_API_BASE_URL ?? 'http://localhost:4000/api/v1';

export const SOCKET_URL =
  process.env.NEXT_PUBLIC_SOCKET_URL ?? 'http://localhost:4000';

export const EXCHANGE_NAME =
  process.env.NEXT_PUBLIC_EXCHANGE_NAME ?? 'ApexExchange';

export const EXCHANGE_URL =
  process.env.NEXT_PUBLIC_EXCHANGE_URL ?? 'https://exchange.example.com';

export const EXCHANGE_MARKETS_URL =
  process.env.NEXT_PUBLIC_EXCHANGE_MARKETS_URL ?? `${EXCHANGE_URL}/markets`;

export const EXCHANGE_TRADE_URL =
  process.env.NEXT_PUBLIC_EXCHANGE_TRADE_URL ?? `${EXCHANGE_URL}/trade`;

export const REWARD_DISTRIBUTION_UTC =
  process.env.NEXT_PUBLIC_REWARD_TIME_UTC ?? 'Daily, 00:00 UTC';

function getCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie
    .split('; ')
    .find((row) => row.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.split('=').slice(1).join('=')) : undefined;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { adminToken?: string } = {}
): Promise<T> {
  const { adminToken, headers, ...rest } = options;
  const isAdminRoute = path.startsWith('/admin');
  const csrfToken = isAdminRoute
    ? getCookie('admin_csrf') ?? getCookie('staking_csrf')
    : getCookie('staking_csrf');

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...rest,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
      ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
      ...(headers ?? {}),
    },
  });

  const payload = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    error?: { code?: string; message?: string; details?: Record<string, unknown> };
  };

  if (!res.ok || payload.success === false) {
    if (
      res.status === 401 &&
      typeof window !== 'undefined' &&
      !path.startsWith('/admin') &&
      path !== '/account/me'
    ) {
      window.dispatchEvent(new CustomEvent('staking:unauthorized'));
    }
    throw new ApiError(
      res.status,
      payload.error?.code ?? 'API_ERROR',
      payload.error?.message ?? 'Request failed',
      payload.error?.details
    );
  }

  return payload.data as T;
}

export function createIdempotencyKey(prefix = 'stk'): string {
  const rand =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${rand}`;
}
