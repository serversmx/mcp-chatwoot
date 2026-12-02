/**
 * Keys that carry credentials and must never reach the LLM. Matched by exact
 * name at any depth. Sources (Chatwoot jbuilders): user/profile payloads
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
];

const SENSITIVE_SET: ReadonlySet<string> = new Set(SENSITIVE_KEYS);

/**
 * Returns a deep copy of `data` with every sensitive key removed at any depth.
 * Does not mutate the input. Cyclic references are replaced with '[Circular]'.
 */
export function sanitizeResponse(data: unknown): unknown {
  return walk(data, new WeakSet<object>());
}

function walk(value: unknown, ancestors: WeakSet<object>): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (ancestors.has(value)) {
    return '[Circular]';
  }
  ancestors.add(value);
  let result: unknown;
  if (Array.isArray(value)) {
    result = value.map((item) => walk(item, ancestors));
  } else {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_SET.has(key)) continue;
      out[key] = walk(val, ancestors);
    }
    result = out;
  }
  ancestors.delete(value);
  return result;
}
