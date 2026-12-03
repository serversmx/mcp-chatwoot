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
      'group_by=status: open/pending/snoozed/resolved totals. ' +
      'group_by=inbox: count per inbox for the given status (default open). ' +
      'group_by=age: buckets by last_activity_at for the given status (default open): <1d, 1-3d, 3-7d, >7d. ' +
      'Bucket math: total minus "inactive more than N days" (filter days_before N) gives the newer side; e.g. 1-3d = older_than_1d - older_than_3d. ' +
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

/** Reads all_count from `{meta}` or `{data:{meta}}`; returns 0 when absent. */
function allCount(res: unknown): number {
  const r = asRecord(res);
  const meta = asRecord(r?.meta) ?? asRecord(asRecord(r?.data)?.meta);
  const n = meta?.all_count;
  return typeof n === 'number' ? n : 0;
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
      const counts: Bucket[] = [];
      for (const s of STATUSES) {
        counts.push({ key: s, count: allCount(await client.getConversationCounts(s, accountId)) });
      }
      const total = counts.reduce((a, b) => a + b.count, 0);
      return compact({ group_by: 'status', counts, total });
    }

    if (groupBy === 'inbox') {
      const res = asRecord(await client.listInboxes(accountId));
      const list = Array.isArray(res?.payload) ? (res?.payload as unknown[]) : [];
      const inboxes = list
        .map((i) => asRecord(i))
        .filter((i): i is Record<string, unknown> => i !== undefined && typeof i.id === 'number')
        .filter((i) => inboxId === undefined || i.id === inboxId);
      const counts: Bucket[] = [];
      for (const inbox of inboxes) {
        const r = await client.listConversations(
          { status, inbox_id: inbox.id as number, page: 1 },
          accountId,
        );
        counts.push({
          key: String(inbox.id),
          label: typeof inbox.name === 'string' ? inbox.name : undefined,
          count: allCount(r),
        });
      }
      const total = counts.reduce((a, b) => a + b.count, 0);
      return compact({ group_by: 'inbox', status, counts, total });
    }

    if (groupBy === 'age') {
      const total = allCount(await client.filterConversations(filtersFor(status, inboxId), 1, accountId));
      const older: number[] = [];
      for (const d of AGE_EDGES) {
        const f = filtersFor(status, inboxId, [
          { attribute_key: 'last_activity_at', filter_operator: 'days_before', values: [d * DAY] },
        ]);
        older.push(allCount(await client.filterConversations(f, 1, accountId)));
      }
      const [o1, o3, o7] = older;
      const counts: Bucket[] = [
        { key: '<1d', count: Math.max(total - o1, 0) },
        { key: '1-3d', count: Math.max(o1 - o3, 0) },
        { key: '3-7d', count: Math.max(o3 - o7, 0) },
        { key: '>7d', count: o7 },
      ];
      return compact({ group_by: 'age', status, counts, total });
    }

    return textResult('group_by must be one of: status, inbox, age.', true);
  } catch (error) {
    if (error instanceof ChatwootApiError) {
      return textResult(`Chatwoot API Error (${error.statusCode}): ${error.message}`, true);
    }
    return textResult(`Error: ${error instanceof Error ? error.message : String(error)}`, true);
  }
}
