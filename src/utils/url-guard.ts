import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';

/**
 * Outgoing/iframe URLs that Chatwoot will call or embed (agent bot outgoing_url, dashboard apps).
 * Loopback, link-local, private and internal names are rejected unless MCP_ALLOW_PRIVATE_URLS=true.
 * Hostnames are checked as written: DNS is not resolved, so a public name that resolves to a
 * private address is not detected here.
 */
function ipv4Private(parts: number[]): boolean {
  const [a, b] = parts;
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && parts[2] === 0) ||
    (a === 198 && (b === 18 || b === 19));
}

function ipv6Private(host: string): boolean {
  const lower = host.toLowerCase();
  const mapped = /^(?:::ffff:|::)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (mapped) return ipv4Private(mapped[1].split('.').map(Number));
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (hexMapped) {
    const hi = parseInt(hexMapped[1], 16); const lo = parseInt(hexMapped[2], 16);
    return ipv4Private([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  return lower === '::' || lower === '::1' || /^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || /^ff/.test(lower);
}

export function isPrivateHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  const kind = isIP(host);
  if (kind === 4) return ipv4Private(host.split('.').map(Number));
  if (kind === 6) return ipv6Private(host);
  return !host.includes('.') || host === 'localhost' || /\.(?:localhost|local|localdomain|internal|lan|home|corp|intranet)$/.test(host);
}

/** Short cap for the best-effort DNS check. */
export const DNS_CHECK_TIMEOUT_MS = 3000;

async function resolveAddresses(hostname: string): Promise<string[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), DNS_CHECK_TIMEOUT_MS);
      timer.unref?.(); // never keeps the process alive
    });
    // The underlying lookup cannot be cancelled; a late answer or failure is swallowed here so it
    // never becomes an unhandled rejection.
    const pending = lookup(hostname, { all: true });
    pending.catch(() => undefined);
    const found = await Promise.race([pending, timeout]);
    return found.map(entry => entry.address);
  } finally { if (timer) clearTimeout(timer); }
}

/**
 * Throws unless value is an http(s) URL without credentials that is not local/private (or allowed by env).
 * Best effort against names that resolve to private addresses (for example 127.0.0.1.nip.io): the name is
 * resolved (A and AAAA, short timeout) and rejected if any address is loopback, link-local, private or CGNAT,
 * or if it cannot be resolved. This is a partial defense only: Chatwoot, not this server, makes the request,
 * and DNS answers can change afterwards. Skipped entirely when MCP_ALLOW_PRIVATE_URLS=true.
 */
export async function assertOutgoingUrl(value: unknown, field: string): Promise<void> {
  let url: URL;
  try { url = new URL(String(value)); } catch { throw new Error(`Invalid ${field}: HTTP(S) URL required.`); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error(`Invalid ${field}: HTTP(S) URL without credentials required.`);
  if (process.env.MCP_ALLOW_PRIVATE_URLS === 'true') return;
  if (isPrivateHost(url.hostname)) {
    throw new Error(`Invalid ${field}: loopback, link-local, private and internal hosts are blocked. Set MCP_ALLOW_PRIVATE_URLS=true to allow them.`);
  }
  if (isIP(url.hostname.replace(/^\[|\]$/g, '')) !== 0) return;
  let addresses: string[];
  try { addresses = await resolveAddresses(url.hostname); } catch (error) {
    const reason = error instanceof Error && error.message === 'timeout' ? `timed out after ${DNS_CHECK_TIMEOUT_MS / 1000}s` : 'lookup failed';
    throw new Error(`Invalid ${field}: could not resolve "${url.hostname}" (${reason}) to verify it is not a private address. Nothing was sent. Retry, or set MCP_ALLOW_PRIVATE_URLS=true to skip the check.`);
  }
  if (addresses.length === 0 || addresses.some(isPrivateHost)) {
    throw new Error(`Invalid ${field}: "${url.hostname}" resolves to a loopback, link-local, private or unresolvable address. Set MCP_ALLOW_PRIVATE_URLS=true to allow it.`);
  }
}
