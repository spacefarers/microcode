#!/usr/bin/env bash
# microcode: regenerates the FORK.md ledger tables from the fork's diff against upstream.
#
#   fork/update-ledger.sh                 rewrite the ledger in FORK.md
#   fork/update-ledger.sh --base <ref>    diff against the merge base with <ref> (default upstream/main)
#   fork/update-ledger.sh --stdout        print the new ledger instead of writing it
#
# Existing rows keep their area, glob and reason; a glob row stays one row however many files it
# covers. Changed files no row covers get a new row with reason "TODO", under an area guessed from
# the path. Rows that match nothing are dropped and listed on stderr. Text outside the
# `<!-- ledger:start -->` / `<!-- ledger:end -->` markers is left alone.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
# shellcheck source=fork/lib.sh
. fork/lib.sh

base_ref=""
to_stdout=0
while (($#)); do
  case "$1" in
    --base) base_ref="${2:?--base needs a ref}"; shift 2 ;;
    --stdout) to_stdout=1; shift ;;
    -h | --help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fork_die "unknown argument: $1" ;;
  esac
done

[[ -f FORK.md ]] || fork_die "FORK.md is missing"
if ! grep -q '<!-- ledger:start -->' FORK.md || ! grep -q '<!-- ledger:end -->' FORK.md; then
  fork_die "FORK.md has no <!-- ledger:start --> / <!-- ledger:end --> markers"
fi

base="$(fork_base "${base_ref:-}")"
rows="$(fork_ledger_rows FORK.md)"
matched="$(fork_changed_files "$base" | grep . | fork_ledger_match FORK.md)"

# Areas for paths no row covers yet: the first prefix that matches wins.
AREA_RULES='
.github/	CI and workflows
fork/	Fork tooling and docs
FORK.md	Fork tooling and docs
MICROCODE.md	Fork tooling and docs
README.md	Fork tooling and docs
CLAUDE.md	Fork tooling and docs
knip.jsonc	Fork tooling and docs
package.json	Fork tooling and docs
pnpm-lock.yaml	Dependencies
assets/	Brand artwork
scripts/fork/	Build-time rebrand and checks
scripts/	Build and release scripts
apps/server/	Server
apps/web/	Web
apps/desktop/	Desktop
apps/mobile-nitro/	Mobile (Nitro trial)
apps/mobile/	Mobile
packages/	Shared packages
infra/relay/	Self-hosted relay
docs/	Docs
'

ledger="$(
  awk -F'\t' -v rules="$AREA_RULES" '
    function area_for(path,    i, n, parts, rule) {
      n = split(rules, parts, "\n")
      for (i = 1; i <= n; i++) {
        if (parts[i] == "") continue
        split(parts[i], rule, "\t")
        if (index(path, rule[1]) == 1) return rule[2]
      }
      return "Other"
    }
    function add_area(a) { if (!(a in area_seen)) { area_seen[a] = 1; areas[++area_count] = a } }
    function add_status(key, s) { if (index(statuses[key], s) == 0) statuses[key] = statuses[key] s }
    function status_label(s,    out, i, c) {
      out = ""
      for (i = 1; i <= 3; i++) { c = substr("AMD", i, 1); if (index(s, c)) out = out (out == "" ? "" : "/") c }
      return out
    }
    FILENAME == ARGV[1] { row_count++; pat[row_count] = $1; row_area[row_count] = $3; why[row_count] = $4; add_area($3); next }
    {
      if ($3 > 0) { used[$3] = 1; add_status("row" $3, $1) }
      else {
        a = area_for($2); add_area(a)
        new_count++; new_path[new_count] = $2; new_area[new_count] = a; add_status("new" new_count, $1)
      }
    }
    END {
      for (i = 1; i <= row_count; i++) if (!used[i]) printf "dropped stale row: %s\n", pat[i] > "/dev/stderr"
      for (k = 1; k <= area_count; k++) {
        a = areas[k]; body = ""
        for (i = 1; i <= row_count; i++)
          if (used[i] && row_area[i] == a)
            body = body sprintf("| `%s` | %s | %s |\n", pat[i], status_label(statuses["row" i]), why[i])
        for (i = 1; i <= new_count; i++)
          if (new_area[i] == a)
            body = body sprintf("| `%s` | %s | TODO |\n", new_path[i], status_label(statuses["new" i]))
        if (body == "") continue
        printf "\n### %s\n\n| Path | Change | Reason |\n| --- | --- | --- |\n%s", a, body
      }
      if (new_count) printf "%d new row(s) need a reason (TODO).\n", new_count > "/dev/stderr"
    }
  ' <(printf '%s\n' "$rows" | grep .) <(printf '%s\n' "$matched")
)"

if ((to_stdout)); then
  printf '%s\n' "$ledger"
  exit 0
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT
LEDGER="$ledger" awk '
  /<!-- ledger:start -->/ { print; print ENVIRON["LEDGER"]; print ""; skip = 1; next }
  /<!-- ledger:end -->/ { skip = 0 }
  !skip { print }
' FORK.md >"$tmp"
cat "$tmp" >FORK.md
if fork_ensure_vp; then
  vp fmt FORK.md >/dev/null
else
  echo "vp not found; run \`vp fmt FORK.md\` before committing." >&2
fi
echo "Updated the FORK.md ledger against upstream $(git rev-parse --short "$base")." >&2
