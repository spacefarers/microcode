#!/usr/bin/env bash
# microcode: merges an upstream T3 Code release into the fork on its own branch.
#
#   fork/sync-upstream.sh                     merge the newest stable upstream tag (vX.Y.Z) into main
#   fork/sync-upstream.sh --ref main          merge upstream main instead (or --ref <tag|commit>)
#   fork/sync-upstream.sh --dry-run           only report what the merge would touch; changes nothing
#   fork/sync-upstream.sh --base <rev>        branch from <rev> instead of main
#   fork/sync-upstream.sh --branch <name>     sync branch name (default michael/sync-upstream-YYYYMMDD, PT)
#   fork/sync-upstream.sh --no-regen          skip regenerating generated files (fork/generated.txt)
#
# The merge is a real merge commit on the sync branch; land it with "Create a merge commit".
# Conflicts it resolves itself: upstream workflows stay deleted, fork-replaced files
# (fork/ours-paths.txt, as `merge=ours` in .git/info/attributes for the merge only) keep the
# fork's copy, and generated files take upstream's copy and are rebuilt with their command from
# fork/generated.txt. Anything else is left for you: fix it, `git add` it, and run the script
# again to finish (it resumes the merge in progress).
#
# Exit: 0 merged, 2 conflicts remain, 3 nothing to merge, 1 error.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
# shellcheck source=fork/lib.sh
. fork/lib.sh

ref="latest-stable"
base="main"
branch=""
dry_run=0
regen=1
while (($#)); do
  case "$1" in
    --ref) ref="${2:?--ref needs a value}"; shift 2 ;;
    --base) base="${2:?--base needs a revision}"; shift 2 ;;
    --branch) branch="${2:?--branch needs a name}"; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    --no-regen) regen=0; shift ;;
    -h | --help) sed -n '2,18p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) fork_die "unknown argument: $1" ;;
  esac
done

REMOTE="$FORK_UPSTREAM_REMOTE"
WORKFLOW_DIR=.github/workflows
DENYLIST=packages/shared/src/fork/phoneHomeDenylist.ts

is_upstream_workflow() { [[ "$1" == "$WORKFLOW_DIR"/* && "${1##*/}" != fork-* ]]; }
matches_list() { [[ -n "$(printf '%s\n' "$1" | fork_filter_globs "$2")" ]]; }

# What the merge does with a file both sides changed: "workflow", "ours", "generated" or "manual".
action_for() {
  if is_upstream_workflow "$1"; then echo workflow
  elif matches_list "$1" fork/ours-paths.txt; then echo ours
  elif matches_list "$1" fork/generated.txt; then echo generated
  else echo manual
  fi
}

describe_action() {
  case "$1" in
    workflow) echo "auto: upstream workflow stays deleted" ;;
    ours) echo "auto: fork copy wins (fork/ours-paths.txt)" ;;
    generated) echo "auto: upstream copy, then regenerate" ;;
    manual) echo "resolve by hand" ;;
  esac
}

ledger_reason() {
  printf 'M\t%s\n' "$1" | fork_ledger_match FORK.md | awk -F'\t' '{ print ($3 > 0 ? $6 : "not in the FORK.md ledger") }'
}

# Commands from fork/generated.txt whose glob matches a path on stdin, in file order.
regen_commands() {
  local paths
  paths="$(cat)"
  fork_list fork/generated.txt | while IFS=$'\t' read -r glob command; do
    if [[ -n "$(printf '%s\n' "$paths" | fork_filter_globs <(printf '%s\n' "$glob"))" ]]; then
      printf '%s\n' "$command"
    fi
  done | awk '!seen[$0]++'
}

apply_git_config() {
  git config rerere.enabled true
  git config rerere.autoupdate true
  git config merge.renameLimit 20000
  git config diff.renameLimit 20000
  git config merge.conflictStyle zdiff3
  # `merge=ours` in .git/info/attributes needs this driver.
  git config merge.ours.driver true
  git remote get-url "$REMOTE" >/dev/null 2>&1 || git remote add "$REMOTE" "$FORK_UPSTREAM_URL"
  git config "remote.$REMOTE.pushurl" DISABLED
  git config "remote.$REMOTE.tagOpt" --no-tags
  git config --replace-all "remote.$REMOTE.fetch" "+refs/heads/main:refs/remotes/$REMOTE/main"
}

