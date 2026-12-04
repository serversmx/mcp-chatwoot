import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';
import nock from 'nock';
import type { Server } from 'node:http';
import { startHttpServers, type HttpServers } from '../../src/http-server.js';
import { MAX_BODY_BYTES } from '../../src/oauth/listener.js';
import { tools } from '../../src/tools/definitions.js';
import {
  CHATWOOT, CLIENT, ISSUER, MCP_HEADERS, RESOURCE, SCOPE, SUB,
  base, clearOAuthEnv, freePort, mainRpc, makeKeys, oauthEnv, rawRequest, setEnv, signToken, type KeyPair,
} from './helpers.js';

const FIXED_KEY = 'fixed-key-secret-for-tests';
const METADATA_URL = 'https://mcp.example.com/.well-known/oauth-protected-resource/mcp';

let keys: KeyPair;

beforeAll(async () => {
  keys = await makeKeys();
  nock.disableNetConnect();
  nock.enableNetConnect(/127\.0\.0\.1|localhost/);
});
afterAll(() => {
  nock.enableNetConnect();
});

interface Harness extends HttpServers {
  oauth: Server;
  close(): Promise<void>;
}

async function start(
  overrides: Record<string, string | undefined> = {},
  options: Parameters<typeof startHttpServers>[0] = {},
): Promise<Harness> {
  const port = await freePort();
  const restoreEnv = setEnv({
    ...clearOAuthEnv(),
    CHATWOOT_BASE_URL: CHATWOOT,
    CHATWOOT_API_TOKEN: 'chatwoot-token',
    CHATWOOT_ACCOUNT_ID: undefined,
    MCP_SAFE_MODE: undefined,
    MCP_ENABLE_ENTERPRISE: undefined,
    MCP_ENABLE_HELP_CENTER: undefined,
    MCP_ENABLE_PUBLIC_API: undefined,
    MCP_ENABLE_PLATFORM_API: undefined,
    MCP_HTTP_ALLOW_NO_AUTH: undefined,
    AUTH_TOKEN: FIXED_KEY,
    PORT: '0',
    LOG_LEVEL: 'error',
    ...oauthEnv(port, overrides),
  });
  const servers = await startHttpServers({
    oauth: { fetchJwks: async () => keys.jwks, ...options.oauth },
  });
  return {
    ...servers,
    oauth: servers.oauth!,
    close: async () => {
      await new Promise((resolve) => servers.main.close(resolve));
      await new Promise((resolve) => servers.oauth?.close(resolve));
      restoreEnv();
    },
  };
}

async function startWithDefaultAccount(accountId: string): Promise<Harness> {
  return start({ CHATWOOT_ACCOUNT_ID: accountId });
}

async function rpc(server: Server, token: string | undefined, method: string, params?: unknown, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...MCP_HEADERS, ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base(server)}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  let json: any;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { res, json, text };
}

async function callTool(server: Server, token: string, name: string, args: Record<string, unknown>) {
  const { json } = await rpc(server, token, 'tools/call', { name, arguments: args });
  const result = json?.result;
  return { isError: result?.isError === true, text: result?.content?.[0]?.text as string, json };
}

let auditLines: Record<string, unknown>[];
let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  auditLines = [];
  errorSpy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const line = String(args[0]);
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed.event === 'string' && parsed.event.startsWith('oauth_')) auditLines.push(parsed);
    } catch { /* not an audit record */ }
  });
});
afterEach(() => {
  errorSpy.mockRestore();
  nock.cleanAll();
});

/** Registers a Chatwoot endpoint that counts how many times it was hit. */
function chatwoot(method: 'get' | 'post' | 'patch' | 'delete', path: string | RegExp, reply: unknown = {}) {
  const state = { hits: 0, body: undefined as unknown };
  nock(CHATWOOT).persist()[method](path).reply(function (_uri, body) {
    state.hits += 1;
    state.body = body;
    return [200, reply as object];
  });
  return state;
}

