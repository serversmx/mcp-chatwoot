import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import nock from 'nock';
import { ChatwootClient } from '../../src/api/client.js';
import { handleToolCall } from '../../src/tools/handlers.js';
import { tools } from '../../src/tools/definitions.js';
import { diagnosticTools, maskPii } from '../../src/tools/diagnostics.js';
import { isDestructiveTool } from '../../src/tools/annotations.js';
import { validateToolArgs } from '../../src/tools/input-guard.js';
import { createToolGate } from '../../src/tools/gate.js';
import { createToolRegistry } from '../../src/tools/registry.js';
import type { ToolRegistry } from '../../src/tools/registry.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { handleEnterpriseToolCall } from '../../src/tools/enterprise/handlers.js';
import { enterpriseTools } from '../../src/tools/enterprise/definitions.js';
import { platformTools } from '../../src/tools/platform/definitions.js';
import { publicTools } from '../../src/tools/public/definitions.js';
import { helpCenterTools } from '../../src/tools/helpcenter/definitions.js';
import { loadOAuthConfig } from '../../src/oauth/config.js';
import { oauthEnv } from '../oauth/helpers.js';
import { isWriteTool } from '../../src/oauth/audit.js';

const base = 'https://chatwoot.example.com';
const client = new ChatwootClient({ baseUrl: base, apiToken: 'test-token', accountId: 1 });
const scope = () => nock(`${base}/api/v1/accounts/1`);
const call = (name: string, args: Record<string, unknown> = {}) => handleToolCall(client, name, args);
const data = (result: Awaited<ReturnType<typeof call>>) => JSON.parse((result.content[0] as { text: string }).text);
const registry: ToolRegistry = { tools, names: new Set(tools.map(t => t.name)), defaultAccountId: 1, unavailableMessage: () => 'Unavailable', execute: call };
const gate = () => createToolGate(registry);
beforeEach(() => { nock.disableNetConnect(); });
afterEach(() => { nock.cleanAll(); delete process.env.MCP_READ_ONLY; delete process.env.MCP_SAFE_MODE; vi.unstubAllEnvs(); });

