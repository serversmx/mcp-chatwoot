import { afterEach, describe, expect, it, vi } from 'vitest';
import nock from 'nock';
import { ChatwootClient } from '../../src/api/client.js';
import { handleToolCall } from '../../src/tools/handlers.js';
import { tools } from '../../src/tools/definitions.js';
import { contactSummary, conversationSummary, inboxSummary, responseView } from '../../src/utils/views.js';

const baseUrl = 'https://views.chatwoot.test';
const client = new ChatwootClient({ baseUrl, accountId: 1, apiToken: 'test' });
const meta = { all_count: 200, mine_count: 50, count: 100, current_page: 2 };
const credentials = { provider_config: { api_key: 'PROVIDER_CREDENTIAL' }, hmac_token: 'HMAC_CREDENTIAL', secret: 'SECRET_CREDENTIAL' };
const inbox = {
  id: 5, name: 'Support', channel_type: 'Channel::WebWidget', phone_number: null,
  email: 'support@example.com', enable_auto_assignment: false, greeting_enabled: true,
  working_hours_enabled: false, csat_survey_enabled: true, allow_messages_after_resolved: false,
  working_hours: Array.from({ length: 7 }, (_, day) => ({ day_of_week: day, open_hour: 9, close_hour: 18 })),
  web_widget_script: '<script>large-widget-script</script>', pre_chat_form_options: { pre_chat_fields: ['email'] },
  out_of_office_message: 'Closed', avatar_url: 'https://example.com/avatar', ...credentials,
};
const contact = {
  id: 9, name: 'Jane', email: 'jane@example.com', phone_number: null, identifier: 'jane',
  availability_status: 'offline', last_activity_at: 123, created_at: 100, custom_attributes: { plan: 'pro', access_token: 'CUSTOM_CREDENTIAL' },
  contact_inboxes: [{ source_id: 'source', inbox }], additional_attributes: { biography: 'large' },
};
const message = { id: 44, message_type: 0, created_at: 123, content: 'x'.repeat(400), attachments: [{ data_url: 'large' }] };
const conversation = {
  id: 1, status: 'open', priority: null, inbox_id: 5, labels: ['vip'], unread_count: 0,
  created_at: 100, last_activity_at: 123, waiting_since: null, snoozed_until: null,
  custom_attributes: { plan: 'pro', secret: 'CUSTOM_CREDENTIAL' }, last_non_activity_message: message, messages: [message],
  meta: { assignee: { id: 2, name: 'Agent', access_token: 'AGENT_CREDENTIAL', avatar_url: 'large' }, sender: contact, team: { id: 3 }, access_token: 'META_CREDENTIAL' },
};

async function call(name: string, args: Record<string, unknown> = {}) {
  const result = await handleToolCall(client, name, args);
  expect(result.isError).toBeFalsy();
  const block = result.content[0];
  if (block.type !== 'text') throw new Error('Expected text');
  expect(block.text).toBe(JSON.stringify(JSON.parse(block.text)));
  return { text: block.text, data: JSON.parse(block.text) };
}

afterEach(() => {
  vi.unstubAllEnvs();
  const pending = nock.pendingMocks();
  nock.cleanAll();
  expect(pending).toEqual([]);
});

