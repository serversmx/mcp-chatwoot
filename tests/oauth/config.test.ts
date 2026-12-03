import { describe, it, expect } from 'vitest';
import { loadOAuthConfig } from '../../src/oauth/config.js';
import { oauthEnv } from './helpers.js';

const ctx = {
  toolNames: new Set(['get_profile', 'list_conversations', 'get_conversation', 'send_message', 'update_conversation_status', 'get_guide', 'chatwoot_health', 'list_messages']),
  mainPort: 3000,
};
const load = (overrides: Record<string, string | undefined> = {}, mainPort = 3000) => {
  const env = oauthEnv(3001, overrides) as NodeJS.ProcessEnv;
  for (const name of Object.keys(env)) if (env[name] === undefined) delete env[name];
  return loadOAuthConfig(env, { ...ctx, mainPort });
};

describe('loadOAuthConfig', () => {
  it('is disabled (null) when no OAUTH_* variable is set', () => {
    expect(loadOAuthConfig({ PORT: '3000' }, ctx)).toBeNull();
  });

  it('treats blank OAUTH_* values as unset', () => {
    expect(loadOAuthConfig({ OAUTH_ISSUER: '  ', OAUTH_PORT: '' }, ctx)).toBeNull();
  });

  it('accepts a complete configuration and applies defaults', () => {
    const config = load()!;
    expect(config.port).toBe(3001);
    expect(config.algorithms).toEqual(['ES384']);
    expect(config.messageMode).toBe('private_only');
    expect([...config.accounts]).toEqual([1, 2]);
  });

  it('refuses a partial configuration (any single missing required variable)', () => {
    for (const name of [
      'OAUTH_ISSUER', 'OAUTH_RESOURCE', 'OAUTH_JWKS_URL', 'OAUTH_SCOPE', 'OAUTH_ALLOWED_SUBJECTS',
      'OAUTH_ALLOWED_CLIENT_IDS', 'OAUTH_ALLOWED_TOOLS', 'OAUTH_ALLOWED_ACCOUNTS', 'OAUTH_PORT',
    ]) {
      expect(() => load({ [name]: undefined }), name).toThrow(/missing/i);
    }
  });

  it('refuses wildcards in every allowlist', () => {
    for (const name of ['OAUTH_ALLOWED_SUBJECTS', 'OAUTH_ALLOWED_CLIENT_IDS', 'OAUTH_ALLOWED_TOOLS', 'OAUTH_ALLOWED_ACCOUNTS']) {
      expect(() => load({ [name]: '*' }), name).toThrow();
    }
    expect(() => load({ OAUTH_ALLOWED_TOOLS: 'get_*' })).toThrow();
  });

  it('refuses empty list items', () => {
    expect(() => load({ OAUTH_ALLOWED_SUBJECTS: 'a,,b' })).toThrow();
  });

  it('refuses a tool that is not registered', () => {
    expect(() => load({ OAUTH_ALLOWED_TOOLS: 'list_conversations,delete_everything' })).toThrow(/not registered/);
    // exists in the code base but its bucket is not enabled (not in the registered set)
    expect(() => load({ OAUTH_ALLOWED_TOOLS: 'enterprise_list_audit_logs' })).toThrow(/not registered/);
  });

  it('refuses tools whose policy cannot be enforced over OAuth, even if registered', () => {
    const wide = { ...ctx, toolNames: new Set([...ctx.toolNames, 'create_conversation', 'public_create_message', 'public_get_contact', 'platform_get_user_sso_link']) };
    const env = (tools: string) => {
      const e = oauthEnv(3001, { OAUTH_ALLOWED_TOOLS: tools }) as NodeJS.ProcessEnv;
      for (const name of Object.keys(e)) if (e[name] === undefined) delete e[name];
      return e;
    };
    for (const tool of ['create_conversation', 'public_create_message', 'public_get_contact', 'platform_get_user_sso_link']) {
      expect(() => loadOAuthConfig(env(`list_conversations,${tool}`), wide)).toThrow(/cannot be exposed through OAuth/);
    }
    expect(loadOAuthConfig(env('list_conversations,send_message'), wide)?.allowedTools.size).toBe(2);
  });

  it('private_only refuses every write tool except send_message (indirect sends: CSAT, automations)', () => {
    expect(() => load({ OAUTH_ALLOWED_TOOLS: 'list_conversations,send_message,update_conversation_status' })).toThrow(/private_only only allows send_message/);
    expect(load({ OAUTH_ALLOWED_TOOLS: 'list_conversations,send_message,update_conversation_status', OAUTH_MESSAGE_MODE: 'outgoing' })?.allowedTools.size).toBe(3);
    expect(load({ OAUTH_ALLOWED_TOOLS: 'list_conversations,get_conversation,send_message' })?.messageMode).toBe('private_only');
  });

  it('requires positive integer accounts', () => {
    for (const bad of ['0', '-1', '1.5', 'abc', '01', '1,x']) {
      expect(() => load({ OAUTH_ALLOWED_ACCOUNTS: bad }), bad).toThrow();
    }
  });

  it('refuses OAUTH_PORT equal to PORT or out of range', () => {
    expect(() => load({ OAUTH_PORT: '3000' }, 3000)).toThrow(/differ/);
    expect(() => load({ OAUTH_PORT: '0' })).toThrow();
    expect(() => load({ OAUTH_PORT: '70000' })).toThrow();
    expect(() => load({ OAUTH_PORT: '30a' })).toThrow();
  });

  it('requires https issuer and resource, with the resource path exactly /mcp', () => {
    expect(() => load({ OAUTH_ISSUER: 'http://auth.example.com/oidc' })).toThrow();
    expect(() => load({ OAUTH_ISSUER: 'https://user:pw@auth.example.com/oidc' })).toThrow();
    expect(() => load({ OAUTH_ISSUER: 'https://auth.example.com/oidc?x=1' })).toThrow();
    expect(() => load({ OAUTH_ISSUER: 'https://auth.example.com/oidc#f' })).toThrow();
    expect(() => load({ OAUTH_RESOURCE: 'http://mcp.example.com/mcp' })).toThrow();
    expect(() => load({ OAUTH_RESOURCE: 'https://mcp.example.com/other' })).toThrow();
    expect(() => load({ OAUTH_RESOURCE: 'https://mcp.example.com/mcp/' })).toThrow();
    expect(() => load({ OAUTH_RESOURCE: 'https://mcp.example.com' })).toThrow();
  });

  it('JWKS URL: https must share the issuer origin', () => {
    expect(() => load({ OAUTH_JWKS_URL: 'https://evil.example.net/jwks' })).toThrow(/same origin/);
    expect(load({ OAUTH_JWKS_URL: 'https://auth.example.com/other/jwks' })!.jwksUrl).toBe('https://auth.example.com/other/jwks');
  });

  it('JWKS URL: http only for a single-label internal host', () => {
    expect(load({ OAUTH_JWKS_URL: 'http://idp-internal:3001/oidc/jwks' })!.jwksUrl).toBe('http://idp-internal:3001/oidc/jwks');
    expect(() => load({ OAUTH_JWKS_URL: 'http://auth.example.com/oidc/jwks' })).toThrow();
    expect(() => load({ OAUTH_JWKS_URL: 'http://10.0.0.5/jwks' })).toThrow();
    expect(() => load({ OAUTH_JWKS_URL: 'http://[::1]:3001/jwks' })).toThrow();
    expect(() => load({ OAUTH_JWKS_URL: 'http://user:pw@idp-internal/jwks' })).toThrow();
    expect(() => load({ OAUTH_JWKS_URL: 'ftp://idp-internal/jwks' })).toThrow();
  });

  it('scope must be one token', () => {
    expect(() => load({ OAUTH_SCOPE: 'a b' })).toThrow();
  });

  it('only ES256, ES384 and RS256 are allowed', () => {
    expect(load({ OAUTH_JWT_ALGORITHMS: 'ES256,RS256' })!.algorithms).toEqual(['ES256', 'RS256']);
    expect(() => load({ OAUTH_JWT_ALGORITHMS: 'HS256' })).toThrow();
    expect(() => load({ OAUTH_JWT_ALGORITHMS: 'none' })).toThrow();
  });

  it('message mode: private_only (default) or outgoing', () => {
    expect(load({ OAUTH_MESSAGE_MODE: 'outgoing' })!.messageMode).toBe('outgoing');
    expect(load({ OAUTH_MESSAGE_MODE: 'private_only' })!.messageMode).toBe('private_only');
    expect(() => load({ OAUTH_MESSAGE_MODE: 'incoming' })).toThrow();
  });

  it('refuses unknown OAUTH_* variables (typos must not weaken the setup)', () => {
    expect(() => load({ OAUTH_ALLOWED_TOOL: 'get_profile' })).toThrow(/unknown/);
  });
});
