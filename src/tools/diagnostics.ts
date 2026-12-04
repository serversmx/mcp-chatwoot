import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import type { ChatwootClient } from '../api/client.js';
import { readAttachment, saveAttachment, attachmentPath, attachmentLimit } from '../utils/attachments.js';
import { validateToolArgs } from './input-guard.js';

type Args = Record<string, unknown>;
type Obj = Record<string, unknown>;
const id = (description: string) => ({ type: 'number', description });
const str = (description: string) => ({ type: 'string', description });
const account = { account_id: id('Account ID; defaults to CHATWOOT_ACCOUNT_ID. Use get_profile to discover accounts.') };
const verbose = { verbose: { type: 'boolean', description: 'Full response instead of compact fields; credentials are always removed.' } };
function tool(name: string, description: string, properties: Obj = {}, required: string[] = []): Tool {
  return { name, description, inputSchema: { type: 'object', properties: { ...properties, ...account }, required, additionalProperties: false } };
}
const csatFilters = { since: str('Start Unix timestamp in seconds'), until: str('End Unix timestamp in seconds'), inbox_id: id('Inbox filter'), user_ids: { type: 'array', items: { type: 'number' }, description: 'Assigned agent IDs (API user_ids[])' } };
export const diagnosticTools: Tool[] = [
  tool('list_agent_bots', 'List account-accessible agent bots (Application API, verified 4.20.3; admin permission). Legacy enterprise_* aliases remain available.', verbose),
  tool('get_agent_bot', 'Get an account-accessible bot, including outgoing_url presence. Tokens are never returned. Verified Chatwoot 4.20.3.', { bot_id: id('Bot ID') }, ['bot_id']),
  tool('update_agent_bot', 'Edit an account-owned bot name, description or outgoing_url (empty string clears URL). Changes delivery configuration. In MCP_SAFE_MODE only name/description edits and clearing outgoing_url are allowed (setting a URL is blocked). Verified Chatwoot 4.20.3; global bots require Platform API.', { bot_id: id('Bot ID'), name: str('Name'), description: str('Description'), outgoing_url: str('Public HTTP(S) outgoing webhook URL, or empty string to disable. Loopback, link-local, private and internal hosts are rejected unless MCP_ALLOW_PRIVATE_URLS=true') }, ['bot_id']),
  tool('set_inbox_agent_bot', 'Assign a bot to an inbox via POST set_agent_bot. Changes delivery configuration; blocked by MCP_SAFE_MODE; verified Chatwoot 4.20.3.', { inbox_id: id('Inbox ID'), bot_id: id('Bot ID') }, ['inbox_id', 'bot_id']),
  tool('remove_inbox_agent_bot', 'Remove the bot from an inbox via POST set_agent_bot with agent_bot:null (allowed in MCP_SAFE_MODE: reversible, stops a bot that answers twice). Verified Chatwoot 4.20.3.', { inbox_id: id('Inbox ID') }, ['inbox_id']),
  tool('get_conversation_transcript', 'Read messages with internal backward pagination, chronologically. Returns latest max_messages (max 1000) within a total time budget, truncated (with truncated_reason) and oldest message cursor; not the email transcript endpoint. Each message includes status and content_attributes.external_error (delivery failures). Attachments are metadata only. mask_pii defaults true; the masking is approximate (regex heuristics, not anonymization): it can miss PII and can mask harmless numbers.', { conversation_id: id('Conversation display ID'), max_messages: { type: 'integer', minimum: 1, maximum: 1000, default: 200, description: 'Maximum latest messages returned (1-1000). A total time budget also applies; if it runs out the messages gathered so far are returned with truncated=true.' }, mask_pii: { type: 'boolean', default: true, description: 'Approximately mask emails, phone numbers and long digit sequences (cards/CLABE) in all returned text fields; dates, IP addresses and amounts are kept' } }, ['conversation_id']),
  tool('search_messages', 'Search message text across account conversations using GET search/messages (4.20.3). Optional inbox_id/since/until require advanced_search (verified 4.17.0 source); upstream may ignore them without that feature. Search is restricted by permissions and upstream lookback window (4.17: about 3 months). One page, not exhaustive.', { inbox_id: id('Inbox filter; requires advanced_search'), since: str('Start Unix seconds; requires advanced_search'), until: str('End Unix seconds; requires advanced_search'), q: str('Nonempty search text'), page: { type: 'integer', minimum: 1, maximum: 100000, description: 'Page number' }, ...verbose }, ['q']),
  tool('list_dashboard_apps', 'List dashboard apps (Application API 4.20.3, admin).', verbose),
  tool('create_dashboard_app', 'Create dashboard app (Application API 4.20.3). Changes account configuration; blocked by MCP_SAFE_MODE.', { title: str('App title'), url: str('Public HTTP(S) iframe URL (private/loopback/link-local hosts rejected unless MCP_ALLOW_PRIVATE_URLS=true)') }, ['title', 'url']),
  tool('update_dashboard_app', 'Update dashboard app (Application API 4.20.3). Changes account configuration; blocked by MCP_SAFE_MODE.', { dashboard_app_id: id('App ID'), title: str('App title'), url: str('Public HTTP(S) iframe URL (private/loopback/link-local hosts rejected unless MCP_ALLOW_PRIVATE_URLS=true)') }, ['dashboard_app_id']),
  tool('delete_dashboard_app', 'Delete dashboard app (Application API 4.20.3). Destructive; blocked by MCP_SAFE_MODE.', { dashboard_app_id: id('App ID') }, ['dashboard_app_id']),
  tool('download_message_attachment', 'Download an attachment identified by conversation/message/attachment ID to MCP_ATTACHMENTS_DIR. Disabled without that env var. Files live in a per-account subdirectory (MCP_ATTACHMENTS_DIR/<account_id>/) so they cannot cross accounts; only direct-child filenames, no traversal, hidden files, symlinks or overwrite. Follows at most 3 redirects (ActiveStorage), each only to the Chatwoot base origin, MCP_ATTACHMENT_PUBLIC_ORIGIN or a host in MCP_ATTACHMENT_STORAGE_HOSTS; no credentials are sent. Writes a local file; not read-only.', { conversation_id: id('Conversation ID'), message_id: id('Message ID'), attachment_id: id('Attachment ID'), path: str('Destination filename (or absolute direct child of the account directory MCP_ATTACHMENTS_DIR/<account_id>/)') }, ['conversation_id', 'message_id', 'attachment_id', 'path']),
  tool('send_message_attachment', 'Send a local attachment as outgoing reply or private note. Only direct-child regular files inside the per-account subdirectory MCP_ATTACHMENTS_DIR/<account_id>/ (a file downloaded for another account cannot be sent); disabled without that env var. Private internal note by default (private=true); the caller must pass private=false explicitly to send the file to the customer.', { conversation_id: id('Conversation ID'), path: str('Source filename (or absolute direct child of the account directory MCP_ATTACHMENTS_DIR/<account_id>/)'), content: str('Optional message text'), private: { type: 'boolean', default: true, description: 'Default true: internal note. Pass false to send the file to the customer.' } }, ['conversation_id', 'path']),
  tool('list_csat_responses', 'List CSAT responses (Application API 4.20.3; admin). Filters since/until, inbox and assigned agents; 25 per page. Compact by default.', { ...csatFilters, page: { type: 'integer', minimum: 1, maximum: 100000, description: 'Page number' }, ...verbose }),
  tool('get_csat_metrics', 'CSAT metrics (Application API 4.20.3; admin). Response metrics honor inbox/agents/dates; upstream total_sent_messages_count is filtered ONLY by dates, so do not infer a filtered response rate.', csatFilters),
];