describe('compact read views', () => {
  for (const verbose of [false, true]) {
    for (const name of ['list_conversations', 'filter_conversations']) {
      it(`${name}: ${verbose ? 'verbose' : 'summary'} and credential redaction`, async () => {
        const scope = nock(`${baseUrl}/api/v1/accounts/1`);
        const endpoint = name === 'list_conversations' ? scope.get('/conversations').query(true) : scope.post('/conversations/filter');
        endpoint.reply(200, { data: { meta, payload: [conversation] } });
        const { text, data } = await call(name, { verbose, filters: [] });
        expect(data.data.meta).toEqual(meta);
        expect(data.data.payload[0].id).toBe(1);
        expect(text).not.toMatch(/CREDENTIAL|access_token|provider_config|hmac_token|"secret"/);
        if (verbose) {
          expect(data.data.payload[0].messages).toHaveLength(1);
          expect(data.data.payload[0].last_non_activity_message.content).toHaveLength(400);
        } else {
          expect(data.data.payload[0]).toEqual({
            id: 1, status: 'open', inbox_id: 5, labels: ['vip'], unread_count: 0,
            created_at: 100, last_activity_at: 123, team_id: 3,
            assignee: { id: 2, name: 'Agent' }, contact: { id: 9, name: 'Jane', email: 'jane@example.com' },
            last_message: { id: 44, message_type: 0, created_at: 123, content: 'x'.repeat(279) + '…', attachments_count: 1 },
            custom_attributes: { plan: 'pro' },
          });
        }
      });
    }
    it(`list_contacts: ${verbose ? 'verbose' : 'summary'} and nested credential redaction`, async () => {
      nock(`${baseUrl}/api/v1/accounts/1`).get('/contacts').query(true).reply(200, { meta, payload: [contact] });
      const { text, data } = await call('list_contacts', { verbose });
      expect(data.meta).toEqual(meta);
      expect(text).not.toMatch(/CREDENTIAL|provider_config|hmac_token|"secret"/);
      expect(data.payload[0].contact_inboxes[0]).toEqual(verbose
        ? { source_id: 'source', inbox: Object.fromEntries(Object.entries(inbox).filter(([key]) => !Object.keys(credentials).includes(key))) }
        : { inbox_id: 5, source_id: 'source' });
      if (!verbose) expect(data.payload[0]).not.toHaveProperty('additional_attributes');
    });
    it(`list_inboxes: ${verbose ? 'verbose' : 'summary'} and credential redaction`, async () => {
      nock(`${baseUrl}/api/v1/accounts/1`).get('/inboxes').reply(200, { payload: [inbox] });
      const { text, data } = await call('list_inboxes', { verbose });
      expect(text).not.toMatch(/CREDENTIAL|provider_config|hmac_token|"secret"/);
      expect(data.payload[0].enable_auto_assignment).toBe(false);
      expect(data.payload[0].working_hours).toEqual(verbose ? inbox.working_hours : undefined);
      expect(data.payload[0].web_widget_script).toEqual(verbose ? inbox.web_widget_script : undefined);
    });
    it(`limit preserves counts in ${verbose ? 'verbose' : 'summary'}`, async () => {
      nock(`${baseUrl}/api/v1/accounts/1`).get('/conversations').query(true).reply(200, { data: { meta, payload: [conversation, { ...conversation, id: 2 }] } });
      const { data } = await call('list_conversations', { verbose, limit: 1 });
      expect(data.data.meta).toEqual(meta);
      expect(data.data.payload).toHaveLength(1);
      expect(data.data.limited).toEqual({ returned: 1, of: 2 });
    });
  }

  for (const [name, path, isPost, isContact] of [
    ['get_contact_conversations', '/contacts/9/conversations', false, false],
    ['list_company_conversations', '/companies/4/conversations', false, false],
    ['filter_company_conversations', '/companies/4/conversations/filter', true, false],
    ['search_contacts', '/contacts/search', false, true],
    ['filter_contacts', '/contacts/filter', true, true],
    ['list_company_contacts', '/companies/4/contacts', false, true],
    ['search_company_contacts', '/companies/4/contacts/search', false, true],
  ] as const) {
    it(`${name} uses the matching default projection and limit`, async () => {
      const scope = nock(`${baseUrl}/api/v1/accounts/1`);
      const endpoint = isPost ? scope.post(path) : scope.get(path).query(true);
      const fixture = isContact ? contact : conversation;
      endpoint.reply(200, { meta, payload: [fixture, fixture] });
      const { data } = await call(name, { company_id: 4, contact_id: 9, query: 'jane', q: 'jane', filters: [], limit: 1 });
      expect(data.meta).toEqual(meta);
      expect(data.payload).toHaveLength(1);
      expect(data.limited).toEqual({ returned: 1, of: 2 });
      expect(data.payload[0]).toEqual(isContact ? {
        id: 9, name: 'Jane', email: 'jane@example.com', identifier: 'jane',
        availability_status: 'offline', last_activity_at: 123, created_at: 100,
        custom_attributes: { plan: 'pro' }, contact_inboxes: [{ inbox_id: 5, source_id: 'source' }],
      } : {
        id: 1, status: 'open', inbox_id: 5, labels: ['vip'], unread_count: 0,
        created_at: 100, last_activity_at: 123, team_id: 3,
        assignee: { id: 2, name: 'Agent' }, contact: { id: 9, name: 'Jane', email: 'jane@example.com' },
        last_message: { id: 44, message_type: 0, created_at: 123, content: 'x'.repeat(279) + '…', attachments_count: 1 },
        custom_attributes: { plan: 'pro' },
      });
    });
  }

  for (const verbose of [undefined, false, 'invalid']) {
    it(`resolves MCP_DEFAULT_VERBOSE with verbose=${String(verbose)} and redacts credentials`, async () => {
      vi.stubEnv('MCP_DEFAULT_VERBOSE', 'true');
      nock(`${baseUrl}/api/v1/accounts/1`).get('/inboxes').reply(200, { payload: [inbox] });
      const { data, text } = await call('list_inboxes', { verbose });
      expect(data.payload[0].working_hours).toEqual(verbose === false ? undefined : inbox.working_hours);
      expect(text).not.toMatch(/CREDENTIAL|provider_config|hmac_token|"secret"/);
      expect(data).not.toHaveProperty('limited');
    });
  }

  for (const limit of ['1', 1]) {
    it(`limits the current page with ${typeof limit} input`, async () => {
      nock(`${baseUrl}/api/v1/accounts/1`).get('/contacts').query(true).reply(200, { meta, payload: [contact, contact] });
      const { data } = await call('list_contacts', { limit });
      expect(data.payload).toHaveLength(1);
      expect(data.limited).toEqual({ returned: 1, of: 2 });
      expect(data.meta).toEqual(meta);
    });
  }

  for (const limit of [undefined, 'invalid', '', ' ', false, null, {}, 'Infinity', 'NaN', '2', 3]) {
    it(`omits the marker without truncation for limit=${JSON.stringify(limit)}`, async () => {
      nock(`${baseUrl}/api/v1/accounts/1`).get('/contacts').query(true).reply(200, { meta, payload: [contact, contact] });
      const { data } = await call('list_contacts', { limit });
      expect(data.payload).toHaveLength(2);
      expect(data).not.toHaveProperty('limited');
      expect(data.meta).toEqual(meta);
    });
  }

  it('list_messages sends before and after with the account override', async () => {
    nock(`${baseUrl}/api/v1/accounts/2`).get('/conversations/1/messages').query({ before: 44, after: 10 }).reply(200, { payload: [] });
    await call('list_messages', { conversation_id: 1, account_id: 2, before: 44, after: 10 });
  });

  it('listMessages remains backwards compatible', async () => {
    nock(`${baseUrl}/api/v1/accounts/1`).get('/conversations/1/messages').reply(200, { payload: [] });
    expect(await client.listMessages(1)).toEqual({ payload: [] });
  });

  it('all targeted tools advertise verbose and limit', () => {
    for (const name of ['list_conversations', 'filter_conversations', 'get_contact_conversations', 'list_company_conversations', 'filter_company_conversations', 'list_contacts', 'search_contacts', 'filter_contacts', 'list_company_contacts', 'search_company_contacts', 'list_inboxes']) {
      const props = tools.find((tool) => tool.name === name)?.inputSchema.properties;
      expect(props?.verbose).toMatchObject({ type: 'boolean' });
      expect(props?.limit).toMatchObject({ type: 'number', minimum: 1, maximum: 100 });
    }
  });

  it('filter schemas document operators and accept custom attribute keys', () => {
    for (const name of ['filter_conversations', 'filter_contacts', 'filter_company_conversations']) {
      const schema = tools.find((tool) => tool.name === name)?.inputSchema.properties?.filters;
      expect(schema).toMatchObject({ items: {
        required: ['attribute_key', 'filter_operator', 'values'],
        properties: {
          attribute_key: { type: 'string' }, values: { type: 'array' },
          filter_operator: { enum: ['equal_to', 'not_equal_to', 'contains', 'does_not_contain', 'is_present', 'is_not_present', 'is_greater_than', 'is_less_than', 'days_before', 'starts_with'] },
          query_operator: { enum: ['AND', 'OR'] },
        },
      } });
      const item = (schema as { items: { properties: { attribute_key: Record<string, unknown> } } }).items;
      expect(item.properties.attribute_key).not.toHaveProperty('enum');
    }
  });
});