# Rewrites the `merge=ours` block of .git/info/attributes: from fork/ours-paths.txt, or removed
# with `clear`. The block exists only while the sync merge runs, so other merges in this clone
# (feature branches, rebases) never silently keep one side of those files.
write_attributes() {
  local file block="" tmp
  file="$(git rev-parse --git-path info/attributes)"
  [[ "${1:-}" == clear && ! -f "$file" ]] && return 0
  mkdir -p "$(dirname "$file")"
  touch "$file"
  if [[ "${1:-}" != clear ]]; then
    block="$(
      echo "# microcode:begin (written by fork/sync-upstream.sh from fork/ours-paths.txt)"
      fork_list fork/ours-paths.txt | sed -e 's#^/##' -e 's#^#/#' -e 's#$# merge=ours#'
      echo "# microcode:end"
    )"
  fi
  tmp="$(mktemp)"
  BLOCK="$block" awk '
    /^# microcode:begin/ { skip = 1; next }
    /^# microcode:end/ { skip = 0; next }
    !skip { print }
    END { if (ENVIRON["BLOCK"] != "") print ENVIRON["BLOCK"] }
  ' "$file" >"$tmp"
  cat "$tmp" >"$file"
  rm -f "$tmp"
}

# Fetches into refs/remotes/<remote>/... so upstream's tags never mix with the fork's own.
fetch_upstream() {
  local source="$REMOTE"
  git remote get-url "$REMOTE" >/dev/null 2>&1 || source="$FORK_UPSTREAM_URL"
  git fetch --quiet --no-tags "$source" "$@"
}

# Sets `target` (a commit) and `label` (what to call it) from --ref.
resolve_target() {
  local tag=""
  fetch_upstream "+refs/heads/main:refs/remotes/$REMOTE/main"
  case "$ref" in
    latest-stable)
      tag="$(git ls-remote --tags --refs "$(git remote get-url "$REMOTE" 2>/dev/null || echo "$FORK_UPSTREAM_URL")" 'v*' |
        sed 's#.*refs/tags/##' | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n 1)"
      [[ -n "$tag" ]] || fork_die "no stable vX.Y.Z tag found upstream"
      ;;
    main) target="$(git rev-parse "refs/remotes/$REMOTE/main")"; label="main" ;;
    v*) tag="$ref" ;;
    *)
      if git rev-parse --verify --quiet "$ref^{commit}" >/dev/null; then
        target="$(git rev-parse "$ref^{commit}")"
      else
        # GitHub serves any full commit id or branch name it has.
        fetch_upstream "$ref" || fork_die "upstream has no ref or commit '$ref'"
        target="$(git rev-parse "FETCH_HEAD^{commit}")"
      fi
      label="$ref"
      ;;
  esac
  if [[ -n "$tag" ]]; then
    fetch_upstream "+refs/tags/$tag:refs/remotes/$REMOTE/tags/$tag" || fork_die "upstream has no tag '$tag'"
    target="$(git rev-parse "refs/remotes/$REMOTE/tags/$tag^{commit}")"
    label="$tag"
  fi
  label="$label ($(git rev-parse --short "$target"))"
}