export function object(value: unknown): Obj {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
}
export function pick(value: unknown, keys: string[]): Obj {
  const obj = object(value);
  return Object.fromEntries(keys.filter(key => obj[key] !== undefined).map(key => [key, obj[key]]));
}
/** Derive secret presence before the shared credential sanitizer removes the value. */
export function webhookPresence(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(webhookPresence);
  if (!data || typeof data !== 'object') return data;
  const item = object(data);
  if ('id' in item) return { ...item, has_secret: typeof item.has_secret === 'boolean' ? item.has_secret : 'secret' in item ? typeof item.secret === 'string' && item.secret.length > 0 : null };
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, webhookPresence(v)]));
}

/** Preserve envelopes and pagination metadata while applying a compact item view. */
export function compact(data: unknown, args: Args, keys: string[]): unknown {
  if (args.verbose === true || (args.verbose === undefined && process.env.MCP_DEFAULT_VERBOSE === 'true')) return data;
  if (Array.isArray(data)) return data.map(item => pick(item, keys));
  const out = { ...object(data) };
  for (const [key, value] of Object.entries(out)) {
    if (Array.isArray(value)) out[key] = value.map(item => pick(item, keys));
    else if (value && typeof value === 'object' && key !== 'meta') out[key] = compact(value, args, keys);
  }
  return out;
}
/**
 * Approximate PII masking (regex heuristics, not anonymization): emails and phone-like or long digit
 * sequences. Dates, IPv4 addresses and amounts are kept. Separators are spaces/tabs only, so numbers
 * on different lines are never joined.
 */
