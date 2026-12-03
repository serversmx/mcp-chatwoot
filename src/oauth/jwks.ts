import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createLocalJWKSet, errors, type JSONWebKeySet, type JWTVerifyGetKey } from 'jose';
import { logger } from '../utils/logger.js';

/** Keys younger than this are used without any refresh. */
export const JWKS_MAX_AGE_MS = 10 * 60 * 1000;
/** Cached keys older than this are never used, even if every refresh fails. */
export const JWKS_STALE_LIMIT_MS = 60 * 60 * 1000;
/** Minimum time between background refreshes and between forced (unknown kid) refreshes. */
export const JWKS_COOLDOWN_MS = 30 * 1000;
/** How long a failed download is remembered while there are no usable keys. */
export const JWKS_NEGATIVE_TTL_MS = 15 * 1000;
export const JWKS_DOWNLOAD_TIMEOUT_MS = 10 * 1000;
export const JWKS_MAX_BYTES = 64 * 1024;

export type FetchJwks = (url: string) => Promise<unknown>;

export interface JwksResolver extends JWTVerifyGetKey {
  /** Warm the cache; never blocks startup and must be called with a catch. */
  preload(): Promise<void>;
}

function validateJwks(jwks: unknown): JWTVerifyGetKey {
  const keys = (jwks as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(keys) || keys.length === 0) throw new Error('Invalid JWKS');
  return createLocalJWKSet(jwks as JSONWebKeySet);
}

export interface DownloadOptions {
  timeoutMs?: number;
}

/**
 * Downloads the JWKS with one total deadline (DNS, connection and body), a 64 KiB cap and no
 * redirects: anything other than a 200 is a failure.
 */
export function downloadJwks(url: string, options: DownloadOptions = {}): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? JWKS_DOWNLOAD_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    let settled = false;
    let req: ReturnType<typeof httpsRequest> | undefined;
    let response: IncomingMessage | undefined;
    const timer = setTimeout(() => fail(new Error('JWKS download timed out')), timeoutMs);
    const fail = (err: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
      response?.destroy();
      req?.destroy();
    };
    try {
      const doRequest = new URL(url).protocol === 'http:' ? httpRequest : httpsRequest;
      req = doRequest(
        url,
        { method: 'GET', headers: { Accept: 'application/json' } },
        (res) => {
          response = res;
          res.on('error', fail);
          res.on('aborted', () => fail(new Error('Incomplete JWKS response')));
          if (res.statusCode !== 200) {
            fail(new Error('Unexpected JWKS status'));
            return;
          }
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > JWKS_MAX_BYTES) {
              fail(new Error('JWKS response too large'));
              return;
            }
            chunks.push(chunk);
          });
          res.on('end', () => {
            if (settled) return;
            try {
              const jwks: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              validateJwks(jwks);
              settled = true;
              clearTimeout(timer);
              resolve(jwks);
            } catch (err) {
              fail(err instanceof Error ? err : new Error('Invalid JWKS'));
            }
          });
        },
      );
      req.on('error', fail);
      req.end();
    } catch (err) {
      fail(err instanceof Error ? err : new Error('JWKS request failed'));
    }
  });
}

export interface JwksResolverOptions {
  fetchJwks?: FetchJwks;
  now?: () => number;
}

/**
 * Key resolver with a local cache:
 * - keys are fresh for 10 minutes; older keys trigger a background refresh (30 s cooldown);
 * - if refreshes fail, cached keys stay usable only until they are 1 hour old (a failure never
 *   extends their lifetime);
 * - an unknown kid forces one refresh (30 s cooldown); concurrent callers share one download;
 * - with no usable keys, failures are cached for 15 s and callers get "JWKS unavailable" (503).
 */
export function createJwksResolver(jwksUrl: string, options: JwksResolverOptions = {}): JwksResolver {
  const fetchJwks = options.fetchJwks ?? ((url: string) => downloadJwks(url));
  const now = options.now ?? Date.now;

  let local: JWTVerifyGetKey | undefined;
  let updatedAt = -Infinity;
  let pending: Promise<void> | undefined;
  let lastForcedAt = -Infinity;
  let lastAttemptAt = -Infinity;
  let failedAt = -Infinity;

  const usable = (): boolean => local !== undefined && now() - updatedAt < JWKS_STALE_LIMIT_MS;

  const refresh = (): Promise<void> => {
    if (!usable() && now() - failedAt < JWKS_NEGATIVE_TTL_MS) {
      return Promise.reject(new Error('JWKS unavailable'));
    }
    if (!pending) {
      lastAttemptAt = now();
      pending = (async () => {
        try {
          const next = validateJwks(await fetchJwks(jwksUrl));
          local = next;
          updatedAt = now();
          failedAt = -Infinity;
        } catch {
          if (!usable()) {
            failedAt = now();
            throw new Error('JWKS unavailable');
          }
          logger.warn('JWKS refresh failed; using cached keys');
        }
      })().finally(() => {
        pending = undefined;
      });
    }
    return pending;
  };

  const resolve: JWTVerifyGetKey = async (header, token) => {
    const needsRefresh = !usable();
    if (needsRefresh) {
      await refresh();
    } else if (now() - updatedAt > JWKS_MAX_AGE_MS && now() - lastAttemptAt >= JWKS_COOLDOWN_MS) {
      // Old but usable keys: refresh in the background so a slow JWKS host never delays requests.
      void refresh().catch(() => {});
    }
    // A concurrent refresh must not extend the lifetime of expired keys.
    if (!local || !usable()) throw new Error('JWKS unavailable');
    try {
      return await local(header, token);
    } catch (err) {
      if (!(err instanceof errors.JWKSNoMatchingKey)) throw err;
      // An unknown kid waits for a download already in flight (it may bring the rotated key).
      if (pending) {
        await pending.catch(() => {});
        if (!local || !usable()) throw new Error('JWKS unavailable');
        return local(header, token);
      }
      if (needsRefresh || now() - lastForcedAt < JWKS_COOLDOWN_MS) throw err;
      lastForcedAt = now();
      await refresh();
      if (!local || !usable()) throw new Error('JWKS unavailable');
      return local(header, token);
    }
  };

  return Object.assign(resolve, { preload: refresh });
}
