export interface RateLimitOptions {
  /** Requests allowed per window and per key. */
  max: number;
  windowMs: number;
  now?: () => number;
}

export interface RateLimiter {
  /** Counts one request; `retryAfterSeconds` is set when the request is over the limit. */
  hit(key: string): { allowed: true } | { allowed: false; retryAfterSeconds: number };
}

export const DEFAULT_RATE_LIMIT: RateLimitOptions = { max: 120, windowMs: 60_000 };

/** Fixed-window counter per key (the authenticated subject). It complements the proxy's limit. */
export function createRateLimiter(options: RateLimitOptions = DEFAULT_RATE_LIMIT): RateLimiter {
  const now = options.now ?? Date.now;
  const windows = new Map<string, { start: number; count: number }>();

  return {
    hit(key) {
      const time = now();
      let entry = windows.get(key);
      if (!entry || time - entry.start >= options.windowMs) {
        entry = { start: time, count: 0 };
        windows.set(key, entry);
      }
      entry.count += 1;
      if (entry.count > options.max) {
        const retryAfterSeconds = Math.max(1, Math.ceil((entry.start + options.windowMs - time) / 1000));
        return { allowed: false, retryAfterSeconds };
      }
      return { allowed: true };
    },
  };
}
