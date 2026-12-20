#!/usr/bin/env bash
# microcode: writes the update feeds for the root of the release mirror, the layout a managed
# policy's `limits.updates.feedUrl` expects: one `<channel>-<platform>.yml` per CLI archive
# (updateFeedFileName in packages/shared/src/cliRelease.ts). The CLI reads only `version`. When the
# desktop build made the same feed, it is copied with its file URLs pointed into <desktop subdir>,
# so a desktop app given the mirror root as its feed still finds its installers.
#
#   fork/release-feeds.sh <version> <cli archive dir> <desktop dir> <desktop subdir> <out dir>
set -euo pipefail

(($# == 5)) || { sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1; }
version="$1" cli_dir="$2" desktop_dir="$3" desktop_subdir="${4%/}" out_dir="$5"
channel=latest
[[ "$version" == *-nightly.* ]] && channel=nightly

feed_name() {
  case "$1" in
    linux-x64) echo "$channel-linux.yml" ;;
    linux-arm64) echo "$channel-linux-arm64.yml" ;;
    darwin-*) echo "$channel-mac.yml" ;;
    win32-*) echo "$channel.yml" ;;
    *) return 1 ;;
  esac
}

mkdir -p "$out_dir"
shopt -s nullglob
written=0
for archive in "$cli_dir/t3-$version-"*.tar.gz "$cli_dir/t3-$version-"*.zip; do
  key="${archive##*/t3-"$version"-}"
  key="${key%.tar.gz}"
  key="${key%.zip}"
  name="$(feed_name "$key")" || continue
  [[ -e "$out_dir/$name" ]] && continue
  desktop_feed="$desktop_dir/$name"
  if [[ -f "$desktop_feed" ]] && grep -qE "^version: ['\"]?${version//./\\.}['\"]?\$" "$desktop_feed"; then
    sed -E "s#^([[:space:]]*(- )?(url|path): )#\\1$desktop_subdir/#" "$desktop_feed" >"$out_dir/$name"
  else
    printf 'version: %s\n' "$version" >"$out_dir/$name"
  fi
  echo "$name: $(head -n 1 "$out_dir/$name")"
  written=$((written + 1))
done
((written > 0)) || { echo "error: no t3-$version-* archives in $cli_dir" >&2; exit 1; }
