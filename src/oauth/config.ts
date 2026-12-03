/**
 * Configuration of the optional OAuth listener. The listener exists only when at least one
 * OAUTH_* variable is set; in that case EVERYTHING is validated up front and any problem
 * aborts startup (before any port is opened).
 */
import { publicTools } from '../tools/public/definitions.js';
import { platformTools } from '../tools/platform/definitions.js';
import { isWriteTool } from './audit.js';

export type MessageMode = 'private_only' | 'outgoing';

/**
 * Tools that can never be exposed through the OAuth listener, whatever OAUTH_ALLOWED_TOOLS says,
 * because the listener's policy cannot be enforced on them:
 * - Public API tools act on an inbox/contact identifier, not on an allowlisted account, and
 *   public_create_message can create customer-side messages;
 * - Platform API tools act across accounts (users, SSO links, agent bots) with a super-admin token;
 * - create_conversation sends its initial message as a public outgoing message, which would
 *   bypass OAUTH_MESSAGE_MODE (only send_message is checked).
 */
export const OAUTH_INELIGIBLE_TOOLS: ReadonlyMap<string, string> = new Map<string, string>([
  ...publicTools.map((t): [string, string] => [t.name, 'Public API tools are not scoped to an account']),
  ...platformTools.map((t): [string, string] => [t.name, 'Platform API tools act across accounts']),
  ['create_conversation', 'its initial message would bypass OAUTH_MESSAGE_MODE'],
]);

export interface OAuthConfig {
  /** Exact `iss` value (as configured). */
  issuer: string;
  /** Exact `aud` value (as configured); https URL whose path is exactly /mcp. */
  resource: string;
  /** Single scope token that must be present in the `scope` claim. */
  scope: string;
  jwksUrl: string;
  port: number;
  algorithms: string[];
  subjects: ReadonlySet<string>;
  clientIds: ReadonlySet<string>;
  allowedTools: ReadonlySet<string>;
  accounts: ReadonlySet<number>;
  messageMode: MessageMode;
}

export interface OAuthConfigContext {
  /** Names of the tools actually registered (enabled buckets). */
  toolNames: ReadonlySet<string>;
  /** Port of the fixed-key listener (PORT). */
  mainPort: number;
}

const KNOWN_VARS = new Set([
  'OAUTH_ISSUER',
  'OAUTH_RESOURCE',
  'OAUTH_SCOPE',
  'OAUTH_JWKS_URL',
  'OAUTH_ALLOWED_SUBJECTS',
  'OAUTH_ALLOWED_CLIENT_IDS',
  'OAUTH_ALLOWED_TOOLS',
  'OAUTH_ALLOWED_ACCOUNTS',
  'OAUTH_PORT',
  'OAUTH_JWT_ALGORITHMS',
  'OAUTH_MESSAGE_MODE',
]);

const SUPPORTED_ALGORITHMS = ['ES256', 'ES384', 'RS256'];
const SINGLE_LABEL_HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i;

/** True when any OAUTH_* variable carries a non-blank value. */
export function isOAuthRequested(env: NodeJS.ProcessEnv): boolean {
  return Object.keys(env).some((name) => name.startsWith('OAUTH_') && (env[name] ?? '').trim() !== '');
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`OAuth config: missing ${name}`);
  return value;
}

function parseUrl(name: string, value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`OAuth config: invalid ${name}: URL required`);
  }
  if (url.username || url.password || value.includes('?') || value.includes('#')) {
    throw new Error(`OAuth config: invalid ${name}: credentials, query and fragment are not allowed`);
  }
  return url;
}

function httpsUrl(env: NodeJS.ProcessEnv, name: string): { raw: string; url: URL } {
  const raw = required(env, name);
  const url = parseUrl(name, raw);
  if (url.protocol !== 'https:') throw new Error(`OAuth config: invalid ${name}: https URL required`);
  return { raw, url };
}

function list(env: NodeJS.ProcessEnv, name: string): string[] {
  const items = required(env, name).split(',').map((item) => item.trim());
  if (items.some((item) => !item || item.includes('*'))) {
    throw new Error(`OAuth config: invalid ${name}: nonempty explicit list without '*' required`);
  }
  return items;
}

function jwksUrl(env: NodeJS.ProcessEnv, issuer: URL): string {
  const raw = required(env, 'OAUTH_JWKS_URL');
  const url = parseUrl('OAUTH_JWKS_URL', raw);
  if (url.protocol === 'https:') {
    if (url.origin !== issuer.origin) {
      throw new Error('OAuth config: OAUTH_JWKS_URL must have the same origin as OAUTH_ISSUER');
    }
  } else if (url.protocol === 'http:') {
    if (!SINGLE_LABEL_HOST.test(url.hostname)) {
      throw new Error(
        'OAuth config: OAUTH_JWKS_URL over http must use a single-label internal host name (no dots)',
      );
    }
  } else {
    throw new Error('OAuth config: invalid OAUTH_JWKS_URL: https or internal http URL required');
  }
  return url.href;
}

