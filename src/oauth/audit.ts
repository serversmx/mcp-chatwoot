/**
 * Audit trail of the OAuth listener: one JSON line per event on stderr (never stdout, which is
 * reserved for the STDIO transport). Records carry identities and non-sensitive identifiers only:
 * never message text, contact data, tokens or any other tool argument or result.
 */

export type AuditRecord =
  | { event: 'oauth_denied'; status: number; reason: string; sub?: string; client?: string }
  | { event: 'oauth_tool_blocked'; sub: string; client: string; tool: string; reason: string }
  | {
      event: 'oauth_tool';
      sub: string;
      client: string;
      tool: string;
      ok: boolean;
      account_id?: number;
      conversation_id?: number;
      message_kind?: 'outgoing' | 'private_note';
    };

export function audit(record: AuditRecord): void {
  console.error(JSON.stringify(record));
}

/** Tool names come from the client: keep only a short, printable slice of them in logs. */
export function safeToolName(name: string): string {
  return name.replace(/[^\w.-]/g, '?').slice(0, 100);
}

const READ_ONLY = /^(?:(?:public|platform|enterprise|helpcenter)_)?(?:list|get|search|filter|count)_|^chatwoot_health$/;

/** Anything that is not clearly a read is audited as a write (fail safe). */
export function isWriteTool(name: string): boolean {
  return !READ_ONLY.test(name);
}
