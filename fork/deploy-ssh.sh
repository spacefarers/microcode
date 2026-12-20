#!/usr/bin/env bash
# microcode: lets a workflow job reach the Lightsail host as `ssh <MICROCODE_DEPLOY_SSH_ALIAS>`, the
# alias fork/publish.sh and infra/relay/deploy/deploy.sh connect through. Writes the private key, the
# host key and an ~/.ssh/config entry, then sets the step output `ready` to true.
#
# Environment: MICROCODE_DEPLOY_SSH_KEY (the private key); MICROCODE_DEPLOY_HOST and
# MICROCODE_DEPLOY_USER (empty means fork/deploy.env's); MICROCODE_DEPLOY_KNOWN_HOSTS (the host's
# known_hosts lines; without them the first key seen is trusted).
# Without a key: prints why, sets `ready` to false and exits 0, or exits 1 with --require.
set -euo pipefail

require=0
[[ "${1:-}" == --require ]] && require=1
deploy_env="$(dirname "$0")/deploy.env"
setting() {
  local value="${!1:-}"
  [[ -n "$value" ]] || value="$(sed -n "s/^$1=//p" "$deploy_env" | tail -n 1)"
  [[ -n "$value" ]] || { echo "error: set $1 or add it to fork/deploy.env" >&2; exit 1; }
  printf '%s' "$value"
}
output() { if [[ -n "${GITHUB_OUTPUT:-}" ]]; then echo "ready=$1" >>"$GITHUB_OUTPUT"; fi; }

if [[ -z "${MICROCODE_DEPLOY_SSH_KEY:-}" ]]; then
  if ((require)); then
    echo "::error::The MICROCODE_DEPLOY_SSH_KEY secret is not set."
    exit 1
  fi
  echo "No MICROCODE_DEPLOY_SSH_KEY secret; skipping the deploy."
  output false
  exit 0
fi

alias_name="$(setting MICROCODE_DEPLOY_SSH_ALIAS)"
host="$(setting MICROCODE_DEPLOY_HOST)"
user="$(setting MICROCODE_DEPLOY_USER)"
dir="$HOME/.ssh"
mkdir -p "$dir"
chmod 700 "$dir"
key_file="$dir/$alias_name.key"
(umask 077 && printf '%s\n' "$MICROCODE_DEPLOY_SSH_KEY" >"$key_file")

known_hosts="$dir/$alias_name.known_hosts"
strict=accept-new
if [[ -n "${MICROCODE_DEPLOY_KNOWN_HOSTS:-}" ]]; then
  printf '%s\n' "$MICROCODE_DEPLOY_KNOWN_HOSTS" >"$known_hosts"
  strict=yes
else
  # Every runner is fresh, so without pinned keys each deploy trusts whatever answers.
  echo "::warning::MICROCODE_DEPLOY_KNOWN_HOSTS is not set; trusting $host's first host key. Set it to \`ssh-keyscan $host\` output checked against the VM."
fi

cat >>"$dir/config" <<EOF

Host $alias_name
  HostName $host
  User $user
  IdentityFile $key_file
  IdentitiesOnly yes
  UserKnownHostsFile $known_hosts
  StrictHostKeyChecking $strict
  BatchMode yes
  ServerAliveInterval 30
EOF
chmod 600 "$dir/config"

ssh "$alias_name" true
echo "Connected to $user@$host as '$alias_name'."
output true