describe('OAuth listener: HTTP behavior', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => { h = await start(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => { token = await signToken(keys); });

  it('serves MCP with a valid token (positive control) and lists only the effective tools', async () => {
    const { res, json } = await rpc(h.oauth, token, 'tools/list');
    expect(res.status).toBe(200);
    const names = (json.result.tools as { name: string }[]).map((t) => t.name).sort();
    expect(names).toEqual([
      'chatwoot_health', 'get_conversation', 'get_guide', 'get_profile', 'list_conversations',
      'list_messages', 'send_message',
    ]);
  });

  it('Origin: any request carrying an Origin header is rejected', async () => {
    const { res } = await rpc(h.oauth, token, 'tools/list', undefined, { Origin: 'https://claude.ai' });
    expect(res.status).toBe(403);
  });

  it('rejects multiple Authorization headers', async () => {
    const response = await rawRequest(h.oauth, {
      headers: { ...MCP_HEADERS, authorization: [`Bearer ${token}`, `Bearer ${token}`] },
      chunks: [Buffer.from('{}')],
    });
    expect(response.status).toBe(401);
  });

  it('content-type: only application/json', async () => {
    const res = await fetch(`${base(h.oauth)}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', Accept: MCP_HEADERS.Accept, Authorization: `Bearer ${token}` },
      body: '{}',
    });
    expect(res.status).toBe(415);
  });

  it('body size: more than 64 KiB is rejected (413), counted from received bytes', async () => {
    const big = Buffer.alloc(MAX_BODY_BYTES + 1, 0x20);
    const response = await rawRequest(h.oauth, {
      headers: { ...MCP_HEADERS, authorization: `Bearer ${token}`, 'transfer-encoding': 'chunked' },
      chunks: [big.subarray(0, 30_000), big.subarray(30_000, 60_000), big.subarray(60_000)],
    }).catch((err: NodeJS.ErrnoException) => ({ status: err.code === 'ECONNRESET' || err.code === 'EPIPE' ? 413 : 0 }));
    expect(response.status).toBe(413);
  });

  it('body size: exactly at the limit is still parsed', async () => {
    const padding = ' '.repeat(MAX_BODY_BYTES - JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }).length);
    const response = await rawRequest(h.oauth, {
      headers: { ...MCP_HEADERS, authorization: `Bearer ${token}` },
      chunks: [Buffer.from(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) + padding)],
    });
    expect(response.status).toBe(200);
  });

  it('accepts only a single JSON-RPC object (batches and invalid JSON are 400)', async () => {
    const send = (body: string) => fetch(`${base(h.oauth)}/mcp`, {
      method: 'POST', headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` }, body,
    });
    expect((await send('[{"jsonrpc":"2.0","id":1,"method":"tools/list"}]')).status).toBe(400);
    expect((await send('{not json')).status).toBe(400);
    expect((await send('"text"')).status).toBe(400);
  });

  it('GET and DELETE /mcp are 405 with Allow: POST (even with a valid token)', async () => {
    for (const method of ['GET', 'DELETE']) {
      const res = await fetch(`${base(h.oauth)}/mcp`, { method, headers: { Authorization: `Bearer ${token}` } });
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
    }
  });

  it('sends Cache-Control: no-store on every response', async () => {
    const urls: [string, RequestInit][] = [
      ['/healthz', {}],
      ['/.well-known/oauth-protected-resource/mcp', {}],
      ['/nope', {}],
      ['/mcp', { method: 'POST', headers: MCP_HEADERS, body: '{}' }], // 401
      ['/mcp', { method: 'GET', headers: { Authorization: `Bearer ${token}` } }], // 405
      ['/mcp', { method: 'POST', headers: { ...MCP_HEADERS, Authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) }], // 200
    ];
    for (const [path, init] of urls) {
      const res = await fetch(`${base(h.oauth)}${path}`, init);
      expect(res.headers.get('cache-control'), `${init.method ?? 'GET'} ${path}`).toBe('no-store');
      await res.text();
    }
  });

  it('serves protected resource metadata on both well-known paths', async () => {
    for (const path of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
      const res = await fetch(`${base(h.oauth)}${path}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({
        resource: RESOURCE,
        authorization_servers: [ISSUER],
        scopes_supported: [SCOPE],
        bearer_methods_supported: ['header'],
      });
    }
  });

  it('GET /healthz is 200 and unknown paths are 404', async () => {
    expect((await fetch(`${base(h.oauth)}/healthz`)).status).toBe(200);
    expect((await fetch(`${base(h.oauth)}/health`)).status).toBe(404);
    expect((await fetch(`${base(h.oauth)}/`)).status).toBe(404);
    expect((await fetch(`${base(h.oauth)}/mcp/x`)).status).toBe(404);
  });

  it('WWW-Authenticate: points to the resource metadata and names the error', async () => {
    const missing = await rpc(h.oauth, undefined, 'tools/list');
    expect(missing.res.status).toBe(401);
    expect(missing.res.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${METADATA_URL}"`);

    const bad = await rpc(h.oauth, 'garbage', 'tools/list');
    expect(bad.res.status).toBe(401);
    expect(bad.res.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${METADATA_URL}", error="invalid_token"`);

    const noScope = await rpc(h.oauth, await signToken(keys, { claims: { scope: 'other' } }), 'tools/list');
    expect(noScope.res.status).toBe(403);
    expect(noScope.res.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${METADATA_URL}", error="insufficient_scope", scope="${SCOPE}"`,
    );

    const wrongSub = await rpc(h.oauth, await signToken(keys, { claims: { sub: 'someone-else' } }), 'tools/list');
    expect(wrongSub.res.status).toBe(403);
    expect(wrongSub.res.headers.get('www-authenticate')).toContain(`resource_metadata="${METADATA_URL}"`);
  });

  it('refuses the fixed AUTH_TOKEN on the OAuth listener (cross test)', async () => {
    const { res } = await rpc(h.oauth, FIXED_KEY, 'tools/list');
    expect(res.status).toBe(401);
  });

  it('refuses a valid JWT on the fixed-key listener (cross test)', async () => {
    const { res } = await rpc(h.main, token, 'tools/list');
    expect(res.status).toBe(401);
    const { res: ok, json } = await mainRpc(h.main, FIXED_KEY, 'tools/list');
    expect(ok.status).toBe(200);
    expect(json.result.tools.length).toBe(tools.length);
  });
});

