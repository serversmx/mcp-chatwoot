# Changelog

## [Unreleased]

### Fixed
- Logs now show the name, message (truncated) and status code of errors instead of `{}` (for example the MCP SDK rejecting a client probe). The stack, request config and response body are never logged.

## [0.9.0] — 2026-12-03

### Added
- **Optional OAuth listener for claude.ai and ChatGPT.** A second listener (`OAUTH_PORT`) in the same process accepts only OAuth 2.1 access tokens (JWT, verified with `jose`: issuer, audience, `typ: at+jwt`, algorithm, `exp`/`iat`/`nbf`, scope, subject and client allowlists, signing keys from a cached JWKS). The existing listener (`PORT`) keeps accepting only `AUTH_TOKEN`, and neither accepts the other's credentials. Closed by default: it exists only when `OAUTH_*` variables are set, and an incomplete or invalid configuration aborts startup before any port is opened.
- `OAUTH_ISSUER`, `OAUTH_JWKS_URL`, `OAUTH_RESOURCE`, `OAUTH_SCOPE`, `OAUTH_ALLOWED_SUBJECTS`, `OAUTH_ALLOWED_CLIENT_IDS`, `OAUTH_ALLOWED_TOOLS`, `OAUTH_ALLOWED_ACCOUNTS`, `OAUTH_PORT`, `OAUTH_JWT_ALGORITHMS` and `OAUTH_MESSAGE_MODE`. The OAuth tool profile is pure configuration (validated at startup against the registered tools; `public_*`, `platform_*` and `create_conversation` can never be exposed over OAuth because the account and message rules cannot be enforced on them, and `private_only` refuses every write tool other than `send_message`); the account allowlist applies to every call and filters `get_profile`; `OAUTH_MESSAGE_MODE` limits `send_message` to private notes (default) or allows outgoing replies, and `incoming` messages are always rejected there.
- OAuth listener hardening: stateless MCP per request, JSON only with a 64 KiB body limit, no `Origin`, one `Authorization` header, `Cache-Control: no-store`, request/header timeouts, a per-subject rate limit (120 requests per minute), protected resource metadata and `WWW-Authenticate` challenges, and a JSON audit trail on stderr (identity, tool, result and non-sensitive identifiers; never message text or other arguments).
- Input hardening on every transport: before dispatch, numeric IDs (`account_id`, `*_id`, `before`, `after`, `in_reply_to`, ID arrays) must be positive safe integers (digit-only strings are accepted and coerced), string path segments (`portal_id`, `inbox_identifier`, `contact_identifier`) must be safe tokens (`assignee_id`/`team_id` still accept `0` to remove an assignment; enum values are left to Chatwoot). The API clients also refuse paths with dot segments or query markers and percent-encode string path segments.
- A single authorization gate shared by every listener decides which tools exist (enabled buckets, plus the OAuth allowlist) for both `tools/list` and `tools/call`.

### Security
- **HTTP mode ran Enterprise and Help Center tools even when those buckets were disabled** (`MCP_ENABLE_ENTERPRISE` / `MCP_ENABLE_HELP_CENTER` were only honored for listing). Disabled buckets are now neither listed nor callable in HTTP mode, as in STDIO mode.
- **HTTP mode without `AUTH_TOKEN` was open to anyone.** It now refuses to start unless `AUTH_TOKEN` is set, or `MCP_HTTP_ALLOW_NO_AUTH=true` is set explicitly (a warning is logged). STDIO mode is unaffected. **Breaking for HTTP deployments that relied on running without `AUTH_TOKEN`.**
- Debug logs no longer include tool arguments (they could contain message text and contact data); only the tool name is logged.

## [0.8.1] — 2026-12-03

### Fixed
- HTTP mode: every response now sends `Cache-Control: no-store` (health, MCP, 401/404 and body-parser errors), so a CDN in front of the server can no longer cache `/health` or error pages. SSE streams keep the MCP SDK's `no-cache, no-transform`.

### CI
- Image builds time out after 20 minutes and run one at a time per ref (a newer `main` build supersedes an older one; tag builds are never cancelled).

## [0.8.0] — 2026-12-02