dry_run_report() {
  local base_commit="$1" merge_base fork_changes upstream_changes overlap conflicts terms
  merge_base="$(git merge-base "$base_commit" "$target")"
  echo "Fork base: $base ($(git rev-parse --short "$base_commit"))"
  echo "Last merged upstream: $(git rev-parse --short "$merge_base")"
  echo "Upstream commits to merge: $(git rev-list --count "$merge_base..$target")"
  upstream_changes="$(git -c core.quotePath=false diff --name-only --no-renames "$merge_base" "$target" -- . ':!.repos')"
  fork_changes="$(git -c core.quotePath=false diff --name-only --no-renames "$merge_base" "$base_commit")"
  echo "Upstream files changed (outside .repos/): $(printf '%s\n' "$upstream_changes" | grep -c . || true)"
  echo "Fork files changed: $(printf '%s\n' "$fork_changes" | grep -c . || true)"

  overlap="$(LC_ALL=C comm -12 <(printf '%s\n' "$upstream_changes" | LC_ALL=C sort) <(printf '%s\n' "$fork_changes" | LC_ALL=C sort) | grep . || true)"
  echo
  echo "Upstream changes to fork-changed files ($(printf '%s\n' "$overlap" | grep -c . || true)):"
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    action="$(action_for "$path")"
    if [[ "$action" == manual ]]; then
      printf '  %-60s review: %s\n' "$path" "$(ledger_reason "$path")"
    else
      printf '  %-60s %s\n' "$path" "$(describe_action "$action")"
    fi
  done <<<"$overlap"

  local new_workflows
  new_workflows="$(git diff --name-only --diff-filter=A "$merge_base" "$target" -- "$WORKFLOW_DIR" | grep -v '/fork-' || true)"
  if [[ -n "$new_workflows" ]]; then
    echo
    echo "New upstream workflows (removed by the merge):"
    sed 's/^/  /' <<<"$new_workflows"
  fi

  echo
  conflicts="$(git -c merge.renameLimit=20000 merge-tree --write-tree --name-only --no-messages "$base_commit" "$target" | tail -n +2 || true)"
  echo "Predicted conflicts, before rerere ($(printf '%s\n' "$conflicts" | grep -c . || true)):"
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    printf '  %-60s %s\n' "$path" "$(describe_action "$(action_for "$path")")"
  done <<<"$conflicts"

  local regen
  regen="$(printf '%s\n' "$upstream_changes" | regen_commands)"
  if [[ -n "$regen" ]]; then
    echo
    echo "Regenerated after the merge:"
    printf '  %s\n' "$regen"
  fi

  if [[ -f "$DENYLIST" ]]; then
    terms="$(fork_denylist_terms "$DENYLIST" | cut -f2 | paste -sd'|' -)"
    echo
    echo "Upstream lines that add phone-home hosts (review; fork/check-fork.sh fails on new ones):"
    git -c core.quotePath=false diff -U0 --no-color "$merge_base" "$target" -- . ':!.repos' ':!*.md' \
      ':!docs' ':!**/i18n/translations/**' |
      TERMS="$terms" awk '
        BEGIN { re = ENVIRON["TERMS"] }
        /^\+\+\+ b\// { file = substr($0, 7); next }
        /^\+/ && $0 ~ re { if (++n <= 40) printf "  %s: %s\n", file, substr(substr($0, 2), 1, 160) }
        END { if (n > 40) printf "  ... %d more\n", n - 40; if (!n) print "  none" }
      '
  fi
}

# Resolves the conflicts the fork has a rule for; prints the ones left.
auto_resolve() {
  local path action conflicts workflows
  # Read each list before changing the index: git diff refreshes it and would race git rm for the lock.
  conflicts="$(git -c core.quotePath=false diff --name-only --diff-filter=U)"
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    action="$(action_for "$path")"
    case "$action" in
      workflow) git rm -q -f -- "$path" ;;
      ours | generated)
        local stage=2 side=--ours
        [[ "$action" == generated ]] && { stage=3; side=--theirs; }
        if git ls-files -s -- "$path" | awk -v s="$stage" '$3 == s { found = 1 } END { exit !found }'; then
          git checkout "$side" -- "$path" && git add -- "$path"
        else
          git rm -q -f -- "$path"
        fi
        ;;
    esac
  done <<<"$conflicts"
  # Workflows upstream added cleanly.
  workflows="$(git ls-files -- "$WORKFLOW_DIR")"
  while IFS= read -r path; do
    if is_upstream_workflow "$path"; then git rm -q -f -- "$path"; fi
  done <<<"$workflows"
}