const EMAIL = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const NUMBERISH = new RegExp([
  String.raw`(?<![\w.,])(?:\d{4}-\d{2}-\d{2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{4})(?!\w)`, // dates
  String.raw`(?<![\w.])\d{1,3}(?:\.\d{1,3}){3}(?![\w.])`, // IPv4
  String.raw`[$€£¥][ \t]?\d[\d.,]*`, // currency-prefixed amount
  String.raw`(?<![\w.,])\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?(?!\w|[.,]\d)`, // thousands-grouped amount
  String.raw`(?<![\w.,])\d+[.,]\d{2}(?![\w.,])`, // decimal amount
  String.raw`(?<![\w.,])\+?\(?\d[\d \t().-]{4,}\d(?!\w)`, // phone / long number candidate
].map(part => `(${part})`).join('|'), 'g');
function maskNumbers(text: string): string {
  return text.replace(NUMBERISH, (match, date, ip, currency, grouped, decimal, number) => {
    if (!number) return match;
    const digits = match.replace(/\D/g, '');
    const separated = /[ \t().+-]/.test(match);
    return digits.length >= (separated ? 7 : 10) ? '[NUMBER]' : match;
  });
}
export function maskPii(value: unknown): unknown {
  if (typeof value === 'string') return maskNumbers(value.replace(EMAIL, '[EMAIL]'));
  if (Array.isArray(value)) return value.map(maskPii);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'created_at' ? v : maskPii(v)]));
  return value;
}

/** Total wall-clock budget for get_conversation_transcript paging (default 20 s; MCP_TRANSCRIPT_TIME_BUDGET_MS overrides it). */
export const TRANSCRIPT_TIME_BUDGET_MS = 20000;
function transcriptBudgetMs(): number {
  const value = Number(process.env.MCP_TRANSCRIPT_TIME_BUDGET_MS);
  return Number.isSafeInteger(value) && value >= 1 ? value : TRANSCRIPT_TIME_BUDGET_MS;
}

