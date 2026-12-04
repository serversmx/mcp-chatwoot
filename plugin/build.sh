#!/usr/bin/env bash
# Builds an uploadable package of the chatwoot-skills plugin.
# The app id of your own ChatGPT/Codex connector is passed at build time so it never lands in git.
# Usage: CHATWOOT_APP_ID=<hex id from asdk_app_<id>> plugin/build.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
src="$here/chatwoot-skills"
app_id="${CHATWOOT_APP_ID:-}"
if [[ ! "$app_id" =~ ^[0-9a-f]{16,64}$ ]]; then
  echo "Set CHATWOOT_APP_ID to the hex id of your connector app (the part after asdk_app_)." >&2
  exit 1
fi
version="$(node -p "require('$src/plugin.json').version")"
out="${CHATWOOT_PLUGIN_OUTPUT_DIR:-$here/dist}"
pkg="$out/chatwoot-skills-$version"
rm -rf "$pkg" "$pkg.zip"
mkdir -p "$pkg"
# Package tracked and new non-ignored components, restricted to known component paths.
# Never package local credentials, backups, symlinks or arbitrary untracked files.
repo="$(git -C "$here" rev-parse --show-toplevel)"
rel="${src#"$repo"/}"
git -C "$repo" ls-files --cached --others --exclude-standard -- "$rel" | while IFS= read -r f; do
  case "${f#"$rel"/}" in
    plugin.json|.codex-plugin/plugin.json|assets/*.svg|assets/*.png|skills/*/SKILL.md) ;;
    *) continue ;;
  esac
  [[ -f "$repo/$f" && ! -L "$repo/$f" ]] || continue
  mkdir -p "$pkg/$(dirname "${f#"$rel"/}")"
  cp "$repo/$f" "$pkg/${f#"$rel"/}"
done
printf '{\n  "apps": {\n    "dev-%s": {\n      "id": "asdk_app_%s"\n    }\n  }\n}\n' "$app_id" "$app_id" > "$pkg/.app.json"
(cd "$pkg" && zip -qr "$pkg.zip" . -x '.DS_Store')
echo "Built $pkg.zip"
