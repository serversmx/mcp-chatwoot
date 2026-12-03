import { describe, it, expect, beforeAll } from 'vitest';
import { createLocalJWKSet } from 'jose';
import { loadOAuthConfig } from '../../src/oauth/config.js';
import { createTokenVerifier } from '../../src/oauth/verifier.js';
import { CLIENT, ISSUER, RESOURCE, SCOPE, SUB, makeKeys, nowSeconds, oauthEnv, signToken, type KeyPair } from './helpers.js';

let keys: KeyPair;
let other: KeyPair;
let verify: ReturnType<typeof createTokenVerifier>;

beforeAll(async () => {
  keys = await makeKeys('k1', 'ES384');
  other = await makeKeys('k1', 'ES256'); // same kid, different key/alg: for alg and signature tests
  const config = loadOAuthConfig(oauthEnv(3001) as NodeJS.ProcessEnv, {
    toolNames: new Set(['get_profile', 'list_conversations', 'get_conversation', 'send_message', 'update_conversation_status', 'get_guide', 'chatwoot_health', 'list_messages']),
    mainPort: 3000,
  })!;
  verify = createTokenVerifier(config, { keySet: createLocalJWKSet(keys.jwks) });
});

const expectInvalid = async (token: string) => {
  const result = await verify(token);
  expect(result).toMatchObject({ ok: false, status: 401, error: 'invalid_token' });
};