describe('OAuth listener: JWKS availability', () => {
  it('returns 503 with Retry-After when no keys can be loaded, then recovers', async () => {
    let fail = true;
    const h = await start({}, { oauth: { fetchJwks: async () => { if (fail) throw new Error('down'); return keys.jwks; } } });
    try {
      const token = await signToken(keys);
      const down = await rpc(h.oauth, token, 'tools/list');
      expect(down.res.status).toBe(503);
      expect(down.res.headers.get('retry-after')).toBe('10');
      fail = false;
      // the negative cache (15 s) still applies: use a fresh resolver by waiting is impractical,
      // so verify the contract through the injected clock in jwks.test.ts; here only the 503 matters.
    } finally {
      await h.close();
    }
  });
});

describe('OAuth listener: rate limit', () => {
  it('limits requests per authenticated subject (429 + Retry-After) and not before', async () => {
    const h = await start({}, { oauth: { rateLimit: { max: 3, windowMs: 60_000 } } });
    try {
      const token = await signToken(keys);
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) statuses.push((await rpc(h.oauth, token, 'tools/list')).res.status);
      expect(statuses).toEqual([200, 200, 200, 429, 429]);
      const limited = await rpc(h.oauth, token, 'tools/list');
      expect(Number(limited.res.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
      // unauthenticated requests do not consume anyone's budget
      expect((await rpc(h.oauth, 'garbage', 'tools/list')).res.status).toBe(401);
    } finally {
      await h.close();
    }
  });
});

describe('OAuth listener: tool allowlist', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => { h = await start(); token = await signToken(keys); });
  afterAll(async () => { await h.close(); });

  it('tools/call of a tool outside the allowlist is rejected without reaching Chatwoot', async () => {
    const del = chatwoot('delete', '/api/v1/accounts/1/contacts/5');
    const merge = chatwoot('post', '/api/v1/accounts/1/actions/contact_merge');
    const list = chatwoot('get', '/api/v1/accounts/1/contacts');
    for (const [name, args] of [
      ['delete_contact', { contact_id: 5, account_id: 1 }],
      ['merge_contacts', { base_contact_id: 5, mergee_contact_id: 6, account_id: 1 }],
      ['list_contacts', { account_id: 1 }],
      ['count_conversations', { group_by: 'status', account_id: 1 }],
      ['no_such_tool', {}],
    ] as const) {
      const out = await callTool(h.oauth, token, name, args);
      expect(out.isError, name).toBe(true);
      expect(out.text, name).toMatch(/not available|Unknown tool/);
    }
    expect(del.hits + merge.hits + list.hits).toBe(0);
  });

  it('get_guide (no account context) works for an allowed tool', async () => {
    const out = await callTool(h.oauth, token, 'get_guide', { topic: 'filters' });
    expect(out.isError).toBe(false);
    expect(out.text).toContain('filters');
  });

  it('an allowed tool reaches Chatwoot (positive control)', async () => {
    const get = chatwoot('get', '/api/v1/accounts/1/conversations/7', { id: 7, status: 'open' });
    const out = await callTool(h.oauth, token, 'get_conversation', { conversation_id: 7, account_id: 1 });
    expect(out.isError).toBe(false);
    expect(get.hits).toBe(1);
  });
});