/**
 * Returns null when no OAUTH_* variable is set. Throws (aborting startup) when OAuth is requested
 * but anything is missing or invalid.
 */
export function loadOAuthConfig(env: NodeJS.ProcessEnv, ctx: OAuthConfigContext): OAuthConfig | null {
  if (!isOAuthRequested(env)) return null;

  for (const name of Object.keys(env)) {
    if (name.startsWith('OAUTH_') && !KNOWN_VARS.has(name) && (env[name] ?? '').trim() !== '') {
      throw new Error(`OAuth config: unknown variable ${name}`);
    }
  }

  const issuer = httpsUrl(env, 'OAUTH_ISSUER');
  const resource = httpsUrl(env, 'OAUTH_RESOURCE');
  if (resource.url.pathname !== '/mcp') throw new Error('OAuth config: OAUTH_RESOURCE path must be exactly /mcp');
  const jwks = jwksUrl(env, issuer.url);

  const scope = required(env, 'OAUTH_SCOPE');
  if (!/^[\x21\x23-\x5b\x5d-\x7e]+$/.test(scope)) {
    throw new Error('OAuth config: OAUTH_SCOPE must be a single scope token');
  }

  const subjects = new Set(list(env, 'OAUTH_ALLOWED_SUBJECTS'));
  const clientIds = new Set(list(env, 'OAUTH_ALLOWED_CLIENT_IDS'));

  const allowedTools = new Set(list(env, 'OAUTH_ALLOWED_TOOLS'));
  for (const name of allowedTools) {
    if (!ctx.toolNames.has(name)) {
      throw new Error(`OAuth config: OAUTH_ALLOWED_TOOLS contains a tool that is not registered: ${name}`);
    }
    const reason = OAUTH_INELIGIBLE_TOOLS.get(name);
    if (reason) {
      throw new Error(`OAuth config: ${name} cannot be exposed through OAuth (${reason})`);
    }
  }

  const accounts = new Set<number>();
  for (const item of list(env, 'OAUTH_ALLOWED_ACCOUNTS')) {
    const id = /^[1-9]\d*$/.test(item) ? Number(item) : NaN;
    if (!Number.isSafeInteger(id)) {
      throw new Error('OAuth config: OAUTH_ALLOWED_ACCOUNTS must contain positive integers');
    }
    accounts.add(id);
  }

  const portText = required(env, 'OAUTH_PORT');
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65535) {
    throw new Error('OAuth config: OAUTH_PORT must be an integer between 1 and 65535');
  }
  if (port === ctx.mainPort) throw new Error('OAuth config: OAUTH_PORT must differ from PORT');

  const algorithms =
    env.OAUTH_JWT_ALGORITHMS === undefined || env.OAUTH_JWT_ALGORITHMS.trim() === ''
      ? ['ES384']
      : list(env, 'OAUTH_JWT_ALGORITHMS');
  if (algorithms.some((alg) => !SUPPORTED_ALGORITHMS.includes(alg))) {
    throw new Error('OAuth config: OAUTH_JWT_ALGORITHMS supports only ES256, ES384 and RS256');
  }

  const rawMode = env.OAUTH_MESSAGE_MODE?.trim();
  if (rawMode && rawMode !== 'private_only' && rawMode !== 'outgoing') {
    throw new Error('OAuth config: OAUTH_MESSAGE_MODE must be private_only or outgoing');
  }
  const messageMode: MessageMode = rawMode === 'outgoing' ? 'outgoing' : 'private_only';
  if (messageMode === 'private_only') {
    // Status changes, assignment, labels and similar writes can reach customers indirectly
    // (CSAT surveys on resolve, automation rules). With private_only the only write allowed is
    // send_message, and that one is limited to private notes.
    for (const name of allowedTools) {
      if (name !== 'send_message' && isWriteTool(name)) {
        throw new Error(
          `OAuth config: ${name} is a write tool and OAUTH_MESSAGE_MODE=private_only only allows send_message (private notes); use OAUTH_MESSAGE_MODE=outgoing to expose it`,
        );
      }
    }
  }

  return {
    issuer: issuer.raw,
    resource: resource.raw,
    scope,
    jwksUrl: jwks,
    port,
    algorithms,
    subjects,
    clientIds,
    allowedTools,
    accounts,
    messageMode,
  };
}
