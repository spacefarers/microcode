#!/usr/bin/env bash
# Builds this checkout as a side-by-side macOS test app and installs it in ~/Applications.
# The variant (default: board) gives the app its own name, bundle id, scheme, state folder, CLI and
# port (see IDENTITY_VARIANT in packages/shared/src/productIdentity.ts), so the installed Microcode
# and its ~/.microcode are never touched. Ad hoc signed; it never auto-updates.
#
# Usage, on the Mac, from a checkout used only for this:  fork/deploy-test-app.sh [variant]
set -euo pipefail

variant="${1:-board}"
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"

[[ "$(uname -s)" == "Darwin" ]] || { echo "Run this on the Mac." >&2; exit 1; }

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "This checkout has local changes; it should only be used for test builds." >&2
  exit 1
fi
# Update first, then run the updated copy of this script: bash keeps reading the file it started.
if [[ -z "${DEPLOY_TEST_APP_UPDATED:-}" ]]; then
  git fetch --quiet origin
  git merge --ff-only --quiet '@{u}'
  DEPLOY_TEST_APP_UPDATED=1 exec "$repo/fork/deploy-test-app.sh" "$@"
fi
# The build regenerates some tracked files; the checkout was clean, so put them back however it ends.
trap 'git checkout -- .' EXIT

# The build needs the repo's Node and a Rust toolchain; rustup may not have put cargo on PATH.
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
