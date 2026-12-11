export interface ShareRateLimitOptions {
  maxAttempts?: number;
  windowMs?: number;
}

export interface ShareRateLimitCheckResult {
  allowed: boolean;
  retryAfterSeconds: number;
  remainingAttempts: number;
}

interface RateLimitEntry {
  failures: number;
  resetAt: number;
}

export const DEFAULT_SHARE_RATE_LIMIT_MAX_ATTEMPTS = 10;
export const DEFAULT_SHARE_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000; // 15 minutos

export function makeShareRateLimitKey(canonicalClientIp: string, tokenHash: string): string {
  return `${canonicalClientIp}:${tokenHash}`;
}

export class ShareRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly entries: Map<string, RateLimitEntry>;
  private opCount: number;

  constructor(options?: ShareRateLimitOptions) {
    this.maxAttempts = Math.max(1, options?.maxAttempts ?? DEFAULT_SHARE_RATE_LIMIT_MAX_ATTEMPTS);
    this.windowMs = Math.max(1000, options?.windowMs ?? DEFAULT_SHARE_RATE_LIMIT_WINDOW_MS);
    this.entries = new Map();
    this.opCount = 0;
  }

  public check(key: string, nowMs: number = Date.now()): ShareRateLimitCheckResult {
    this.maybePurge(nowMs);
    const entry = this.entries.get(key);
    if (!entry) {
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: this.maxAttempts,
      };
    }

    if (nowMs >= entry.resetAt) {
      this.entries.delete(key);
      return {
        allowed: true,
        retryAfterSeconds: 0,
        remainingAttempts: this.maxAttempts,
      };
    }

    if (entry.failures >= this.maxAttempts) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - nowMs) / 1000));
      return {
        allowed: false,
        retryAfterSeconds,
        remainingAttempts: 0,
      };
    }

    return {
      allowed: true,
      retryAfterSeconds: 0,
      remainingAttempts: Math.max(0, this.maxAttempts - entry.failures),
    };
  }

  public recordFailure(key: string, nowMs: number = Date.now()): ShareRateLimitCheckResult {
    this.maybePurge(nowMs);
    const existing = this.entries.get(key);
    if (!existing || nowMs >= existing.resetAt) {
      const entry: RateLimitEntry = {
        failures: 1,
        resetAt: nowMs + this.windowMs,
      };
      this.entries.set(key, entry);
      const blocked = entry.failures >= this.maxAttempts;
      return {
        allowed: !blocked,
        retryAfterSeconds: blocked ? Math.max(1, Math.ceil(this.windowMs / 1000)) : 0,
        remainingAttempts: Math.max(0, this.maxAttempts - entry.failures),
      };
    }

    existing.failures += 1;
    const blocked = existing.failures >= this.maxAttempts;
    return {
      allowed: !blocked,
      retryAfterSeconds: blocked ? Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)) : 0,
      remainingAttempts: Math.max(0, this.maxAttempts - existing.failures),
    };
  }

  public reset(key: string): void {
    this.entries.delete(key);
  }

  public purge(nowMs: number = Date.now()): number {
    let removed = 0;
    for (const [k, entry] of this.entries.entries()) {
      if (nowMs >= entry.resetAt) {
        this.entries.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  public size(): number {
    return this.entries.size;
  }

  private maybePurge(nowMs: number): void {
    this.opCount += 1;
    if (this.opCount % 100 === 0 || this.entries.size > 500) {
      this.purge(nowMs);
    }
  }
}
