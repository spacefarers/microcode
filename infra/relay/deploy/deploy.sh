#!/usr/bin/env bash
# Builds the Node relay bundle and ships it to the Lightsail VM over ssh, then restarts the
# service and waits for /health. See README.md in this folder for first-time VM setup.
#
# Usage: infra/relay/deploy/deploy.sh [--host <ssh host>] [--skip-build] [--with-config]
#   --host         ssh host or alias (default: microcode-relay, or $MICROCODE_RELAY_HOST)
#   --skip-build   ship the existing dist-node/ as is
#   --with-config  also install microcode-relay.service and the Caddyfile, then reload them
set -euo pipefail

HOST="${MICROCODE_RELAY_HOST:-microcode-relay}"
BUILD=1
WITH_CONFIG=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) HOST="$2"; shift 2 ;;
    --skip-build) BUILD=0; shift ;;
    --with-config) WITH_CONFIG=1; shift ;;
    -h|--help) sed -n '2,8p' "$0"; exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done

DEPLOY_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RELAY_DIR="$(dirname "$DEPLOY_DIR")"
DIST="$RELAY_DIR/dist-node"
APP_DIR=/opt/microcode-relay
STAGING=microcode-relay-staging

if [[ "$BUILD" == 1 ]]; then
  if ! command -v vp >/dev/null && [[ -f "$HOME/.config/vite-plus/env" ]]; then
    # shellcheck source=/dev/null
    . "$HOME/.config/vite-plus/env"
  fi
  (cd "$RELAY_DIR" && vp run build:node)
fi
[[ -f "$DIST/relay.mjs" && -d "$DIST/migrations/postgres" ]] || {
  echo "Missing $DIST/relay.mjs or migrations; run 'vp run build:node' in infra/relay." >&2
  exit 1
}

echo "==> Uploading bundle to $HOST:~/$STAGING"
ssh "$HOST" mkdir -p "$STAGING/bundle"
rsync -az --delete "$DIST/" "$HOST:$STAGING/bundle/"
rsync -az "$DEPLOY_DIR/README.md" "$DEPLOY_DIR/relay.env.example" "$HOST:$STAGING/bundle/"
if [[ "$WITH_CONFIG" == 1 ]]; then
  rsync -az "$DEPLOY_DIR/microcode-relay.service" "$DEPLOY_DIR/Caddyfile" "$HOST:$STAGING/"
fi

echo "==> Installing and restarting on $HOST"
# shellcheck disable=SC2087 # Expand the local settings into the remote script on purpose.
ssh "$HOST" bash -s <<EOF
set -euo pipefail
sudo install -d -o root -g root -m 0755 $APP_DIR
sudo rsync -a --delete --chown=root:root ~/$STAGING/bundle/ $APP_DIR/
if [[ "$WITH_CONFIG" == 1 ]]; then
  sudo install -m 0644 ~/$STAGING/microcode-relay.service /etc/systemd/system/microcode-relay.service
  sudo install -m 0644 ~/$STAGING/Caddyfile /etc/caddy/Caddyfile
  sudo systemctl daemon-reload
  sudo systemctl enable microcode-relay >/dev/null
  sudo -u caddy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
  sudo systemctl reload caddy
fi
sudo systemctl restart microcode-relay
port=\$(sudo sed -n 's/^RELAY_PORT=//p' /etc/microcode-relay/relay.env | tail -n1)
for _ in \$(seq 1 30); do
  if curl -fsS "http://127.0.0.1:\${port:-8787}/health" >/dev/null 2>&1; then
    echo "relay healthy on port \${port:-8787}"
    exit 0
  fi
  sleep 1
done
echo "relay did not become healthy; recent logs:" >&2
sudo journalctl -u microcode-relay -n 50 --no-pager >&2
exit 1
EOF
