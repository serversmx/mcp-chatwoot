import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nock from 'nock';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startHttpServer, startHttpServers } from '../src/http-server.js';
import { CHATWOOT, clearOAuthEnv, freePort, mainRpc, oauthEnv, setEnv } from './oauth/helpers.js';

const AUTH = 'fixed-key-secret-for-tests';
let restore: () => void = () => {};
let open: Server[] = [];

function env(values: Record<string, string | undefined> = {}): void {
  restore = setEnv({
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
    AUTH_TOKEN: AUTH,
    PORT: '0',
    LOG_LEVEL: 'error',
    ...values,
  });
}

async function boot(): Promise<Server> {
  const server = await startHttpServer();
  open.push(server);
  return server;
}

beforeEach(() => {
  nock.disableNetConnect();
  nock.enableNetConnect(/127\.0\.0\.1|localhost/);
});
afterEach(async () => {
  for (const server of open) await new Promise((resolve) => server.close(resolve));
  open = [];
  restore();
  nock.cleanAll();
  nock.enableNetConnect();
  vi.restoreAllMocks();
});

describe('HTTP mode honors disabled buckets (Enterprise and Help Center)', () => {
  const hits = { enterprise: 0, helpcenter: 0 };
  beforeEach(() => {
    hits.enterprise = 0;
    hits.helpcenter = 0;
    nock(CHATWOOT).persist().get(/audit_logs/).reply(() => { hits.enterprise += 1; return [200, { audit_logs: [] }]; });
    nock(CHATWOOT).persist().get(/\/portals/).reply(() => { hits.helpcenter += 1; return [200, { payload: [] }]; });
  });

  it('does not list nor run Enterprise/Help Center tools when the buckets are disabled', async () => {
    env();
    const server = await boot();
    const list = await mainRpc(server, AUTH, 'tools/list');
    const names = (list.json.result.tools as { name: string }[]).map((t) => t.name);
    expect(names.some((n) => n.startsWith('enterprise_') || n.startsWith('helpcenter_'))).toBe(false);

    const enterprise = await mainRpc(server, AUTH, 'tools/call', { name: 'enterprise_list_audit_logs', arguments: { account_id: 1 } });
    const helpcenter = await mainRpc(server, AUTH, 'tools/call', { name: 'helpcenter_list_portals', arguments: { account_id: 1 } });
    expect(enterprise.json.result.isError).toBe(true);
    expect(enterprise.json.result.content[0].text).toContain('not enabled');
    expect(helpcenter.json.result.isError).toBe(true);
    expect(helpcenter.json.result.content[0].text).toContain('not enabled');
    expect(hits).toEqual({ enterprise: 0, helpcenter: 0 });
  });

  it('runs them when the buckets are enabled (positive control)', async () => {
    env({ MCP_ENABLE_ENTERPRISE: 'true', MCP_ENABLE_HELP_CENTER: 'true' });
    const server = await boot();
    const enterprise = await mainRpc(server, AUTH, 'tools/call', { name: 'enterprise_list_audit_logs', arguments: { account_id: 1 } });
    const helpcenter = await mainRpc(server, AUTH, 'tools/call', { name: 'helpcenter_list_portals', arguments: { account_id: 1 } });
    expect(enterprise.json.result.isError).toBeFalsy();
    expect(helpcenter.json.result.isError).toBeFalsy();
    expect(hits).toEqual({ enterprise: 1, helpcenter: 1 });
  });
});

describe('HTTP mode requires AUTH_TOKEN', () => {
  it('refuses to start without AUTH_TOKEN', async () => {
    env({ AUTH_TOKEN: undefined });
    await expect(startHttpServer()).rejects.toThrow(/AUTH_TOKEN/);
  });

  it('treats an empty AUTH_TOKEN as unset', async () => {
    env({ AUTH_TOKEN: '' });
    await expect(startHttpServer()).rejects.toThrow(/AUTH_TOKEN/);
  });

  it('starts without AUTH_TOKEN only with MCP_HTTP_ALLOW_NO_AUTH=true (and warns)', async () => {
    env({ AUTH_TOKEN: undefined, MCP_HTTP_ALLOW_NO_AUTH: 'true', LOG_LEVEL: 'warn' });
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    const server = await boot();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('MCP_HTTP_ALLOW_NO_AUTH'))).toBe(true);
    const { res } = await mainRpc(server, '', 'tools/list');
    expect(res.status).toBe(200);
  });

  it('only the exact value "true" opts in', async () => {
    env({ AUTH_TOKEN: undefined, MCP_HTTP_ALLOW_NO_AUTH: '1' });
    await expect(startHttpServer()).rejects.toThrow(/AUTH_TOKEN/);
  });

  it('with AUTH_TOKEN set, requests without or with a wrong token are 401', async () => {
    env();
    const server = await boot();
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    for (const headers of [{}, { Authorization: 'Bearer wrong' }, { Authorization: AUTH }]) {
      const res = await fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: '{}' });
      expect(res.status).toBe(401);
    }
  });
});

