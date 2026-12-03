import { createServer as createHttpServer, type Server as HttpServer } from 'node:http';
import express from 'express';
import crypto from 'crypto';
import type { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { getServerConfig } from './utils/config.js';
import { logger } from './utils/logger.js';
import { SERVER_VERSION } from './utils/version.js';
import { createToolRegistry } from './tools/registry.js';
import { createMcpServer, createToolGate } from './tools/gate.js';
import { loadOAuthConfig, type OAuthConfig } from './oauth/config.js';
import { createOAuthServer, type OAuthListenerOptions } from './oauth/listener.js';

const SESSION_TIMEOUT = 5 * 60 * 1000;

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: Server;
  lastActivity: number;
}

export interface HttpServers {
  /** Fixed-key listener (PORT). Never accepts JWTs. */
  main: HttpServer;
  /** OAuth listener (OAUTH_PORT); present only when OAUTH_* is configured. Never accepts AUTH_TOKEN. */
  oauth?: HttpServer;
}

export interface StartOptions {
  /** Test seams for the OAuth listener (JWKS download, clock, rate limit). */
  oauth?: OAuthListenerOptions;
}

function sha256(value: string): Buffer {
  return crypto.createHash('sha256').update(value).digest();
}

function listen(server: HttpServer, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => {
      server.off('error', reject);
      resolve();
    });
  });
}

/**
 * Starts the HTTP transport. All configuration is validated BEFORE any port is opened:
 * - AUTH_TOKEN is mandatory unless MCP_HTTP_ALLOW_NO_AUTH=true is set explicitly;
 * - if any OAUTH_* variable is set, the whole OAuth configuration must be valid.
 */
export async function startHttpServers(options: StartOptions = {}): Promise<HttpServers> {
  const serverConfig = getServerConfig();

  if (!serverConfig.authToken) {
    if (!serverConfig.allowNoAuth) {
      throw new Error(
        'HTTP mode requires AUTH_TOKEN. Set AUTH_TOKEN, or set MCP_HTTP_ALLOW_NO_AUTH=true to run without authentication (not recommended).',
      );
    }
    logger.warn('MCP_HTTP_ALLOW_NO_AUTH=true: the /mcp endpoint is open to anyone who can reach it.');
  }

  const registry = createToolRegistry();
  const oauthConfig: OAuthConfig | null = loadOAuthConfig(process.env, {
    toolNames: registry.names,
    mainPort: serverConfig.port,
  });

  const gate = createToolGate(registry);
  const sessions = new Map<string, SessionEntry>();
  const app = express();

  // Never let a proxy or CDN cache any response (health, MCP or errors). Registered first so it
  // also covers body-parser errors and 404s.
  app.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use(express.json());

  // CORS
  app.use((_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, GET, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, Accept, Mcp-Session-Id',
    );
    res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    res.setHeader('Access-Control-Max-Age', '86400');
    next();
  });

  // Auth middleware for the MCP endpoint: the fixed AUTH_TOKEN only (JWTs are never accepted here)
  const expectedHash = serverConfig.authToken ? sha256(serverConfig.authToken) : undefined;
  function authMiddleware(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ): void {
    if (!expectedHash) {
      next(); // only reachable with MCP_HTTP_ALLOW_NO_AUTH=true
      return;
    }

    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Bearer token' });
      return;
    }

    if (!crypto.timingSafeEqual(sha256(authHeader.slice(7)), expectedHash)) {
      res.status(401).json({ error: 'Invalid token' });
      return;
    }

    next();
  }

  // Health check
  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      server: 'mcp-chatwoot',
      version: SERVER_VERSION,
      activeSessions: sessions.size,
      tools: gate.listTools().length,
    });
  });

  // MCP endpoint
  app.post('/mcp', authMiddleware, async (req, res) => {
    const sessionId = (req.headers['mcp-session-id'] as string) || crypto.randomUUID();

    let session = sessions.get(sessionId);
    if (!session) {
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => sessionId,
      });
      const server = createMcpServer(gate);
      await server.connect(transport);

      session = { transport, server, lastActivity: Date.now() };
      sessions.set(sessionId, session);
      logger.info(`New session: ${sessionId.slice(0, 8)}...`);
    }

    session.lastActivity = Date.now();

    try {
      await session.transport.handleRequest(req, res, req.body);
    } catch (error) {
      logger.error(`Session ${sessionId.slice(0, 8)} request error`, error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  });

  // Handle GET for SSE streams
  app.get('/mcp', authMiddleware, async (req, res) => {
    const sessionId = req.headers['mcp-session-id'] as string;
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (!session) {
      res.status(400).json({ error: 'No active session. Send POST /mcp first.' });
      return;
    }
    session.lastActivity = Date.now();
    try {
      await session.transport.handleRequest(req, res);
    } catch (error) {
      logger.error('SSE stream error', error);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal server error' });
      }
    }
  });

  // Handle DELETE for session cleanup
  app.delete('/mcp', authMiddleware, async (req, res) => {
    const sessionId = req.headers['mcp-session-id'] as string;
    const session = sessionId ? sessions.get(sessionId) : undefined;
    if (session) {
      await session.server.close();
      sessions.delete(sessionId);
      logger.info(`Session closed: ${sessionId.slice(0, 8)}...`);
    }
    res.status(200).json({ ok: true });
  });

  // Session cleanup interval
  setInterval(() => {
    const now = Date.now();
    for (const [id, session] of sessions) {
      if (now - session.lastActivity > SESSION_TIMEOUT) {
        session.server.close().catch(() => {});
        sessions.delete(id);
        logger.debug(`Session expired: ${id.slice(0, 8)}...`);
      }
    }
  }, 60_000).unref();

  const httpServer = createHttpServer(app);
  await listen(httpServer, serverConfig.port);
  logger.info(`HTTP server listening on port ${serverConfig.port}`);
  logger.info(`Health: http://localhost:${serverConfig.port}/health`);
  logger.info(`MCP:    http://localhost:${serverConfig.port}/mcp`);
  logger.info(`Tools:  ${gate.listTools().length} total`);

  let oauth: HttpServer | undefined;
  if (oauthConfig) {
    oauth = createOAuthServer(oauthConfig, registry, options.oauth);
    try {
      await listen(oauth, oauthConfig.port);
    } catch (error) {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      throw error;
    }
    httpServer.once('close', () => oauth?.close());
    logger.info(`OAuth listener on port ${oauthConfig.port}: ${oauthConfig.allowedTools.size} tools`);
  }

  return { main: httpServer, oauth };
}

/** Backwards compatible entry point: starts the listeners and returns the fixed-key one. */
export async function startHttpServer(): Promise<HttpServer> {
  return (await startHttpServers()).main;
}