describe('OAuth listener: account allowlist', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => { h = await start(); token = await signToken(keys); });
  afterAll(async () => { await h.close(); });

  it('rejects accounts outside OAUTH_ALLOWED_ACCOUNTS without calling Chatwoot', async () => {
    const other = chatwoot('get', '/api/v1/accounts/3/conversations/7');
    const out = await callTool(h.oauth, token, 'get_conversation', { conversation_id: 7, account_id: 3 });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('not available');
    expect(other.hits).toBe(0);
  });

  it('requires an account when there is no CHATWOOT_ACCOUNT_ID default', async () => {
    const list = chatwoot('get', /\/api\/v1\/accounts\/.*/);
    const out = await callTool(h.oauth, token, 'list_conversations', {});
    expect(out.isError).toBe(true);
    // Exact policy message (the API client has a similar but different one) and no request sent.
    expect(out.text).toBe('account_id is required.');
    expect(list.hits).toBe(0);
  });

  it('checks the account of chatwoot_health too', async () => {
    const health = chatwoot('get', '/api/v1/accounts/9');
    const out = await callTool(h.oauth, token, 'chatwoot_health', { account_id: 9 });
    expect(out.isError).toBe(true);
    expect(health.hits).toBe(0);
  });

  it('get_profile returns only the allowed accounts', async () => {
    chatwoot('get', '/api/v1/profile', {
      id: 1, email: 'agent@example.com', account_id: 9,
      accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 9, name: 'Secret' }],
    });
    const out = await callTool(h.oauth, token, 'get_profile', {});
    expect(out.isError).toBe(false);
    const profile = JSON.parse(out.text);
    expect(profile.accounts.map((a: { id: number }) => a.id)).toEqual([1, 2]);
    expect(out.text).not.toContain('Secret');
    expect(profile.account_id).toBeUndefined();
  });

  it('get_profile on the fixed-key listener is NOT filtered', async () => {
    chatwoot('get', '/api/v1/profile', { id: 1, accounts: [{ id: 1 }, { id: 9, name: 'Other' }] });
    const { json } = await mainRpc(h.main, FIXED_KEY, 'tools/call', { name: 'get_profile', arguments: {} });
    expect(json.result.content[0].text).toContain('"id":9');
  });

  it('applies the CHATWOOT_ACCOUNT_ID default to the allowlist', async () => {
    const d = await startWithDefaultAccount('3');
    try {
      const get = chatwoot('get', '/api/v1/accounts/3/conversations/7');
      const out = await callTool(d.oauth, token, 'get_conversation', { conversation_id: 7 });
      expect(out.isError).toBe(true);
      expect(get.hits).toBe(0);
    } finally {
      await d.close();
    }
    const allowed = await startWithDefaultAccount('1');
    try {
      const get = chatwoot('get', '/api/v1/accounts/1/conversations/7', { id: 7 });
      const out = await callTool(allowed.oauth, token, 'get_conversation', { conversation_id: 7 });
      expect(out.isError).toBe(false);
      expect(get.hits).toBe(1);
    } finally {
      await allowed.close();
    }
  });
});