print_conflicts() {
  local conflicts="$1"
  echo
  echo "Unresolved conflicts ($(printf '%s\n' "$conflicts" | grep -c .)):"
  while IFS= read -r path; do
    printf '  %-60s %s\n' "$path" "$(ledger_reason "$path")"
  done <<<"$conflicts"
  cat <<EOF

Next: resolve each file (keep the fork's \`microcode:\` hunks, take upstream's everything else),
\`git add\` it, then run fork/sync-upstream.sh again to regenerate files and commit the merge.
Abandon with: git merge --abort
EOF
}

# ---------------------------------------------------------------------------------------------

if ((dry_run)); then
  base_commit="$(git rev-parse --verify "$base^{commit}")" || fork_die "unknown base '$base'"
  resolve_target
  echo "Target: $label"
  if git merge-base --is-ancestor "$target" "$base_commit"; then
    echo "Already merged into $base; nothing to do."
    exit 3
  fi
  dry_run_report "$base_commit"
  echo
  echo "Dry run: nothing was changed."
  exit 0
fi

apply_git_config

if git rev-parse --quiet --verify MERGE_HEAD >/dev/null; then
  target="$(git rev-parse MERGE_HEAD)"
  label="$(head -n 1 "$(git rev-parse --git-path MERGE_MSG)" | sed -n 's/^chore(fork): merge upstream //p')"
  label="${label:-$(git rev-parse --short "$target")}"
  echo "Target: $label"
  echo "Resuming the merge in progress on $(git branch --show-current)."
else
  [[ -z "$(git status --porcelain --untracked-files=no)" ]] ||
    fork_die "the working tree has uncommitted changes; commit or stash them first"
  base_commit="$(git rev-parse --verify "$base^{commit}")" || fork_die "unknown base '$base'"
  resolve_target
  echo "Target: $label"
  branch="${branch:-michael/sync-upstream-$(TZ=America/Los_Angeles date +%Y%m%d)}"
  if [[ "$(git branch --show-current)" != "$branch" ]]; then
    if git rev-parse --quiet --verify "refs/heads/$branch" >/dev/null; then
      if git merge-base --is-ancestor "$target" "refs/heads/$branch"; then
        echo "Branch $branch already contains $label. Push it and open the PR."
        exit 3
      fi
      fork_die "branch $branch exists without $label; delete it or pass --branch <name>"
    fi
    if git merge-base --is-ancestor "$target" "$base_commit"; then
      echo "Already merged into $base; nothing to do."
      exit 3
    fi
    git switch --quiet -c "$branch" "$base_commit"
  elif git merge-base --is-ancestor "$target" HEAD; then
    echo "$branch already contains $label; nothing to do."
    exit 3
  fi
  echo "Merging upstream $label into $branch."
  write_attributes
  trap 'write_attributes clear' EXIT
  # --no-commit even when clean: workflows and generated files are fixed up before the commit.
  git merge --no-ff --no-commit -m "chore(fork): merge upstream $label" "$target" >/dev/null 2>&1 || true
  write_attributes clear
  trap - EXIT
  git rev-parse --quiet --verify MERGE_HEAD >/dev/null ||
    fork_die "git merge did not start; see \`git status\`"
fi

auto_resolve
remaining="$(git -c core.quotePath=false diff --name-only --diff-filter=U)"
if [[ -n "$remaining" ]]; then
  print_conflicts "$remaining"
  exit 2
fi

# Rebuild generated files whose sources or outputs upstream changed.
merge_base="$(git merge-base HEAD MERGE_HEAD)"
commands="$(git -c core.quotePath=false diff --name-only "$merge_base" MERGE_HEAD -- . ':!.repos' | regen_commands)"
if [[ -n "$commands" ]]; then
  if ((regen == 0)); then
    echo "Skipping regeneration (--no-regen). Run these before committing:"
    printf '  %s\n' "$commands"
  else
    fork_ensure_vp || fork_die "vp is not on PATH; install Vite+ or rerun with --no-regen"
    # Generators need installed packages; the lockfile's own command installs them first.
    if [[ ! -d node_modules ]]; then
      commands="$(printf '%s\n%s\n' "$(echo pnpm-lock.yaml | regen_commands)" "$commands" | awk 'NF && !seen[$0]++')"
    fi
    while IFS= read -r command; do
      echo "Regenerating: $command"
      bash -c "$command"
    done <<<"$commands"
    fork_list fork/generated.txt | cut -f1 | sed 's#^#:(glob)#' |
      xargs git ls-files -z -m -o --exclude-standard -- | xargs -0 -r git add --
  fi
fi

# The merge brings in upstream files the pre-commit hook would reformat; upstream already checked them.
git commit --quiet --no-verify --no-edit
echo "Committed $(git rev-parse --short HEAD) on $(git branch --show-current)."

echo
if ! bash fork/check-fork.sh --base "$(git rev-parse HEAD^2)"; then
  echo "fork/check-fork.sh found problems; fix them on this branch before merging."
fi
cat <<EOF

Next:
  git push -u origin $(git branch --show-current)
  gh pr create --base main --title "Merge upstream ${label%% *}"
Land it with "Create a merge commit", never squash or rebase.
EOF
