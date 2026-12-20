#!/usr/bin/env bash
# microcode: checks the fork's invariants against upstream. Needs only git, awk and grep.
#
#   fork/check-fork.sh                    check against the merge base with upstream/main
#   fork/check-fork.sh --base <ref>       check against the merge base with <ref>
#   fork/check-fork.sh --builds           also scan existing build output for phone-home hosts
#   fork/check-fork.sh --list-tests       print the fork's test files (added or changed) and exit
#   fork/check-fork.sh --update-baseline  accept the current phone-home references in source
#
# Checks, each over committed, staged, unstaged and untracked files:
#   1. .github/workflows holds only fork-*.yml.
#   2. Every file that differs from upstream matches a FORK.md ledger row.
#   3. Source names no upstream phone-home endpoint beyond fork/phone-home-baseline.txt.
#   4. Every modified upstream file carries a `microcode:` marker (warning only for tests, data,
#      docs, binary, generated and fork-replaced files).
# Exit 0 when nothing fails (warnings allowed), 1 otherwise.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
# shellcheck source=fork/lib.sh
. fork/lib.sh

base_ref=""
list_tests=0
update_baseline=0
builds=0
while (($#)); do
  case "$1" in
    --base) base_ref="${2:?--base needs a ref}"; shift 2 ;;
    --list-tests) list_tests=1; shift ;;
    --update-baseline) update_baseline=1; shift ;;
    --builds) builds=1; shift ;;
    -h | --help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fork_die "unknown argument: $1" ;;
  esac
done

DENYLIST=packages/shared/src/fork/phoneHomeDenylist.ts
BASELINE=fork/phone-home-baseline.txt
TEST_GLOB='(^|/)(__tests__|test|tests|testkit)/|\.(test|spec|browser\.test)\.[cm]?[jt]sx?$|\.test\.(cjs|mjs|py)$'

base="$(fork_base "${base_ref:-}")"
changed="$(fork_changed_files "$base")"

if ((list_tests)); then
  printf '%s\n' "$changed" | awk -F'\t' '$1 != "D" { print $2 }' | { grep -E "$TEST_GLOB" || true; } |
    while IFS= read -r file; do if [[ -f "$file" ]]; then printf '%s\n' "$file"; fi; done
  exit 0
fi

failures=0
warnings=0
fail() { printf '  FAIL %s\n' "$*"; failures=$((failures + 1)); }
warn() { printf '  warn %s\n' "$*"; warnings=$((warnings + 1)); }

printf 'Fork check against upstream %s (%s files differ).\n' "$(git rev-parse --short "$base")" \
  "$(printf '%s\n' "$changed" | grep -c . || true)"

# 1. Workflows: upstream's are deleted; only fork-owned ones may run.
printf '\n[1/4] Workflows\n'
for file in .github/workflows/*; do
  [[ -e "$file" ]] || continue
  case "${file##*/}" in
    fork-*.yml | fork-*.yaml) ;;
    *) fail "$file is not a fork workflow (fork-*.yml); delete it or rename it" ;;
  esac
done

# 2. Ledger: every fork change is listed, with a reason, in FORK.md.
printf '\n[2/4] FORK.md ledger\n'
[[ -f FORK.md ]] || fork_die "FORK.md is missing; create it with fork/update-ledger.sh"
matched="$(printf '%s\n' "$changed" | grep . | fork_ledger_match FORK.md)"
while IFS=$'\t' read -r status path row row_status _area reason; do
  [[ -n "$path" ]] || continue
  if [[ "$row" == 0 ]]; then
    fail "$status $path is not in the FORK.md ledger (run fork/update-ledger.sh, then give it a reason)"
  elif [[ "$reason" == TODO* || -z "$reason" ]]; then
    fail "$path has no reason in FORK.md"
  elif [[ -n "$row_status" && "$row_status" != *"$status"* ]]; then
    warn "$path is $status, but its FORK.md row says $row_status"
  fi
done <<<"$matched"
used_rows="$(printf '%s\n' "$matched" | awk -F'\t' '$3 > 0 { print $3 }' | sort -u)"
row_index=0
while IFS=$'\t' read -r pattern _rest; do
  row_index=$((row_index + 1))
  grep -qx "$row_index" <<<"$used_rows" || warn "FORK.md row \`$pattern\` matches no changed file (stale?)"
done < <(fork_ledger_rows FORK.md)