describe('bot diagnostics priorities 1-3', () => {
  const cases = [
    ['list_agent_bots', {}, 'get', '/agent_bots', undefined],
    ['get_agent_bot', { bot_id: 3 }, 'get', '/agent_bots/3', undefined],
    ['update_agent_bot', { bot_id: 3, outgoing_url: '' }, 'patch', '/agent_bots/3', { outgoing_url: '' }],
    ['set_inbox_agent_bot', { inbox_id: 4, bot_id: 3 }, 'post', '/inboxes/4/set_agent_bot', { agent_bot: 3 }],
    ['remove_inbox_agent_bot', { inbox_id: 4 }, 'post', '/inboxes/4/set_agent_bot', { agent_bot: null }],
  ] as const;
  for (const [name, args, method, path, body] of cases) {
    it(`${name}: success, account scoping and sanitization`, async () => {
      const s = scope()[method](path, body).reply(200, { id: 3, access_token: 'NEVER', secret: 'NEVER' });
      const result = await gate().callTool(name, args);
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result)).not.toContain('NEVER');
      expect(s.isDone()).toBe(true);
    });
    it(`${name}: API error`, async () => {
      const s = scope()[method](path, body).reply(403, { error: 'Forbidden' });
      expect((await gate().callTool(name, args)).isError).toBe(true);
      expect(s.isDone()).toBe(true);
    });
    it(`${name}: invalid input never dispatches`, async () => {
      expect((await gate().callTool(name, { ...args, account_id: '../escape' })).isError).toBe(true);
    });
  }
  it('bot lists are compact, verbose retains safe fields', async () => {
    scope().get('/agent_bots').twice().reply(200, [{ id: 1, name: 'bot', extra: 'detail', access_token: 'NEVER' }]);
    expect(data(await call('list_agent_bots'))).toEqual([{ id: 1, name: 'bot' }]);
    expect(data(await call('list_agent_bots', { verbose: true }))).toEqual([{ id: 1, name: 'bot', extra: 'detail' }]);
  });
  it('merge guard: default reads then writes the merged hash; explicit false replaces without reading', async () => {
    const s = scope().get('/conversations/2').reply(200, { id: 2, custom_attributes: { keep: 1, a: 0 } })
      .post('/conversations/2/custom_attributes', { custom_attributes: { keep: 1, a: 1 } }).reply(200, { ok: 'merged' })
      .post('/conversations/2/custom_attributes', { custom_attributes: { a: 1 } }).reply(200, { ok: 'replaced' });
    expect(data(await call('set_conversation_custom_attributes', { conversation_id: 2, custom_attributes: { a: 1 } }))).toEqual({ ok: 'merged' });
    expect(data(await call('set_conversation_custom_attributes', { conversation_id: 2, custom_attributes: { a: 1 }, merge: false }))).toEqual({ ok: 'replaced' });
    expect(s.isDone()).toBe(true);
  });
  it('merge rejects a non-boolean flag before any request, and propagates API errors', async () => {
    expect((await call('set_conversation_custom_attributes', { conversation_id: 2, custom_attributes: { a: 1 }, merge: 'false' })).isError).toBe(true);
    scope().get('/conversations/2').reply(200, { custom_attributes: {} }).post('/conversations/2/custom_attributes').reply(422, {});
    expect((await call('set_conversation_custom_attributes', { conversation_id: 2, custom_attributes: {} })).isError).toBe(true);
  });
  it('mask_pii guard: all pages, authors, notes, attachment metadata, delivery status and errors', async () => {
    const s = scope().get('/conversations/2/messages').reply(200, { payload: [
      { id: 4, message_type: 1, status: 'failed', content_attributes: { external_error: 'Invalid number +52 55 1234 5678', other: 'x' }, created_at: 40, private: true, content: 'a@example.com +52 (55) 1234-5678', sender: { name: 'a@example.com' }, attachments: [{ id: 5, file_name: '123456789012345678.pdf', data_url: 'https://secret' }] },
      { id: 3, message_type: 2, created_at: 30, content: 'Activity' },
    ] }).get('/conversations/2/messages').query({ before: 3 }).reply(200, { payload: [{ id: 1, message_type: 0, created_at: 10, content: '4111 1111 1111 1111' }] })
      .get('/conversations/2/messages').query({ before: 1 }).reply(200, { payload: [] });
    const result = data(await call('get_conversation_transcript', { conversation_id: 2 }));
    expect(result.messages.map((m: { id: number }) => m.id)).toEqual([1, 3, 4]);
    expect(result.messages.map((m: { type: string }) => m.type)).toEqual(['incoming', 'activity', 'private_note']);
    expect(JSON.stringify(result)).not.toMatch(/example.com|1234|4111|123456789012345678|https/);
    expect(result.messages[2].created_at).toBe(40);
    expect(result.messages[2].status).toBe('failed');
    expect(result.messages[2].content_attributes).toEqual({ external_error: 'Invalid number [NUMBER]' });
    expect(result.truncated).toBe(false);
    expect(s.isDone()).toBe(true);
  });
  it('transcript bounds latest messages and allows explicit unmasked output', async () => {
    scope().get('/conversations/2/messages').reply(200, { payload: [{ id: 2, content: 'a@example.com' }, { id: 1 }] });
    const r = data(await call('get_conversation_transcript', { conversation_id: 2, max_messages: 1, mask_pii: false }));
    expect(r.count).toBe(1); expect(r.truncated).toBe(true); expect(r.truncated_reason).toBe('max_messages'); expect(r.messages[0].content).toBe('a@example.com');
  });
  it('transcript time budget: a slow page is cancelled at the remaining budget and the reason is time_budget', async () => {
    vi.stubEnv('MCP_TRANSCRIPT_TIME_BUDGET_MS', '150');
    const started = Date.now();
    scope().get('/conversations/2/messages').reply(200, { payload: [{ id: 6, content: 'newest' }, { id: 5, content: 'older' }] })
      .get('/conversations/2/messages').query({ before: 5 }).delay(3000).reply(200, { payload: [{ id: 4 }] });
    const r = data(await call('get_conversation_transcript', { conversation_id: 2, mask_pii: false, max_messages: 1000 }));
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.truncated).toBe(true); expect(r.truncated_reason).toBe('time_budget'); expect(r.warning).toMatch(/Time budget/);
    expect(r.messages.map((m: { id: number }) => m.id)).toEqual([5, 6]);
  });
  it('transcript time budget: a first page that never answers in time returns an empty truncated result, not an error', async () => {
    vi.stubEnv('MCP_TRANSCRIPT_TIME_BUDGET_MS', '100');
    scope().get('/conversations/2/messages').delay(3000).reply(200, { payload: [{ id: 1 }] });
    const r = data(await call('get_conversation_transcript', { conversation_id: 2 }));
    expect(r.truncated).toBe(true); expect(r.truncated_reason).toBe('time_budget'); expect(r.count).toBe(0);
  });
  it('transcript API error and invalid input', async () => {
    scope().get('/conversations/2/messages').reply(500, {});
    expect((await call('get_conversation_transcript', { conversation_id: 2 })).isError).toBe(true);
    for (const args of [{ max_messages: 0 }, { max_messages: 1001 }, { mask_pii: 'true' }]) {
      expect((await call('get_conversation_transcript', { conversation_id: 2, ...args })).isError, JSON.stringify(args)).toBe(true);
    }
  });
  it('detects broken/repeated pagination instead of returning partial success', async () => {
    scope().get('/conversations/2/messages').reply(200, { payload: [{ id: 3 }] }).get('/conversations/2/messages').query({ before: 3 }).reply(200, { payload: [{ id: 3 }] });
    expect((await call('get_conversation_transcript', { conversation_id: 2 })).isError).toBe(true);
  });
});

