import axios from 'axios';
import type { Readable } from 'node:stream';

/** Hops followed by hand (ActiveStorage: blob redirect -> storage URL). */
export const MAX_ATTACHMENT_REDIRECTS = 3;
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

export interface StorageHost {
  /** Lower case, without trailing dot. */
  hostname: string;
  /** Explicit port; undefined = any port. 443/80 match the default port of https/http destinations. */
  port?: string;
}

export interface AttachmentOrigins {
  /** Origin of CHATWOOT_BASE_URL (what the server really talks to). */
  base: URL;
  /** Optional public origin that Chatwoot uses in the links it generates (MCP_ATTACHMENT_PUBLIC_ORIGIN). */
  publicOrigin?: URL;
  /** Optional storage/CDN hosts (MCP_ATTACHMENT_STORAGE_HOSTS), normalized like destinations. Empty by default. */
  storageHosts: readonly StorageHost[];
}

function parseHttpOrigin(value: string, label: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error(`Invalid ${label}: expected an http(s) origin.`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error(`Invalid ${label}: expected an http(s) origin without credentials.`);
  return url;
}

/** `host` (any port) or `host:port`, normalized the way the URL parser normalizes destinations. */
function parseStorageHost(entry: string): StorageHost {
  const invalid = () => new Error(`Invalid MCP_ATTACHMENT_STORAGE_HOSTS entry "${entry.slice(0, 60)}": expected comma-separated hostnames, optionally host:port (1-65535), for example cdn.example.com or bucket.s3.amazonaws.com:443.`);
  const match = /^([a-z0-9][a-z0-9.-]*?)\.?(?::(\d{1,5}))?$/i.exec(entry);
  if (!match) throw invalid();
  let hostname: string;
  try { hostname = new URL(`https://${match[1]}`).hostname.replace(/\.$/, ''); } catch { throw invalid(); }
  if (!hostname) throw invalid();
  if (match[2] === undefined) return { hostname };
  const port = Number(match[2]);
  if (port < 1 || port > 65535) throw invalid();
  return { hostname, port: String(port) };
}

export function attachmentOrigins(baseUrl: string, env: NodeJS.ProcessEnv = process.env): AttachmentOrigins {
  const publicRaw = env.MCP_ATTACHMENT_PUBLIC_ORIGIN?.trim();
  const entries = (env.MCP_ATTACHMENT_STORAGE_HOSTS ?? '').split(',').map(h => h.trim()).filter(Boolean);
  return {
    base: parseHttpOrigin(baseUrl, 'CHATWOOT_BASE_URL'),
    publicOrigin: publicRaw ? parseHttpOrigin(publicRaw, 'MCP_ATTACHMENT_PUBLIC_ORIGIN') : undefined,
    storageHosts: entries.map(parseStorageHost),
  };
}

/** The destination's effective port: the URL parser drops default ports, so 443/80 are restored by scheme. */
function matchesStorageHost(url: URL, hosts: readonly StorageHost[]): boolean {
  const hostname = url.hostname.replace(/\.$/, '');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  return hosts.some(host => host.hostname === hostname && (host.port === undefined || host.port === port));
}

/** True when the origin is the base origin or a listed storage host (never the public origin: it is only a source). */
function isAllowedRequestOrigin(url: URL, origins: AttachmentOrigins): boolean {
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return false;
  if (url.origin === origins.base.origin) return true;
  return matchesStorageHost(url, origins.storageHosts);
}

/**
 * Where a hop must actually be requested, or undefined when it is not allowed.
 * - base origin: as is;
 * - public origin (internal base URL, public links): only path and query are taken and assigned on
 *   a fixed copy of the base URL (never resolving a relative string, so `//host/...` cannot change the
 *   authority);
 * - listed storage host: as is.
 * The final origin of every hop is revalidated against the allowed list after any rewrite.
 */
function resolveHop(target: URL, origins: AttachmentOrigins): URL | undefined {
  if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) return undefined;
  const fromPublic = origins.publicOrigin !== undefined && target.origin === origins.publicOrigin.origin;
  const onBase = target.origin === origins.base.origin;
  if (fromPublic || onBase) {
    // ActiveStorage paths never start with // or contain backslashes; both are authority tricks.
    if (target.pathname.startsWith('//') || target.pathname.includes('\\') || target.href.includes('\\')) return undefined;
  }
  let request: URL;
  if (fromPublic && !onBase) {
    request = new URL(origins.base.href);
    request.pathname = target.pathname;
    request.search = target.search;
  } else {
    request = target;
  }
  return isAllowedRequestOrigin(request, origins) ? request : undefined;
}

/**
 * Downloads an attachment URL with manual, bounded redirects. Every hop must be http(s) to an
 * allowed origin. No credential or authentication header is ever sent (attachment links are signed),
 * so nothing can leak to another origin. The size cap is enforced while streaming.
 */
export async function downloadAttachmentBytes(url: string, maxBytes: number, origins: AttachmentOrigins): Promise<Buffer> {
  if (url.includes('\\')) throw new Error('Attachment URL is invalid.');
  let current: URL;
  try { current = new URL(url); } catch { throw new Error('Attachment URL is invalid.'); }
  for (let hop = 0; hop <= MAX_ATTACHMENT_REDIRECTS; hop++) {
    const requestUrl = resolveHop(current, origins);
    if (!requestUrl) throw new Error(`Attachment URL origin is not allowed (${current.origin}). Allowed: the Chatwoot base URL, MCP_ATTACHMENT_PUBLIC_ORIGIN and MCP_ATTACHMENT_STORAGE_HOSTS.`);
    let res;
    try {
      res = await axios.get(requestUrl.href, {
        responseType: 'stream', maxRedirects: 0, timeout: 30000, headers: {}, validateStatus: () => true,
      });
    } catch { throw new Error('Attachment download failed (network error).'); }
    const stream = res.data as Readable;
    if (REDIRECT_STATUS.has(res.status)) {
      stream.destroy();
      const location = res.headers?.location;
      if (typeof location !== 'string' || !location || location.includes('\\')) throw new Error('Attachment redirect without a valid Location.');
      try { current = new URL(location, current); } catch { throw new Error('Attachment redirect target is invalid.'); }
      continue;
    }
    if (res.status < 200 || res.status >= 300) { stream.destroy(); throw new Error(`Attachment download failed (HTTP ${res.status}).`); }
    const declared = Number(res.headers?.['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) { stream.destroy(); throw new Error('Attachment exceeds size limit.'); }
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      for await (const chunk of stream) {
        const part = Buffer.from(chunk as Uint8Array);
        total += part.length;
        if (total > maxBytes) { stream.destroy(); throw new Error('Attachment exceeds size limit.'); }
        chunks.push(part);
      }
    } catch (error) {
      if (error instanceof Error && /size limit/.test(error.message)) throw error;
      throw new Error('Attachment download failed (network error).');
    }
    return Buffer.concat(chunks);
  }
  throw new Error(`Attachment download followed more than ${MAX_ATTACHMENT_REDIRECTS} redirects.`);
}
