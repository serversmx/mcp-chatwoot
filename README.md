# mcp-chatwoot

[![Release](https://img.shields.io/github/v/release/serversmx/mcp-chatwoot?label=release&color=brightgreen)](https://github.com/serversmx/mcp-chatwoot/releases)
[![License](https://img.shields.io/github/license/serversmx/mcp-chatwoot?color=blue)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/typescript-5.9-blue?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Docker](https://img.shields.io/github/actions/workflow/status/serversmx/mcp-chatwoot/docker-publish.yml?label=docker&logo=docker)](https://github.com/serversmx/mcp-chatwoot/actions/workflows/docker-publish.yml)
[![GHCR](https://img.shields.io/badge/ghcr.io-mcp--chatwoot-2496ED?logo=docker&logoColor=white)](https://github.com/serversmx/mcp-chatwoot/pkgs/container/mcp-chatwoot)
[![MCP](https://img.shields.io/badge/MCP-compatible-8A2BE2)](https://modelcontextprotocol.io)
[![Tools](https://img.shields.io/badge/tools-171-orange)](#buckets-overview)
[![Tests](https://img.shields.io/badge/tests-636%20total-success)](#development)

MCP (Model Context Protocol) server for [Chatwoot](https://www.chatwoot.com/) — manage conversations, contacts, messages, agents, teams, and more through AI tools.

## Features

- **171 tools** covering Chatwoot's Application, Public, Platform, Enterprise, and Help Center APIs
- **Modular buckets**: Each API group is opt-in with environment flags
- **Multi-account**: All tools accept an optional `account_id` to target any account
- **Dual transport**: STDIO (Claude Desktop, Claude Code) and Streamable HTTP at `/mcp` (remote access)
- **Credential filtering**: tokens, secrets and channel credentials returned by Chatwoot are stripped before they reach the model
- **Docker ready**: Multi-stage build with health checks
- **Session management**: Multi-session HTTP with automatic cleanup
- **Safe mode**: Block destructive operations at both Application and Platform API levels
- **Tested**: Vitest + nock with 636 tests, run in CI on Node 20 and 22

### Buckets Overview

| Bucket | Tools | Enable Flag | Auth | Safe Mode |
|--------|------:|-------------|------|-----------|
| **Core** | 115 | Always on | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (30 blocked with the other buckets: 22 core); `MCP_READ_ONLY` (all writes) |
| **Public** | 12 | `MCP_ENABLE_PUBLIC_API=true` | `inbox_identifier` | N/A |
| **Platform** | 17 | `MCP_ENABLE_PLATFORM_API=true` | `CHATWOOT_PLATFORM_API_TOKEN` | `MCP_PLATFORM_SAFE_MODE` (11 blocked) |
| **Enterprise** | 8 | `MCP_ENABLE_ENTERPRISE=true` | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (3 blocked) |
| **Help Center** | 19 | `MCP_ENABLE_HELP_CENTER=true` | `CHATWOOT_API_TOKEN` | `MCP_SAFE_MODE` (5 blocked) |

### Core Tools (115 — always enabled)

| Category | Tools |
|----------|-------|
| **Health** | `chatwoot_health` |
| **Guides & aggregates** | `get_guide` (short usage guides: multi-account, filters, pagination, reports, safe mode, workflows), `count_conversations` (counts by status, inbox or age from response meta) |
| **Contacts** | `list_contacts`, `get_contact`, `create_contact`, `update_contact`, `delete_contact`, `search_contacts`, `filter_contacts`, `get_contact_conversations`, `merge_contacts`, `get_contactable_inboxes` |
| **Contact Labels** | `get_contact_labels`, `add_labels_to_contact` |
| **Conversations** | `list_conversations` (supports `sort_by`), `get_conversation`, `create_conversation`, `update_conversation_status`, `assign_conversation`, `add_labels_to_conversation`, `get_conversation_labels`, `set_conversation_priority`, `get_conversation_counts`, `filter_conversations` (supports `sort_by`), `set_conversation_custom_attributes`, `delete_conversation_custom_attributes`, `get_conversation_unread_counts` |
| **Companies** | `list_companies`, `search_companies`, `get_company`, `create_company`, `update_company`, `delete_company`, `delete_company_custom_attributes`, `list_company_contacts`, `search_company_contacts`, `add_company_contact`, `remove_company_contact`, `list_company_conversations`, `filter_company_conversations`, `list_company_notes` |
| **Bot diagnostics & operations** | `list_agent_bots`, `get_agent_bot`, `update_agent_bot`, `set_inbox_agent_bot`, `remove_inbox_agent_bot`, `get_conversation_transcript`, `search_messages`, `download_message_attachment`, `send_message_attachment` |
| **Dashboard apps** | `list_dashboard_apps`, `create_dashboard_app`, `update_dashboard_app`, `delete_dashboard_app` |
| **CSAT** | `list_csat_responses`, `get_csat_metrics` |
| **Messages** | `send_message` (supports `in_reply_to`), `list_messages`, `delete_message` |
| **Agents** | `list_agents`, `get_agent` |
| **Teams** | `list_teams`, `get_team`, `get_team_members`, `create_team`, `update_team`, `delete_team`, `add_team_members`, `update_team_members`, `remove_team_members` |
| **Inboxes** | `list_inboxes`, `get_inbox`, `get_inbox_agent_bot`, `list_message_templates` |
| **Inbox Members** | `list_inbox_agents`, `add_inbox_agents`, `update_inbox_agents`, `remove_inbox_agents` |
| **Labels** | `list_labels`, `create_label`, `update_label`, `delete_label` |
| **Canned Responses** | `list_canned_responses`, `create_canned_response`, `update_canned_response`, `delete_canned_response` |
| **Reports** (v2) | `get_account_report`, `get_report_summary`, `get_conversation_statistics`, `get_conversation_metrics`, `get_first_response_time_report`, `get_inbox_label_matrix_report`, `get_outgoing_messages_report` |
| **Webhooks** | `list_webhooks`, `create_webhook`, `update_webhook`, `delete_webhook` |
| **Custom Attributes** | `list_custom_attributes`, `get_custom_attribute`, `create_custom_attribute`, `update_custom_attribute`, `delete_custom_attribute` |
| **Automation Rules** | `list_automation_rules`, `get_automation_rule`, `create_automation_rule`, `update_automation_rule`, `delete_automation_rule` |
| **Custom Filters** | `list_custom_filters`, `get_custom_filter`, `create_custom_filter`, `update_custom_filter`, `delete_custom_filter` |
| **Integrations** | `list_integrations` |
| **Profile** | `get_profile` |

### Public API Tools (12 — `MCP_ENABLE_PUBLIC_API=true`)

Widget/client-facing API using `inbox_identifier` + `contact_identifier` for auth.

| Category | Tools |
|----------|-------|
| **Contacts** | `public_create_contact`, `public_get_contact`, `public_update_contact` |
| **Conversations** | `public_create_conversation`, `public_list_conversations`, `public_get_conversation`, `public_resolve_conversation`, `public_toggle_typing`, `public_update_last_seen` |
| **Messages** | `public_create_message`, `public_list_messages`, `public_update_message` |

### Platform API Tools (17 — `MCP_ENABLE_PLATFORM_API=true`)

Super-admin operations. Requires separate `CHATWOOT_PLATFORM_API_TOKEN`. See [docs/PLATFORM_SECURITY.md](docs/PLATFORM_SECURITY.md).

| Category | Tools |
|----------|-------|
| **Accounts** | `platform_create_account`, `platform_get_account`, `platform_update_account`, `platform_delete_account` |
| **Agent Bots** | `platform_list_agent_bots`, `platform_create_agent_bot`, `platform_get_agent_bot`, `platform_update_agent_bot`, `platform_delete_agent_bot` |
| **Users** | `platform_create_user`, `platform_get_user`, `platform_update_user`, `platform_delete_user`, `platform_get_user_sso_link` |
| **Account Users** | `platform_list_account_users`, `platform_create_account_user`, `platform_delete_account_user` |

### Enterprise Tools (8 — `MCP_ENABLE_ENTERPRISE=true`)

Admin and Enterprise-only endpoints. See [docs/ENTERPRISE.md](docs/ENTERPRISE.md).

| Category | Tools |
|----------|-------|
| **Audit Logs** | `enterprise_list_audit_logs` |
| **Reporting Events** | `enterprise_get_account_reporting_events`, `enterprise_get_conversation_reporting_events` |
| **Account Agent Bots** | `enterprise_list_agent_bots`, `enterprise_get_agent_bot`, `enterprise_create_agent_bot`, `enterprise_update_agent_bot`, `enterprise_delete_agent_bot` |

### Help Center Tools (19 — `MCP_ENABLE_HELP_CENTER=true`)

Knowledge base management for portals, articles, and categories.

| Category | Tools |
|----------|-------|
| **Portals** | `helpcenter_list_portals`, `helpcenter_create_portal`, `helpcenter_get_portal`, `helpcenter_update_portal`, `helpcenter_delete_portal`, `helpcenter_remove_portal_locale` |
| **Articles** | `helpcenter_list_articles`, `helpcenter_create_article`, `helpcenter_get_article`, `helpcenter_update_article`, `helpcenter_delete_article`, `helpcenter_bulk_update_articles_status`, `helpcenter_bulk_update_articles_category`, `helpcenter_bulk_delete_articles` |
| **Categories** | `helpcenter_list_categories`, `helpcenter_create_category`, `helpcenter_get_category`, `helpcenter_update_category`, `helpcenter_delete_category` |

## How it looks

Real output from the server, using demo data.

| Connect | Multi-account | Safety |
|---|---|---|
| ![Registering the server in Claude Code](docs/images/setup.png) | ![Listing accounts and querying one of them](docs/images/multi-account.png) | ![Credentials stripped and destructive tools blocked](docs/images/safety.png) |

## Quick Start

> **Distribution:** Docker image on GHCR (`ghcr.io/serversmx/mcp-chatwoot`) or from source. This project is **not published on npm**; the `mcp-chatwoot` package on npm is unrelated to it.

### Option A: Docker (recommended for production)

```bash
docker run -d \
  -e CHATWOOT_BASE_URL=https://your-chatwoot.com \
  -e CHATWOOT_API_TOKEN=your_token \
  -e MCP_MODE=http \
  -e AUTH_TOKEN=your_secret \
  -p 3000:3000 \
  ghcr.io/serversmx/mcp-chatwoot:latest

curl http://localhost:3000/health
```

### Option B: Local install

#### 1. Clone and build

```bash
git clone https://github.com/serversmx/mcp-chatwoot.git
cd mcp-chatwoot
npm ci
npm run build
```

#### 2. Configure

```bash
cp .env.example .env
# Edit .env with your Chatwoot credentials:
#   CHATWOOT_BASE_URL=https://your-chatwoot.com
#   CHATWOOT_ACCOUNT_ID=1    (optional — omit to require account_id per tool call)
#   CHATWOOT_API_TOKEN=your_token
```

**Where to find your API token**: In Chatwoot, go to Profile Settings → Access Token.

#### 3. Run

**STDIO mode**: normally your MCP client starts the server for you (see [Connecting a client](#connecting-a-client)). To run it by hand:
```bash
npm start
```

**HTTP mode** (for remote access):
```bash
MCP_MODE=http AUTH_TOKEN=your_secret npm start
```

## Connecting a client

### Claude Code (local, STDIO)

```bash
claude mcp add chatwoot --scope user \
  -e CHATWOOT_BASE_URL=https://your-chatwoot.com \
  -e CHATWOOT_API_TOKEN=your_api_token \
  -e MCP_SAFE_MODE=true \
  -- node /absolute/path/to/mcp-chatwoot/dist/index.js

claude mcp list   # chatwoot: ... ✔ Connected
```

The tools are loaded when a new Claude Code session starts.

### Claude Desktop (local, STDIO)

Edit `claude_desktop_config.json`. On macOS it is in `~/Library/Application Support/Claude/`, and on Windows in `%APPDATA%\Claude\`. Then restart Claude Desktop:

```json
{
  "mcpServers": {
    "chatwoot": {
      "command": "node",
      "args": ["/absolute/path/to/mcp-chatwoot/dist/index.js"],
      "env": {
        "CHATWOOT_BASE_URL": "https://your-chatwoot.com",
        "CHATWOOT_API_TOKEN": "your_api_token",
        "MCP_SAFE_MODE": "true"
      }
    }
  }
}
```

### Remote server (Streamable HTTP)

Run the server with `MCP_MODE=http`, using Docker or `npm start`, and connect your client to `https://your-host/mcp` with a Bearer token:

```bash
claude mcp add --transport http chatwoot https://your-host/mcp \
  --header "Authorization: Bearer your_secret"
```

> ⚠️ `AUTH_TOKEN` is **required** in HTTP mode: the server refuses to start without it. To run without authentication anyway (not recommended, for example behind a proxy that authenticates), set `MCP_HTTP_ALLOW_NO_AUTH=true` explicitly; a warning is logged. `GET /health` is always public. To let claude.ai or ChatGPT in with OAuth, see [OAuth listener](#oauth-listener-claudeai--chatgpt).

> **Note**: `CHATWOOT_ACCOUNT_ID` is optional. When omitted, each tool call requires `account_id` as a parameter, enabling multi-account usage from a single instance (see [Multi-Account Support](#multi-account-support)).

### Enabling Optional Buckets

```json
{
  "mcpServers": {
    "chatwoot": {
      "command": "node",
      "args": ["/path/to/mcp-chatwoot/dist/index.js"],
      "env": {
        "CHATWOOT_BASE_URL": "https://your-chatwoot.com",
        "CHATWOOT_API_TOKEN": "your_api_token",
        "MCP_ENABLE_PUBLIC_API": "true",
        "MCP_ENABLE_ENTERPRISE": "true",
        "MCP_ENABLE_HELP_CENTER": "true",
        "MCP_ENABLE_PLATFORM_API": "true",
        "CHATWOOT_PLATFORM_API_TOKEN": "your_platform_token"
      }
    }
  }
}
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `CHATWOOT_BASE_URL` | Yes | — | Chatwoot instance URL |
| `CHATWOOT_ACCOUNT_ID` | No | — | Default account ID (if omitted, `account_id` required per tool call) |
| `CHATWOOT_API_TOKEN` | Yes | — | Application API access token |
| `MCP_MODE` | No | `stdio` | Transport mode: `stdio` or `http` |
| `PORT` | No | `3000` | HTTP server port |
| `AUTH_TOKEN` | Yes (HTTP mode) | — | Bearer token for the HTTP listener. HTTP mode refuses to start without it unless `MCP_HTTP_ALLOW_NO_AUTH=true` |
| `MCP_HTTP_ALLOW_NO_AUTH` | No | `false` | `true` allows HTTP mode without `AUTH_TOKEN` (open endpoint, not recommended) |
| `OAUTH_*` | No | — | Optional OAuth listener for claude.ai / ChatGPT, see [OAuth listener](#oauth-listener-claudeai--chatgpt) |
| `LOG_LEVEL` | No | `info` | Log level: `debug`, `info`, `warn`, `error` |
| `MCP_READ_ONLY` | No | `false` | Hide and block every write tool in every bucket |
| `MCP_ATTACHMENTS_DIR` | No | unset (disabled) | Canonical dedicated local directory. Files live in one subdirectory per Chatwoot account (`<dir>/<account_id>/`, created `0700` on download); download and send only touch the subdirectory of the call's account, direct child files only |
| `MCP_ATTACHMENT_MAX_BYTES` | No | `10485760` | Attachment cap, 1..104857600 bytes |
| `MCP_ATTACHMENT_PUBLIC_ORIGIN` | No | unset | Origin Chatwoot uses in the links it generates (e.g. `https://chat.example.com`) when `CHATWOOT_BASE_URL` is an internal URL such as `http://chatwoot-web:3000`. A download link pointing to it is requested against `CHATWOOT_BASE_URL` |
| `MCP_ATTACHMENT_STORAGE_HOSTS` | No | empty | Comma-separated hostnames (optionally `host:port`) of external storage/CDN (S3, ...) that attachment redirects may reach. Entries are normalized like destinations (lower case, no trailing dot, default port `:443`/`:80` accepted); an invalid entry stops the server at startup. Empty = redirects may only stay on the Chatwoot origin |
| `MCP_ALLOW_PRIVATE_URLS` | No | `false` | `true` allows loopback, link-local, private-range and internal hosts in agent bot `outgoing_url` and dashboard app URLs (rejected by default). Names are also resolved (A and AAAA, 3 s) and rejected if they resolve to such an address or cannot be resolved; this is a partial defense (Chatwoot makes the request, DNS can change later). With a slow DNS the check may reject legitimate destinations after 3 s: set this to `true` as the way out (it also disables the private-range protection) |
| `MCP_TRANSCRIPT_TIME_BUDGET_MS` | No | `20000` | Total time budget of `get_conversation_transcript`; each request is cancelled when the remaining budget runs out |
| `MCP_SAFE_MODE` | No | `false` | Block destructive Application API operations |
| `MCP_ENABLE_PUBLIC_API` | No | `false` | Enable Public/Client API tools (12) |
| `MCP_ENABLE_PLATFORM_API` | No | `false` | Enable Platform API tools (17) |
| `CHATWOOT_PLATFORM_API_TOKEN` | No | — | Platform App API token (required if Platform enabled) |
| `MCP_PLATFORM_SAFE_MODE` | No | `true` | Block Platform API writes/deletes |
| `MCP_ENABLE_ENTERPRISE` | No | `false` | Enable Enterprise/Niche tools (8) |
| `MCP_ENABLE_HELP_CENTER` | No | `false` | Enable Help Center tools (19) |
| `MCP_DEFAULT_VERBOSE` | No | `false` | Make list tools return the full Chatwoot object unless a call passes `verbose: false` |

## OAuth listener (claude.ai / ChatGPT)

HTTP mode can run a **second listener** in the same process so that claude.ai and ChatGPT can use the server with your identity provider's user (OAuth 2.1 access tokens, JWT, for example issued by Logto). It is **closed by default**: if no `OAUTH_*` variable is set, the listener does not exist.

| Listener | Port | Accepts | Never accepts |
|----------|------|---------|---------------|
| Fixed key (existing) | `PORT` (3000) | `AUTH_TOKEN` bearer | JWTs |
| OAuth (optional) | `OAUTH_PORT` | JWT access tokens | `AUTH_TOKEN` |

There is no fallback between them. If any `OAUTH_*` variable is set and any required one is missing or invalid, the process **refuses to start**, and it validates everything before opening any port.

```dotenv
OAUTH_ISSUER=https://auth.example.com/oidc
OAUTH_JWKS_URL=https://auth.example.com/oidc/jwks
OAUTH_RESOURCE=https://mcp.example.com/mcp
OAUTH_SCOPE=mcp:access
OAUTH_ALLOWED_SUBJECTS=your-user-id
OAUTH_ALLOWED_CLIENT_IDS=your-oauth-client-id
OAUTH_ALLOWED_ACCOUNTS=1
OAUTH_ALLOWED_TOOLS=get_conversation,list_conversations,send_message
OAUTH_PORT=3001
# Optional
OAUTH_JWT_ALGORITHMS=ES384        # ES256, ES384 (default) or RS256
OAUTH_MESSAGE_MODE=private_only   # private_only (default) or outgoing
```

| Variable | Required | Description |
|----------|----------|-------------|
| `OAUTH_ISSUER` | Yes | Exact `iss` of the tokens. `https`, no credentials, query or fragment. |
| `OAUTH_RESOURCE` | Yes | Exact `aud` of the tokens: an `https` URL whose path is exactly `/mcp`. |
| `OAUTH_SCOPE` | Yes | One scope token that must be in the `scope` claim (for example `mcp:access`). |
| `OAUTH_JWKS_URL` | Yes | Signing keys. Either `https` on the same origin as the issuer, or `http` to a single-label internal host name (no dots, for example `http://idp-internal:3001/oidc/jwks`). Redirects are never followed; 10 s deadline, 64 KiB maximum. |
| `OAUTH_ALLOWED_SUBJECTS` | Yes | Comma list of allowed `sub` values. |
| `OAUTH_ALLOWED_CLIENT_IDS` | Yes | Comma list of allowed `client_id` / `azp` values. |
| `OAUTH_ALLOWED_TOOLS` | Yes | Comma list of the tools this listener may expose. Checked at startup against the tools that are really registered (enabled buckets); an unknown name aborts startup. `public_*`, `platform_*` and `create_conversation` are refused even if listed: the account allowlist and the message mode cannot be enforced on them. With `OAUTH_MESSAGE_MODE=private_only` every write tool other than `send_message` is refused too (status changes, assignment or labels can reach customers indirectly through CSAT surveys or automation rules). |
| `OAUTH_ALLOWED_ACCOUNTS` | Yes | Comma list of Chatwoot account IDs (positive integers) reachable through this listener. |
| `OAUTH_PORT` | Yes | Port of the OAuth listener (1-65535, different from `PORT`). |
| `OAUTH_JWT_ALGORITHMS` | No | Allowed signing algorithms: `ES256`, `ES384` (default), `RS256`. |
| `OAUTH_MESSAGE_MODE` | No | Applies to `send_message` on this listener only. `private_only` (default) accepts only private notes; `outgoing` accepts replies to the customer and private notes. `message_type: incoming` is always rejected. |

Lists are explicit: empty items and `*` are rejected. Blank values count as unset, and unknown `OAUTH_*` names abort startup so a typo cannot silently weaken the setup.

### Tool profiles

The tool set is pure configuration; the server ships no presets. The effective set of a listener is `enabled buckets ∩ OAUTH_ALLOWED_TOOLS`, applied to `tools/list` and to `tools/call`, and `MCP_SAFE_MODE` still applies on top. Two example profiles (they contain no `delete_*`, merge, contact writes, custom attributes, `create_conversation`, webhooks, configuration, `public_*`, `platform_*`, `enterprise_*` or `helpcenter_*` tools):

**Profile (a), read-only plus private notes** (`OAUTH_MESSAGE_MODE=private_only`):

```dotenv
OAUTH_ALLOWED_TOOLS=chatwoot_health,get_profile,get_guide,count_conversations,list_conversations,get_conversation,filter_conversations,get_conversation_counts,get_conversation_labels,get_conversation_unread_counts,list_messages,list_contacts,get_contact,search_contacts,filter_contacts,get_contact_conversations,get_contact_labels,list_inboxes,get_inbox,list_agents,get_agent,list_teams,get_team,get_team_members,list_labels,list_canned_responses,get_report_summary,get_account_report,get_conversation_statistics,get_conversation_metrics,get_first_response_time_report,get_inbox_label_matrix_report,get_outgoing_messages_report,send_message
OAUTH_MESSAGE_MODE=private_only
```

**Profile (b), daily use**: profile (a) plus status, assignment, labels and priority changes, and replies to customers (`OAUTH_MESSAGE_MODE=outgoing`):

```dotenv
OAUTH_ALLOWED_TOOLS=chatwoot_health,get_profile,get_guide,count_conversations,list_conversations,get_conversation,filter_conversations,get_conversation_counts,get_conversation_labels,get_conversation_unread_counts,list_messages,list_contacts,get_contact,search_contacts,filter_contacts,get_contact_conversations,get_contact_labels,list_inboxes,get_inbox,list_agents,get_agent,list_teams,get_team,get_team_members,list_labels,list_canned_responses,get_report_summary,get_account_report,get_conversation_statistics,get_conversation_metrics,get_first_response_time_report,get_inbox_label_matrix_report,get_outgoing_messages_report,send_message,update_conversation_status,assign_conversation,add_labels_to_conversation,set_conversation_priority
OAUTH_MESSAGE_MODE=outgoing
```

### What is checked

- **Token**: `typ` is `at+jwt`; the issuer matches exactly; the audience is exactly `OAUTH_RESOURCE` (a string, or an array of exactly one equal element); the algorithm is one of `OAUTH_JWT_ALGORITHMS`; `iss`, `aud`, `sub`, `exp` and `iat` are required; `exp - iat` is at most 3600 s; `nbf` is honored; clock tolerance is 5 s; tokens longer than 8192 characters are rejected; `scope` is a space-separated string that contains `OAUTH_SCOPE` as a whole token; `sub` and `client_id` / `azp` (at least one, equal if both) must be allowlisted. The token is verified on every request.
- **Errors**: invalid token `401 invalid_token`; wrong subject or client `403 access_denied`; missing scope `403 insufficient_scope`; no usable signing keys `503 temporarily_unavailable` with `Retry-After: 10`. `401` and `403` carry `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp"`.
- **Signing keys**: fresh for 10 minutes; refreshed in the background afterwards (30 s cooldown); if a refresh fails, cached keys stay usable only while they are younger than 1 hour (a failure never extends that); an unknown `kid` forces one refresh (30 s cooldown); concurrent requests share one download; failures with no usable keys are cached for 15 s; keys are preloaded at startup without blocking it.
- **HTTP**: stateless (a fresh MCP server per request); `POST /mcp` only, with `application/json`, one JSON-RPC object and at most 64 KiB counted from the bytes received; `GET` / `DELETE` return `405`; any request with an `Origin` header and any request with several `Authorization` headers is rejected; every response sends `Cache-Control: no-store`; 30 s request timeout, 15 s headers timeout, 16 KiB headers. `GET /.well-known/oauth-protected-resource` (and `/mcp`) serves the resource metadata and `GET /healthz` answers `200`. Each authenticated subject is limited to 120 requests per minute (`429` with `Retry-After`), in addition to your proxy's limit.
- **Accounts**: the effective account of every call (explicit `account_id`, else `CHATWOOT_ACCOUNT_ID`) must be in `OAUTH_ALLOWED_ACCOUNTS`. `get_profile` lists only the allowed accounts. Tools without an account (`get_guide`) are unaffected.
- **Messages**: `incoming` messages are always rejected. In `private_only` mode only private notes pass (`private: true`). `send_message` has no attachment parameters, so nothing else needs blocking.
- **Audit**: one JSON line on stderr per tool call, `{"event":"oauth_tool","sub":...,"client":...,"tool":...,"ok":...}`; write tools also carry `account_id`, `conversation_id` and, for `send_message`, `message_kind` (`outgoing` or `private_note`). Denials are `oauth_denied` (status and reason; `sub` and `client` appear only after the signature was verified) and blocked tools are `oauth_tool_blocked`. Message text, contact data, tokens and other arguments or results are never logged.

### Deployment notes

- Expose the OAuth port **only behind a reverse proxy with rate limiting** and TLS; never publish the port on the host. Route the public `https` endpoint (including the two `/.well-known/oauth-protected-resource` paths) to `OAUTH_PORT`, and keep your existing proxy and access rules for the fixed-key listener.
- `OAUTH_RESOURCE` must be the public URL clients use (`https://your-host/mcp`); configure the identity provider to issue tokens with exactly that audience, issuer, scope, subject and client.
- Use a dedicated Chatwoot API token and keep the profile as small as your use case allows.

### Skills for ChatGPT, Codex and Claude Code

[`plugin/chatwoot-skills`](plugin/chatwoot-skills/README.md) adds five skills (pending review, search, reports, private notes) on top of an mcp-chatwoot connection (in ChatGPT, a connector you already authorized against the OAuth listener). Install it in ChatGPT (`plugin/build.sh`), Codex (`plugin/codex-config.example.toml`) or Claude Code (`plugin/install-claude.sh`); see its README.

## Compact responses

List tools return a **compact summary by default** to save tokens: `list_conversations`, `filter_conversations`, `get_contact_conversations`, `list_company_conversations`, `filter_company_conversations`, `list_contacts`, `search_contacts`, `filter_contacts`, `list_company_contacts`, `search_company_contacts` and `list_inboxes`. A conversation keeps its id, status, priority, inbox, team, channel, assignee, contact, labels, `can_reply`, timestamps and a 280-character excerpt of the last message (with `private` and an attachment count). Pass `verbose: true` to get the full Chatwoot object, or set `MCP_DEFAULT_VERBOSE=true` to keep full objects as the default. `limit` caps the items returned from a page; when it cuts, the response says so in a `limited` field and the `meta` counts stay the full totals. `list_messages` accepts `before`/`after` (message ID) to page through long conversations. All responses are compact JSON (no indentation).

Measured on a real account (≈ tokens, 25 conversations per page): `list_conversations` 32.7k → 4.4k, `filter_conversations` 16.8k → 2.3k, `list_contacts` 5.6k → 1.5k, `list_inboxes` 3.8k → 0.3k. Even with `verbose: true`, compact JSON saves about 35 %.

> **Breaking change in 0.8.0:** if you relied on fields that are now only in the full object (for example `messages`, `meta.sender`, `contact_inboxes[].inbox` or `working_hours`), pass `verbose: true` or set `MCP_DEFAULT_VERBOSE=true`.

Two helper tools reduce round trips: `get_guide` returns short usage guides, and `count_conversations` returns counts by status, inbox or age (calendar days) from Chatwoot's meta counts, without downloading conversations.

## Bot diagnostics and operations

See [tool contracts, version evidence and security limits](docs/BOT_DIAGNOSTICS.md). `set_conversation_custom_attributes` now defaults `merge:true`; `merge:true` is a **client-side, shallow read-modify-write** (reads the current attributes, merges the received top-level keys, writes the result; a nested object you send replaces the existing one whole): it is **not atomic**, a concurrent write between the read and the write can be lost, and it is a behavior change: callers that used to omit keys to delete them must now pass `merge:false`. `list_webhooks` returns the same fields as before plus `has_secret`, without the secret value. New lists are compact with `verbose` available. Credential fields are removed by name; in text, only the userinfo password of URLs and the value of query parameters named exactly `access_token`, `api_access_token`, `api_key`, `apikey`, `secret`, `password` or `hmac_token` are redacted, the rest of every URL is unchanged. `send_message_attachment` posts a private note by default; sending to the customer needs an explicit `private:false`. Attachment downloads follow at most 3 redirects, each to an allowed origin only. Plugin 0.2.0 adds read-only bot diagnostics and n8n correlation handoff.

## Safety


### Credential filtering

Every JSON tool response, in all buckets, passes through a sanitizer before it reaches the model. These keys are removed at any depth, in both the compact and the `verbose` views: `provider_config`, `hmac_token`, `webhook_verify_token`, `auth_token`, `api_key`, `api_key_secret`, `imap_password`, `smtp_password`, `callback_auth_password`, `business_management_token`, `secret`, `otp_secret`, `access_token`, `pubsub_token` and a few more credential names such as `token`, `api_access_token` and `password` (case, `-` and `_` are ignored, so `apiAccessToken` and `HMACToken` match; see `src/utils/sanitize.ts`). Inside URLs found in text, the userinfo password and the value of query (and fragment) parameters whose decoded, normalized name is `access_token`, `api_access_token`, `api_key`, `apikey`, `secret`, `password` or `hmac_token` are replaced by `[redacted]` (the path is never touched); URLs with nothing to redact are returned as the original string, and all other URLs, including signed storage URLs and SSO links, are returned unchanged. This means, for example, that `get_profile` never returns your API token, and `list_inboxes` and `list_webhooks` never return channel or webhook secrets. Get credentials from the Chatwoot dashboard instead.

### Application API Safe Mode

When `MCP_SAFE_MODE=true`, blocks the 18 existing destructive core tools plus 4 new ones (`set_inbox_agent_bot`, `create_dashboard_app`, `update_dashboard_app`, `delete_dashboard_app`) and 8 Enterprise/Help Center tools (30 total). The Platform bucket keeps its separate `MCP_PLATFORM_SAFE_MODE` policy (unchanged; `platform_create/update_agent_bot` also apply the private-URL guard). `update_agent_bot` and `enterprise_update_agent_bot` are blocked only when they set a non-empty `outgoing_url` (or avatar/type/config); changing name/description, clearing the URL and `remove_inbox_agent_bot` stay available so a bot that answers twice can be stopped. For every write in every bucket, use `MCP_READ_ONLY=true`. Recommended for production. See [docs/SCOPE.md](docs/SCOPE.md) for the full list.

### Platform API Safe Mode

When `MCP_PLATFORM_SAFE_MODE=true` (default), blocks all 11 write/delete Platform API tools. Only read operations are allowed. See [docs/PLATFORM_SECURITY.md](docs/PLATFORM_SECURITY.md) for details.

## Architecture

```
src/
├── index.ts              # Entry point (STDIO/HTTP mode selection)
├── server.ts             # MCP Server (STDIO transport)
├── http-server.ts        # HTTP/SSE server with session management
├── api/
│   ├── client.ts         # Application API client (Core + Enterprise + Help Center)
│   ├── public-client.ts  # Public/Client API client
│   ├── platform-client.ts # Platform API client
│   └── types.ts          # TypeScript interfaces
├── tools/
│   ├── definitions.ts    # Core tool schemas (115 tools)
│   ├── handlers.ts       # Core tool execution handlers
│   ├── guides.ts         # get_guide usage guides
│   ├── aggregates.ts     # count_conversations
│   ├── public/           # Public API bucket
│   ├── platform/         # Platform API bucket
│   ├── enterprise/       # Enterprise/Niche bucket
│   └── helpcenter/       # Help Center bucket
└── utils/
    ├── config.ts         # Environment configuration
    ├── logger.ts         # Structured logging (stderr)
    ├── sanitize.ts       # Strips credentials from tool responses
    ├── views.ts          # Compact summary views for list tools
    └── version.ts        # Server version, read from package.json
```

## Development

```bash
# Dev with hot reload
npm run dev

# Dev in HTTP mode
npm run dev:http

# Type check
npm run lint

# Run tests
npm test

# Build
npm run build
```

## Multi-Account Support

All Application API tools accept an `account_id` parameter. When `CHATWOOT_ACCOUNT_ID` is set, it serves as the default and `account_id` becomes optional. When it is not set, `account_id` is required on every tool call, which lets a single MCP instance serve every account your token can access.

To discover those accounts, call `get_profile` (it needs no `account_id`): its `accounts` field lists each account's `id`, `name` and `role`. Then pass the chosen `account_id` on each call. A call without `account_id` in this mode returns an error that points to `get_profile`.

## Documentation

- [docs/API_COVERAGE.md](docs/API_COVERAGE.md) — Application API coverage matrix
- [docs/SCOPE.md](docs/SCOPE.md) — Tool scope and safe-mode behavior
- [docs/PLATFORM_SECURITY.md](docs/PLATFORM_SECURITY.md) — Platform API security guide
- [docs/ENTERPRISE.md](docs/ENTERPRISE.md) — Enterprise endpoints documentation
- [plugin/chatwoot-skills/README.md](plugin/chatwoot-skills/README.md) — Skills for ChatGPT, Codex and Claude Code
- [CHANGELOG.md](CHANGELOG.md) — Release history

## Docker

Pre-built multi-arch images (amd64 + arm64) are published to GitHub Container Registry. Tags: `X.Y.Z` (each release, e.g. `0.7.0`), `latest` (latest release) and `main` (latest commit on `main`). Pin a version in production.

```bash
docker pull ghcr.io/serversmx/mcp-chatwoot:latest
docker run -d \
  -e CHATWOOT_BASE_URL=https://your-chatwoot.com \
  -e CHATWOOT_API_TOKEN=your_token \
  -e MCP_MODE=http \
  -e AUTH_TOKEN=your_secret \
  -p 3000:3000 \
  ghcr.io/serversmx/mcp-chatwoot:latest
```

Or build from source with the repo's `docker-compose.yml`: `cp .env.example .env`, edit it, then run `docker compose up -d`. It listens on port `3001`.

## Contributing

Contributions are welcome. Please:

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/my-feature`)
3. Run tests (`npm test`) and ensure they pass
4. Commit with a descriptive message
5. Open a Pull Request

For larger changes, please open an issue first to discuss.

## License

[MIT](LICENSE) © [Renato Ascencio](https://github.com/RenatoAscencio)
