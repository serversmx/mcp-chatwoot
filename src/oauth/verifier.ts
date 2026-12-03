import { jwtVerify, errors, type JWTVerifyGetKey } from 'jose';
import type { OAuthConfig } from './config.js';

export type OAuthErrorCode =
  | 'invalid_token'
  | 'access_denied'
  | 'insufficient_scope'
  | 'temporarily_unavailable';

export type VerifyResult =
  | { ok: true; sub: string; clientId: string }
  | {
      ok: false;
      status: 401 | 403 | 503;
      error: OAuthErrorCode;
      /** Only present once the signature has been verified. */
      sub?: string;
      client?: string;
    };

export const MAX_TOKEN_LENGTH = 8192;
export const MAX_TOKEN_LIFETIME_SECONDS = 3600;
const CLOCK_TOLERANCE_SECONDS = 5;

const invalid = (): VerifyResult => ({ ok: false, status: 401, error: 'invalid_token' });

export interface VerifierOptions {
  keySet: JWTVerifyGetKey;
  now?: () => number;
}

/**
 * Verifies an OAuth 2.1 access token (JWT, typ at+jwt) and applies the identity allowlists.
 * Never throws: every outcome is a VerifyResult.
 */
export function createTokenVerifier(
  config: OAuthConfig,
  options: VerifierOptions,
): (token: string) => Promise<VerifyResult> {
  const now = options.now ?? Date.now;

  return async (token) => {
    if (token.length > MAX_TOKEN_LENGTH) return invalid();

    let payload;
    try {
      ({ payload } = await jwtVerify(token, options.keySet, {
        issuer: config.issuer,
        audience: config.resource,
        algorithms: config.algorithms,
        typ: 'at+jwt',
        requiredClaims: ['iss', 'aud', 'sub', 'exp', 'iat'],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        currentDate: new Date(now()),
      }));
    } catch (err) {
      // Every jose error means the token itself is bad; anything else (the key resolver giving up)
      // means we cannot verify right now.
      if (err instanceof errors.JOSEError) return invalid();
      return { ok: false, status: 503, error: 'temporarily_unavailable' };
    }

    const sub = payload.sub;
    if (typeof sub !== 'string' || sub === '') return invalid();
    const clientClaims = [payload.client_id, payload.azp];
    const firstClient = payload.client_id ?? payload.azp;
    const identity = { sub, client: typeof firstClient === 'string' ? firstClient : undefined };
    const denied = (result: VerifyResult): VerifyResult => ({ ...result, ...identity }) as VerifyResult;

    // jose accepts any array that includes the audience; we require exactly the resource.
    if (Array.isArray(payload.aud) && (payload.aud.length !== 1 || payload.aud[0] !== config.resource)) {
      return denied(invalid());
    }

    const { exp, iat } = payload;
    if (typeof exp !== 'number' || typeof iat !== 'number') return denied(invalid());
    if (exp - iat > MAX_TOKEN_LIFETIME_SECONDS) return denied(invalid());
    if (iat > now() / 1000 + CLOCK_TOLERANCE_SECONDS) return denied(invalid());

    for (const claim of clientClaims) {
      if (claim !== undefined && (typeof claim !== 'string' || claim === '')) return denied(invalid());
    }
    const clientId = (payload.client_id ?? payload.azp) as string | undefined;
    if (!clientId) return denied(invalid());
    if (payload.client_id !== undefined && payload.azp !== undefined && payload.client_id !== payload.azp) {
      return denied(invalid());
    }

    if (!config.subjects.has(sub) || !config.clientIds.has(clientId)) {
      return denied({ ok: false, status: 403, error: 'access_denied' });
    }
    if (typeof payload.scope !== 'string' || !payload.scope.split(' ').includes(config.scope)) {
      return denied({ ok: false, status: 403, error: 'insufficient_scope' });
    }
    return { ok: true, sub, clientId };
  };
}
