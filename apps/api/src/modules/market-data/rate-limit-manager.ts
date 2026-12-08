interface CircuitState {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  halfOpenInFlight: boolean;
  consecutiveFailures: number;
  openedUntilMs: number;
  retryAfterUntilMs: number;
  timestamps: number[]; // sliding 60s request log
  lastError: string | null;
}

export class RateLimitManager {
  private states = new Map<string, CircuitState>();

  private getOrCreate(slug: string): CircuitState {
    let s = this.states.get(slug);
    if (!s) {
      s = {
        state: 'CLOSED',
        halfOpenInFlight: false,
        consecutiveFailures: 0,
        openedUntilMs: 0,
        retryAfterUntilMs: 0,
        timestamps: [],
        lastError: null,
      };
      this.states.set(slug, s);
    }
    return s;
  }

  canExecute(slug: string, maxRpm: number): { allowed: boolean; reason?: string } {
    const now = Date.now();
    const s = this.getOrCreate(slug);

    if (now < s.retryAfterUntilMs) {
      return {
        allowed: false,
        reason: `Rate-limited until ${new Date(s.retryAfterUntilMs).toISOString()}`,
      };
    }

    if (s.state === 'OPEN') {
      if (now < s.openedUntilMs) {
        return {
          allowed: false,
          reason: `Circuit breaker OPEN until ${new Date(s.openedUntilMs).toISOString()}`,
        };
      }
      s.state = 'HALF_OPEN';
      s.halfOpenInFlight = false;
    }

    if (s.state === 'HALF_OPEN') {
      if (s.halfOpenInFlight) {
        return { allowed: false, reason: 'Circuit breaker HALF_OPEN probe already in progress' };
      }
      s.halfOpenInFlight = true;
    }

    // Prune older than 60s
    const cutoff = now - 60_000;
    s.timestamps = s.timestamps.filter((t) => t > cutoff);
    if (s.timestamps.length >= Math.max(10, maxRpm)) {
      s.halfOpenInFlight = false;
      return { allowed: false, reason: `Local RPM budget exhausted (${maxRpm}/min)` };
    }

    s.timestamps.push(now);
    return { allowed: true };
  }

  recordSuccess(slug: string): void {
    const s = this.getOrCreate(slug);
    s.state = 'CLOSED';
    s.halfOpenInFlight = false;
    s.consecutiveFailures = 0;
    s.openedUntilMs = 0;
    s.lastError = null;
  }

  recordFailure(slug: string, statusCode: number | null, message: string, retryAfterMs?: number): void {
    const now = Date.now();
    const s = this.getOrCreate(slug);
    s.halfOpenInFlight = false;
    s.lastError = message;

    if (retryAfterMs && retryAfterMs > 0) {
      s.retryAfterUntilMs = Math.max(s.retryAfterUntilMs, now + Math.min(300_000, retryAfterMs));
    }

    if (statusCode === 429) {
      s.retryAfterUntilMs = Math.max(s.retryAfterUntilMs, now + (retryAfterMs ?? 30_000));
      s.consecutiveFailures += 1;
      return;
    }

    if (statusCode === 403 || statusCode === 451) {
      // Geo/WAF block: cool off for 5 minutes before retrying
      s.state = 'OPEN';
      s.openedUntilMs = now + 300_000;
      s.consecutiveFailures += 1;
      return;
    }

    s.consecutiveFailures += 1;
    if (s.state === 'HALF_OPEN' || s.consecutiveFailures >= 5) {
      const backoffMs = Math.min(300_000, 15_000 * 2 ** Math.min(4, Math.max(0, s.consecutiveFailures - 5)));
      s.state = 'OPEN';
      s.openedUntilMs = now + backoffMs;
    }
  }

  getStatus(slug: string): {
    circuitState: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
    consecutiveFailures: number;
    requestsLastMinute: number;
    lastError: string | null;
  } {
    const s = this.getOrCreate(slug);
    const cutoff = Date.now() - 60_000;
    s.timestamps = s.timestamps.filter((t) => t > cutoff);
    return {
      circuitState: s.state,
      consecutiveFailures: s.consecutiveFailures,
      requestsLastMinute: s.timestamps.length,
      lastError: s.lastError,
    };
  }
}

export const sharedRateLimitManager = new RateLimitManager();
