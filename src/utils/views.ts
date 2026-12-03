type JsonObject = Record<string, unknown>;
export type SummaryView = 'conversation' | 'contact' | 'inbox';

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function pick(value: JsonObject, keys: readonly string[]): JsonObject {
  return Object.fromEntries(keys.flatMap((key) =>
    value[key] === null || value[key] === undefined ? [] : [[key, value[key]]],
  ));
}

function customAttributes(source: JsonObject, target: JsonObject): void {
  if (isObject(source.custom_attributes) && Object.keys(source.custom_attributes).length > 0) {
    target.custom_attributes = source.custom_attributes;
  }
}

export function conversationSummary(value: unknown): unknown {
  if (!isObject(value) || value.id == null) return value;
  const out = pick(value, [
    'id', 'status', 'priority', 'inbox_id', 'team_id', 'labels', 'unread_count',
    'created_at', 'last_activity_at', 'waiting_since', 'snoozed_until',
    'can_reply', 'contact_last_seen_at', 'agent_last_seen_at',
  ]);
  if (isObject(value.additional_attributes) && value.additional_attributes.mail_subject != null) {
    out.mail_subject = value.additional_attributes.mail_subject;
  }
  if (isObject(value.meta)) {
    if (value.meta.channel != null) out.channel = value.meta.channel;
    if (isObject(value.meta.assignee)) out.assignee = pick(value.meta.assignee, ['id', 'name']);
    if (isObject(value.meta.sender)) out.contact = pick(value.meta.sender, ['id', 'name', 'email', 'phone_number']);
    if (out.team_id === undefined && isObject(value.meta.team) && value.meta.team.id != null) {
      out.team_id = value.meta.team.id;
    }
  }
  const last = value.last_non_activity_message;
  const message = (Array.isArray(last) ? last.at(-1) : last)
    ?? (Array.isArray(value.messages) ? value.messages.at(-1) : undefined);
  if (isObject(message)) {
    const summary = pick(message, ['id', 'message_type', 'created_at', 'content']);
    if (typeof message.private === 'boolean') summary.private = message.private;
    if (Array.isArray(message.attachments) && message.attachments.length > 0) {
      summary.attachments_count = message.attachments.length;
    }
    if (typeof summary.content === 'string') {
      const chars = Array.from(summary.content);
      if (chars.length > 280) summary.content = chars.slice(0, 279).join('') + '…';
    }
    out.last_message = summary;
  }
  customAttributes(value, out);
  return out;
}

export function contactSummary(value: unknown): unknown {
  if (!isObject(value) || value.id == null) return value;
  const out = pick(value, [
    'id', 'name', 'email', 'phone_number', 'identifier', 'availability_status',
    'last_activity_at', 'created_at', 'blocked',
  ]);
  customAttributes(value, out);
  if (isObject(value.additional_attributes)) {
    const attributes = pick(value.additional_attributes, ['company_name', 'city', 'country']);
    if (Object.keys(attributes).length > 0) out.additional_attributes = attributes;
  }
  if (Array.isArray(value.contact_inboxes)) {
    out.contact_inboxes = value.contact_inboxes.map((entry: unknown) => {
      if (!isObject(entry)) return entry;
      const summary = pick(entry, ['inbox_id', 'source_id']);
      if (summary.inbox_id === undefined && isObject(entry.inbox) && entry.inbox.id != null) {
        summary.inbox_id = entry.inbox.id;
      }
      return summary;
    });
  }
  return out;
}

export function inboxSummary(value: unknown): unknown {
  if (!isObject(value) || value.id == null) return value;
  return pick(value, [
    'id', 'name', 'channel_type', 'inbox_identifier', 'provider', 'medium',
    'phone_number', 'email', 'enable_auto_assignment',
    'greeting_enabled', 'working_hours_enabled', 'csat_survey_enabled', 'allow_messages_after_resolved',
  ]);
}

/** Project known list envelopes without changing pagination metadata or unknown shapes. */
export function responseView(data: unknown, view: SummaryView, verbose = false, limit?: number): unknown {
  const project = { conversation: conversationSummary, contact: contactSummary, inbox: inboxSummary }[view];
  const cap = typeof limit === 'number' && Number.isFinite(limit)
    ? Math.max(1, Math.min(100, Math.floor(limit))) : undefined;
  function items(value: unknown[]): unknown[] {
    const selected = cap === undefined ? value : value.slice(0, cap);
    return verbose ? selected : selected.map(project);
  }
  function marker(value: unknown[]): JsonObject {
    return cap !== undefined && value.length > cap
      ? { limited: { returned: cap, of: value.length } } : {};
  }
  function walk(value: unknown): unknown {
    if (Array.isArray(value)) {
      const limited = marker(value);
      return limited.limited ? { payload: items(value), ...limited } : items(value);
    }
    if (!isObject(value)) return value;
    if (Array.isArray(value.payload)) {
      return { ...value, payload: items(value.payload), ...marker(value.payload) };
    }
    if (Array.isArray(value.data)) {
      return { ...value, data: items(value.data), ...marker(value.data) };
    }
    if (isObject(value.data)) return { ...value, data: walk(value.data) };
    return value;
  }
  return walk(data);
}
