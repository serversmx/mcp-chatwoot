import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import type { Denial, GateHooks } from '../tools/gate.js';
import { hasAccountParam } from '../tools/input-guard.js';
import { audit, isWriteTool, safeToolName } from './audit.js';
import type { OAuthConfig } from './config.js';

type ToolArgs = Record<string, unknown>;

export interface OAuthIdentity {
  sub: string;
  clientId: string;
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/** Effective account of a call: explicit account_id, else CHATWOOT_ACCOUNT_ID. */
function effectiveAccount(args: ToolArgs, defaultAccountId: number | undefined): number | undefined {
  return typeof args.account_id === 'number' ? args.account_id : defaultAccountId;
}

/** 'outgoing' reply or 'private_note'; undefined when the arguments are not well formed. */
function messageKind(args: ToolArgs): 'outgoing' | 'private_note' | undefined {
  const { private: isPrivate } = args;
  if (isPrivate === undefined || isPrivate === null || isPrivate === false) return 'outgoing';
  if (isPrivate === true) return 'private_note';
  return undefined;
}

function checkSendMessage(args: ToolArgs, config: OAuthConfig): Denial | undefined {
  // Customer-side ("incoming") messages are never created through the OAuth listener.
  if (args.message_type !== undefined && args.message_type !== null && args.message_type !== 'outgoing') {
    return { reason: 'message_incoming', message: 'Not allowed: incoming messages cannot be created here.' };
  }
  const kind = messageKind(args);
  if (kind === undefined) {
    return { reason: 'invalid_arguments', message: 'Invalid arguments: "private" must be a boolean.' };
  }
  if (kind === 'outgoing' && config.messageMode !== 'outgoing') {
    return {
      reason: 'message_mode',
      message: 'Not allowed: this connection can only post private notes (set private: true).',
    };
  }
  return undefined;
}

/** get_profile lists every account of the Chatwoot token; expose only the allowed ones. */
function filterProfile(result: CallToolResult | undefined, config: OAuthConfig): CallToolResult | undefined {
  if (!result || result.isError) return result;
  const first = result.content[0];
  if (!first || first.type !== 'text') return errorResult('Unexpected profile response.');
  let profile: unknown;
  try {
    profile = JSON.parse(first.text);
  } catch {
    return errorResult('Unexpected profile response.');
  }
  if (profile === null || typeof profile !== 'object' || Array.isArray(profile)) {
    return errorResult('Unexpected profile response.');
  }
  const copy = { ...(profile as Record<string, unknown>) };
  if (Array.isArray(copy.accounts)) {
    copy.accounts = copy.accounts.filter(
      (account) =>
        account !== null &&
        typeof account === 'object' &&
        typeof (account as { id?: unknown }).id === 'number' &&
        config.accounts.has((account as { id: number }).id),
    );
  }
  if (typeof copy.account_id === 'number' && !config.accounts.has(copy.account_id)) delete copy.account_id;
  return { ...result, content: [{ type: 'text', text: JSON.stringify(copy) }] };
}

/**
 * Rules of the OAuth listener on top of the shared gate: account allowlist, message mode,
 * get_profile filtering and the audit trail.
 */
export function createOAuthGateHooks(
  config: OAuthConfig,
  identity: OAuthIdentity,
  defaultAccountId: number | undefined,
): GateHooks {
  const who = { sub: identity.sub, client: identity.clientId };

  return {
    authorize(tool: Tool, args: ToolArgs): Denial | undefined {
      if (tool.name !== 'get_profile' && hasAccountParam(tool)) {
        const account = effectiveAccount(args, defaultAccountId);
        if (account === undefined) {
          return { reason: 'account_required', message: 'account_id is required.' };
        }
        if (!config.accounts.has(account)) {
          return { reason: 'account_not_allowed', message: `Not allowed: account ${account} is not available here.` };
        }
      }
      if (tool.name === 'send_message') return checkSendMessage(args, config);
      return undefined;
    },

    onBlocked(toolName, reason) {
      audit({ event: 'oauth_tool_blocked', ...who, tool: safeToolName(toolName), reason });
    },

    onResult(tool, args, result) {
      const record: Extract<Parameters<typeof audit>[0], { event: 'oauth_tool' }> = {
        event: 'oauth_tool',
        ...who,
        tool: tool.name,
        ok: result !== undefined && result.isError !== true,
      };
      if (isWriteTool(tool.name)) {
        const account = hasAccountParam(tool) ? effectiveAccount(args, defaultAccountId) : undefined;
        if (account !== undefined) record.account_id = account;
        if (typeof args.conversation_id === 'number') record.conversation_id = args.conversation_id;
        if (tool.name === 'send_message') record.message_kind = messageKind(args);
      }
      audit(record);
      if (tool.name === 'get_profile') return filterProfile(result, config);
      return undefined;
    },
  };
}