describe('maskPii (approximate)', () => {
  const mask = (text: string) => maskPii(text) as string;
  it('keeps dates, IP addresses and amounts', () => {
    for (const text of ['2026-12-03', 'on 2026-12-03 10:15', '03/12/2026', '192.168.1.10', '10.0.0.255:8080', '$1,234,567.89', '1,234,567.89', '1.234.567,89', '12345678.90', '99.95', 'order 12345'])
      expect(mask(text), text).toBe(text);
  });
  it('masks emails, phones (including 10 digits with separators) and long numbers', () => {
    expect(mask('mail a@b.com now')).toBe('mail [EMAIL] now');
    for (const phone of ['+52 55 1234 5678', '+52 (55) 1234-5678', '555-123-4567', '(555) 123 4567', '555.123.4567', '5512345678', '4111 1111 1111 1111', '4111111111111111', '1234567890123', '012345678901234567', '1234567890123456789'])
      expect(mask(`call ${phone} please`), phone).toBe('call [NUMBER] please');
  });
  it('does not join numbers on different lines', () => {
    expect(mask('123456\n78901234')).toBe('123456\n78901234');
    expect(mask('1234\n5678\n9012')).toBe('1234\n5678\n9012');
  });
  it('masks nested values and leaves created_at alone', () => {
    expect(maskPii({ created_at: 1764547200000, text: ['a@b.com'], n: 5 })).toEqual({ created_at: 1764547200000, text: ['[EMAIL]'], n: 5 });
  });
});

describe('input guard keeps existing clients working', () => {
  it('report since/until sent as numbers, null optionals and non-id required fields reach the handler', async () => {
    const s = nock(`${base}/api/v2/accounts/1`).get('/reports/summary').query({ since: '1764547200', until: '1767225600', type: 'account' }).reply(200, { conversations_count: 1 });
    const r = await gate().callTool('get_report_summary', { since: 1764547200, until: 1767225600, type: 'account', group_by: null, business_hours: null, id: null });
    expect(r.isError, JSON.stringify(r)).not.toBe(true);
    expect(s.isDone()).toBe(true);
    const label = tools.find(t => t.name === 'create_label')!;
    expect(validateToolArgs(label, {}).ok).toBe(true);
    expect(validateToolArgs(label, { title: null }).ok).toBe(true);
    expect(validateToolArgs(label, {}, { strict: true }).ok).toBe(false);
  });
  it('strict mode (new tools only) rejects wrong types, but treats null on an optional as omitted', async () => {
    const tool = diagnosticTools.find(t => t.name === 'list_csat_responses')!;
    expect(validateToolArgs(tool, { since: 100 }, { strict: true }).ok).toBe(false);
    const nulled = validateToolArgs(tool, { since: null, verbose: null }, { strict: true });
    expect(nulled.ok).toBe(true);
    if (nulled.ok) expect(nulled.args).toEqual({});
    const s = scope().get('/csat_survey_responses').reply(200, { payload: [] });
    expect((await gate().callTool('list_csat_responses', { since: null, inbox_id: null })).isError).not.toBe(true);
    expect(s.isDone()).toBe(true);
  });
});

/** Minimal arguments that pass validation, so a call reaches the guard under test. */
function validArgs(tool: Tool): Record<string, unknown> {
  const schema = tool.inputSchema as { properties?: Record<string, { type?: string; enum?: unknown[]; items?: { type?: string } }>; required?: string[] };
  const out: Record<string, unknown> = {};
  for (const name of schema.required ?? []) {
    const spec = schema.properties?.[name] ?? {};
    if (spec.enum) out[name] = spec.enum[0];
    else if (spec.type === 'number' || spec.type === 'integer') out[name] = 1;
    else if (spec.type === 'boolean') out[name] = true;
    else if (spec.type === 'array') out[name] = spec.items?.type === 'string' ? ['x'] : [1];
    else if (spec.type === 'object') out[name] = { a: 1 };
    else if (/url/.test(name)) out[name] = 'https://app.example.com/x';
    else if (name === 'path') out[name] = 'x.txt';
    else if (/^(since|until)$/.test(name)) out[name] = '1';
    else out[name] = 'x';
  }
  return out;
}
/** Every HTTP request reaching the (simulated) API is counted and answered 200. */
function countRequests() {
  const hits: string[] = [];
  for (const method of ['GET', 'POST', 'PATCH', 'PUT', 'DELETE']) {
    nock(base).persist().intercept(/.*/, method).reply(function () { hits.push(`${method} ${this.req.path}`); return [200, {}]; });
  }
  return hits;
}

