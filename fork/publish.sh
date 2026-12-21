#!/usr/bin/env bash
# microcode: copies files to the Lightsail host that Caddy serves (infra/relay/deploy/Caddyfile).
#
#   fork/publish.sh <local file or dir> <remote dir>            add or overwrite files in <remote dir>
#   fork/publish.sh --replace <local dir> <remote dir>          make <remote dir> an exact copy, swapped in at once
#
# <remote dir> may name a fork/deploy.env key instead of a path, e.g. MICROCODE_DEPLOY_RELEASES_DIR/v<version>.
# Connects as `ssh <MICROCODE_DEPLOY_SSH_ALIAS>` (fork/deploy.env), an ~/.ssh/config alias that
# fork/deploy-ssh.sh writes in workflows. Files end up owned by MICROCODE_DEPLOY_OWNER (default
# caddy:caddy) and world-readable. Needs only ssh and tar locally; the remote user needs passwordless sudo.
set -euo pipefail

replace=0
if [[ "${1:-}" == --replace ]]; then
  replace=1
  shift
fi
(($# == 2)) || { sed -n '2,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1; }
deploy_env="$(dirname "$0")/deploy.env"
source_path="$1"
remote_dir="$2"
[[ -e "$source_path" ]] || { echo "error: $source_path does not exist" >&2; exit 1; }

# Expand a leading fork/deploy.env key.
key="${remote_dir%%/*}"
if [[ "$key" =~ ^[A-Z_]+$ ]]; then
  value="$(sed -n "s/^$key=//p" "$deploy_env" | tail -n 1)"
  [[ -n "$value" ]] || { echo "error: $key is not in fork/deploy.env" >&2; exit 1; }
  remote_dir="$value${remote_dir#"$key"}"
fi
[[ "$remote_dir" == /* && "$remote_dir" != / ]] || { echo "error: remote dir must be absolute" >&2; exit 1; }

target="${MICROCODE_DEPLOY_SSH_ALIAS:-$(sed -n 's/^MICROCODE_DEPLOY_SSH_ALIAS=//p' "$deploy_env" | tail -n 1)}"
[[ -n "$target" ]] || { echo "error: no MICROCODE_DEPLOY_SSH_ALIAS in fork/deploy.env" >&2; exit 1; }
owner="${MICROCODE_DEPLOY_OWNER:-caddy:caddy}"

if [[ -d "$source_path" ]]; then
  pack=(tar -C "$source_path" -cf - .)
else
  pack=(tar -C "$(dirname "$source_path")" -cf - "$(basename "$source_path")")
fi

q() { printf '%q' "$1"; }
if ((replace)); then
  remote="set -e; d=$(q "$remote_dir"); sudo rm -rf \"\$d.new\" \"\$d.old\"; sudo mkdir -p \"\$d.new\";
    sudo tar -C \"\$d.new\" -xf -; sudo chown -R $(q "$owner") \"\$d.new\"; sudo chmod -R u+rwX,go+rX,go-w \"\$d.new\";
    if [ -e \"\$d\" ]; then sudo mv \"\$d\" \"\$d.old\"; fi; sudo mv \"\$d.new\" \"\$d\"; sudo rm -rf \"\$d.old\""
else
  remote="set -e; d=$(q "$remote_dir"); sudo mkdir -p \"\$d\"; sudo tar -C \"\$d\" --no-same-owner -xf -;
    sudo chown -R $(q "$owner") \"\$d\"; sudo chmod -R u+rwX,go+rX,go-w \"\$d\""
fi
# shellcheck disable=SC2029 # $remote is built above with the remote side's quoting.
COPYFILE_DISABLE=1 "${pack[@]}" | ssh "$target" "$remote"
echo "Published $source_path to $target:$remote_dir"
