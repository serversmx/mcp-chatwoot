import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startHttpServer } from '../src/http-server.js';

let server: Server;
let base: string;
const saved = { ...process.env };

beforeAll(async () => {
  process.env.CHATWOOT_BASE_URL = 'https://chatwoot.example.com';
  process.env.CHATWOOT_API_TOKEN = 'test-token';
  process.env.AUTH_TOKEN = 'test-auth';
  process.env.PORT = '0';
  process.env.LOG_LEVEL = 'error';
  server = await startHttpServer();
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((r) => server.close(r));
  process.env = saved;
});

describe('HTTP responses are never cacheable', () => {
  it('GET /health sends Cache-Control: no-store', async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('POST /mcp without a token (401) sends no-store', async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('malformed JSON body error sends no-store', async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-auth' },
      body: '{not json',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('unknown route (404) sends no-store', async () => {
    const res = await fetch(`${base}/nope`);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('authenticated MCP initialize is not cacheable', async () => {
    const res = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: 'Bearer test-auth',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
      }),
    });
    expect(res.status).toBe(200);
    // The MCP SDK sets `no-cache, no-transform` on SSE streams; either directive keeps CDNs from caching.
    expect(res.headers.get('cache-control')).toMatch(/no-store|no-cache/);
    await res.body?.cancel();
  });
});
