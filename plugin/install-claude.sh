#!/usr/bin/env bash
# Installs (or updates) the chatwoot-* skills for Claude Code as user skills.
# Copies plugin/chatwoot-skills/skills/<name>/ to ${CLAUDE_SKILLS_DIR:-~/.claude/skills}/<name>/,
# replacing only the chatwoot-* skills shipped here. Run it again after pulling to stay in sync.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/chatwoot-skills/skills"
dest="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
mkdir -p "$dest"
for dir in "$src"/chatwoot-*/; do
  name="$(basename "$dir")"
  [ -f "$dir/SKILL.md" ] || continue
  rm -rf "${dest:?}/$name"
  mkdir -p "$dest/$name"
  cp -R "$dir." "$dest/$name/"
  echo "Installed $name -> $dest/$name"
done
echo "Open a new Claude Code session to load the skills."
