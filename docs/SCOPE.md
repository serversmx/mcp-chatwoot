# mcp-chatwoot — Scope (v0.7.0)

## What This Project Covers

### API Coverage (5 Buckets, 156 Tools)

| Bucket | Tools | Enable Flag | Auth | Safe Mode |
|--------|------:|-------------|------|-----------|
| **Core** | 100 | Always on | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (22 blocked) |
| **Public** | 12 | `MCP_ENABLE_PUBLIC_API=true` | `inbox_identifier` (no token) | N/A |
| **Platform** | 17 | `MCP_ENABLE_PLATFORM_API=true` | `CHATWOOT_PLATFORM_API_TOKEN` | `MCP_PLATFORM_SAFE_MODE` (11 blocked) |
| **Enterprise** | 8 | `MCP_ENABLE_ENTERPRISE=true` | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (3 blocked) |
| **Help Center** | 19 | `MCP_ENABLE_HELP_CENTER=true` | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (5 blocked) |

### Transport
- **STDIO** — For Claude Desktop, Claude Code, and other MCP-compatible clients
- **HTTP/SSE** — Streamable HTTP transport for remote access and multi-client scenarios. Requires `AUTH_TOKEN` (the server refuses to start without it unless `MCP_HTTP_ALLOW_NO_AUTH=true`). Disabled buckets are neither listed nor callable.
- **Optional OAuth listener** (`OAUTH_*`, separate `OAUTH_PORT`) — JWT access tokens only, for claude.ai / ChatGPT. Never accepts `AUTH_TOKEN`; the fixed-key listener never accepts JWTs. Tool profile, account allowlist and message mode are configuration. See the README section "OAuth listener".

### Capabilities
- 156 MCP tools across 5 API buckets
- Multi-account support (optional `account_id` on every Application API tool)
- Dual safe mode: Application (`MCP_SAFE_MODE`) + Platform (`MCP_PLATFORM_SAFE_MODE`)
- Session management for HTTP mode with automatic cleanup

## Bucket Details

### Core (100 tools — 20 categories)

| # | Category | Tools | Read | Write | Delete |
|---|----------|-------|------|-------|--------|
| 1 | Health | 1 | 1 | — | — |
| 1b | Guides & aggregates (`get_guide`, `count_conversations`) | 2 | 2 | — | — |
| 2 | Contacts (incl. contactable inboxes) | 10 | 6 | 2 | 2 |
| 3 | Contact Labels | 2 | 1 | 1 | — |
| 4 | Conversations (incl. custom attrs) | 13 | 5 | 7 | 1 |
| 5 | Messages | 3 | 1 | 1 | 1 |
| 6 | Agents | 2 | 2 | — | — |
| 7 | Teams | 9 | 3 | 4 | 2 |
| 8 | Inboxes (incl. agent bot, message templates) | 4 | 4 | — | — |
| 9 | Inbox Members | 4 | 1 | 2 | 1 |
| 10 | Labels | 4 | 1 | 2 | 1 |
| 11 | Canned Responses | 4 | 1 | 2 | 1 |
| 12 | Reports (v2) | 7 | 7 | — | — |
| 13 | Webhooks | 4 | 1 | — | 3 |
| 14 | Custom Attributes | 5 | 2 | 2 | 1 |
| 15 | Automation Rules | 5 | 2 | 2 | 1 |
| 16 | Custom Filters | 5 | 2 | 2 | 1 |
| 17 | Integrations | 1 | 1 | — | — |
| 18 | Profile | 1 | 1 | — | — |
| 19 | Companies | 14 | 8 | 3 | 3 |

**Totals**: 100 tools (52 read, 30 write, 18 delete/destructive)
Notes: `filter_*` (POST) is counted as write; the delete column matches the `MCP_SAFE_MODE` core list (includes `merge_contacts`, `create_webhook`, `update_webhook`).

### Public (12 tools)
Widget/client-facing API. Auth via `inbox_identifier` + `contact_identifier`.

| Category | Tools |
|----------|-------|
| Contacts | `public_create_contact`, `public_get_contact`, `public_update_contact` |
| Conversations | `public_create_conversation`, `public_list_conversations`, `public_get_conversation`, `public_resolve_conversation`, `public_toggle_typing`, `public_update_last_seen` |
| Messages | `public_create_message`, `public_list_messages`, `public_update_message` |

### Platform (17 tools)
Super-admin operations. Separate `CHATWOOT_PLATFORM_API_TOKEN`.

| Category | Tools |
|----------|-------|
| Accounts | `platform_create_account`, `platform_get_account`, `platform_update_account`, `platform_delete_account` |
| Agent Bots | `platform_list_agent_bots`, `platform_create_agent_bot`, `platform_get_agent_bot`, `platform_update_agent_bot`, `platform_delete_agent_bot` |
| Users | `platform_create_user`, `platform_get_user`, `platform_update_user`, `platform_delete_user`, `platform_get_user_sso_link` |
| Account Users | `platform_list_account_users`, `platform_create_account_user`, `platform_delete_account_user` |

### Enterprise (8 tools)
Admin and Enterprise-only endpoints.

| Category | Tools |
|----------|-------|
| Audit Logs | `enterprise_list_audit_logs` |
| Reporting Events | `enterprise_get_account_reporting_events`, `enterprise_get_conversation_reporting_events` |
| Account Agent Bots | `enterprise_list_agent_bots`, `enterprise_get_agent_bot`, `enterprise_create_agent_bot`, `enterprise_update_agent_bot`, `enterprise_delete_agent_bot` |

### Help Center (19 tools)
Knowledge base management.

