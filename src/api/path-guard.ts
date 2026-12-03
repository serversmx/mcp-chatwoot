import type { AxiosInstance } from 'axios';

/** Positive safe integer required for IDs that become part of a URL path. */
export function assertPathId(value: unknown, label = 'id'): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`Invalid ${label}: a positive integer is required.`);
  }
  return value;
}

/** Percent-encodes a string used as one URL path segment. Dot segments and slashes are refused. */
export function pathSegment(value: string, label = 'identifier'): string {
  if (typeof value !== 'string' || value === '' || value === '.' || value === '..' || /[/\\]/.test(value)) {
    throw new Error(`Invalid ${label}.`);
  }
  return encodeURIComponent(value);
}

/**
 * Last line of defense for every API client: a request whose path contains a dot segment
 * (also percent-encoded), a query/fragment marker or a backslash is refused before it is sent.
 * Query parameters must go through axios `params`, never through the path.
 */
export function assertSafeRequestPath(baseURL: string | undefined, url: string | undefined): void {
  const full = `${baseURL ?? ''}${url ?? ''}`;
  const afterOrigin = full.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '');
  if (/[?#\\]/.test(url ?? '') || /[\\]/.test(afterOrigin)) throw new Error('Invalid request path.');
  for (const segment of afterOrigin.split('/')) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error('Invalid request path.');
    }
    // An encoded slash must not smuggle a dot segment either (e.g. "..%2F..%2Fx").
    if (decoded.split(/[/\\]/).some((part) => part === '.' || part === '..')) throw new Error('Invalid request path.');
  }
}

export function attachPathGuard(instance: AxiosInstance): void {
  instance.interceptors.request.use((config) => {
    assertSafeRequestPath(config.baseURL, config.url);
    return config;
  });
}