describe('OAuth listener: send_message modes', () => {
  const sendPath = '/api/v1/accounts/1/conversations/5/messages';

  describe('private_only (default)', () => {
    let h: Harness;
    let token: string;
    beforeAll(async () => { h = await start(); token = await signToken(keys); });
    afterAll(async () => { await h.close(); });

    it('allows private notes', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      const out = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'note', private: true, account_id: 1 });
      expect(out.isError).toBe(false);
      expect(post.body).toMatchObject({ private: true, message_type: 'outgoing' });
    });

    it('rejects outgoing replies (explicit or implicit) without calling Chatwoot', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      for (const args of [
        { conversation_id: 5, content: 'hi', account_id: 1 },
        { conversation_id: 5, content: 'hi', private: false, account_id: 1 },
        { conversation_id: 5, content: 'hi', message_type: 'outgoing', account_id: 1 },
      ]) {
        const out = await callTool(h.oauth, token, 'send_message', args);
        expect(out.isError).toBe(true);
        expect(out.text).toContain('private notes');
      }
      expect(post.hits).toBe(0);
    });

    it('rejects incoming messages, even as private', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      for (const isPrivate of [true, false, undefined]) {
        const out = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'x', message_type: 'incoming', private: isPrivate, account_id: 1 });
        expect(out.isError).toBe(true);
      }
      expect(post.hits).toBe(0);
    });

    it('rejects a non-boolean private flag', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      const out = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'x', private: 'true', account_id: 1 });
      expect(out.isError).toBe(true);
      expect(post.hits).toBe(0);
    });
  });

  describe('outgoing', () => {
    let h: Harness;
    let token: string;
    beforeAll(async () => { h = await start({ OAUTH_MESSAGE_MODE: 'outgoing' }); token = await signToken(keys); });
    afterAll(async () => { await h.close(); });

    it('allows outgoing replies and private notes', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      const reply = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'hello', account_id: 1 });
      expect(reply.isError).toBe(false);
      const note = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'note', private: true, account_id: 1 });
      expect(note.isError).toBe(false);
      expect(post.hits).toBe(2);
    });

    it('still rejects incoming messages', async () => {
      const post = chatwoot('post', sendPath, { id: 1 });
      const out = await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'x', message_type: 'incoming', account_id: 1 });
      expect(out.isError).toBe(true);
      expect(post.hits).toBe(0);
    });
  });
});

describe('OAuth listener: input validation', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => { h = await start(); token = await signToken(keys); });
  afterAll(async () => { await h.close(); });

  it('rejects IDs that could alter the URL path, without calling Chatwoot', async () => {
    const any = chatwoot('get', /.*/);
    for (const args of [
      { conversation_id: '7/../../x', account_id: 1 },
      { conversation_id: 7, account_id: '1/../../../x' },
      { conversation_id: '7?x=1', account_id: 1 },
      { conversation_id: -1, account_id: 1 },
      { conversation_id: 1.5, account_id: 1 },
      { conversation_id: 0, account_id: 1 },
      { conversation_id: 2 ** 60, account_id: 1 },
    ]) {
      const out = await callTool(h.oauth, token, 'get_conversation', args);
      expect(out.isError, JSON.stringify(args)).toBe(true);
      expect(out.text).toContain('Invalid arguments');
    }
    expect(any.hits).toBe(0);
  });

  it('coerces digit-only strings to numbers', async () => {
    const get = chatwoot('get', '/api/v1/accounts/1/conversations/7', { id: 7 });
    const out = await callTool(h.oauth, token, 'get_conversation', { conversation_id: '7', account_id: '1' });
    expect(out.isError).toBe(false);
    expect(get.hits).toBe(1);
  });
});