describe('token verifier guards', () => {
  it('accepts a fully valid token (positive control)', async () => {
    expect(await verify(await signToken(keys))).toEqual({ ok: true, sub: SUB, clientId: CLIENT });
  });

  it('accepts azp instead of client_id, and a single-element audience array', async () => {
    const token = await signToken(keys, { claims: { client_id: undefined, azp: CLIENT, aud: [RESOURCE] } });
    expect(await verify(token)).toMatchObject({ ok: true });
  });

  it('issuer: rejects a different issuer', async () => {
    await expectInvalid(await signToken(keys, { claims: { iss: 'https://evil.example.com/oidc' } }));
    await expectInvalid(await signToken(keys, { claims: { iss: `${ISSUER}/` } }));
    await expectInvalid(await signToken(keys, { claims: { iss: undefined } }));
  });

  it('audience: rejects another resource, a missing aud and multi-element arrays', async () => {
    await expectInvalid(await signToken(keys, { claims: { aud: 'https://other.example.com/mcp' } }));
    await expectInvalid(await signToken(keys, { claims: { aud: undefined } }));
    // jose alone would accept this (the resource is included): we require exactly one element.
    await expectInvalid(await signToken(keys, { claims: { aud: [RESOURCE, 'https://other.example.com/mcp'] } }));
    await expectInvalid(await signToken(keys, { claims: { aud: [RESOURCE, RESOURCE] } }));
  });

  it('typ: requires at+jwt', async () => {
    await expectInvalid(await signToken(keys, { header: { typ: 'JWT' } }));
    await expectInvalid(await signToken(keys, { header: { typ: undefined } }));
  });

  it('alg: rejects algorithms outside the configured list', async () => {
    // ES256 token verified against the same kid: the verifier only allows ES384.
    const es256 = await signToken(other);
    const es256Verifier = createTokenVerifier(
      loadOAuthConfig(oauthEnv(3001) as NodeJS.ProcessEnv, { toolNames: new Set(['get_profile', 'list_conversations', 'get_conversation', 'send_message', 'update_conversation_status', 'get_guide', 'chatwoot_health', 'list_messages']), mainPort: 3000 })!,
      { keySet: createLocalJWKSet(other.jwks) },
    );
    expect(await es256Verifier(es256)).toMatchObject({ ok: false, status: 401 });
  });

  it('signature: rejects a token signed by another key', async () => {
    await expectInvalid(await signToken(other, { alg: 'ES256', kid: 'k1' }));
    const forged = await signToken(await makeKeys('k1', 'ES384'));
    await expectInvalid(forged);
  });

  it('exp: rejects expired tokens and tokens without exp', async () => {
    const iat = nowSeconds() - 7200;
    await expectInvalid(await signToken(keys, { claims: { iat, exp: iat + 600 } }));
    await expectInvalid(await signToken(keys, { claims: { exp: undefined } }));
  });

  it('iat/age: requires iat, rejects lifetimes over one hour and iat in the future', async () => {
    const iat = nowSeconds();
    await expectInvalid(await signToken(keys, { claims: { iat: undefined } }));
    await expectInvalid(await signToken(keys, { claims: { iat, exp: iat + 3601 } }));
    expect(await verify(await signToken(keys, { claims: { iat, exp: iat + 3600 } }))).toMatchObject({ ok: true });
    await expectInvalid(await signToken(keys, { claims: { iat: iat + 600, exp: iat + 1200 } }));
  });

  it('nbf: honored when present', async () => {
    const iat = nowSeconds();
    await expectInvalid(await signToken(keys, { claims: { nbf: iat + 600 } }));
    expect(await verify(await signToken(keys, { claims: { nbf: iat - 10 } }))).toMatchObject({ ok: true });
  });

  it('scope: must contain the configured scope as a whole token', async () => {
    for (const scope of ['other', `${SCOPE}x`, `x${SCOPE}`, '', undefined, 123]) {
      expect(await verify(await signToken(keys, { claims: { scope } })), String(scope)).toMatchObject({
        ok: false, status: 403, error: 'insufficient_scope', sub: SUB,
      });
    }
    expect(await verify(await signToken(keys, { claims: { scope: `openid ${SCOPE} email` } }))).toMatchObject({ ok: true });
  });

  it('sub: must be in the allowlist (403, identity reported only after signature check)', async () => {
    expect(await verify(await signToken(keys, { claims: { sub: 'intruder' } }))).toMatchObject({
      ok: false, status: 403, error: 'access_denied', sub: 'intruder',
    });
    await expectInvalid(await signToken(keys, { claims: { sub: undefined } }));
  });

  it('client_id/azp: needs one, they must agree and be allowlisted', async () => {
    expect(await verify(await signToken(keys, { claims: { client_id: 'other-client' } }))).toMatchObject({ ok: false, status: 403, error: 'access_denied' });
    expect(await verify(await signToken(keys, { claims: { client_id: undefined, azp: 'other-client' } }))).toMatchObject({ ok: false, status: 403 });
    await expectInvalid(await signToken(keys, { claims: { client_id: undefined, azp: undefined } }));
    // both present but different, even if one is allowlisted
    await expectInvalid(await signToken(keys, { claims: { client_id: CLIENT, azp: 'other-client' } }));
    await expectInvalid(await signToken(keys, { claims: { client_id: 42 } }));
  });

  it('token length: rejects tokens over 8192 characters without parsing them', async () => {
    const token = await signToken(keys, { claims: { padding: 'x'.repeat(9000) } });
    expect(token.length).toBeGreaterThan(8192);
    await expectInvalid(token);
  });

  it('malformed tokens are invalid_token', async () => {
    await expectInvalid('not-a-jwt');
    await expectInvalid('a.b.c');
  });

  it('a key resolver that gives up is a 503, not a 401', async () => {
    const config = loadOAuthConfig(oauthEnv(3001) as NodeJS.ProcessEnv, { toolNames: new Set(['get_profile', 'list_conversations', 'get_conversation', 'send_message', 'update_conversation_status', 'get_guide', 'chatwoot_health', 'list_messages']), mainPort: 3000 })!;
    const down = createTokenVerifier(config, { keySet: async () => { throw new Error('JWKS unavailable'); } });
    expect(await down(await signToken(keys))).toMatchObject({ ok: false, status: 503, error: 'temporarily_unavailable' });
  });
});
