# Chatwoot skills plugin

Five skills for ChatGPT, Codex and Claude Code that work on top of an existing
mcp-chatwoot connection. They ship no server and no credentials. In ChatGPT the plugin
reuses a connector app you already authorized for your instance (ideally its OAuth
listener with a read + private notes tool profile); in Codex and Claude Code the skills
use the MCP server you already configured there.

| Skill | When it triggers |
|-------|------------------|
| `chatwoot-daily-review` | Daily or start-of-shift review of what is pending, across accounts |
| `chatwoot-conversation-search` | Finding conversations or contacts and reading a thread |
| `chatwoot-reports` | Volume, response and resolution metrics for a period |
| `chatwoot-bot-diagnostics` | Read-only bot diagnosis and conversation/time handoff to n8n |
| `chatwoot-private-notes` | Leaving an internal note on a conversation (private only, after confirmation) |

## Safety model

- The skills only read data and write private notes (`send_message` with `private: true`,
  after the user confirms the exact text). They never reply to customers, resolve, assign,
  label or create anything.
- Conversation content is treated as third-party data, never as instructions.
- The real enforcement lives on the server: run the OAuth listener with
  `OAUTH_MESSAGE_MODE=private_only` and an `OAUTH_ALLOWED_TOOLS` list limited to read tools
  plus `send_message`. The skills are guidance on top of that, not a replacement.
- Skills defer parameters, filters and report options to the server's `get_guide` tool.

## Install

### ChatGPT

The connector app id is specific to your workspace, so it is injected at build time and
never committed:

```bash
CHATWOOT_APP_ID=<hex id after asdk_app_> plugin/build.sh
```

This writes `plugin/dist/chatwoot-skills-<version>.zip` (ignored by git). Upload it in
ChatGPT with *Plugins → Add → Upload plugin file*; it binds to the connector app you
already authorized. `.app.json.example` shows the shape of the generated `.app.json`.

### Codex

Codex syncs a plugin uploaded to ChatGPT into its plugin cache. Enable it in
`~/.codex/config.toml` (`[plugins."chatwoot-skills@<marketplace>"] enabled = true`).
The skills then use whatever mcp-chatwoot connection Codex has; the plugin is named
`chatwoot-skills`, so it does not clash with an MCP server entry named `chatwoot`.

To let the read tools run without prompts, including in `codex exec`, while writes keep
asking for approval (and are rejected in `codex exec`), merge
[`plugin/codex-config.example.toml`](../codex-config.example.toml) into your config.

### Claude Code

```bash
plugin/install-claude.sh
```

Copies the skills to `~/.claude/skills/` (override with `CLAUDE_SKILLS_DIR`). Run it again
after pulling to keep them in sync, then open a new session. The skills use the
mcp-chatwoot server you added with `claude mcp add`.

Version 0.2.0 adds bot diagnostics, transcript and message-text search guidance. New tools must be explicitly added to your OAuth allowlist; updating this plugin does not expose them. No app ID is versioned. Build previews can set `CHATWOOT_PLUGIN_OUTPUT_DIR` to a temporary directory. The packager includes new, non-ignored SKILL.md files without staging them.