### Changed
- **BREAKING — list tools return a compact summary by default** (≈ 73–93 % fewer tokens; `list_conversations` 32.7k → 4.4k tokens for 25 conversations): `list_conversations`, `filter_conversations`, `get_contact_conversations`, `list_company_conversations`, `filter_company_conversations`, `list_contacts`, `search_contacts`, `filter_contacts`, `list_company_contacts`, `search_company_contacts`, `list_inboxes`. Pagination meta is preserved. Pass `verbose: true` for the full Chatwoot object. **This changes the default response shape**: clients that read fields such as `messages`, `meta.sender`, `contact_inboxes[].inbox` or `working_hours` must pass `verbose: true`, or set the new `MCP_DEFAULT_VERBOSE=true` to keep the 0.7.x output. `limit` marks truncated pages with a `limited` field.
- All tool responses are compact JSON (no indentation), in every bucket.
- `filter_conversations`, `filter_contacts` and `filter_company_conversations` now document the filter item schema (`attribute_key`, `filter_operator` enum, `values`, `query_operator` enum).

### Added
- `get_guide`: short read-only usage guides (multi-account, filters, pagination, reports, safe mode, workflows).
- `count_conversations`: conversation counts grouped by status (optionally per inbox), inbox or age in calendar days, read from Chatwoot meta counts without downloading conversations. Flags inconsistent bucket sums.
- `MCP_DEFAULT_VERBOSE` env var.
- `limit` on the list tools above; `before`/`after` message paging on `list_messages`.
- 100 core tools, 156 in total.


### Documentation
- README: "How it looks" screenshots (setup, multi-account, safety) generated from the real server against demo data; client setup for Claude Code, Claude Desktop and remote HTTP; distribution note (GHCR or source, not npm); credential filtering and updated safe-mode counts.
- `package.json` is marked `"private": true` to prevent accidental publishing to npm, where the `mcp-chatwoot` name belongs to an unrelated package.

## [0.7.0] — 2026-12-02

### Added
- **Companies (CRM)**, 14 core tools: `list_companies`, `search_companies`, `get_company`, `create_company`, `update_company`, `delete_company`, `delete_company_custom_attributes`, `list_company_contacts`, `search_company_contacts`, `add_company_contact`, `remove_company_contact`, `list_company_conversations`, `filter_company_conversations`, `list_company_notes`. Requires the `companies` feature on the Chatwoot account.
- `list_message_templates`: WhatsApp message templates of an inbox, with an optional `name` filter.
- `get_conversation_unread_counts` and `delete_conversation_custom_attributes`.
- Help Center: `helpcenter_bulk_update_articles_status`, `helpcenter_bulk_update_articles_category`, `helpcenter_bulk_delete_articles`, `helpcenter_remove_portal_locale`.
- New optional params: `sort_by` on `list_conversations` and `filter_conversations`; `in_reply_to` on `send_message`; `q`, `types`, `since`, `until` and `sort` on `enterprise_list_audit_logs`.
- `MCP_SAFE_MODE` now also blocks `delete_company`, `delete_company_custom_attributes`, `remove_company_contact`, `delete_conversation_custom_attributes`, `helpcenter_bulk_delete_articles` and `helpcenter_remove_portal_locale` (26 tools in total).
- Aligned with Chatwoot v4.20.3. 154 tools in total.

