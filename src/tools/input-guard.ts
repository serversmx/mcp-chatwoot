import type { Tool } from '@modelcontextprotocol/sdk/types.js';

type ToolArgs = Record<string, unknown>;

export type GuardResult = { ok: true; args: ToolArgs } | { ok: false; message: string };

interface PropSchema {
  type?: string;
  enum?: unknown[];
  items?: { type?: string };
}

/** Numeric properties that carry an entity ID (account_id, conversation_id, id, ...). */
const ID_NAME = /(?:^|_)id$|^(?:before|after|in_reply_to)$/;
/** Arrays of entity IDs (ids, user_ids, label_ids, ...). */
const ID_ARRAY_NAME = /(?:^|_)ids$/;
/** String properties that are interpolated into a URL path. */
const PATH_STRING_PROPS = new Set(['portal_id', 'inbox_identifier', 'contact_identifier']);
/** Letters, digits and . _ ~ @ + : -, starting with a letter or digit (so never "." or ".."). */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._~@+:-]{0,254}$/;

/** Positive safe integer; digit-only strings are accepted and coerced. */
export function toId(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  if (typeof value === 'string' && /^\d{1,16}$/.test(value)) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : undefined;
  }
  return undefined;
}

/**
 * Validates, before any dispatch, every argument that can end up in a URL path:
 * - numeric IDs (account_id, *_id, id, before, after, in_reply_to) must be positive safe integers;
 * - arrays of IDs (ids, *_ids) must contain only such integers;
 * - string path segments (portal_id, inbox_identifier, contact_identifier) must be a safe token;
 * - enum-constrained strings must match one of the declared values.
 * It returns a sanitized copy of the arguments (digit-only strings become numbers) and never
 * mutates the input.
 */
export function validateToolArgs(tool: Tool, input: ToolArgs): GuardResult {
  const schema = tool.inputSchema as { properties?: Record<string, PropSchema>; required?: string[] };
  const properties = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const args: ToolArgs = { ...input };

  for (const [name, spec] of Object.entries(properties)) {
    const value = args[name];
    const isIdProp =
      (spec.type === 'number' || spec.type === 'integer') && ID_NAME.test(name);
    const isIdArray = spec.type === 'array' && ID_ARRAY_NAME.test(name) &&
      (spec.items?.type === 'number' || spec.items?.type === 'integer');
    const isPathString = spec.type === 'string' && PATH_STRING_PROPS.has(name);

    if (value === undefined || value === null) {
      if (name === 'account_id') delete args[name]; // null means "use the default account"
      if (required.has(name) && (isIdProp || isIdArray || isPathString)) {
        return { ok: false, message: `Invalid arguments: "${name}" is required.` };
      }
      continue;
    }

    if (isIdProp) {
      const id = toId(value);
      if (id === undefined) {
        return { ok: false, message: `Invalid arguments: "${name}" must be a positive integer.` };
      }
      args[name] = id;
    } else if (isIdArray) {
      if (!Array.isArray(value)) {
        return { ok: false, message: `Invalid arguments: "${name}" must be an array of positive integers.` };
      }
      const ids = value.map(toId);
      if (ids.some((id) => id === undefined)) {
        return { ok: false, message: `Invalid arguments: "${name}" must contain only positive integers.` };
      }
      args[name] = ids;
    } else if (isPathString) {
      if (typeof value !== 'string' || !SAFE_SEGMENT.test(value)) {
        return { ok: false, message: `Invalid arguments: "${name}" contains characters that are not allowed.` };
      }
    } else if (spec.type === 'string' && Array.isArray(spec.enum)) {
      if (typeof value !== 'string' || !spec.enum.includes(value)) {
        return { ok: false, message: `Invalid arguments: "${name}" must be one of: ${spec.enum.join(', ')}.` };
      }
    }
  }
  return { ok: true, args };
}

/** True when the tool declares an account_id parameter (it acts on a Chatwoot account). */
export function hasAccountParam(tool: Tool): boolean {
  const properties = (tool.inputSchema as { properties?: Record<string, unknown> }).properties ?? {};
  return 'account_id' in properties;
}