| Category | Tools |
|----------|-------|
| Portals | `helpcenter_list_portals`, `helpcenter_create_portal`, `helpcenter_get_portal`, `helpcenter_update_portal`, `helpcenter_delete_portal`, `helpcenter_remove_portal_locale` |
| Articles | `helpcenter_list_articles`, `helpcenter_create_article`, `helpcenter_get_article`, `helpcenter_update_article`, `helpcenter_delete_article`, `helpcenter_bulk_update_articles_status`, `helpcenter_bulk_update_articles_category`, `helpcenter_bulk_delete_articles` |
| Categories | `helpcenter_list_categories`, `helpcenter_create_category`, `helpcenter_get_category`, `helpcenter_update_category`, `helpcenter_delete_category` |

## Safe Mode — Blocked Tools

### MCP_SAFE_MODE=true (30 tools)

**Core (22, plus `update_agent_bot` when it sets a non-empty outgoing_url or avatar/type/config)**:
`delete_contact`, `delete_message`, `delete_team`, `delete_label`, `delete_canned_response`, `delete_webhook`, `delete_custom_attribute`, `delete_automation_rule`, `delete_custom_filter`, `remove_inbox_agents`, `remove_team_members`, `merge_contacts`, `create_webhook`, `update_webhook`, `delete_conversation_custom_attributes`, `delete_company`, `delete_company_custom_attributes`, `remove_company_contact`, `set_inbox_agent_bot`, `create_dashboard_app`, `update_dashboard_app`, `delete_dashboard_app`

**Enterprise (3; `enterprise_update_agent_bot` only when it sets a non-empty outgoing_url or avatar/type/config, like `update_agent_bot`)**:
`enterprise_create_agent_bot`, `enterprise_update_agent_bot`, `enterprise_delete_agent_bot`

**Help Center (5)**:
`helpcenter_delete_portal`, `helpcenter_delete_article`, `helpcenter_delete_category`, `helpcenter_bulk_delete_articles`, `helpcenter_remove_portal_locale` (also deletes every article and category in that locale)

### MCP_PLATFORM_SAFE_MODE=true (11 tools, default ON)

`platform_create_account`, `platform_update_account`, `platform_delete_account`, `platform_create_agent_bot`, `platform_update_agent_bot`, `platform_delete_agent_bot`, `platform_create_user`, `platform_update_user`, `platform_delete_user`, `platform_create_account_user`, `platform_delete_account_user`

## What This Project Does NOT Cover

### Not Supported
- **File attachments** — Messages with binary attachments require multipart upload, not practical for MCP
- **Real-time events** — Chatwoot WebSocket events are not exposed; use webhooks instead

### Excluded Application API Endpoints

| Category | Endpoints | Reason |
|----------|-----------|--------|
| Agents CRUD | POST/PATCH/DELETE | Admin operation — risky for AI automation |
| Inboxes Create/Update | POST/PATCH | Complex channel-specific configuration |
| Integration Hooks CRUD | POST/PATCH/DELETE | Platform-level config modifications |
| Contact Inboxes Create | POST | Rarely needed, complex association |
| Account Users | All | Super-admin, security-sensitive |
| CSAT Survey | GET | Niche, low demand |
| Inbox Agent Bot Set | POST | Modifies inbox automation config |

## Conventions

### Tool Naming
- Core tools: `verb_noun` (e.g., `list_contacts`, `get_team`)
- Bucket tools: `{bucket}_verb_noun` (e.g., `public_create_contact`, `platform_get_account`)
- Valid bucket prefixes: `public_`, `platform_`, `enterprise_`, `helpcenter_`
- All names use snake_case

### ID Parameters
- All entity IDs use `*_id` suffix: `contact_id`, `conversation_id`, `team_id`, `inbox_id`, etc.
- `account_id` is optional when `CHATWOOT_ACCOUNT_ID` is set; required on every call when it is not

### HTTP Methods
- `list_*` / `get_*` / `search_*` → GET
- `create_*` / `send_*` / `add_*` / `assign_*` / `merge_*` / `set_*` / `filter_*` → POST
- `update_*` → PATCH
- `delete_*` / `remove_*` → DELETE

### API Versions
- All tools use API v1 except Reports (7 tools) which use API v2
- Public API: `/public/api/v1/inboxes/{inbox_identifier}/...`
- Platform API: `/platform/api/v1/...`

### Error Handling
- All API errors return `isError: true` with status code and message
- Unknown tools return `isError: true` with `Unknown tool: {name}`
- Safe mode blocked tools return `isError: true` with tool name, flag, and how to unblock

## Unreleased support-bot additions

15 new core tools bring the core to 115 and all buckets to 171. See [contracts and version evidence](BOT_DIAGNOSTICS.md). `MCP_READ_ONLY=true` hides/blocks every write across buckets; safe mode blocks the destructive and customer-redirecting operations. `update_agent_bot` and `enterprise_update_agent_bot` share one policy: name/description edits and clearing `outgoing_url` (empty string) stay allowed, while setting a non-empty `outgoing_url` (or avatar/type/config) is blocked, because that URL redirects every message of the bot's inboxes. Removing a bot from an inbox (`remove_inbox_agent_bot`) stays allowed (it stops a bot that answers twice); assigning one (`set_inbox_agent_bot`), creating a bot and `create_dashboard_app`/`update_dashboard_app`/`delete_dashboard_app` (their URL receives conversation context) are blocked. All tools declare MCP read/write annotations; `destructiveHint` is set only for deletes, sends to a customer and customer-facing configuration (bots, webhooks, automations, dashboard apps, canned responses). Use read-only mode to prohibit every write.