# 3. Phone-home: the denylist's hosts, grepped over source (docs, tests and vendored code excluded).
printf '\n[3/4] Phone-home references in source\n'
source_hits() {
  # "count<TAB>term<TAB>file" for each rule and file.
  local id re
  while IFS=$'\t' read -r id re; do
    git -c core.quotePath=false grep --untracked -I -c -E "$re" -- . \
      ':!.repos' ':!**/node_modules/**' ':!docs' ':!apps/docs' ':!apps/marketing' \
      ':!*.md' ':!**/i18n/translations/**' ':!pnpm-lock.yaml' \
      ':!**/*.test.*' ':!**/*.spec.*' ':!**/testkit/**' ':!**/fixtures/**' ':!scripts/scenarios/**' \
      ":!$DENYLIST" ':!scripts/fork/check-no-phone-home.ts' ":!$BASELINE" 2>/dev/null |
      awk -F: -v id="$id" '{ count = $NF; sub(/:[0-9]+$/, ""); print count "\t" id "\t" $0 }' || true
  done < <(fork_denylist_terms "$DENYLIST")
}
if [[ ! -f "$DENYLIST" ]]; then
  fail "$DENYLIST is missing, so the denylist cannot be checked"
else
  hits="$(source_hits | LC_ALL=C sort -t$'\t' -k3,3 -k2,2)"
  if ((update_baseline)); then
    # Keeps each entry's review note (4th column); new entries get a TODO until someone reviews them.
    reviewed="$(fork_list "$BASELINE" 2>/dev/null || true)"
    {
      printf '# microcode: phone-home references in source that were reviewed and accepted (links,\n'
      printf '# ids, disabled code). fork/check-fork.sh fails on any new or larger entry.\n'
      printf '# Columns: count, denylist term, file, why it is harmless (TODO until reviewed).\n'
      printf '# Regenerate after review: fork/check-fork.sh --update-baseline\n'
      printf '%s\n' "$hits" | grep . | awk -F'\t' -v OFS='\t' '
        NR == FNR { note[$2 "\t" $3] = $4; next }
        { print $1, $2, $3, (note[$2 "\t" $3] != "" ? note[$2 "\t" $3] : "TODO: fix it, or say why it is harmless") }
      ' <(printf '%s\n' "$reviewed") -
    } >"$BASELINE"
    printf '  wrote %s (%s entries)\n' "$BASELINE" "$(printf '%s\n' "$hits" | grep -c . || true)"
  else
    while IFS=$'\t' read -r count id file; do
      [[ -n "$file" ]] || continue
      accepted="$(awk -F'\t' -v id="$id" -v file="$file" '$2 == id && $3 == file { print $1; exit }' "$BASELINE" 2>/dev/null || true)"
      if [[ -z "$accepted" ]]; then
        fail "$file names $id ($count time(s)); new since the baseline"
      elif ((count > accepted)); then
        fail "$file names $id $count time(s), baseline $accepted"
      fi
    done <<<"$hits"
    if [[ -f "$BASELINE" ]]; then
      gone="$(fork_list "$BASELINE" | awk -F'\t' 'NR == FNR { seen[$2 "\t" $3] = 1; next } !seen[$2 "\t" $3]' \
        <(printf '%s\n' "$hits") - | grep -c . || true)"
      ((gone == 0)) || warn "$gone baseline entries no longer match; refresh with --update-baseline"
      unreviewed="$(fork_list "$BASELINE" | awk -F'\t' '$4 == "" || $4 ~ /^TODO/' | grep -c . || true)"
      ((unreviewed == 0)) || warn "$unreviewed baseline entries have no review note in $BASELINE"
    fi
  fi
  if ((builds)); then
    node scripts/fork/check-no-phone-home.ts || fail "build output names a phone-home endpoint"
  fi
fi

# 4. Markers: modified upstream files say where the fork touched them.
printf '\n[4/4] microcode: markers in modified upstream files\n'
MARKER='microcode:|(//|#|\*|<!--)[[:space:]]*microcode([^[:alnum:]_./-]|$)'
soft="$( (fork_list fork/ours-paths.txt; fork_list fork/generated.txt | cut -f1) | sort -u)"
while IFS=$'\t' read -r status path; do
  [[ "$status" == M && -f "$path" ]] || continue
  grep -qE "$MARKER" "$path" && continue
  why=""
  if [[ "$path" =~ $TEST_GLOB ]]; then why="test"
  elif [[ "$path" =~ \.(json|jsonc|webmanifest|lock|ya?ml)$ ]]; then why="data"
  elif [[ "$path" =~ \.md$ ]]; then why="doc"
  elif ! grep -Iq . "$path"; then why="binary"
  elif [[ -n "$(printf '%s\n' "$path" | fork_filter_globs <(printf '%s\n' "$soft"))" ]]; then why="generated or fork-replaced"
  fi
  if [[ -n "$why" ]]; then
    warn "$path ($why) has no microcode marker"
  else
    fail "$path is modified but has no \`microcode:\` marker comment"
  fi
done <<<"$changed"

printf '\n%s failure(s), %s warning(s).\n' "$failures" "$warnings"
((failures == 0))