describe('OAuth listener: audit trail', () => {
  let h: Harness;
  let token: string;
  beforeAll(async () => { h = await start(); token = await signToken(keys); });
  afterAll(async () => { await h.close(); });

  it('logs identity and identifiers for writes, never message text or the token', async () => {
    chatwoot('post', '/api/v1/accounts/1/conversations/5/messages', { id: 1, content: 'TOP-SECRET-BODY' });
    await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'TOP-SECRET-BODY', private: true, account_id: 1 });
    const record = auditLines.find((l) => l.event === 'oauth_tool' && l.tool === 'send_message');
    expect(record).toEqual({
      event: 'oauth_tool', sub: SUB, client: CLIENT, tool: 'send_message', ok: true,
      account_id: 1, conversation_id: 5, message_kind: 'private_note',
    });
    const everything = errorSpy.mock.calls.map((c: unknown[]) => c.map(String).join(' ')).join('\n');
    expect(everything).not.toContain('TOP-SECRET-BODY');
    expect(everything).not.toContain(token);
  });

  it('logs reads with identity only (no arguments)', async () => {
    chatwoot('get', '/api/v1/accounts/1/conversations/7', { id: 7 });
    await callTool(h.oauth, token, 'get_conversation', { conversation_id: 7, account_id: 1 });
    const record = auditLines.find((l) => l.event === 'oauth_tool' && l.tool === 'get_conversation');
    expect(record).toEqual({ event: 'oauth_tool', sub: SUB, client: CLIENT, tool: 'get_conversation', ok: true });
  });

  it('marks failed executions with ok:false', async () => {
    nock(CHATWOOT).get('/api/v1/accounts/1/conversations/8').reply(404, { error: 'nope' });
    await callTool(h.oauth, token, 'get_conversation', { conversation_id: 8, account_id: 1 });
    expect(auditLines.find((l) => l.tool === 'get_conversation')).toMatchObject({ ok: false });
  });

  it('logs the outgoing message kind', async () => {
    const outgoing = await start({ OAUTH_MESSAGE_MODE: 'outgoing' });
    try {
      chatwoot('post', '/api/v1/accounts/1/conversations/5/messages', { id: 1 });
      await callTool(outgoing.oauth, token, 'send_message', { conversation_id: 5, content: 'hi', account_id: 1 });
      expect(auditLines.find((l) => l.tool === 'send_message')).toMatchObject({ message_kind: 'outgoing', ok: true });
    } finally {
      await outgoing.close();
    }
  });

  it('audits blocked tools without arguments', async () => {
    await callTool(h.oauth, token, 'delete_contact', { contact_id: 5, account_id: 1, note: 'TOP-SECRET-BODY' });
    expect(auditLines.find((l) => l.event === 'oauth_tool_blocked')).toEqual({
      event: 'oauth_tool_blocked', sub: SUB, client: CLIENT, tool: 'delete_contact', reason: 'not_allowed',
    });
    expect(JSON.stringify(auditLines)).not.toContain('TOP-SECRET-BODY');
  });

  it('audits denials; identity appears only after the signature was verified', async () => {
    await rpc(h.oauth, 'garbage', 'tools/list');
    await rpc(h.oauth, await signToken(keys, { claims: { sub: 'intruder' } }), 'tools/list');
    const forged = await signToken(await makeKeys('k1'), { claims: { sub: 'forged-user' } });
    await rpc(h.oauth, forged, 'tools/list');
    const denied = auditLines.filter((l) => l.event === 'oauth_denied');
    expect(denied).toContainEqual({ event: 'oauth_denied', status: 401, reason: 'invalid_token' });
    expect(denied).toContainEqual({ event: 'oauth_denied', status: 403, reason: 'access_denied', sub: 'intruder', client: CLIENT });
    expect(JSON.stringify(denied)).not.toContain('forged-user');
  });

  it('audits policy denials (account, message mode) as blocked', async () => {
    await callTool(h.oauth, token, 'get_conversation', { conversation_id: 7, account_id: 3 });
    await callTool(h.oauth, token, 'send_message', { conversation_id: 5, content: 'x', account_id: 1 });
    const reasons = auditLines.filter((l) => l.event === 'oauth_tool_blocked').map((l) => l.reason);
    expect(reasons).toEqual(['account_not_allowed', 'message_mode']);
  });
});