describe('protocol and access guards', () => {
  const all = [...tools, ...enterpriseTools, ...publicTools, ...platformTools, ...helpCenterTools];
  it('every tool has a read/write annotation; destructive only for deletes, customer sends and customer-facing config', () => {
    for (const t of all) {
      expect(t.annotations?.readOnlyHint, t.name).toBe(!isWriteTool(t.name));
      expect(t.annotations?.destructiveHint, t.name).toBe(isDestructiveTool(t.name));
    }
    const destructive = (name: string) => all.find(t => t.name === name)!.annotations!.destructiveHint;
    for (const name of ['delete_contact', 'merge_contacts', 'remove_inbox_agents', 'send_message', 'send_message_attachment', 'update_agent_bot', 'set_inbox_agent_bot', 'enterprise_update_agent_bot', 'create_webhook', 'update_automation_rule', 'create_dashboard_app', 'delete_dashboard_app', 'update_canned_response', 'platform_delete_user', 'helpcenter_delete_article'])
      expect(destructive(name), name).toBe(true);
    for (const name of ['create_label', 'update_label', 'add_labels_to_conversation', 'set_conversation_custom_attributes', 'create_custom_attribute', 'update_conversation_status', 'download_message_attachment', 'list_labels'])
      expect(destructive(name), name).toBe(false);
  });
  it('read-only guard hides every write and blocks it before any request, with valid arguments', async () => {
    const g = gate(); process.env.MCP_READ_ONLY = 'true';
    expect(gate().listTools().every(t => !isWriteTool(t.name))).toBe(true);
    const hits = countRequests();
    for (const t of all.filter(t => isWriteTool(t.name))) {
      const result = await g.callTool(t.name, validArgs(t));
      expect(result.isError, t.name).toBe(true);
      expect(JSON.stringify(result), t.name).toMatch(/MCP_READ_ONLY/);
    }
    const direct = await call('update_agent_bot', { bot_id: 3, name: 'x' });
    expect(JSON.stringify(direct)).toMatch(/MCP_READ_ONLY/);
    expect(hits).toEqual([]);
  });
  it('real registry applies read-only across all enabled buckets and rejects bypass calls', async () => {
    for (const [key, value] of Object.entries({ CHATWOOT_BASE_URL: base, CHATWOOT_API_TOKEN: 'test-token', CHATWOOT_PLATFORM_API_TOKEN: 'test-platform-token', CHATWOOT_ACCOUNT_ID: '1', MCP_ENABLE_PUBLIC_API: 'true', MCP_ENABLE_PLATFORM_API: 'true', MCP_ENABLE_ENTERPRISE: 'true', MCP_ENABLE_HELP_CENTER: 'true', MCP_READ_ONLY: 'true' })) vi.stubEnv(key, value);
    const r = createToolRegistry();
    expect(r.tools.length).toBe(all.length);
    const g = createToolGate(r);
    expect(g.listTools().length).toBeGreaterThan(0);
    expect(g.listTools().every(t => !isWriteTool(t.name))).toBe(true);
    const hits = countRequests();
    for (const t of r.tools.filter(t => isWriteTool(t.name))) {
      for (const result of [await g.callTool(t.name, validArgs(t)), await r.execute(t.name, validArgs(t))]) {
        expect(result.isError, t.name).toBe(true);
        expect(JSON.stringify(result), t.name).toMatch(/MCP_READ_ONLY/);
      }
    }
    expect(hits).toEqual([]);
  });
  describe('safe mode policy for bots and dashboard apps', () => {
    const entCall = (name: string, args: Record<string, unknown>) => handleEnterpriseToolCall(client, name, args, true);
    const blocked = (r: { isError?: boolean; content: unknown[] }) => r.isError === true && /MCP_SAFE_MODE/.test(JSON.stringify(r));
    beforeEach(() => { process.env.MCP_SAFE_MODE = 'true'; });
    // Both names share one policy: update_agent_bot (core) and enterprise_update_agent_bot.
    const names = [
      ['update_agent_bot', (args: Record<string, unknown>) => gate().callTool('update_agent_bot', args)],
      ['enterprise_update_agent_bot', (args: Record<string, unknown>) => entCall('enterprise_update_agent_bot', args)],
    ] as const;
    for (const [name, run] of names) {
      it(`${name}: name, description and clearing outgoing_url are allowed`, async () => {
        const s = scope().patch('/agent_bots/3', { name: 'New', description: 'D' }).reply(200, { id: 3 })
          .patch('/agent_bots/3', { outgoing_url: '' }).reply(200, { id: 3 });
        expect(blocked(await run({ bot_id: 3, name: 'New', description: 'D' }))).toBe(false);
        expect(blocked(await run({ bot_id: 3, outgoing_url: '' }))).toBe(false);
        expect(s.isDone()).toBe(true);
      });
      it(`${name}: setting a non-empty outgoing_url (alone or with a name) is blocked before any request`, async () => {
        const hits = countRequests();
        for (const args of [{ bot_id: 3, outgoing_url: 'https://bot.example.com/hook' }, { bot_id: 3, name: 'X', outgoing_url: 'https://bot.example.com/hook' }, { bot_id: 3, avatar_url: 'https://a.example.com/a.png' }]) {
          expect(blocked(await run(args)), JSON.stringify(args)).toBe(true);
        }
        expect(hits).toEqual([]);
      });
    }
    for (const [name, run] of names) {
      it(`${name}: any key outside the allowed list blocks, even with null; only "" clears outgoing_url`, async () => {
        const hits = countRequests();
        for (const args of [
          { bot_id: 3, bot_type: null, avatar: null }, { bot_id: 3, bot_type: null }, { bot_id: 3, bot_config: null }, { bot_id: 3, avatar_url: null },
          { bot_id: 3, outgoing_url: null }, { bot_id: 3, outgoing_url: ' ' }, { bot_id: 3, outgoing_url: '   ' }, { bot_id: 3, outgoing_url: 0 }, { bot_id: 3, name: 'ok', outgoing_url: null },
        ]) expect(blocked(await run(args)), JSON.stringify(args)).toBe(true);
        expect(hits).toEqual([]);
      });
    }
    it('enterprise create/delete bot stay blocked', async () => {
      const hits = countRequests();
      expect(blocked(await entCall('enterprise_create_agent_bot', { name: 'B', outgoing_url: 'https://bot.example.com/hook' }))).toBe(true);
      expect(blocked(await entCall('enterprise_delete_agent_bot', { bot_id: 3 }))).toBe(true);
      expect(hits).toEqual([]);
    });
    it('removing a bot from an inbox is allowed; assigning one is blocked', async () => {
      const s = scope().post('/inboxes/4/set_agent_bot', { agent_bot: null }).reply(200, {});
      expect(blocked(await gate().callTool('remove_inbox_agent_bot', { inbox_id: 4 }))).toBe(false);
      expect(s.isDone()).toBe(true);
      nock.cleanAll();
      const hits = countRequests();
      expect(blocked(await gate().callTool('set_inbox_agent_bot', { inbox_id: 4, bot_id: 3 }))).toBe(true);
      expect(hits).toEqual([]);
    });
    it('dashboard apps: create, update and delete are blocked (the URL receives conversation context); list is allowed', async () => {
      const hits = countRequests();
      for (const [name, args] of [
        ['create_dashboard_app', { title: 'App', url: 'https://app.example.com/x' }],
        ['update_dashboard_app', { dashboard_app_id: 2, title: 'New' }],
        ['delete_dashboard_app', { dashboard_app_id: 2 }],
      ] as const) expect(blocked(await gate().callTool(name, args)), name).toBe(true);
      expect(hits).toEqual([]);
      nock.cleanAll();
      const s = scope().get('/dashboard_apps').reply(200, []);
      expect(blocked(await gate().callTool('list_dashboard_apps', {}))).toBe(false);
      expect(s.isDone()).toBe(true);
    });
  });
  it('OAuth requires explicit opt-in and private_only rejects every new write', async () => {
    const env = oauthEnv(3001) as NodeJS.ProcessEnv;
    const cfg = loadOAuthConfig(env, { toolNames: registry.names, mainPort: 3000 })!;
    expect(diagnosticTools.every(t => !cfg.allowedTools.has(t.name))).toBe(true);
    for (const t of diagnosticTools.filter(t => isWriteTool(t.name))) {
      expect(() => loadOAuthConfig({ ...env, OAUTH_ALLOWED_TOOLS: t.name }, { toolNames: registry.names, mainPort: 3000 }), t.name).toThrow(/write tool/);
    }
  });
});