describe('startup validates everything before opening any port', () => {
  it('a partial OAUTH_* configuration aborts startup and leaves the main port closed', async () => {
    const port = await freePort();
    env({ PORT: String(port), ...oauthEnv(await freePort(), { OAUTH_ALLOWED_TOOLS: undefined }) });
    await expect(startHttpServers()).rejects.toThrow(/OAUTH_ALLOWED_TOOLS/);
    // the port must still be free
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(port, resolve); });
    await new Promise((resolve) => probe.close(resolve));
  });

  it('an OAuth listener port that cannot be opened closes the main listener too', async () => {
    const blocker = createServer();
    await new Promise<void>((resolve) => blocker.listen(0, resolve));
    const oauthPort = (blocker.address() as AddressInfo).port;
    const mainPort = await freePort();
    env({ PORT: String(mainPort), ...oauthEnv(oauthPort) });
    await expect(startHttpServers({ oauth: { fetchJwks: async () => ({ keys: [] }) } })).rejects.toThrow();
    const probe = createServer();
    await new Promise<void>((resolve, reject) => { probe.once('error', reject); probe.listen(mainPort, resolve); });
    await new Promise((resolve) => probe.close(resolve));
    await new Promise((resolve) => blocker.close(resolve));
  });

  it('refuses OAuth tools that belong to a bucket that is not enabled', async () => {
    env({ ...oauthEnv(await freePort(), { OAUTH_ALLOWED_TOOLS: 'enterprise_list_audit_logs' }) });
    await expect(startHttpServers()).rejects.toThrow(/not registered/);
  });

  it('does not open the OAuth listener when no OAUTH_* variable is set', async () => {
    env();
    const servers = await startHttpServers();
    open.push(servers.main);
    expect(servers.oauth).toBeUndefined();
  });
});

describe('debug logs never include tool arguments', () => {
  it('core, enterprise, help center, platform and public handlers log the tool name only', async () => {
    env({ LOG_LEVEL: 'debug' });
    vi.resetModules(); // the logger reads LOG_LEVEL when it is first loaded
    const logs: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => { logs.push(args.map(String).join(' ')); });
    nock(CHATWOOT).persist().get(/.*/).reply(200, {}).post(/.*/).reply(200, {});

    const { handleToolCall } = await import('../src/tools/handlers.js');
    const { handleEnterpriseToolCall } = await import('../src/tools/enterprise/handlers.js');
    const { handleHelpCenterToolCall } = await import('../src/tools/helpcenter/handlers.js');
    const { handlePlatformToolCall } = await import('../src/tools/platform/handlers.js');
    const { handlePublicToolCall } = await import('../src/tools/public/handlers.js');
    const { ChatwootClient } = await import('../src/api/client.js');
    const { ChatwootPublicClient } = await import('../src/api/public-client.js');
    const { ChatwootPlatformClient } = await import('../src/api/platform-client.js');

    const args = { content: 'TOP-SECRET-BODY', conversation_id: 5, account_id: 1, portal_id: 'p', inbox_identifier: 'i', id: 1 };
    const client = new ChatwootClient({ baseUrl: CHATWOOT, accountId: 1, apiToken: 't' });
    await handleToolCall(client, 'send_message', args);
    await handleEnterpriseToolCall(client, 'enterprise_list_audit_logs', args, false);
    await handleHelpCenterToolCall(client, 'helpcenter_list_portals', args, false);
    await handlePlatformToolCall(new ChatwootPlatformClient({ baseUrl: CHATWOOT, apiToken: 't' }), 'platform_get_account', args, true);
    await handlePublicToolCall(new ChatwootPublicClient(CHATWOOT), 'public_get_contact', args);

    const output = logs.join('\n');
    expect(output).toContain('Tool call: send_message');
    expect(output).toContain('Enterprise tool call: enterprise_list_audit_logs');
    expect(output).toContain('Help Center tool call: helpcenter_list_portals');
    expect(output).toContain('Platform tool call: platform_get_account');
    expect(output).toContain('Public tool call: public_get_contact');
    expect(output).not.toContain('TOP-SECRET-BODY');
  });
});