async function transcript(client: ChatwootClient, args: Args): Promise<Obj> {
  const cap = args.max_messages as number | undefined ?? 200;
  const found = new Map<number, Obj>();
  let before: number | undefined;
  let complete = false;
  let timedOut = false;
  const startedAt = Date.now();
  const budget = transcriptBudgetMs();
  while (found.size <= cap) {
    // Each request gets at most the remaining budget and is cancelled when it runs out.
    const remaining = budget - (Date.now() - startedAt);
    if (remaining <= 0) { timedOut = true; break; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    let data: Obj;
    try {
      data = object(await client.listMessages(args.conversation_id as number, args.account_id as number | undefined, { before }, { signal: controller.signal, timeout: remaining }));
    } catch (error) {
      if (controller.signal.aborted || Date.now() - startedAt >= budget) { timedOut = true; break; }
      throw error;
    } finally { clearTimeout(timer); }
    if (!Array.isArray(data.payload)) throw new Error('Unexpected messages response: payload array required.');
    const page = data.payload.map(object);
    if (!page.length) { complete = true; break; }
    const ids = page.map(m => m.id);
    if (ids.some(v => typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0)) throw new Error('Invalid message pagination IDs.');
    const next = Math.min(...ids as number[]);
    if (before !== undefined && next >= before) throw new Error('Message pagination made no progress.');
    for (const m of page) if (before === undefined || (m.id as number) < before) found.set(m.id as number, m);
    before = next;
  }
  const ordered = [...found.values()].sort((a, b) => (a.id as number) - (b.id as number));
  const selected = ordered.slice(-cap);
  const messages = selected.map(m => ({
    id: m.id,
    author: pick(m.sender, ['id', 'name', 'type']),
    type: m.private === true ? 'private_note' : ({ '0': 'incoming', incoming: 'incoming', '1': 'outgoing', outgoing: 'outgoing', '2': 'activity', activity: 'activity', '3': 'outgoing', template: 'outgoing' } as Record<string, string>)[String(m.message_type)] ?? 'unknown',
    status: m.status,
    created_at: m.created_at,
    content: m.content,
    content_attributes: pick(m.content_attributes, ['external_error']),
    attachments: Array.isArray(m.attachments) ? m.attachments.map(a => pick(a, ['id', 'file_type', 'file_size', 'file_name', 'extension', 'width', 'height'])) : [],
  })).sort((a, b) => {
    const time = (v: unknown) => typeof v === 'number' ? v * 1000 : Date.parse(String(v));
    return (time(a.created_at) - time(b.created_at)) || (a.id as number) - (b.id as number);
  });
  const truncated = !complete || found.size > cap;
  return {
    conversation_id: args.conversation_id,
    messages: args.mask_pii === false ? messages : maskPii(messages),
    truncated,
    ...(timedOut ? { truncated_reason: 'time_budget', warning: `Time budget of ${budget / 1000}s exceeded: returning the ${messages.length} most recent messages gathered; older messages were not read.` } : truncated ? { truncated_reason: 'max_messages' } : {}),
    oldest_message_id: selected[0]?.id ?? null,
    count: messages.length,
  };
}

/** Attachments are isolated per account: the files of the account of the call, never another one. */
function attachmentAccount(client: ChatwootClient, requested: number | undefined): number {
  const account = requested ?? client.currentAccountId;
  if (account === undefined) throw new Error('account_id is required for attachments when CHATWOOT_ACCOUNT_ID is not set.');
  return account;
}

export async function handleDiagnosticTool(client: ChatwootClient, name: string, args: Args): Promise<unknown | undefined> {
  const definition = diagnosticTools.find(t => t.name === name);
  if (!definition) return undefined;
  const checked = validateToolArgs(definition, args, { strict: true });
  if (!checked.ok) throw new Error(checked.message);
  args = checked.args;
  for (const field of ['q', 'title']) if (args[field] !== undefined && !(args[field] as string).trim()) throw new Error(`Invalid ${field}: nonempty text required.`);
  // URL policy (scheme, credentials, loopback/private hosts) lives in the client methods, shared with the enterprise_* tools.
  if (args.url === '') throw new Error('Invalid URL.');
  for (const field of ['since', 'until']) if (args[field] !== undefined && !/^\d{1,12}$/.test(args[field] as string)) throw new Error('Dates must be Unix timestamps in seconds.');
  if (args.since !== undefined && args.until !== undefined && Number(args.since) > Number(args.until)) throw new Error('since must be <= until.');
  // MCP_READ_ONLY and MCP_SAFE_MODE (destructive tools only) are enforced by handleToolCall before dispatch.
  const acct = args.account_id as number | undefined;
  switch (name) {
    case 'list_agent_bots': return compact(await client.listAccountAgentBots(acct), args, ['id', 'name', 'description', 'outgoing_url', 'account_id']);
    case 'get_agent_bot': return client.getAccountAgentBot(args.bot_id as number, acct);
    case 'update_agent_bot': {
      const updates = pick(args, ['name', 'description', 'outgoing_url']);
      if (!Object.keys(updates).length) throw new Error('Provide at least one bot field to update.');
      return client.updateAccountAgentBot(args.bot_id as number, updates, acct);
    }
    case 'set_inbox_agent_bot': return client.setInboxAgentBot(args.inbox_id as number, args.bot_id as number, acct);
    case 'remove_inbox_agent_bot': return client.setInboxAgentBot(args.inbox_id as number, null, acct);
    case 'search_messages': return {
      result: compact(await client.searchMessages(args.q as string, args.page as number | undefined, acct, pick(args, ['inbox_id', 'since', 'until'])), args, ['id', 'conversation_id', 'inbox_id', 'content', 'message_type', 'private', 'created_at', 'sender']),
      filter_notice: 'Inbox/date filters require advanced_search and may be ignored by Chatwoot without it. Results are limited by upstream permissions, retention/search window and pagination.',
    };
    case 'list_dashboard_apps': return compact(await client.listDashboardApps(acct), args, ['id', 'title', 'content']);
    case 'create_dashboard_app': return client.createDashboardApp({ title: args.title, content: [{ type: 'frame', url: args.url }] }, acct);
    case 'update_dashboard_app': {
      const updates: Obj = {};
      if (args.title !== undefined) updates.title = args.title;
      if (args.url !== undefined) updates.content = [{ type: 'frame', url: args.url }];
      if (!Object.keys(updates).length) throw new Error('Provide title or url.');
      return client.updateDashboardApp(args.dashboard_app_id as number, updates, acct);
    }
    case 'delete_dashboard_app': return client.deleteDashboardApp(args.dashboard_app_id as number, acct);
    case 'list_csat_responses':
    case 'get_csat_metrics': {
      const params = pick(args, ['since', 'until', 'inbox_id', 'user_ids', 'page']);
      const result = await client.getCsatResponses(params, name === 'get_csat_metrics', acct);
      return name === 'get_csat_metrics' ? result : compact(result, args, ['id', 'rating', 'feedback_message', 'conversation_id', 'assigned_agent', 'created_at']);
    }
    case 'send_message_attachment': {
      const { bytes, name: filename } = await readAttachment(args.path as string, attachmentAccount(client, acct));
      return client.sendAttachment(args.conversation_id as number, bytes, filename, args.content as string ?? '', args.private !== false, acct);
    }
    case 'download_message_attachment': {
      const account = attachmentAccount(client, acct);
      await attachmentPath(args.path as string, account, true);
      const max = attachmentLimit();
      const messageId = args.message_id as number;
      if (messageId >= 2147483647) throw new Error('Message ID exceeds supported pagination cursor.');
      const result = object(await client.listMessages(args.conversation_id as number, acct, { before: messageId + 1 }));
      const message = Array.isArray(result.payload) ? result.payload.map(object).find(m => m.id === messageId) : undefined;
      const attachment = Array.isArray(message?.attachments) ? message.attachments.map(object).find(a => a.id === args.attachment_id) : undefined;
      if (!attachment || typeof attachment.data_url !== 'string') throw new Error('Attachment not found on this message.');
      const bytes = await client.downloadAttachment(attachment.data_url, max);
      await saveAttachment(args.path as string, account, bytes);
      return { success: true, message_id: messageId, attachment_id: args.attachment_id, bytes: bytes.length };
    }
    case 'get_conversation_transcript': return transcript(client, args);
  }
}
