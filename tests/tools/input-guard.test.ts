import { describe, it, expect, afterEach } from 'vitest';
import nock from 'nock';
import { tools as coreTools } from '../../src/tools/definitions.js';
import { publicTools } from '../../src/tools/public/definitions.js';
import { helpCenterTools } from '../../src/tools/helpcenter/definitions.js';
import { validateToolArgs, toId } from '../../src/tools/input-guard.js';
import { assertSafeRequestPath, pathSegment, assertPathId } from '../../src/api/path-guard.js';
import { ChatwootClient } from '../../src/api/client.js';
import { ChatwootPublicClient } from '../../src/api/public-client.js';

const tool = (name: string) => [...coreTools, ...publicTools, ...helpCenterTools].find((t) => t.name === name)!;
const BASE = 'https://chatwoot.example.com';

afterEach(() => nock.cleanAll());

describe('toId', () => {
  it('accepts positive safe integers and digit-only strings', () => {
    expect(toId(5)).toBe(5);
    expect(toId('42')).toBe(42);
  });
  it('rejects everything else', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, 2 ** 53, '0', '-1', '1.5', '1e3', ' 1', '1 ', '1/../x', '', 'abc', null, undefined, true, [], {}]) {
      expect(toId(bad), String(bad)).toBeUndefined();
    }
  });
});

describe('validateToolArgs', () => {
  it('validates and coerces numeric IDs (account_id, *_id)', () => {
    const ok = validateToolArgs(tool('get_conversation'), { conversation_id: '7', account_id: '1' });
    expect(ok).toEqual({ ok: true, args: { conversation_id: 7, account_id: 1 } });
    for (const conversation_id of ['7/../../x', '7?a=1', '%2e%2e', -3, 0, 1.2, 'x', [7], { a: 1 }, true]) {
      const bad = validateToolArgs(tool('get_conversation'), { conversation_id, account_id: 1 });
      expect(bad.ok, String(conversation_id)).toBe(false);
    }
    expect(validateToolArgs(tool('get_conversation'), { conversation_id: 7, account_id: '1/../2' }).ok).toBe(false);
  });

  it('requires required IDs', () => {
    expect(validateToolArgs(tool('get_conversation'), { account_id: 1 }).ok).toBe(false);
    expect(validateToolArgs(tool('get_conversation'), { conversation_id: null, account_id: 1 }).ok).toBe(false);
  });

  it('treats a null account_id as "use the default"', () => {
    expect(validateToolArgs(tool('get_conversation'), { conversation_id: 7, account_id: null })).toEqual({
      ok: true, args: { conversation_id: 7 },
    });
  });

  it('does not touch non-ID numbers (page, limit) or free text', () => {
    const r = validateToolArgs(tool('list_contacts'), { page: '2', limit: '5', account_id: 1 });
    expect(r).toEqual({ ok: true, args: { page: '2', limit: '5', account_id: 1 } });
  });

  it('validates message paging IDs (before/after) and in_reply_to', () => {
    expect(validateToolArgs(tool('list_messages'), { conversation_id: 1, before: '../9' }).ok).toBe(false);
    expect(validateToolArgs(tool('send_message'), { conversation_id: 1, content: 'x', in_reply_to: '1/2' }).ok).toBe(false);
  });

  it('validates arrays of IDs', () => {
    expect(validateToolArgs(tool('add_inbox_agents'), { inbox_id: 1, user_ids: [1, '2'] })).toMatchObject({ ok: true, args: { user_ids: [1, 2] } });
    expect(validateToolArgs(tool('add_inbox_agents'), { inbox_id: 1, user_ids: [1, '2/x'] }).ok).toBe(false);
    expect(validateToolArgs(tool('add_inbox_agents'), { inbox_id: 1, user_ids: '1' }).ok).toBe(false);
    // 0 is never a valid element, at any position (the array index must not act as a flag)
    expect(validateToolArgs(tool('add_inbox_agents'), { inbox_id: 1, user_ids: [1, 0] }).ok).toBe(false);
    expect(validateToolArgs(tool('add_inbox_agents'), { inbox_id: 1, user_ids: [0] }).ok).toBe(false);
  });

  it('validates string path segments (portal_id, inbox_identifier, contact_identifier)', () => {
    expect(validateToolArgs(tool('helpcenter_get_portal'), { portal_id: 'my-portal_1', account_id: 1 }).ok).toBe(true);
    for (const portal_id of ['..', '.', '../x', 'a/b', 'a?b', 'a#b', 'a b', '', 'a\\b', '%2e%2e', 5]) {
      expect(validateToolArgs(tool('helpcenter_get_portal'), { portal_id, account_id: 1 }).ok, String(portal_id)).toBe(false);
    }
    expect(validateToolArgs(tool('public_get_contact'), { inbox_identifier: 'abc123', contact_identifier: 'uuid-1' }).ok).toBe(true);
    expect(validateToolArgs(tool('public_get_contact'), { inbox_identifier: '../..', contact_identifier: 'x' }).ok).toBe(false);
    expect(validateToolArgs(tool('public_get_contact'), { inbox_identifier: 'abc', contact_identifier: 'a/../b' }).ok).toBe(false);
  });

  it('leaves enum checks to Chatwoot (schemas may lag behind the API)', () => {
    // get_account_report: Chatwoot accepts metrics that the schema enum may not list yet.
    expect(validateToolArgs(tool('get_account_report'), { account_id: 1, type: 'account', metric: 'reply_time' }).ok).toBe(true);
  });

  it('accepts 0 to remove an assignment, but never for IDs used in paths', () => {
    expect(validateToolArgs(tool('assign_conversation'), { conversation_id: 7, team_id: 0 }).ok).toBe(true);
    expect(validateToolArgs(tool('assign_conversation'), { conversation_id: 7, assignee_id: 0 }).ok).toBe(true);
    expect(validateToolArgs(tool('assign_conversation'), { conversation_id: 0, team_id: 1 }).ok).toBe(false);
    expect(validateToolArgs(tool('assign_conversation'), { conversation_id: 7, team_id: -1 }).ok).toBe(false);
  });

  it('does not mutate its input', () => {
    const input = { conversation_id: '7' };
    validateToolArgs(tool('get_conversation'), input);
    expect(input).toEqual({ conversation_id: '7' });
  });
});

