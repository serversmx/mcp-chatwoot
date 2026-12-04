import type { Tool } from '@modelcontextprotocol/sdk/types.js';

type ToolArgs = Record<string, unknown>;

export type GuardResult = { ok: true; args: ToolArgs } | { ok: false; message: string };

interface PropSchema {
  type?: string;
  items?: { type?: string };
  minimum?: number;
  maximum?: number;
}

export interface GuardOptions {
  /**
   * Strict mode, used only by the tools added with the diagnostics set: type, range and
   * `required` checks on every property, unknown parameters rejected when the schema sets
   * additionalProperties:false, and null on an optional parameter treated as omitted.
   * Tools that existed before keep the lenient behaviour (numeric strings, null optionals).
   */
  strict?: boolean;
}

/** Numeric properties that carry an entity ID (account_id, conversation_id, id, ...). */
const ID_NAME = /(?:^|_)id$|^(?:before|after|in_reply_to)$/;
/** Arrays of entity IDs (ids, user_ids, label_ids, ...). */
const ID_ARRAY_NAME = /(?:^|_)ids$/;
/** String properties that are interpolated into a URL path. */
const PATH_STRING_PROPS = new Set(['portal_id', 'inbox_identifier', 'contact_identifier']);
/** Letters, digits and . _ ~ @ + : -, starting with a letter or digit (so never "." or ".."). */
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._~@+:-]{0,254}$/;

/**
 * Body fields where 0 is meaningful (Chatwoot treats 0 as "remove the assignment"). They are
 * never interpolated into a URL path.
 */
const ZERO_ALLOWED = new Set(['assignee_id', 'team_id']);

/** Positive safe integer (or 0 when allowZero); digit-only strings are accepted and coerced. */
export function toId(value: unknown, allowZero = false): number | undefined {
  const min = allowZero ? 0 : 1;
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= min ? value : undefined;
  if (typeof value === 'string' && /^\d{1,16}$/.test(value)) {
    const id = Number(value);
    return Number.isSafeInteger(id) && id >= min ? id : undefined;
  }
  return undefined;
}

/**
 * Validates, before any dispatch, every argument that can end up in a URL path:
 * - numeric IDs (account_id, *_id, id, before, after, in_reply_to) must be positive safe integers;
 * - arrays of IDs (ids, *_ids) must contain only such integers;
 * - string path segments (portal_id, inbox_identifier, contact_identifier) must be a safe token;
 * It returns a sanitized copy of the arguments (digit-only strings become numbers) and never
 * mutates the input.
 */
export function validateToolArgs(tool: Tool, input: ToolArgs, options: GuardOptions = {}): GuardResult {
  const strict = options.strict === true;
  const schema = tool.inputSchema as { properties?: Record<string, PropSchema>; required?: string[]; additionalProperties?: boolean };
  const properties = schema.properties ?? {};
  if (strict && schema.additionalProperties === false && Object.keys(input).some(key => !(key in properties))) {
    return { ok: false, message: 'Invalid arguments: unknown parameter.' };
  }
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
      if (required.has(name) && (strict || isIdProp || isIdArray || isPathString)) {
        return { ok: false, message: `Invalid arguments: "${name}" is required.` };
      }
      if (strict && value === null) delete args[name]; // null on an optional parameter = omitted
      continue;
    }

    if (strict && !isIdProp && !isIdArray && spec.type && (
      (spec.type === 'boolean' && typeof value !== 'boolean') ||
      (spec.type === 'string' && typeof value !== 'string') ||
      (spec.type === 'object' && (typeof value !== 'object' || Array.isArray(value))) ||
      (spec.type === 'integer' && (!Number.isSafeInteger(value) || Number(value) < (spec.minimum ?? -Infinity) || Number(value) > (spec.maximum ?? Infinity)))
    )) return { ok: false, message: `Invalid arguments: "${name}" has an invalid type or range.` };

    if (isIdProp) {
      const id = toId(value, ZERO_ALLOWED.has(name));
      if (id === undefined) {
        return { ok: false, message: `Invalid arguments: "${name}" must be a positive integer.` };
      }
      args[name] = id;
    } else if (isIdArray) {
      if (!Array.isArray(value)) {
        return { ok: false, message: `Invalid arguments: "${name}" must be an array of positive integers.` };
      }
      const ids = value.map((item) => toId(item));
      if (ids.some((id) => id === undefined)) {
        return { ok: false, message: `Invalid arguments: "${name}" must contain only positive integers.` };
      }
      args[name] = ids;
    } else if (isPathString) {
      if (typeof value !== 'string' || !SAFE_SEGMENT.test(value)) {
        return { ok: false, message: `Invalid arguments: "${name}" contains characters that are not allowed.` };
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