### Security
- Tool responses are now sanitized before reaching the MCP client: credential fields are removed at any depth in every bucket (fixes #3). Covered keys: `provider_config`, `hmac_token`, `webhook_verify_token`, `auth_token`, `api_key`, `api_key_secret`, `imap_password`, `smtp_password`, `callback_auth_password`, `business_management_token`, `secret`, `otp_secret`, `access_token`, `pubsub_token` (see `src/utils/sanitize.ts`).
  - **Behavior change:** tools that previously returned an `access_token` or webhook/bot `secret` (e.g. `get_profile`, Platform agent bot/user tools, `list_webhooks`) no longer include it. Retrieve credentials from the Chatwoot dashboard instead.
- Updated dependencies to clear all `npm audit` advisories:
  - `@modelcontextprotocol/sdk`: 1.29.0 → 1.32.2
  - `axios`: 1.16.0 → 1.22.0
  - `express`: 5.x → 5.3.0
  - `zod`: 3.x → 4.6.7 (peer of the MCP SDK; not imported directly)

### Changed
- The repository moved to the `serversmx` organization. The Docker image is now published as **`ghcr.io/serversmx/mcp-chatwoot`**; the old `ghcr.io/renatoascencio/mcp-chatwoot` no longer receives updates.
- Images are built on GitHub-hosted runners for `linux/amd64` and `linux/arm64`.
- New CI workflow runs lint, build and tests on Node 20 and 22 for every PR.
- Multi-account mode is easier to discover: the `account_id` descriptions, `get_profile` and the missing-account error point to `get_profile`, which lists the accounts the token can access.

### Fixed
- `get_profile` now calls the root-level `/api/v1/profile` endpoint instead of the non-existent account-scoped path (fixes #2).
- `get_conversation_counts` now uses `/conversations/meta` (the previous `/conversations/counts` route does not exist in Chatwoot).
- `set_conversation_priority` with `none` now sends `null`, which is what Chatwoot expects to clear the priority.
- The server reports its real version (read from `package.json`) instead of a hardcoded value.

## [0.6.1] — 2026-05-06

### Changed
- Updated dependencies:
  - `@modelcontextprotocol/sdk`: 1.26.0 → 1.29.0
  - `axios`: 1.13.5 → 1.16.0
  - `vitest`: 4.0.18 → 4.1.5
  - `nock`: 14.0.11 → 14.0.14
  - `@types/node`: 22.19.11 → 22.19.17

## [0.6.0] — 2026-02-17

### Added
- **Public API bucket** (12 tools): Widget/client-facing API with `inbox_identifier` auth
  - Contacts: create, get, update
  - Conversations: create, list, get, resolve, toggle typing, update last seen
  - Messages: create, list, update
- **Platform API bucket** (17 tools): Super-admin operations with separate token
  - Accounts: CRUD
  - Agent Bots: CRUD + list
  - Users: CRUD + SSO link
  - Account Users: list, create, delete
- **Enterprise bucket** (8 tools): Admin and Enterprise-only endpoints
  - Audit Logs: list
  - Reporting Events: account-level and conversation-level
  - Account Agent Bots: CRUD + list
- **Help Center bucket** (15 tools): Knowledge base management
  - Portals: CRUD + list
  - Articles: CRUD + list
  - Categories: CRUD + list
- **Dual safe mode**: `MCP_SAFE_MODE` (20 blocked) + `MCP_PLATFORM_SAFE_MODE` (11 blocked, default ON)
- **Conditional bucket loading**: Each bucket opt-in via environment flags
- **Separate auth**: Platform API uses independent `CHATWOOT_PLATFORM_API_TOKEN`
- **Live smoke test script**: `npm run smoke:live` (read-only, requires `LIVE_SMOKE=true`)
- **240 tests** across 9 test files (up from 169 in v0.5.0)
- Documentation: PLATFORM_SECURITY.md, ENTERPRISE.md, updated SCOPE.md

### Changed
- Tool routing in server.ts and http-server.ts uses name→bucket Set lookups
- SCOPE.md rewritten for 5 buckets
- .env.example updated with all bucket flags
- README updated with buckets overview table

## [0.5.0] — 2026-02-16

### Added
- Expanded from 28 to 81 core tools
- Reports v2 endpoints (7 tools)
- Custom Filters CRUD (5 tools)
- Automation Rules CRUD (5 tools)
- Custom Attributes CRUD (5 tools)
- Inbox Members management (4 tools)
- Contact Labels (2 tools)
- Conversation Custom Attributes
- MCP_SAFE_MODE blocking 14 destructive tools
- Multi-account support with optional `account_id`

## [0.2.0] — 2026-02-15

### Added
- Multi-account support with optional `account_id` parameter on all tools
- Documentation for multi-account usage

## [0.1.0] — 2026-02-15

### Added
- Initial release with 28 MCP tools
- STDIO and HTTP/SSE transport
- Docker support with multi-stage build
- Vitest + nock test suite