describe('defensive pure projections', () => {
  it('preserves unknown shapes and does not mutate input', () => {
    for (const value of [null, undefined, 42, 'unknown', {}, { error: 'unexpected' }]) {
      expect(conversationSummary(value)).toBe(value);
      expect(contactSummary(value)).toBe(value);
      expect(inboxSummary(value)).toBe(value);
      expect(responseView(value, 'conversation')).toBe(value);
    }
    const snapshot = structuredClone(conversation);
    responseView({ data: { meta, payload: [conversation] } }, 'conversation', false, 1);
    expect(conversation).toEqual(snapshot);
  });

  it('supports bare arrays, data arrays, payload envelopes and nested data envelopes', () => {
    const item = { id: 1, name: 'Support', working_hours: ['large'] };
    const summary = { id: 1, name: 'Support' };
    expect(responseView([item, item], 'inbox', false, 1)).toEqual({ payload: [summary], limited: { returned: 1, of: 2 } });
    expect(responseView({ data: [item], meta }, 'inbox')).toEqual({ data: [summary], meta });
    expect(responseView({ payload: [item], meta }, 'inbox')).toEqual({ payload: [summary], meta });
    expect(responseView({ data: { payload: [item], meta } }, 'inbox')).toEqual({ data: { payload: [summary], meta } });
  });

  it('uses the last message fallback, omits empty attributes and keeps zero/false fields', () => {
    expect(conversationSummary({ id: 1, messages: [{ id: 3 }, { id: 4, content: 'hi' }], custom_attributes: {}, unread_count: 0 })).toEqual({ id: 1, unread_count: 0, last_message: { id: 4, content: 'hi' } });
    expect(contactSummary({ id: 1, custom_attributes: {}, email: null })).toEqual({ id: 1 });
    expect(conversationSummary({ id: 1, messages: 'unexpected', last_non_activity_message: [] })).toEqual({ id: 1 });
  });

  it('keeps channel identifiers and contact context without extra attributes', () => {
    expect(inboxSummary({ id: 1, inbox_identifier: 'public-id', provider: 'whatsapp', medium: 'sms', provider_config: credentials })).toEqual({
      id: 1, inbox_identifier: 'public-id', provider: 'whatsapp', medium: 'sms',
    });
    expect(contactSummary({ id: 2, blocked: false, additional_attributes: {
      company_name: 'Convo', city: 'Mexico City', country: 'Mexico', biography: 'large', secret: 'CREDENTIAL',
    } })).toEqual({ id: 2, blocked: false, additional_attributes: { company_name: 'Convo', city: 'Mexico City', country: 'Mexico' } });
    expect(contactSummary({ id: 2, blocked: true, additional_attributes: { biography: 'large', city: null } })).toEqual({ id: 2, blocked: true });
  });

  it('keeps reply context, subject, internal notes and attachment-only messages', () => {
    expect(conversationSummary({ id: 1, can_reply: false, contact_last_seen_at: 0, agent_last_seen_at: 123,
      meta: { channel: 'Channel::Email' }, additional_attributes: { mail_subject: 'Help', other: 'large' },
      messages: [{ id: 4, private: true, attachments: [{}, {}] }],
    })).toEqual({ id: 1, can_reply: false, contact_last_seen_at: 0, agent_last_seen_at: 123,
      channel: 'Channel::Email', mail_subject: 'Help', last_message: { id: 4, private: true, attachments_count: 2 },
    });
    expect(conversationSummary({ id: 1, messages: [{ private: false, attachments: [] }] })).toEqual({ id: 1, last_message: { private: false } });
    expect(conversationSummary({ id: 1, meta: null, additional_attributes: [], messages: [{ private: 'invalid', attachments: {} }] })).toEqual({ id: 1, last_message: {} });
  });

  it('marks truncated data arrays next to data without altering metadata', () => {
    expect(responseView({ data: [{ id: 1 }, { id: 2 }], meta }, 'contact', true, 1)).toEqual({
      data: [{ id: 1 }], meta, limited: { returned: 1, of: 2 },
    });
  });

  it('truncates Unicode without splitting code points and only adds ellipsis when needed', () => {
    expect(conversationSummary({ id: 1, messages: [{ content: '😀'.repeat(281) }] })).toEqual({ id: 1, last_message: { content: '😀'.repeat(279) + '…' } });
    expect(conversationSummary({ id: 1, messages: [{ content: 'x'.repeat(280) }] })).toEqual({ id: 1, last_message: { content: 'x'.repeat(280) } });
  });
});
