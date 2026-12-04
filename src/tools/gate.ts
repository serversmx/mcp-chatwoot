import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js';
import { logger } from '../utils/logger.js';
import { SERVER_VERSION } from '../utils/version.js';
import { isWriteTool, safeToolName } from '../oauth/audit.js';
import { validateToolArgs } from './input-guard.js';
import type { ToolRegistry } from './registry.js';

type ToolArgs = Record<string, unknown>;

export interface Denial {
  /** Short machine-readable code (audited). */
  reason: string;
  /** Message returned to the caller. */
  message: string;
}

/** Listener-specific hooks (the OAuth listener plugs its account/message rules and audit here). */
export interface GateHooks {
  /** Called with validated arguments, before dispatch. Return a Denial to reject the call. */
  authorize?(tool: Tool, args: ToolArgs): Denial | undefined;
  /** A call was rejected before reaching any handler. */
  onBlocked?(toolName: string, reason: string): void;
  /** The handler ran (or threw). May return a replacement result. */
  onResult?(tool: Tool, args: ToolArgs, result: CallToolResult | undefined): CallToolResult | void;
}

export interface GateOptions {
  /** Listener allowlist: the effective tool set is enabled buckets INTERSECT this set. */
  allowedTools?: ReadonlySet<string>;
  hooks?: GateHooks;
}

export interface ToolGate {
  /** Effective tools only. */
  listTools(): Tool[];
  callTool(name: string, rawArgs: ToolArgs | undefined): Promise<CallToolResult>;
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * The single place where a tool call is authorized, shared by every listener:
 * 1. the tool must be in the effective set (enabled buckets, plus the listener allowlist);
 * 2. arguments are validated (IDs and URL path segments);
 * 3. listener hooks may still deny the call (accounts, message mode);
 * 4. only then the handler runs (MCP_SAFE_MODE is enforced by the handlers themselves).
 */
export function createToolGate(registry: ToolRegistry, options: GateOptions = {}): ToolGate {
  const { allowedTools, hooks } = options;
  const effective = new Map<string, Tool>();
  for (const tool of registry.tools) {
    if (!(process.env.MCP_READ_ONLY === 'true' && isWriteTool(tool.name)) && (!allowedTools || allowedTools.has(tool.name))) effective.set(tool.name, tool);
  }
  const listed = [...effective.values()];

  return {
    listTools: () => listed,

    async callTool(name, rawArgs) {
      if (process.env.MCP_READ_ONLY === 'true' && isWriteTool(name)) {
        return errorResult('Blocked by MCP_READ_ONLY: write tools are disabled.');
      }
      const tool = effective.get(name);
      if (!tool) {
        hooks?.onBlocked?.(name, 'not_allowed');
        // Do not reveal whether a tool exists in a bucket this listener may not use.
        return errorResult(
          allowedTools && registry.names.has(name)
            ? `Tool not available: ${name.slice(0, 100)}`
            : registry.unavailableMessage(name),
        );
      }

      const checked = validateToolArgs(tool, rawArgs ?? {});
      if (!checked.ok) {
        hooks?.onBlocked?.(name, 'invalid_arguments');
        return errorResult(checked.message);
      }
      const args = checked.args;

      const denial = hooks?.authorize?.(tool, args);
      if (denial) {
        hooks?.onBlocked?.(name, denial.reason);
        return errorResult(denial.message);
      }

      let result: CallToolResult | undefined;
      try {
        result = await registry.execute(name, args);
      } catch (error) {
        logger.error(`Tool error: ${name}`, error);
        result = undefined;
      }
      const replaced = hooks?.onResult?.(tool, args, result);
      if (replaced) return replaced;
      return result ?? errorResult('Internal error while running the tool.');
    },
  };
}

/** Builds an MCP Server whose tools/list and tools/call go through the gate. */
export function createMcpServer(gate: ToolGate): Server {
  const server = new Server(
    { name: 'mcp-chatwoot', version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: gate.listTools() }));
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    logger.info(`Tool call: ${safeToolName(name)}`);
    return gate.callTool(name, args as ToolArgs | undefined);
  });
  server.onerror = (error) => {
    logger.error('MCP Server error', error);
  };
  return server;
}
