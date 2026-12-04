import { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';

const GUIDES: Record<string, string> = {
  'multi-account': `Every tool accepts an optional account_id (number).
- If CHATWOOT_ACCOUNT_ID is set on the server, it is the default when account_id is omitted.
- If it is NOT set (multi-account mode), account_id is required on every call; omitting it returns an error.
- Call get_profile first to list the accounts the token can access (id and name), then pass account_id explicitly.
- Never guess an account_id; IDs differ between accounts and so do inboxes, labels, teams and agents.
- When working across accounts, repeat the same call with each account_id instead of assuming shared data.`,

  filters: `filter_conversations and filter_contacts take "filters": an array of objects.
Each item: { attribute_key, filter_operator, values: [...], query_operator }.
- query_operator is "AND" or "OR" and joins the item to the NEXT one. Omit it on the LAST item.
- values is always an array, even for one value.
- Conversation keys: status, assignee_id, inbox_id, team_id, priority, labels, created_at, last_activity_at, browser_language, country_code, referer, display_id, campaign_id, plus custom attributes.
- Contact keys: name, email, phone_number, identifier, city, country_code, created_at, last_activity_at, labels, blocked, plus custom attributes.
- Operators: equal_to, not_equal_to, contains, does_not_contain, is_present, is_not_present, is_greater_than, is_less_than, days_before (date keys: older than N days).
Examples:
[{"attribute_key":"status","filter_operator":"equal_to","values":["open"],"query_operator":"AND"},{"attribute_key":"inbox_id","filter_operator":"equal_to","values":[3]}]
[{"attribute_key":"last_activity_at","filter_operator":"days_before","values":[7]}]
[{"attribute_key":"email","filter_operator":"contains","values":["@acme.com"]}]
list_conversations and filter_conversations accept sort_by (default last_activity_at_desc).`,

  pagination: `List and filter tools return one page per call; use page (1-based).
- Page sizes are fixed by Chatwoot and cannot be changed: 25 conversations per page, 15 contacts per page (other lists differ).
- Responses include meta counts (e.g. all_count) so you can know the total without paging. To only count, read meta and stop; for per-status or per-inbox totals use get_conversation_counts or count_conversations.
- The end is reached when a page has fewer items than the fixed page size, or when meta counts say so.
- limit only cuts the items returned from one page (a truncated page has a "limited" field); meta counts stay full totals. Do NOT use limit when paging through everything.
- Lists return a compact summary by default; verbose: true returns full objects (MCP_DEFAULT_VERBOSE=true makes verbose the default). Use verbose only when needed.
- get_conversation_transcript internally pages backward, returns the latest bounded messages (max 1000, time-budgeted) chronologically with delivery status and external_error, approximately masks PII by default and reports truncated/oldest_message_id.
- list_messages pages backwards: pass before=<message_id> to get older messages (after=<message_id> for newer ones) instead of re-reading the entire thread.
- Narrow with filters (status, inbox, labels) before paging through everything.`,

  reports: `CSAT: list_csat_responses and get_csat_metrics accept since/until, inbox_id and user_ids. The upstream sent-survey total only honors dates; do not infer an inbox/agent response rate from it.
Two report tools use the Chatwoot v2 reports API.
- get_report_summary: aggregated metrics for a period (conversations_count, incoming/outgoing messages, avg first response and resolution time, resolutions_count). Params: since, until, type, id, group_by (day | week | month | year), business_hours.
- get_account_report: ONE metric time series. Params: metric (conversations_count, incoming_messages_count, outgoing_messages_count, avg_first_response_time, avg_resolution_time, resolutions_count), type, id, since, until.
- since and until are Unix timestamps in seconds, passed as strings (e.g. "1764547200"). ISO 8601 is also accepted by the schema but Unix is safest.
- type is the scope: account | agent | inbox | label | team. For anything except account, pass id (the agent, inbox, label or team ID, as a string).
- Always send both since and until, and keep the range reasonable (e.g. 30 days); use group_by day or week for trends.
- Times are in seconds.`,

  'safe-mode': `MCP_READ_ONLY=true hides and blocks every write tool across buckets. Two additional safe-mode flags guard destructive operations.
- MCP_SAFE_MODE=true blocks destructive tools: every delete_* tool (contact, message, team, label, webhook, company, automation rule, ...), merge_contacts, remove_* membership tools, create/update webhook, set_inbox_agent_bot, create/update/delete_dashboard_app, and update_agent_bot / enterprise_update_agent_bot when they set a non-empty outgoing_url. Editing a bot's name/description, clearing its outgoing_url and remove_inbox_agent_bot stay available. Blocked calls return a "blocked by safe mode" error; do not retry them.
- MCP_PLATFORM_SAFE_MODE (default ON, disable with "false") blocks platform write/delete tools (create/update/delete accounts, users, agent bots, account users).
- Enterprise and Help Center buckets have their own safe-mode checks under MCP_SAFE_MODE.
- Read-only tools (list_*, get_*, filter_*, count_*) always work.
- Credential fields (access_token, pubsub_token, secret, api_key, provider_config, channel passwords and similar) are ALWAYS stripped from every response, in any mode.
- If an action is blocked, tell the user instead of looking for a workaround.`,

  workflows: `Start with the compact summary; use verbose: true (or MCP_DEFAULT_VERBOSE=true) only when you need the full object.
1. Triage open conversations: count_conversations (group_by status) -> filter_conversations (status open, sort_by waiting_since_asc) -> get_conversation for the ones that matter.
2. Read then reply: get_conversation -> list_messages (before=<id> for older) -> send_message (private notes: private true) -> update_conversation_status or assign_conversation if needed.
3. Find a contact and its history: search_contacts (query) or filter_contacts -> get_contact -> get_contact_conversations -> list_messages.
4. Daily report: get_report_summary (since = start of day, until = now, type account) -> count_conversations (group_by age) for the backlog -> filter_conversations with days_before to list stale ones.
5. Inbox health: count_conversations (group_by inbox, status open) -> filter_conversations for the busiest inbox.
6. Multi-account sweep: get_profile -> repeat the flow per account_id.
Avoid paging through everything; read meta counts first.`,
};

const INDEX = `Available guides (call get_guide with topic):
- multi-account: account_id, CHATWOOT_ACCOUNT_ID default, get_profile
- filters: filter payload shape, keys, operators, examples
- pagination: page, fixed page sizes, meta counts, limit, before
- reports: get_report_summary / get_account_report parameters
- safe-mode: what MCP_SAFE_MODE and MCP_PLATFORM_SAFE_MODE block
- workflows: typical tool sequences for common jobs`;

export const guideTools: Tool[] = [
  {
    name: 'get_guide',
    description:
      'Short usage guide for this MCP server (no API call, read-only). Without topic, returns an index. Topics: multi-account, filters, pagination, reports, safe-mode, workflows. Read the relevant guide before building filters or reports to avoid mistakes.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        topic: {
          type: 'string',
          description: 'Guide topic. Omit to get the index of topics.',
          enum: Object.keys(GUIDES),
        },
      },
    },
  },
];

function text(content: string, isError = false): CallToolResult {
  return { content: [{ type: 'text', text: content }], isError };
}

export function handleGuideTool(
  toolName: string,
  args: Record<string, unknown>,
): CallToolResult | null {
  if (toolName !== 'get_guide') return null;
  const topic = args.topic;
  if (topic === undefined || topic === null || topic === '') return text(INDEX);
  if (typeof topic === 'string' && Object.hasOwn(GUIDES, topic)) return text(GUIDES[topic]);
  return text(`Unknown topic "${String(topic)}". Valid topics: ${Object.keys(GUIDES).join(', ')}.`, true);
}
