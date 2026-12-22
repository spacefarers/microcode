#!/usr/bin/env bash
# On the Mac, from a checkout used only for this: builds the branch as a side-by-side test app
# (IDENTITY_VARIANT in productIdentity.ts) and installs it, ad hoc signed, in ~/Applications.
# Usage: fork/deploy-test-app.sh [variant]   (default: board)
set -euo pipefail

variant="${1:-board}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"

[[ "$(uname -s)" == "Darwin" ]] || { echo "Run this on the Mac." >&2; exit 1; }

[[ -z "$(git status --porcelain --untracked-files=no)" ]] || { echo "Local changes; refusing." >&2; exit 1; }
# Update first, then run the updated copy of this script: bash keeps reading the file it started.
if [[ -z "${DEPLOY_TEST_APP_UPDATED:-}" ]]; then
  git fetch --quiet origin
  git merge --ff-only --quiet '@{u}'
  DEPLOY_TEST_APP_UPDATED=1 exec "$repo/fork/deploy-test-app.sh" "$@"
fi
# The build regenerates some tracked files; the checkout was clean, so restore them.
trap 'git checkout -- .' EXIT

# The repo's Node, and cargo even when rustup left it off PATH.
node_version="$(node -p 'require("./package.json").engines.node' 2>/dev/null || true)"
if ! command -v cargo >/dev/null; then
  for bin in "$HOME"/.rustup/toolchains/stable-*/bin; do [[ -d "$bin" ]] && PATH="$bin:$PATH"; done
fi
run() { if [[ -n "$node_version" ]]; then vp env exec --node "$node_version" "$@"; else "$@"; fi; }

run vp i

arch="$(uname -m)"
[[ "$arch" == "x86_64" ]] && arch="x64"
out="${TMPDIR:-/tmp}/microcode-test-app/$variant"
rm -rf "$out"
MICROCODE_VARIANT="$variant" run node scripts/build-desktop-artifact.ts \
  --platform mac --target zip --arch "$arch" --output-dir "$out"

zip="$(find "$out" -maxdepth 1 -name '*.zip' | head -n 1)"
[[ -n "$zip" ]] || { echo "No zip in $out" >&2; exit 1; }
unpacked="$out/unpacked"
ditto -x -k "$zip" "$unpacked"
app="$(find "$unpacked" -maxdepth 1 -name '*.app' | head -n 1)"
name="$(basename "$app" .app)"
[[ "$name" != "Microcode" ]] || { echo "Built the real Microcode identity; refusing to install." >&2; exit 1; }

osascript -e "tell application \"$name\" to quit" >/dev/null 2>&1 || true
mkdir -p "$HOME/Applications"
rm -rf "$HOME/Applications/$name.app"
ditto "$app" "$HOME/Applications/$name.app"
codesign --force --deep --sign - "$HOME/Applications/$name.app"
open "$HOME/Applications/$name.app"
echo "Installed $HOME/Applications/$name.app from $(git rev-parse --short HEAD)"
