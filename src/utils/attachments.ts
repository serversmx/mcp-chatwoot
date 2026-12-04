import { constants } from 'node:fs';
import { lstat, mkdir, open, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';

/**
 * Dedicated, administrator-controlled directory. Files live in one subdirectory per Chatwoot account
 * (`<base>/<account_id>/`), so a file downloaded from one account can never be sent to another.
 * No nested paths or overwrite operations.
 */
export async function attachmentPath(input: string, accountId: number, create = false): Promise<string> {
  const configured = process.env.MCP_ATTACHMENTS_DIR;
  if (!configured) throw new Error('Attachments disabled: set MCP_ATTACHMENTS_DIR to a dedicated directory.');
  if (!Number.isSafeInteger(accountId) || accountId < 1) throw new Error('Attachments require a valid account_id.');
  if (typeof input !== 'string' || !input || input.includes('\0') || input.includes('\\') || input.split('/').includes('..')) throw new Error('Invalid attachment path.');
  const root = resolve(configured);
  if (await realpath(root) !== root) throw new Error('Attachment base must not contain symlinks.');
  const base = join(root, String(accountId));
  if (create) await mkdir(base, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  const stat = await lstat(base).catch(() => undefined);
  if (!stat) throw new Error('No attachments directory for this account yet.');
  if (!stat.isDirectory() || await realpath(base) !== base) throw new Error('Attachment account directory must be a real directory (no symlinks).');
  const target = isAbsolute(input) ? resolve(input) : resolve(base, input);
  if (dirname(target) !== base || target === base || !target.startsWith(base + sep) || basename(target).startsWith('.')) throw new Error('Attachment path must be a non-hidden direct child of the account directory inside MCP_ATTACHMENTS_DIR.');
  return join(base, basename(target));
}

export function attachmentLimit(): number {
  const value = Number(process.env.MCP_ATTACHMENT_MAX_BYTES ?? 10485760);
  if (!Number.isSafeInteger(value) || value < 1 || value > 104857600) throw new Error('Invalid MCP_ATTACHMENT_MAX_BYTES (1..104857600).');
  return value;
}

export async function readAttachment(input: string, accountId: number): Promise<{ bytes: Buffer; name: string }> {
  const target = await attachmentPath(input, accountId);
  const max = attachmentLimit();
  const file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1) throw new Error('Attachment must be a regular file with one hard link.');
    if (stat.size > max) throw new Error('Attachment exceeds size limit.');
    const bytes = Buffer.alloc(max + 1);
    let size = 0;
    while (size < bytes.length) {
      const chunk = await file.read(bytes, size, bytes.length - size, null);
      if (!chunk.bytesRead) break;
      size += chunk.bytesRead;
    }
    if (size > max) throw new Error('Attachment exceeds size limit.');
    return { bytes: bytes.subarray(0, size), name: basename(target) };
  } finally { await file.close(); }
}

export async function saveAttachment(input: string, accountId: number, bytes: Buffer): Promise<void> {
  const target = await attachmentPath(input, accountId, true);
  if (bytes.length > attachmentLimit()) throw new Error('Attachment exceeds size limit.');
  const file = await open(target, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try { await file.writeFile(bytes); } finally { await file.close(); }
}
