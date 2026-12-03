import { createServer, request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { SignJWT, exportJWK, generateKeyPair, type JWK, type CryptoKey, type JSONWebKeySet } from 'jose';

export const ISSUER = 'https://auth.example.com/oidc';
export const RESOURCE = 'https://mcp.example.com/mcp';
export const JWKS_URL = 'https://auth.example.com/oidc/jwks';
export const SCOPE = 'mcp:access';
export const SUB = 'user-1';
export const CLIENT = 'client-1';
export const CHATWOOT = 'https://chatwoot.example.com';

export interface KeyPair {
  privateKey: CryptoKey;
  jwks: JSONWebKeySet;
  kid: string;
  alg: string;
}

export async function makeKeys(kid = 'k1', alg = 'ES384'): Promise<KeyPair> {
  const { publicKey, privateKey } = await generateKeyPair(alg, { extractable: true });
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid, alg, use: 'sig' };
  return { privateKey, jwks: { keys: [jwk] }, kid, alg };
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);

export interface TokenOptions {
  /** Claims to merge over the defaults; set a claim to undefined to remove it. */
  claims?: Record<string, unknown>;
  header?: Record<string, unknown>;
  alg?: string;
  kid?: string;
}

export function validClaims(): Record<string, unknown> {
  const iat = nowSeconds();
  return { iss: ISSUER, aud: RESOURCE, sub: SUB, client_id: CLIENT, scope: SCOPE, iat, exp: iat + 600 };
}

/** Signs an access token that passes every check unless `options` break something. */
export async function signToken(keys: KeyPair, options: TokenOptions = {}): Promise<string> {
  const payload: Record<string, unknown> = { ...validClaims(), ...options.claims };
  for (const [name, value] of Object.entries(payload)) if (value === undefined) delete payload[name];
  const header = {
    alg: options.alg ?? keys.alg,
    kid: options.kid ?? keys.kid,
    typ: 'at+jwt',
    ...options.header,
  };
  for (const [name, value] of Object.entries(header)) if (value === undefined) delete (header as Record<string, unknown>)[name];
  return new SignJWT(payload).setProtectedHeader(header as { alg: string }).sign(keys.privateKey);
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

export function oauthEnv(port: number, overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    OAUTH_ISSUER: ISSUER,
    OAUTH_RESOURCE: RESOURCE,
    OAUTH_JWKS_URL: JWKS_URL,
    OAUTH_SCOPE: SCOPE,
    OAUTH_ALLOWED_SUBJECTS: SUB,
    OAUTH_ALLOWED_CLIENT_IDS: CLIENT,
    OAUTH_ALLOWED_TOOLS: 'get_profile,list_conversations,get_conversation,send_message,update_conversation_status,get_guide,chatwoot_health,list_messages',
    OAUTH_ALLOWED_ACCOUNTS: '1,2',
    OAUTH_PORT: String(port),
    ...overrides,
  };
}

/** Applies env overrides (undefined deletes) and returns a function that restores the previous env. */
export function setEnv(values: Record<string, string | undefined>): () => void {
  const saved = { ...process.env };
  for (const [name, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  return () => {
    for (const name of Object.keys(process.env)) if (!(name in saved)) delete process.env[name];
    Object.assign(process.env, saved);
  };
}

export function clearOAuthEnv(): Record<string, undefined> {
  const cleared: Record<string, undefined> = {};
  for (const name of Object.keys(process.env)) if (name.startsWith('OAUTH_')) cleared[name] = undefined;
  return cleared;
}

export const base = (server: Server): string => `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

export interface RawResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

/** Low-level request for cases fetch cannot express (duplicate headers, chunked bodies). */
export function rawRequest(
  server: Server,
  options: { method?: string; path?: string; headers?: Record<string, string | string[]>; chunks?: Buffer[] },
): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const { port } = server.address() as AddressInfo;
    const req = httpRequest(
      { host: '127.0.0.1', port, method: options.method ?? 'POST', path: options.path ?? '/mcp', headers: options.headers },
      (res) => {
        const parts: Buffer[] = [];
        res.on('data', (c: Buffer) => parts.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts).toString('utf8') }));
      },
    );
    req.on('error', (err) => {
      // The server may close the socket after a 413 while we are still uploading.
      reject(err);
    });
    for (const chunk of options.chunks ?? []) req.write(chunk);
    req.end();
  });
}

export const MCP_HEADERS = {
  'Content-Type': 'application/json',
  Accept: 'application/json, text/event-stream',
};

/** Fixed-key listener: sessions + SSE framing. Returns the JSON-RPC response of one request. */
export async function mainRpc(server: Server, token: string, method: string, params?: unknown) {
  const headers = { ...MCP_HEADERS, Authorization: `Bearer ${token}` };
  const init = await fetch(`${base(server)}/mcp`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0', id: 0, method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } },
    }),
  });
  const sessionId = init.headers.get('mcp-session-id') ?? '';
  await init.text();
  const res = await fetch(`${base(server)}/mcp`, {
    method: 'POST',
    headers: { ...headers, 'Mcp-Session-Id': sessionId },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const text = await res.text();
  const data = /^data: (.*)$/m.exec(text)?.[1];
  return { res, json: data ? JSON.parse(data) : undefined };
}

