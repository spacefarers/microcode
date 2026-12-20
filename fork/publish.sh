#!/usr/bin/env bash
# microcode: copies files to the Lightsail host that Caddy serves (infra/relay/deploy/Caddyfile).
#
#   fork/publish.sh <local file or dir> <remote dir>            add or overwrite files in <remote dir>
#   fork/publish.sh --replace <local dir> <remote dir>          make <remote dir> an exact copy, swapped in at once
#
# <remote dir> may name a fork/deploy.env key instead of a path, e.g. MICROCODE_DEPLOY_RELEASES_DIR/ios.
# Environment: MICROCODE_DEPLOY_HOST (required), MICROCODE_DEPLOY_USER (default ubuntu),
# MICROCODE_DEPLOY_SSH_KEY_FILE (identity file), MICROCODE_DEPLOY_OWNER (default caddy:caddy),
# MICROCODE_DEPLOY_KNOWN_HOSTS (the host's known_hosts lines; without it the first key seen is trusted).
# Needs only ssh and tar locally; the remote user needs passwordless sudo.
set -euo pipefail

replace=0
if [[ "${1:-}" == --replace ]]; then
  replace=1
  shift
fi
(($# == 2)) || { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1; }
source_path="$1"
remote_dir="$2"
[[ -e "$source_path" ]] || { echo "error: $source_path does not exist" >&2; exit 1; }
: "${MICROCODE_DEPLOY_HOST:?set MICROCODE_DEPLOY_HOST}"

# Expand a leading fork/deploy.env key.
key="${remote_dir%%/*}"
if [[ "$key" =~ ^[A-Z_]+$ ]]; then
  value="$(sed -n "s/^$key=//p" "$(dirname "$0")/deploy.env" | tail -n 1)"
  [[ -n "$value" ]] || { echo "error: $key is not in fork/deploy.env" >&2; exit 1; }
  remote_dir="$value${remote_dir#"$key"}"
fi
[[ "$remote_dir" == /* && "$remote_dir" != / ]] || { echo "error: remote dir must be absolute" >&2; exit 1; }

ssh_args=(-o BatchMode=yes -o StrictHostKeyChecking=accept-new)
if [[ -n "${MICROCODE_DEPLOY_KNOWN_HOSTS:-}" ]]; then
  known_hosts="$(mktemp)"
  trap 'rm -f "$known_hosts"' EXIT
  printf '%s\n' "$MICROCODE_DEPLOY_KNOWN_HOSTS" >"$known_hosts"
  ssh_args=(-o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$known_hosts")
fi
[[ -n "${MICROCODE_DEPLOY_SSH_KEY_FILE:-}" ]] && ssh_args+=(-i "$MICROCODE_DEPLOY_SSH_KEY_FILE")
target="${MICROCODE_DEPLOY_USER:-ubuntu}@$MICROCODE_DEPLOY_HOST"
owner="${MICROCODE_DEPLOY_OWNER:-caddy:caddy}"

if [[ -d "$source_path" ]]; then
  pack=(tar -C "$source_path" -cf - .)
else
  pack=(tar -C "$(dirname "$source_path")" -cf - "$(basename "$source_path")")
fi

q() { printf '%q' "$1"; }
if ((replace)); then
  remote="set -e; d=$(q "$remote_dir"); sudo rm -rf \"\$d.new\" \"\$d.old\"; sudo mkdir -p \"\$d.new\";
    sudo tar -C \"\$d.new\" -xf -; sudo chown -R $(q "$owner") \"\$d.new\";
    if [ -e \"\$d\" ]; then sudo mv \"\$d\" \"\$d.old\"; fi; sudo mv \"\$d.new\" \"\$d\"; sudo rm -rf \"\$d.old\""
else
  remote="set -e; d=$(q "$remote_dir"); sudo mkdir -p \"\$d\"; sudo tar -C \"\$d\" --no-same-owner -xf -;
    sudo chown -R $(q "$owner") \"\$d\""
fi
COPYFILE_DISABLE=1 "${pack[@]}" | ssh "${ssh_args[@]}" "$target" "$remote"
echo "Published $source_path to $target:$remote_dir"
