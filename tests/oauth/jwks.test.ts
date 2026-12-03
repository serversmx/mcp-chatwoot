import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { errors, type JWSHeaderParameters, type FlattenedJWSInput } from 'jose';
import {
  JWKS_COOLDOWN_MS,
  JWKS_MAX_AGE_MS,
  JWKS_NEGATIVE_TTL_MS,
  createJwksResolver,
  downloadJwks,
} from '../../src/oauth/jwks.js';
import { makeKeys, type KeyPair } from './helpers.js';

const URL_ = 'https://auth.example.com/oidc/jwks';
const MIN = 60_000;
// Hard-coded on purpose: the 1 hour limit must not follow a change of the production constant.
const HOUR = 60 * MIN;
const header = (kid: string): JWSHeaderParameters => ({ alg: 'ES384', kid });
const input = {} as FlattenedJWSInput;

let k1: KeyPair;
let k2: KeyPair;

beforeAll(async () => {
  k1 = await makeKeys('k1');
  k2 = await makeKeys('k2');
});

afterEach(() => vi.restoreAllMocks());

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

describe('JWKS resolver', () => {
  it('uses cached keys when the refresh fails while they are younger than 1 hour', async () => {
    const c = clock();
    const fetchJwks = vi.fn().mockResolvedValueOnce(k1.jwks).mockRejectedValue(new Error('down'));
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    await resolver(header('k1'), input);
    c.advance(JWKS_MAX_AGE_MS + MIN); // old: triggers a background refresh that fails
    await expect(resolver(header('k1'), input)).resolves.toBeDefined();
    await vi.waitFor(() => expect(fetchJwks).toHaveBeenCalledTimes(2));
    c.advance(30 * MIN); // 41 minutes old, still younger than 1 hour
    await expect(resolver(header('k1'), input)).resolves.toBeDefined();
  });

  it('is unavailable (503 path) when there are no keys and the download fails', async () => {
    const c = clock();
    const fetchJwks = vi.fn().mockRejectedValue(new Error('down'));
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
    // negative cache: no new download for 15 seconds
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
    expect(fetchJwks).toHaveBeenCalledTimes(1);
    c.advance(JWKS_NEGATIVE_TTL_MS + 1);
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
    expect(fetchJwks).toHaveBeenCalledTimes(2);
  });

  it('rejects cached keys older than 1 hour, and failures never extend their lifetime', async () => {
    const c = clock();
    const fetchJwks = vi.fn().mockResolvedValueOnce(k1.jwks).mockRejectedValue(new Error('down'));
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    await resolver(header('k1'), input);
    c.advance(HOUR - MIN); // 59 minutes: still usable, background refresh fails
    await expect(resolver(header('k1'), input)).resolves.toBeDefined();
    await vi.waitFor(() => expect(fetchJwks).toHaveBeenCalledTimes(2));
    c.advance(2 * MIN); // 61 minutes after the last successful download
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
  });

  it('recovers when a refresh finally succeeds after the keys went stale', async () => {
    const c = clock();
    const fetchJwks = vi.fn().mockResolvedValueOnce(k1.jwks).mockRejectedValueOnce(new Error('down')).mockResolvedValue(k1.jwks);
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    await resolver(header('k1'), input);
    c.advance(HOUR + MIN);
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
    c.advance(JWKS_NEGATIVE_TTL_MS + 1);
    await expect(resolver(header('k1'), input)).resolves.toBeDefined();
  });

  it('refreshes for an unknown kid (rotation) with a 30 second cooldown', async () => {
    const c = clock();
    const fetchJwks = vi.fn().mockResolvedValueOnce(k1.jwks).mockResolvedValue(k2.jwks);
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    await resolver(header('k1'), input);
    c.advance(MIN); // fresh keys, but the token uses a rotated kid
    await expect(resolver(header('k2'), input)).resolves.toBeDefined();
    expect(fetchJwks).toHaveBeenCalledTimes(2);
    // another unknown kid right away: no new download, plain "no matching key"
    await expect(resolver(header('k3'), input)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(fetchJwks).toHaveBeenCalledTimes(2);
    c.advance(JWKS_COOLDOWN_MS + 1);
    await expect(resolver(header('k3'), input)).rejects.toBeInstanceOf(errors.JWKSNoMatchingKey);
    expect(fetchJwks).toHaveBeenCalledTimes(3);
  });

  it('shares one download between concurrent requests', async () => {
    const c = clock();
    let release: (value: unknown) => void = () => {};
    const fetchJwks = vi.fn(() => new Promise((resolve) => { release = resolve; }));
    const resolver = createJwksResolver(URL_, { fetchJwks, now: c.now });
    const calls = Array.from({ length: 5 }, () => resolver(header('k1'), input));
    await vi.waitFor(() => expect(fetchJwks).toHaveBeenCalledTimes(1));
    release(k1.jwks);
    await Promise.all(calls);
    expect(fetchJwks).toHaveBeenCalledTimes(1);
  });

  it('preload warms the cache and a failed preload does not throw unhandled', async () => {
    const c = clock();
    const ok = vi.fn().mockResolvedValue(k1.jwks);
    const warm = createJwksResolver(URL_, { fetchJwks: ok, now: c.now });
    await warm.preload();
    await warm(header('k1'), input);
    expect(ok).toHaveBeenCalledTimes(1);

    const bad = createJwksResolver(URL_, { fetchJwks: vi.fn().mockRejectedValue(new Error('x')), now: c.now });
    await expect(bad.preload()).rejects.toThrow();
  });

  it('refuses a JWKS without keys', async () => {
    const resolver = createJwksResolver(URL_, { fetchJwks: async () => ({ keys: [] }), now: clock().now });
    await expect(resolver(header('k1'), input)).rejects.toThrow('JWKS unavailable');
  });
});

describe('downloadJwks', () => {
  let server: Server | undefined;
  afterEach(async () => {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
    server = undefined;
  });

  async function serve(handler: Parameters<typeof createServer>[1]): Promise<string> {
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://localhost:${(server.address() as AddressInfo).port}/oidc/jwks`;
  }

  it('downloads a valid JWKS', async () => {
    const url = await serve((_req, res) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(k1.jwks)); });
    await expect(downloadJwks(url)).resolves.toEqual(k1.jwks);
  });

  it('never follows redirects', async () => {
    let followed = false;
    const target = createServer((_req, res) => { followed = true; res.end(JSON.stringify(k1.jwks)); });
    await new Promise<void>((resolve) => target.listen(0, '127.0.0.1', resolve));
    const location = `http://localhost:${(target.address() as AddressInfo).port}/jwks`;
    const url = await serve((_req, res) => { res.writeHead(302, { Location: location }); res.end(); });
    await expect(downloadJwks(url)).rejects.toThrow('Unexpected JWKS status');
    expect(followed).toBe(false);
    await new Promise((resolve) => target.close(resolve));
  });

  it('treats any non-200 as failure', async () => {
    const url = await serve((_req, res) => { res.writeHead(500); res.end('{}'); });
    await expect(downloadJwks(url)).rejects.toThrow();
  });

  it('caps the body at 64 KiB', async () => {
    const url = await serve((_req, res) => { res.end(JSON.stringify({ keys: [{ pad: 'x'.repeat(70 * 1024) }] })); });
    await expect(downloadJwks(url)).rejects.toThrow('too large');
  });

  it('enforces a total deadline', async () => {
    const url = await serve(() => { /* never answer */ });
    await expect(downloadJwks(url, { timeoutMs: 100 })).rejects.toThrow('timed out');
  });

  it('rejects a body that is not a JWKS', async () => {
    const url = await serve((_req, res) => { res.end('{"hello":1}'); });
    await expect(downloadJwks(url)).rejects.toThrow();
  });
});
