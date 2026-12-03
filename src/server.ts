import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { createToolRegistry } from './tools/registry.js';
import { createMcpServer, createToolGate } from './tools/gate.js';
import { logger } from './utils/logger.js';

export function createServer(): Server {
  const registry = createToolRegistry();
  const server = createMcpServer(createToolGate(registry));

  process.on('SIGINT', async () => {
    logger.info('Shutting down...');
    await server.close();
    process.exit(0);
  });

  return server;
}
