import {
  createServer as createNodeServer,
  type IncomingMessage,
  type Server as NodeHttpServer,
  type ServerResponse,
} from 'node:http';
import type { JWTVerifyGetKey } from 'jose';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { createMcpServer, createToolGate } from '../tools/gate.js';
import type { ToolRegistry } from '../tools/registry.js';
import { logger } from '../utils/logger.js';
import { audit } from './audit.js';
import type { OAuthConfig } from './config.js';
import { createJwksResolver, type FetchJwks, type JwksResolver } from './jwks.js';
import { createOAuthGateHooks } from './policy.js';
import { DEFAULT_RATE_LIMIT, createRateLimiter, type RateLimitOptions } from './rate-limit.js';
import { createTokenVerifier } from './verifier.js';

export const MAX_BODY_BYTES = 64 * 1024;

export interface OAuthListenerOptions {
  /** Test seams. */
  keySet?: JWTVerifyGetKey & { preload?: () => Promise<void> };
  fetchJwks?: FetchJwks;
  now?: () => number;
  rateLimit?: RateLimitOptions;
}

interface Failure {
  status: number;
  error: string;
  sub?: string;
  client?: string;
}

function reply(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

/** Reads at most MAX_BODY_BYTES counted from the bytes actually received (never Content-Length). */
function readBody(req: IncomingMessage): Promise<Buffer | 'too_large'> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk: Buffer) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        resolve('too_large');
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!tooLarge) resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

/** Builds the request handler of the OAuth listener (exported for tests). */
export function createOAuthHandler(
  config: OAuthConfig,
  registry: ToolRegistry,
  options: OAuthListenerOptions = {},
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const keySet: JWTVerifyGetKey & { preload?: () => Promise<void> } =
    options.keySet ?? createJwksResolver(config.jwksUrl, { fetchJwks: options.fetchJwks, now: options.now });
  // Warm the cache without delaying startup or leaking a rejected promise.
  if (!options.keySet && 'preload' in keySet) {
    void (keySet as JwksResolver).preload().catch(() => {});
  }
  const verify = createTokenVerifier(config, { keySet, now: options.now });
  const limiter = createRateLimiter({ ...(options.rateLimit ?? DEFAULT_RATE_LIMIT), now: options.now });
  const metadataUrl = `${new URL(config.resource).origin}/.well-known/oauth-protected-resource/mcp`;

  const fail = (res: ServerResponse, result: Failure): void => {
    audit({
      event: 'oauth_denied',
      status: result.status,
      reason: result.error || 'unauthorized',
      sub: result.sub,
      client: result.client,
    });
    let challenge = `Bearer resource_metadata="${metadataUrl}"`;
    if (result.error === 'invalid_token' || result.error === 'insufficient_scope') {
      challenge += `, error="${result.error}"`;
    }
    if (result.error === 'insufficient_scope') challenge += `, scope="${config.scope}"`;
    reply(
      res,
      result.status,
      { error: result.error || 'unauthorized' },
      result.status === 503 ? { 'Retry-After': '10' } : { 'WWW-Authenticate': challenge },
    );
  };

  return async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      const path = req.url?.split('?')[0];

      if (path === '/healthz' && (req.method === 'GET' || req.method === 'HEAD')) {
        return reply(res, 200, { status: 'ok' });
      }
      if (
        (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp') &&
        req.method === 'GET'
      ) {
        return reply(res, 200, {
          resource: config.resource,
          authorization_servers: [config.issuer],
          scopes_supported: [config.scope],
          bearer_methods_supported: ['header'],
          resource_name: 'mcp-chatwoot',
        });
      }
      if (path !== '/mcp') return reply(res, 404, { error: 'Not found' });

      if (req.headers.origin !== undefined) {
        return fail(res, { status: 403, error: 'origin_not_allowed' });
      }
      const authorizationHeaders = req.rawHeaders.filter(
        (value, i) => i % 2 === 0 && value.toLowerCase() === 'authorization',
      ).length;
      if (authorizationHeaders > 1) return fail(res, { status: 401, error: 'invalid_token' });
      const authorization = req.headers.authorization;
      if (!authorization) return fail(res, { status: 401, error: '' });
      const match = /^Bearer ([^\s]+)$/i.exec(authorization);
      if (!match) return fail(res, { status: 401, error: 'invalid_token' });

      const identity = await verify(match[1]);
      if (!identity.ok) return fail(res, identity);

      const limited = limiter.hit(identity.sub);
      if (!limited.allowed) {
        audit({ event: 'oauth_denied', status: 429, reason: 'rate_limited', sub: identity.sub, client: identity.clientId });
        return reply(res, 429, { error: 'Too many requests' }, { 'Retry-After': String(limited.retryAfterSeconds) });
      }

      if (req.method !== 'POST') return reply(res, 405, { error: 'Method not allowed' }, { Allow: 'POST' });
      const contentType = req.headers['content-type'];
      if (typeof contentType !== 'string' || contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
        return reply(res, 415, { error: 'Content-Type must be application/json' });
      }

      const body = await readBody(req);
      if (body === 'too_large') {
        // Connection: close ends the upload after the 413 without buffering the rest.
        req.resume();
        return reply(res, 413, { error: 'Request body too large' }, { Connection: 'close' });
      }
      let parsedBody: unknown;
      try {
        parsedBody = JSON.parse(body.toString('utf8'));
      } catch {
        return reply(res, 400, { error: 'Invalid JSON' });
      }
      if (!parsedBody || typeof parsedBody !== 'object' || Array.isArray(parsedBody)) {
        return reply(res, 400, { error: 'JSON-RPC object required' });
      }

      // Stateless: a fresh MCP server per request, bound to this token's identity.
      const gate = createToolGate(registry, {
        allowedTools: config.allowedTools,
        hooks: createOAuthGateHooks(config, identity, registry.defaultAccountId),
      });
      const server = createMcpServer(gate);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      res.once('close', () => {
        void server.close().catch(() => {});
      });
      try {
        await server.connect(transport);
        await transport.handleRequest(req, res, parsedBody);
      } catch (error) {
        logger.error('OAuth listener MCP error', error);
        reply(res, 500, { error: 'Internal server error' });
        await server.close().catch(() => {});
      }
    } catch {
      reply(res, 500, { error: 'Internal server error' });
    }
  };
}

/** Creates (but does not start) the OAuth HTTP server with hardened limits. */
export function createOAuthServer(
  config: OAuthConfig,
  registry: ToolRegistry,
  options: OAuthListenerOptions = {},
): NodeHttpServer {
  const server = createNodeServer({ maxHeaderSize: 16 * 1024 }, createOAuthHandler(config, registry, options));
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return server;
}
