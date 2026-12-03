# Chatwoot skills plugin

A small plugin for ChatGPT and Codex that adds four skills on top of an existing
mcp-chatwoot connection. It ships no server and no credentials: it reuses a connector
app you already created and authorized for your mcp-chatwoot instance (ideally its
OAuth listener with a read + private notes tool profile).

| Skill | When it triggers |
|-------|------------------|
| `chatwoot-daily-review` | Daily or start-of-shift review of what is pending, across accounts |
| `chatwoot-conversation-search` | Finding conversations or contacts and reading a thread |
| `chatwoot-reports` | Volume, response and resolution metrics for a period |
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

## Build

The connector app id is specific to your workspace, so it is injected at build time and
never committed:

```bash
CHATWOOT_APP_ID=<hex id after asdk_app_> plugin/build.sh
```

This writes `plugin/dist/chatwoot-skills-<version>.zip` (ignored by git), which you can
upload as a plugin file. `.app.json.example` shows the shape of the generated `.app.json`.

## Codex

The plugin is named `chatwoot-skills`, so it does not clash with an MCP server entry named
`chatwoot` in `~/.codex/config.toml`. If you already use mcp-chatwoot directly in Codex, you
do not need to enable the plugin's app as well; the skill files work with either
connection because the tool names are the same.
