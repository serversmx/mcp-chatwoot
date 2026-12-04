/**
 * Safe-mode policy shared by update_agent_bot and enterprise_update_agent_bot.
 *
 * Changing a bot's outgoing_url redirects every message of its inboxes to another destination, so
 * it must stay blocked. What stays allowed are the reversible actions that stop a bot answering
 * twice: changing name/description, clearing outgoing_url (empty string) and, in a separate tool,
 * removing the bot from an inbox. Setting a non-empty outgoing_url (and any other bot field such as
 * avatar_url, bot_type or bot_config) is blocked, as are creating a bot and assigning a bot to an inbox.
 */
const ALLOWED_KEYS = new Set(['bot_id', 'account_id', 'name', 'description']);

/**
 * Looks at the keys that are present, whatever their value (null included, because the Enterprise
 * handler forwards nulls to the PATCH): any key outside bot_id, account_id, name, description and an
 * empty-string outgoing_url blocks the call. Only "" clears the URL; null, blanks or any other value
 * are treated as an attempt to change it.
 */
export function agentBotUpdateAllowedInSafeMode(args: Record<string, unknown>): boolean {
  for (const [key, value] of Object.entries(args)) {
    if (ALLOWED_KEYS.has(key)) continue;
    if (key === 'outgoing_url' && value === '') continue;
    return false;
  }
  return true;
}
