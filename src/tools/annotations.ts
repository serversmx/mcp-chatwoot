import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { isWriteTool } from '../oauth/audit.js';

const BUCKET_PREFIX = /^(?:public|platform|enterprise|helpcenter)_/;
/** Deletions and equivalents (merging contacts is irreversible). */
const REMOVES_DATA = /^(?:delete|remove|merge)_/;
/** Sends something to a customer. */
const SENDS_TO_CUSTOMER = /^(?:send_|create_conversation$|create_message$|update_message$)/;
/** Configuration that affects customers: bots, webhooks, automations, dashboard apps, templates. */
const CLIENT_FACING_CONFIG = /(?:webhook|agent_bot|automation_rule|dashboard_app|canned_response|message_template)/;

/**
 * destructiveHint is true only for writes that delete, send something to a customer or change
 * configuration that affects customers. Creating a label or leaving a note is not destructive.
 */
export function isDestructiveTool(name: string): boolean {
  if (!isWriteTool(name)) return false;
  const bare = name.replace(BUCKET_PREFIX, '');
  return REMOVES_DATA.test(bare) || SENDS_TO_CUSTOMER.test(bare) || CLIENT_FACING_CONFIG.test(bare);
}

/** Fail closed: an unrecognized verb is a write, shared with OAuth. */
export function annotateTools(tools: Tool[]): Tool[] {
  return tools.map(tool => ({ ...tool, annotations: {
    ...tool.annotations,
    readOnlyHint: !isWriteTool(tool.name),
    destructiveHint: isDestructiveTool(tool.name),
  } }));
}
