import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import { ChatwootClient } from '../../src/api/client.js';
import { handleToolCall } from '../../src/tools/handlers.js';
import { handleEnterpriseToolCall } from '../../src/tools/enterprise/handlers.js';
import { tools } from '../../src/tools/definitions.js';
import { enterpriseTools } from '../../src/tools/enterprise/definitions.js';

const BASE_URL = 'https://chatwoot.example.com';
const ACCOUNT_ID = 1;
const API_TOKEN = 'test-token';

// Tests for tools/params added to catch up with Chatwoot v4.20.x

describe('Chatwoot 4.20 core additions', () => {
  let client: ChatwootClient;
  let scope: nock.Scope;

  beforeEach(() => {
    client = new ChatwootClient({ baseUrl: BASE_URL, accountId: ACCOUNT_ID, apiToken: API_TOKEN });
    scope = nock(`${BASE_URL}/api/v1/accounts/${ACCOUNT_ID}`, {
      reqheaders: { api_access_token: API_TOKEN },
    });
  });

  afterEach(() => {
    nock.cleanAll();
    delete process.env.MCP_SAFE_MODE;
  });

  // ─── Client methods ────────────────────────────────

  describe('client', () => {
    it('listMessageTemplates sends optional name', async () => {
      scope.get('/inboxes/5/message_templates').query({ name: 'hello' }).reply(200, { payload: [], meta: {} });
      await expect(client.listMessageTemplates(5, 'hello')).resolves.toEqual({ payload: [], meta: {} });
    });

    it('listMessageTemplates without name sends no query', async () => {
      scope.get('/inboxes/5/message_templates').reply(200, { payload: [] });
      await expect(client.listMessageTemplates(5)).resolves.toEqual({ payload: [] });
    });

    it('getConversationUnreadCounts', async () => {
      scope.get('/conversations/unread_counts').reply(200, { payload: { all_count: 2 } });
      await expect(client.getConversationUnreadCounts()).resolves.toEqual({ payload: { all_count: 2 } });
    });

    it('deleteConversationCustomAttributes posts keys', async () => {
      scope.post('/conversations/9/destroy_custom_attributes', { custom_attributes: ['plan'] }).reply(200, {});
      await client.deleteConversationCustomAttributes(9, ['plan']);
      expect(scope.isDone()).toBe(true);
    });

    it('listConversations passes sort_by', async () => {
      scope.get('/conversations').query({ sort_by: 'created_at_asc' }).reply(200, {});
      await client.listConversations({ sort_by: 'created_at_asc' });
      expect(scope.isDone()).toBe(true);
    });

    it('filterConversations sends sort_by only when provided', async () => {
      scope.post('/conversations/filter', { payload: [], page: 1, sort_by: 'unread' }).reply(200, {});
      scope.post('/conversations/filter', { payload: [], page: 1 }).reply(200, {});
      await client.filterConversations([], 1, undefined, { sort_by: 'unread' });
      await client.filterConversations([]);
      expect(scope.isDone()).toBe(true);
    });

    it('sendMessage nests in_reply_to in content_attributes', async () => {
      scope
        .post('/conversations/3/messages', (b) =>
          b.content === 'hi' && b.content_attributes?.in_reply_to === 77 && b.content_attributes?.x === 1)
        .reply(200, {});
      await client.sendMessage(3, 'hi', { in_reply_to: 77, content_attributes: { x: 1 } });
      expect(scope.isDone()).toBe(true);
    });

    it('listAuditLogs sends filters', async () => {
      scope
        .get('/audit_logs')
        .query({ page: 2, q: 'jane', 'types[]': ['Inbox', 'Team'], since: 100, until: 200, sort: 'asc' })
        .reply(200, {});
      await client.listAuditLogs(2, undefined, {
        q: 'jane', types: ['Inbox', 'Team'], since: 100, until: 200, sort: 'asc',
      });
      expect(scope.isDone()).toBe(true);
    });

    it('company CRUD', async () => {
      scope.get('/companies').query({ page: 2, sort: '-name' }).reply(200, { payload: [] });
      scope.get('/companies/search').query({ q: 'acme', page: 1 }).reply(200, { payload: [] });
      scope.get('/companies/4').reply(200, { id: 4 });
      scope.post('/companies', { company: { name: 'Acme', domain: 'example.com' } }).reply(200, { id: 4 });
      scope.patch('/companies/4', { company: { description: 'd' } }).reply(200, { id: 4 });
      scope.delete('/companies/4').reply(200, '');
      scope.post('/companies/4/destroy_custom_attributes', { custom_attributes: ['a'] }).reply(200, {});
      await client.listCompanies({ page: 2, sort: '-name' });
      await client.searchCompanies('acme', { page: 1 });
      await client.getCompany(4);
      await client.createCompany({ name: 'Acme', domain: 'example.com' });
      await client.updateCompany(4, { description: 'd' });
      await expect(client.deleteCompany(4)).resolves.toBeUndefined();
      await client.deleteCompanyCustomAttributes(4, ['a']);
      expect(scope.isDone()).toBe(true);
    });

    it('company contacts, conversations and notes', async () => {
      scope.get('/companies/4/contacts').query({ q: 'jo', page: 1 }).reply(200, {});
      scope.get('/companies/4/contacts/search').query({ q: 'jo' }).reply(200, {});
      scope.post('/companies/4/contacts', { contact_id: 8 }).reply(200, {});
      scope.delete('/companies/4/contacts/8').reply(200, '');
      scope.get('/companies/4/conversations').query({ sort_by: 'unread', page: 2 }).reply(200, {});
      scope.post('/companies/4/conversations/filter', { payload: [{ a: 1 }], page: 1, sort_by: 'unread' }).reply(200, {});
      scope.get('/companies/4/notes').query({ q: 'x', page: 3 }).reply(200, {});
      await client.listCompanyContacts(4, { q: 'jo', page: 1 });
      await client.searchCompanyContactCandidates(4, 'jo');
      await client.addCompanyContact(4, 8);
      await expect(client.removeCompanyContact(4, 8)).resolves.toBeUndefined();
      await client.listCompanyConversations(4, { sort_by: 'unread', page: 2 });
      await client.filterCompanyConversations(4, [{ a: 1 }], { sort_by: 'unread' });
      await client.listCompanyNotes(4, { q: 'x', page: 3 });
      expect(scope.isDone()).toBe(true);
    });
  });

  // ─── Handlers ──────────────────────────────────────

  describe('handlers', () => {
    it('list_message_templates', async () => {
      scope.get('/inboxes/5/message_templates').query({ name: 'hello' }).reply(200, { payload: [{ name: 'hello' }] });
      const r = await handleToolCall(client, 'list_message_templates', { inbox_id: 5, name: 'hello' });
      expect(r.isError).toBeFalsy();
      expect((r.content[0] as { text: string }).text).toContain('hello');
    });

    it('get_conversation_unread_counts', async () => {
      scope.get('/conversations/unread_counts').reply(200, { payload: { all_count: 1 } });
      const r = await handleToolCall(client, 'get_conversation_unread_counts', {});
      expect(r.isError).toBeFalsy();
    });

    it('delete_conversation_custom_attributes', async () => {
      scope.post('/conversations/9/destroy_custom_attributes', { custom_attributes: ['plan'] }).reply(200, {});
      const r = await handleToolCall(client, 'delete_conversation_custom_attributes', {
        conversation_id: 9, custom_attributes: ['plan'],
      });
      expect(r.isError).toBeFalsy();
    });

    it('list_conversations forwards sort_by', async () => {
      scope.get('/conversations').query({ sort_by: 'priority_desc' }).reply(200, {});
      const r = await handleToolCall(client, 'list_conversations', { sort_by: 'priority_desc' });
      expect(r.isError).toBeFalsy();
    });

    it('filter_conversations forwards sort_by', async () => {
      scope.post('/conversations/filter', { payload: [], page: 1, sort_by: 'unread' }).reply(200, {});
      const r = await handleToolCall(client, 'filter_conversations', { filters: [], sort_by: 'unread' });
      expect(r.isError).toBeFalsy();
    });

    it('send_message forwards in_reply_to', async () => {
      scope.post('/conversations/3/messages', (b) => b.content_attributes?.in_reply_to === 12).reply(200, {});
      const r = await handleToolCall(client, 'send_message', { conversation_id: 3, content: 'hi', in_reply_to: 12 });
      expect(r.isError).toBeFalsy();
    });

    it('enterprise_list_audit_logs forwards filters', async () => {
      scope.get('/audit_logs').query({ page: 1, q: 'jane', since: 1, until: 2, sort: 'desc' }).reply(200, {});
      const r = await handleEnterpriseToolCall(client, 'enterprise_list_audit_logs', {
        q: 'jane', since: 1, until: 2, sort: 'desc',
      }, false);
      expect(r.isError).toBeFalsy();
    });

    const companyCalls: Array<{ tool: string; args: Record<string, unknown>; mock: () => void }> = [
      { tool: 'list_companies', args: { page: 2, sort: 'name' }, mock: () => scope.get('/companies').query({ page: 2, sort: 'name' }).reply(200, {}) },
      { tool: 'search_companies', args: { q: 'acme' }, mock: () => scope.get('/companies/search').query({ q: 'acme' }).reply(200, {}) },
      { tool: 'get_company', args: { company_id: 4 }, mock: () => scope.get('/companies/4').reply(200, {}) },
      { tool: 'create_company', args: { name: 'Acme' }, mock: () => scope.post('/companies', { company: { name: 'Acme' } }).reply(200, {}) },
      { tool: 'update_company', args: { company_id: 4, name: 'N' }, mock: () => scope.patch('/companies/4', { company: { name: 'N' } }).reply(200, {}) },
      { tool: 'delete_company', args: { company_id: 4 }, mock: () => scope.delete('/companies/4').reply(200, '') },
      { tool: 'delete_company_custom_attributes', args: { company_id: 4, custom_attributes: ['a'] }, mock: () => scope.post('/companies/4/destroy_custom_attributes', { custom_attributes: ['a'] }).reply(200, {}) },
      { tool: 'list_company_contacts', args: { company_id: 4, q: 'jo' }, mock: () => scope.get('/companies/4/contacts').query({ q: 'jo' }).reply(200, {}) },
      { tool: 'search_company_contacts', args: { company_id: 4, q: 'jo' }, mock: () => scope.get('/companies/4/contacts/search').query({ q: 'jo' }).reply(200, {}) },
      { tool: 'add_company_contact', args: { company_id: 4, contact_id: 8 }, mock: () => scope.post('/companies/4/contacts', { contact_id: 8 }).reply(200, {}) },
      { tool: 'remove_company_contact', args: { company_id: 4, contact_id: 8 }, mock: () => scope.delete('/companies/4/contacts/8').reply(200, '') },
      { tool: 'list_company_conversations', args: { company_id: 4, sort_by: 'unread' }, mock: () => scope.get('/companies/4/conversations').query({ sort_by: 'unread' }).reply(200, {}) },
      { tool: 'filter_company_conversations', args: { company_id: 4, filters: [] }, mock: () => scope.post('/companies/4/conversations/filter', { payload: [], page: 1 }).reply(200, {}) },
      { tool: 'list_company_notes', args: { company_id: 4, q: 'x' }, mock: () => scope.get('/companies/4/notes').query({ q: 'x' }).reply(200, {}) },
    ];

    for (const { tool, args, mock } of companyCalls) {
      it(`${tool} calls the Chatwoot API`, async () => {
        mock();
        const r = await handleToolCall(client, tool, args);
        expect(r.isError).toBeFalsy();
        expect(scope.isDone()).toBe(true);
      });
    }
  });

  // ─── Definitions ───────────────────────────────────

  describe('definitions', () => {
    const newTools = [
      'list_message_templates', 'get_conversation_unread_counts', 'delete_conversation_custom_attributes',
      'list_companies', 'search_companies', 'get_company', 'create_company', 'update_company', 'delete_company',
      'delete_company_custom_attributes', 'list_company_contacts', 'search_company_contacts', 'add_company_contact',
      'remove_company_contact', 'list_company_conversations', 'filter_company_conversations', 'list_company_notes',
    ];

    it('registers all new tools with account_id', () => {
      for (const name of newTools) {
        const t = tools.find((x) => x.name === name);
        expect(t, name).toBeDefined();
        expect(t!.inputSchema.properties, name).toHaveProperty('account_id');
      }
    });

    it('adds optional params to existing tools without making them required', () => {
      const get = (n: string) => tools.find((x) => x.name === n)!;
      expect(get('list_conversations').inputSchema.properties).toHaveProperty('sort_by');
      expect(get('filter_conversations').inputSchema.properties).toHaveProperty('sort_by');
      expect(get('send_message').inputSchema.properties).toHaveProperty('in_reply_to');
      expect(get('send_message').inputSchema.required).toEqual(['conversation_id', 'content']);
      const audit = enterpriseTools.find((x) => x.name === 'enterprise_list_audit_logs')!;
      for (const p of ['q', 'types', 'since', 'until', 'sort']) {
        expect(audit.inputSchema.properties).toHaveProperty(p);
      }
    });
  });
});
