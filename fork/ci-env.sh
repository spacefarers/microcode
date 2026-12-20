#!/usr/bin/env bash
# microcode: exports the fork's public deploy settings (fork/deploy.env) and identity
# (productIdentity.ts) to later GitHub Actions steps, plus T3CODE_RELAY_URL (the caller's value, else
# the fork's relay). Prints them instead outside Actions. Needs Node 24+ (type stripping).
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

{
  grep -E '^[A-Z_]+=' fork/deploy.env
  # shellcheck disable=SC2016 # JavaScript template literals, not shell expansions.
  node --input-type=module -e '
    const id = await import("./packages/shared/src/productIdentity.ts");
    console.log(`PRODUCT_NAME=${id.PRODUCT_NAME}`);
    console.log(`MICROCODE_APP_ID=${id.APP_ID}`);
    console.log(`MICROCODE_STATE_DIR_NAME=${id.STATE_DIR_NAME}`);
    const mirror = await import("./packages/shared/src/fork/releaseMirror.ts");
    console.log(`MICROCODE_DESKTOP_FEED_URL=${mirror.DESKTOP_UPDATE_FEED_URL}`);
  '
  echo "T3CODE_RELAY_URL=${T3CODE_RELAY_URL:-$(sed -n 's/^MICROCODE_RELAY_URL=//p' fork/deploy.env)}"
} >>"${GITHUB_ENV:-/dev/stdout}"
