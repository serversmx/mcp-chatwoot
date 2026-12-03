import { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { ChatwootClient, ChatwootApiError } from '../api/client.js';
import { sanitizeResponse } from '../utils/sanitize.js';

// Identical to accountIdProperty in definitions.ts (not exported there).
const accountIdProperty = {
  account_id: {
    type: 'number',
    description:
      'Chatwoot account ID. If omitted, uses CHATWOOT_ACCOUNT_ID; required when that env var is not set (multi-account mode). Call get_profile to list the accounts this token can access.',
  },
};

const STATUSES = ['open', 'pending', 'snoozed', 'resolved'] as const;
const DAY = 1;
/** Age bucket boundaries in days (older than N days via the days_before operator). */
const AGE_EDGES = [1, 3, 7] as const;

export const aggregateTools: Tool[] = [
  {
    name: 'count_conversations',
    description:
      'Count conversations grouped by status, inbox or age, reading only response meta counts (never pages through conversations). ' +
      'group_by=status: open/pending/snoozed/resolved totals (optionally limited to inbox_id). ' +
      'group_by=inbox: count per inbox for the given status (default open), via the meta endpoint. ' +
      'group_by=age: buckets by last_activity_at for the given status (default open): <1d, 1-3d, 3-7d, >7d. ' +
      'Bucket math: counts come from filter days_before N (N calendar days, compared by DATE in the Chatwoot server timezone, not rolling 24h windows); e.g. 1-3d = older_than_1d - older_than_3d. If buckets are negative or do not sum to total (separate queries), the output has consistent:false. ' +
      'Read-only.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        group_by: {
          type: 'string',
          description: 'How to group the counts',
          enum: ['status', 'inbox', 'age'],
        },
        status: {
          type: 'string',
          description: 'Status for inbox/age grouping (default: open). Ignored for group_by=status.',
          enum: ['open', 'pending', 'snoozed', 'resolved', 'all'],
        },
        inbox_id: {
          type: 'number',
          description: 'Optional: restrict to one inbox (group_by=inbox returns only that inbox; group_by=age filters by it).',
        },
        ...accountIdProperty,
      },
      required: ['group_by'],
    },
  },
];

interface Bucket {
  key: string;
  label?: string;
  count: number;
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : undefined;
}

class ShapeError extends Error {}

/** Reads all_count from `{meta}` or `{data:{meta}}`; throws when absent. */
function allCount(res: unknown): number {
  const r = asRecord(res);
  const meta = asRecord(r?.meta) ?? asRecord(asRecord(r?.data)?.meta);
  const n = meta?.all_count;
  if (typeof n !== 'number') {
    throw new ShapeError('unexpected response shape from Chatwoot: meta.all_count is missing');
  }
  return n;
}

function textResult(content: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: content }], isError };
}

function compact(data: unknown): CallToolResult {
  return textResult(JSON.stringify(sanitizeResponse(data)));
}

function filtersFor(status: string, inboxId: number | undefined, extra: Record<string, unknown>[] = []) {
  const items: Record<string, unknown>[] = [
    // Chatwoot filters have no "all" status; equal_to with several values becomes an IN query.
    {
      attribute_key: 'status',
      filter_operator: 'equal_to',
      values: status === 'all' ? [...STATUSES] : [status],
    },
    ...(inboxId !== undefined
      ? [{ attribute_key: 'inbox_id', filter_operator: 'equal_to', values: [inboxId] }]
      : []),
    ...extra,
  ];
  return items.map((f, i) => (i < items.length - 1 ? { ...f, query_operator: 'AND' } : f));
}

export async function handleAggregateTool(
  client: ChatwootClient,
  toolName: string,
  args: Record<string, unknown>,
): Promise<CallToolResult | null> {
  if (toolName !== 'count_conversations') return null;
  try {
    const groupBy = args.group_by;
    const accountId = args.account_id as number | undefined;
    const status = typeof args.status === 'string' && args.status ? args.status : 'open';
    const inboxId = args.inbox_id as number | undefined;

    if (groupBy === 'status') {
      const opts = inboxId !== undefined ? { inbox_id: inboxId } : {};
      const results = await Promise.all(
        STATUSES.map((s) => client.getConversationCounts(s, accountId, opts)),
      );
      const counts: Bucket[] = STATUSES.map((s, i) => ({ key: s, count: allCount(results[i]) }));
      const total = counts.reduce((a, b) => a + b.count, 0);
      return compact({ group_by: 'status', ...(inboxId !== undefined ? { inbox_id: inboxId } : {}), counts, total });
    }

    if (groupBy === 'inbox') {
      const res = asRecord(await client.listInboxes(accountId));
      const list = Array.isArray(res?.payload) ? (res?.payload as unknown[]) : [];
      const inboxes = list
        .map((i) => asRecord(i))
        .filter((i): i is Record<string, unknown> => i !== undefined && typeof i.id === 'number')
        .filter((i) => inboxId === undefined || i.id === inboxId);
      // ConversationFinder accepts status=all; omitting status would default to open.
      const metaStatus = status;
      const results = await Promise.all(
        inboxes.map((i) =>
          client.getConversationCounts(metaStatus, accountId, { inbox_id: i.id as number }),
        ),
      );
      const counts: Bucket[] = inboxes.map((inbox, i) => ({
        key: String(inbox.id),
        label: typeof inbox.name === 'string' ? inbox.name : undefined,
        count: allCount(results[i]),
      }));
      const total = counts.reduce((a, b) => a + b.count, 0);
      return compact({ group_by: 'inbox', status, counts, total });
    }

    if (groupBy === 'age') {
      const queries = [
        filtersFor(status, inboxId),
        ...AGE_EDGES.map((d) =>
          filtersFor(status, inboxId, [
            { attribute_key: 'last_activity_at', filter_operator: 'days_before', values: [d * DAY] },
          ]),
        ),
      ];
      const results = await Promise.all(queries.map((f) => client.filterConversations(f, 1, accountId)));
      const [total, o1, o3, o7] = results.map(allCount);
      const counts: Bucket[] = [
        { key: '<1d', label: 'active today/yesterday (0-1 calendar days)', count: total - o1 },
        { key: '1-3d', label: 'last active 1-3 calendar days ago', count: o1 - o3 },
        { key: '3-7d', label: 'last active 3-7 calendar days ago', count: o3 - o7 },
        { key: '>7d', label: 'last active more than 7 calendar days ago', count: o7 },
      ];
      const sum = counts.reduce((a, b) => a + b.count, 0);
      const consistent = counts.every((c) => c.count >= 0) && sum === total;
      return compact({
        group_by: 'age',
        status,
        counts,
        total,
        ...(consistent
          ? {}
          : {
              consistent: false,
              inconsistency_note:
                'Buckets are negative or do not sum to total: counts come from separate queries run at slightly different moments. Retry or treat as approximate.',
            }),
        note: 'Buckets use calendar dates in the Chatwoot server timezone (days_before), not rolling 24h windows.',
      });
    }

    return textResult('group_by must be one of: status, inbox, age.', true);
  } catch (error) {
    if (error instanceof ShapeError) return textResult(`Error: ${error.message}`, true);
    if (error instanceof ChatwootApiError) {
      return textResult(`Chatwoot API Error (${error.statusCode}): ${error.message}`, true);
    }
    return textResult(`Error: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}
