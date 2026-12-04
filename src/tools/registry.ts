import { isWriteTool } from '../oauth/audit.js';
import type { CallToolResult, Tool } from '@modelcontextprotocol/sdk/types.js';
import { ChatwootClient } from '../api/client.js';
import { ChatwootPublicClient } from '../api/public-client.js';
import { ChatwootPlatformClient } from '../api/platform-client.js';
import { getChatwootConfig, getPlatformConfig, getBucketConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';
import { tools as coreTools } from './definitions.js';
import { handleToolCall } from './handlers.js';
import { publicTools } from './public/definitions.js';
import { handlePublicToolCall } from './public/handlers.js';
import { platformTools } from './platform/definitions.js';
import { handlePlatformToolCall } from './platform/handlers.js';
import { enterpriseTools } from './enterprise/definitions.js';
import { handleEnterpriseToolCall } from './enterprise/handlers.js';
import { helpCenterTools } from './helpcenter/definitions.js';
import { handleHelpCenterToolCall } from './helpcenter/handlers.js';

type ToolArgs = Record<string, unknown>;

export interface ToolRegistry {
  /** Tools of the enabled buckets, in registration order. */
  readonly tools: readonly Tool[];
  /** Names of the enabled tools. */
  readonly names: ReadonlySet<string>;
  /** CHATWOOT_ACCOUNT_ID, used when a call omits account_id. */
  readonly defaultAccountId: number | undefined;
  /** Why a tool is not available (disabled bucket or unknown). */
  unavailableMessage(name: string): string;
  /** Runs an enabled tool. Authorization and input validation happen before this (see gate.ts). */
  execute(name: string, args: ToolArgs): Promise<CallToolResult>;
}

function errorText(text: string): CallToolResult {
  return { content: [{ type: 'text', text }], isError: true };
}

/**
 * Builds the tools of the enabled buckets and the routing to their handlers. Disabled buckets
 * contribute no tools and their handlers are unreachable (both for listing and for calling).
 */
export function createToolRegistry(): ToolRegistry {
  const config = getChatwootConfig();
  const client = new ChatwootClient(config);
  const buckets = getBucketConfig();

  const tools: Tool[] = [...coreTools];

  let publicClient: ChatwootPublicClient | null = null;
  if (buckets.publicApi) {
    publicClient = new ChatwootPublicClient(config.baseUrl);
    tools.push(...publicTools);
    logger.info(`Public API bucket enabled: ${publicTools.length} tools`);
  }

  let platformClient: ChatwootPlatformClient | null = null;
  if (buckets.platformApi) {
    const platformConfig = getPlatformConfig();
    if (platformConfig) {
      platformClient = new ChatwootPlatformClient(platformConfig);
      tools.push(...platformTools);
      logger.info(`Platform API bucket enabled: ${platformTools.length} tools (safe_mode=${buckets.platformSafeMode})`);
    } else {
      logger.warn('MCP_ENABLE_PLATFORM_API=true but CHATWOOT_PLATFORM_API_TOKEN is not set - Platform bucket disabled');
    }
  }

  if (buckets.enterprise) {
    tools.push(...enterpriseTools);
    logger.info(`Enterprise bucket enabled: ${enterpriseTools.length} tools`);
  }

  if (buckets.helpCenter) {
    tools.push(...helpCenterTools);
    logger.info(`Help Center bucket enabled: ${helpCenterTools.length} tools`);
  }

  const names = new Set(tools.map((t) => t.name));
  const publicNames = new Set(publicTools.map((t) => t.name));
  const platformNames = new Set(platformTools.map((t) => t.name));
  const enterpriseNames = new Set(enterpriseTools.map((t) => t.name));
  const helpCenterNames = new Set(helpCenterTools.map((t) => t.name));

  return {
    tools,
    names,
    defaultAccountId: config.accountId,

    unavailableMessage(name) {
      if (publicNames.has(name)) return 'Public API bucket is not enabled. Set MCP_ENABLE_PUBLIC_API=true.';
      if (platformNames.has(name)) {
        return 'Platform API bucket is not enabled. Set MCP_ENABLE_PLATFORM_API=true and CHATWOOT_PLATFORM_API_TOKEN.';
      }
      if (enterpriseNames.has(name)) return 'Enterprise bucket is not enabled. Set MCP_ENABLE_ENTERPRISE=true.';
      if (helpCenterNames.has(name)) return 'Help Center bucket is not enabled. Set MCP_ENABLE_HELP_CENTER=true.';
      return `Unknown tool: ${name.slice(0, 100)}`;
    },

    async execute(name, args) {
      if (process.env.MCP_READ_ONLY === 'true' && isWriteTool(name)) return errorText('Blocked by MCP_READ_ONLY: write tools are disabled.');
      if (!names.has(name)) return errorText(this.unavailableMessage(name));
      if (publicNames.has(name)) return handlePublicToolCall(publicClient!, name, args);
      if (platformNames.has(name)) {
        return handlePlatformToolCall(platformClient!, name, args, buckets.platformSafeMode);
      }
      const safeMode = process.env.MCP_SAFE_MODE === 'true';
      if (enterpriseNames.has(name)) return handleEnterpriseToolCall(client, name, args, safeMode);
      if (helpCenterNames.has(name)) return handleHelpCenterToolCall(client, name, args, safeMode);
      return handleToolCall(client, name, args);
    },
  };
}
