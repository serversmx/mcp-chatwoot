/**
 * Contract of this module (read before relying on it):
 * - The STRONG guarantee is by field name: every key in SENSITIVE_KEYS (compared lowercase, without
 *   "-" or "_") is removed at any depth, including inside JSON that arrives as a string.
 * - Credentials inside URLs in free text are BEST EFFORT: the whole userinfo password and the value of
 *   query/fragment parameters named access_token, api_access_token, api_key, apikey, secret, password or
 *   hmac_token (decoded name) are redacted. It does not interpret double-encoded names (`%2561...`), `;`
 *   separators, URLs split by markup, or secrets in the path, and strings that are not JSON are only
 *   scanned for plain `http(s)://` URLs (a URL ends at whitespace, quotes, `<>` or a backslash).
 * - Strings that are JSON (up to a few nested levels) are sanitized as structures and re-serialized only
 *   if something changed; otherwise the original string is returned unchanged.
 * - URLs with nothing to redact are never altered.
 */

/**
 * Keys that carry credentials and must never reach the LLM. Matched by name at
 * any depth (case, "-" and "_" are ignored). Sources (Chatwoot jbuilders): user/profile payloads
 * (access_token, pubsub_token), inbox payloads (channel credentials), webhooks
 * and agent bots (secret), MFA setup (otp_secret).
 * Extend this list to redact additional keys.
 */
export const SENSITIVE_KEYS: readonly string[] = [
  // Channel / provider credentials
  'provider_config',
  'hmac_token',
  'webhook_verify_token',
  'auth_token',
  'api_key',
  'api_key_secret',
  'imap_password',
  'smtp_password',
  'callback_auth_password',
  'business_management_token',
  // Shared secrets (webhooks, agent bots, inbox channels)
  'secret',
  'otp_secret',
  // User / bot credentials
  'access_token',
  'pubsub_token',
  'refresh_token',
  'client_secret',
  'token',
  'api_token',
  'api_access_token',
  'authorization',
  'cookie',
  'cookies',
  'set_cookie',
  'credentials',
  'password',
];

/** Field names are compared lowercase and without "-" or "_", so apiAccessToken, HMACToken and api-key match. */
function canonicalKey(key: string): string {
  return key.toLowerCase().replace(/[-_]/g, '');
}
const SENSITIVE_SET: ReadonlySet<string> = new Set(SENSITIVE_KEYS.map(canonicalKey));

/** Credential query parameters, by decoded and normalized name (see canonicalKey). */
const SECRET_PARAMS: ReadonlySet<string> = new Set(
  ['access_token', 'api_access_token', 'api_key', 'apikey', 'secret', 'password', 'hmac_token'].map(canonicalKey),
);
/**
 * A URL inside text ends at whitespace, quotes, angle brackets or a backslash, so it can never swallow
 * the escape of a JSON string. Closing punctuation of prose (`).`) is NOT trimmed: it can be the value
 * of a credential parameter, and redacting one character too many is preferred to leaking it.
 */
const URL_IN_TEXT = /https?:\/\/[^\s<>"'\\]+/gi;
/** scheme, authority (up to the first / ? # or backslash), path, query, fragment. */
const URL_PARTS = /^(https?:\/\/)([^/?#\\]*)([^?#]*)(\?[^#]*)?(#.*)?$/i;

function decodeName(name: string): string {
  try { return decodeURIComponent(name.replace(/\+/g, ' ')); } catch { return name; }
}

/** Replaces the value of credential-named parameters in a `a=b&c=d` list, leaving every other byte as it was. */
function scrubParams(list: string): string {
  return list.split('&').map((pair) => {
    const eq = pair.indexOf('=');
    if (eq <= 0 || eq === pair.length - 1) return pair;
    return SECRET_PARAMS.has(canonicalKey(decodeName(pair.slice(0, eq)))) ? `${pair.slice(0, eq + 1)}[redacted]` : pair;
  }).join('&');
}

/**
 * Redacts the whole userinfo password and the value of credential query parameters (name decoded and
 * normalized; the path is never touched). Only the affected pieces change: a URL with nothing to
 * redact is returned as the original string, never re-serialized.
 */
function scrubUrl(raw: string): string {
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return raw; }
  const parts = URL_PARTS.exec(raw);
  if (!parts) return raw;
  const [, scheme, , path, query = '', fragment = ''] = parts;
  let authority = parts[2];
  if (parsed.password) {
    const at = authority.lastIndexOf('@');
    const colon = authority.indexOf(':');
    if (at >= 0 && colon >= 0 && colon < at) authority = `${authority.slice(0, colon)}:[redacted]${authority.slice(at)}`;
  }
  const scrubbedQuery = query.length > 1 ? `?${scrubParams(query.slice(1))}` : query;
  const scrubbedFragment = fragment.includes('=') ? `#${scrubParams(fragment.slice(1))}` : fragment;
  return scheme + authority + path + scrubbedQuery + scrubbedFragment;
}

/** Applies scrubUrl to every http(s) URL in a string (the whole value or inside longer text). */
function scrubUrls(text: string): string {
  return text.replace(URL_IN_TEXT, scrubUrl);
}

/** Levels of JSON text nested inside JSON strings that are looked into (covers double serialization). */
const MAX_JSON_DEPTH = 4;
const MAX_JSON_TEXT = 1_000_000;

/**
 * A string that is itself JSON (an object, an array or a quoted string) is parsed and sanitized as a
 * structure, with the same field-name and URL rules, and serialized again ONLY if something changed;
 * otherwise the original string is returned byte for byte. This keeps escaped content (`\/`, `\"`)
 * both detected and valid. Anything else is scanned for URLs.
 */
function sanitizeString(text: string, jsonDepth: number): string {
  const first = text.trimStart()[0];
  if ((first === '{' || first === '[' || first === '"') && jsonDepth < MAX_JSON_DEPTH && text.length <= MAX_JSON_TEXT) {
    let parsed: unknown;
    let isJson = true;
    try { parsed = JSON.parse(text); } catch { isJson = false; }
    if (isJson) {
      const clean = walk(parsed, new WeakSet<object>(), jsonDepth + 1);
      return JSON.stringify(clean) === JSON.stringify(parsed) ? text : JSON.stringify(clean);
    }
  }
  return scrubUrls(text);
}

/**
 * Returns a deep copy of `data` with every sensitive key removed at any depth.
 * Does not mutate the input. Cyclic references are replaced with '[Circular]'.
 */
export function sanitizeResponse(data: unknown): unknown {
  return walk(data, new WeakSet<object>());
}

function walk(value: unknown, ancestors: WeakSet<object>, jsonDepth = 0): unknown {
  if (typeof value === 'string') return sanitizeString(value, jsonDepth);
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (ancestors.has(value)) {
    return '[Circular]';
  }
  ancestors.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    result = value.map((item) => walk(item, ancestors, jsonDepth));
  } else {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_SET.has(canonicalKey(key))) continue;
      out[key] = walk(val, ancestors, jsonDepth);
    }
    result = out;
  }
  ancestors.delete(value);
  return result;
}
