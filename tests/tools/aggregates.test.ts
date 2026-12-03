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

  it('group_by status passes inbox_id as a query param', async () => {
    for (const s of ['open', 'pending', 'snoozed', 'resolved']) {
      nock(BASE).get('/api/v1/accounts/1/conversations/meta').query({ status: s, inbox_id: 3 })
        .reply(200, { meta: { all_count: 1 } });
    }
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'status', inbox_id: 3 }));
    expect(out.total).toBe(4);
    expect(out.inbox_id).toBe(3);
  });

  it('missing meta.all_count is an error, not 0', async () => {
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query(true).times(4).reply(200, {});
    const r = await handleAggregateTool(client, 'count_conversations', { group_by: 'status' });
    expect(r?.isError).toBe(true);
    expect((r?.content[0] as { text: string }).text).toContain('unexpected response shape');
  });

  it('group_by inbox uses the meta endpoint per inbox', async () => {
    nock(BASE).get('/api/v1/accounts/1/inboxes').reply(200, { payload: [{ id: 3, name: 'Web' }, { id: 4, name: 'WA' }] });
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query({ status: 'open', inbox_id: 3 })
      .reply(200, { meta: { all_count: 7 } });
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query({ status: 'open', inbox_id: 4 })
      .reply(200, { meta: { all_count: 2 } });
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'inbox' }));
    expect(out.counts).toEqual([{ key: '3', label: 'Web', count: 7 }, { key: '4', label: 'WA', count: 2 }]);
    expect(out.total).toBe(9);
  });

  it('group_by inbox errors when meta is missing', async () => {
    nock(BASE).get('/api/v1/accounts/1/inboxes').reply(200, { payload: [{ id: 3, name: 'Web' }] });
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query(true).reply(200, {});
    const r = await handleAggregateTool(client, 'count_conversations', { group_by: 'inbox' });
    expect(r?.isError).toBe(true);
  });

  async function runAge(replyByDays: Record<string, number>) {
    nock(BASE).post('/api/v1/accounts/1/conversations/filter').times(4).reply(200, (_u, body) => {
      const str = JSON.stringify(body);
      const m = str.match(/"days_before","values":\[(\d+)\]/);
      return { meta: { all_count: replyByDays[m ? m[1] : 'total'] }, payload: [] };
    });
    return parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'age', inbox_id: 3 }));
  }

  it('group_by age computes calendar-day buckets and a note', async () => {
    const out = await runAge({ total: 20, '1': 12, '3': 6, '7': 2 });
    expect(out.counts.map((c: { count: number }) => c.count)).toEqual([8, 6, 4, 2]);
    expect(out.counts.map((c: { key: string }) => c.key)).toEqual(['<1d', '1-3d', '3-7d', '>7d']);
    expect(out.total).toBe(20);
    expect(out.consistent).toBeUndefined();
    expect(out.note).toContain('calendar');
  });

  it('flags inconsistent age buckets instead of masking negatives', async () => {
    const out = await runAge({ total: 10, '1': 12, '3': 6, '7': 2 });
    expect(out.counts[0].count).toBe(-2);
    expect(out.consistent).toBe(false);
    expect(out.inconsistency_note).toBeTruthy();
  });

  it('group_by inbox with status=all passes status=all to the meta endpoint', async () => {
    nock(BASE).get('/api/v1/accounts/1/inboxes').reply(200, { payload: [{ id: 3, name: 'Web' }] });
    nock(BASE).get('/api/v1/accounts/1/conversations/meta').query({ status: 'all', inbox_id: 3 })
      .reply(200, { meta: { all_count: 4 } });
    const out = parse(await handleAggregateTool(client, 'count_conversations', { group_by: 'inbox', status: 'all' }));
    expect(out.total).toBe(4);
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