describe('API client path guard (defense in depth)', () => {
  it('refuses dot segments, query markers and backslashes in request paths', () => {
    for (const url of ['/contacts/../x', '/contacts/%2e%2e/x', '/contacts/%2E%2E', '/contacts/..%2F..%2Fx', '/contacts/.', '/x?y=1', '/x#y', '/x\\y']) {
      expect(() => assertSafeRequestPath('https://c.example.com/api/v1/accounts/1', url), url).toThrow();
    }
    expect(() => assertSafeRequestPath('https://c.example.com/api/v1/accounts/1', '/contacts/5/labels')).not.toThrow();
    expect(() => assertSafeRequestPath('https://c.example.com/api/v1/accounts/1', '/portals/my-slug')).not.toThrow();
  });

  it('pathSegment encodes and refuses dot segments; assertPathId needs positive integers', () => {
    expect(pathSegment('a b')).toBe('a%20b');
    expect(() => pathSegment('a/c')).toThrow();
    expect(() => pathSegment('a\\c')).toThrow();
    expect(() => pathSegment('..')).toThrow();
    expect(() => pathSegment('.')).toThrow();
    expect(assertPathId(3)).toBe(3);
    for (const bad of ['3', 0, -1, 1.5, NaN, '1/../2']) expect(() => assertPathId(bad), String(bad)).toThrow();
  });

  it('the Application API client never sends a manipulated path', async () => {
    const client = new ChatwootClient({ baseUrl: BASE, apiToken: 't' });
    const any = nock(BASE).persist().get(/.*/).reply(200, {});
    // numbers smuggled in as strings (what a lax caller could pass at runtime)
    await expect(client.getConversation('7/../../x' as unknown as number, 1)).rejects.toThrow();
    await expect(client.getConversation(7, '1/../../x' as unknown as number)).rejects.toThrow();
    await expect(client.getPortal('../../x', 1)).rejects.toThrow();
    expect(any.isDone()).toBe(false);
  });

  it('the Public API client encodes identifiers and refuses dot segments', async () => {
    const client = new ChatwootPublicClient(BASE);
    const ok = nock(BASE).get('/public/api/v1/inboxes/in%20box/contacts/c').reply(200, {});
    await client.getContact('in box', 'c');
    expect(ok.isDone()).toBe(true);
    await expect(client.getContact('..', 'c')).rejects.toThrow();
    await expect(client.getContact('inbox', '..')).rejects.toThrow();
  });
});
