import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import { ChatwootClient } from '../../src/api/client.js';
import { aggregateTools, handleAggregateTool } from '../../src/tools/aggregates.js';

const BASE = 'https://chatwoot.example.com';
let client: ChatwootClient;

const parse = (r: Awaited<ReturnType<typeof handleAggregateTool>>) =>
  JSON.parse((r?.content[0] as { text: string }).text);

beforeEach(() => {
  client = new ChatwootClient({ baseUrl: BASE, accountId: 1, apiToken: 't' });
});
afterEach(() => nock.cleanAll());

describe('count_conversations', () => {
  it('is a read-only tool requiring group_by', () => {
    expect(aggregateTools[0].name).toBe('count_conversations');
    expect(aggregateTools[0].inputSchema.required).toEqual(['group_by']);
  });

  it('returns null for other tools', async () => {
    expect(await handleAggregateTool(client, 'list_inboxes', {})).toBeNull();
  });

  it('group_by status uses /conversations/meta per status and account_id', async () => {
    const n: Record<string, number> = { open: 5, pending: 2, snoozed: 1, resolved: 10 };
    for (const [s, c] of Object.entries(n)) {
      nock(BASE).get('/api/v1/accounts/9/conversations/meta').query({ status: s })
        .reply(200, { meta: { all_count: c } });
    }
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'status', account_id: 9 }));
    expect(out.total).toBe(18);
    expect(out.counts).toEqual([
      { key: 'open', count: 5 }, { key: 'pending', count: 2 },
      { key: 'snoozed', count: 1 }, { key: 'resolved', count: 10 },
    ]);
  });

  it('group_by status treats missing meta as 0', async () => {
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query(true).times(4).reply(200, {});
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'status' }));
    expect(out.total).toBe(0);
  });

  it('group_by inbox lists inboxes then counts per inbox', async () => {
    nock(BASE).get('/api/v1/accounts/1/inboxes').reply(200, { payload: [{ id: 3, name: 'Web' }, { id: 4, name: 'WA' }] });
    nock(BASE).get('/api/v1/accounts/1/conversations').query({ status: 'open', inbox_id: 3, page: 1 })
      .reply(200, { data: { meta: { all_count: 7 }, payload: [] } });
    nock(BASE).get('/api/v1/accounts/1/conversations').query({ status: 'open', inbox_id: 4, page: 1 })
      .reply(200, { data: { payload: [] } });
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'inbox' }));
    expect(out.counts).toEqual([{ key: '3', label: 'Web', count: 7 }, { key: '4', label: 'WA', count: 0 }]);
    expect(out.total).toBe(7);
  });

  it('group_by age computes buckets from days_before filters', async () => {
    const replies = [20, 12, 6, 2]; // total, older1, older3, older7
    const bodies: unknown[] = [];
    nock(BASE).post('/api/v1/accounts/1/conversations/filter', (b) => { bodies.push(b); return true; })
      .times(4).reply(200, () => ({ meta: { all_count: replies[bodies.length - 1] }, payload: [] }));
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'age', inbox_id: 3 }));
    expect(out.counts).toEqual([
      { key: '<1d', count: 8 }, { key: '1-3d', count: 6 }, { key: '3-7d', count: 4 }, { key: '>7d', count: 2 },
    ]);
    expect(out.total).toBe(20);
    expect(JSON.stringify(bodies[3])).toContain('"days_before"');
    expect(JSON.stringify(bodies[3])).toContain('[7]');
  });

  it('group_by age with status=all filters on the four real statuses', async () => {
    const bodies: unknown[] = [];
    nock(BASE).post('/api/v1/accounts/1/conversations/filter', (b) => { bodies.push(b); return true; })
      .times(4).reply(200, { meta: { all_count: 0 }, payload: [] });
    await handleAggregateTool(client, 'count_conversations', { group_by: 'age', status: 'all' });
    expect(JSON.stringify(bodies[0])).toContain('["open","pending","snoozed","resolved"]');
    expect(JSON.stringify(bodies[0])).not.toContain('"all"');
  });

  it('returns an error result for an invalid group_by', async () => {
    const r = await handleAggregateTool(client, 'count_conversations', { group_by: 'x' });
    expect(r?.isError).toBe(true);
  });

  it('returns an error result on API failure', async () => {
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query(true).reply(500, { error: 'boom' });
    const r = await handleAggregateTool(client, 'count_conversations', { group_by: 'status' });
    expect(r?.isError).toBe(true);
  });
});
