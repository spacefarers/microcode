# shellcheck shell=bash
# microcode: helpers shared by the fork maintenance scripts. Source it; it needs only git and awk.

FORK_UPSTREAM_REMOTE="${FORK_UPSTREAM_REMOTE:-upstream}"
FORK_UPSTREAM_URL="${FORK_UPSTREAM_URL:-https://github.com/pingdotgg/t3code.git}"

fork_root() { git rev-parse --show-toplevel; }

fork_die() {
  printf 'error: %s\n' "$*" >&2
  exit 1
}

# Lines of a fork/*.txt list without comments and blank lines.
fork_list() {
  [[ -f "$1" ]] || return 0
  sed -e 's/[[:space:]]*#.*$//' -e '/^[[:space:]]*$/d' "$1"
}

# The upstream commit the current tree forked from: the merge base of HEAD and `$1`
# (default: the upstream remote's main).
fork_base() {
  local ref="${1:-$FORK_UPSTREAM_REMOTE/main}"
  git rev-parse --verify --quiet "$ref^{commit}" >/dev/null ||
    fork_die "unknown upstream ref '$ref'. Fetch it first: git fetch --no-tags $FORK_UPSTREAM_REMOTE +refs/heads/main:refs/remotes/$FORK_UPSTREAM_REMOTE/main"
  git merge-base HEAD "$ref"
}

# "STATUS<TAB>PATH" for every file that differs from upstream at `$1`, counting committed,
# staged, unstaged and untracked files. Renames show as a delete plus an add.
fork_changed_files() {
  local base="$1"
  {
    git -c core.quotePath=false diff --name-status --no-renames "$base" --
    git -c core.quotePath=false ls-files --others --exclude-standard | sed 's/^/A\t/'
  } | awk -F'\t' '!seen[$2]++ { print substr($1, 1, 1) "\t" $2 }' | LC_ALL=C sort -t$'\t' -k2
}

# Awk source for glob2re(): gitignore-style globs (`*`, `**`, `?`, `{a,b}`) as anchored EREs.
FORK_AWK_GLOB='
function glob2re(glob,    i, c, n, out, depth) {
  out = ""; n = length(glob); depth = 0
  for (i = 1; i <= n; i++) {
    c = substr(glob, i, 1)
    if (c == "*") {
      if (substr(glob, i + 1, 1) == "*") {
        if (substr(glob, i + 2, 1) == "/") { out = out "(.*/)?"; i += 2 } else { out = out ".*"; i++ }
      } else out = out "[^/]*"
    } else if (c == "?") out = out "[^/]"
    else if (c == "{") { out = out "("; depth++ }
    else if (c == "}" && depth > 0) { out = out ")"; depth-- }
    else if (c == "," && depth > 0) out = out "|"
    else if (index(".+()^$|[]\\", c)) out = out "\\" c
    else out = out c
  }
  return "^" out "$"
}'

# Prints the paths on stdin ("STATUS<TAB>PATH" or bare paths) that match a glob in list file `$1`
# (the first tab-separated field of each line).
fork_filter_globs() {
  local list="$1"
  awk -F'\t' "$FORK_AWK_GLOB"'
    FILENAME == ARGV[1] { sub(/[[:space:]]*#.*$/, ""); if ($1 != "") res[++n] = glob2re($1); next }
    { path = NF > 1 ? $2 : $1; for (i = 1; i <= n; i++) if (path ~ res[i]) { print; next } }
  ' "$list" -
}

# Ledger rows of FORK.md as "PATTERN<TAB>STATUS<TAB>AREA<TAB>REASON".
fork_ledger_rows() {
  awk '
    /<!-- ledger:start -->/ { on = 1; next }
    /<!-- ledger:end -->/ { on = 0 }
    !on { next }
    /^### / { area = substr($0, 5); next }
    /^\| `/ {
      line = $0
      sub(/^\| `/, "", line)
      pattern = substr(line, 1, index(line, "`") - 1)
      rest = substr(line, index(line, "`") + 1)
      split(rest, cells, "|")
      status = cells[2]; gsub(/[[:space:]]/, "", status)
      reason = cells[3]; sub(/^[[:space:]]+/, "", reason); sub(/[[:space:]]+$/, "", reason)
      print pattern "\t" status "\t" area "\t" reason
    }
  ' "${1:-FORK.md}"
}

# Joins "STATUS<TAB>PATH" lines on stdin to the first FORK.md ledger row whose pattern matches:
# "STATUS<TAB>PATH<TAB>ROW_INDEX<TAB>ROW_STATUS<TAB>AREA<TAB>REASON", ROW_INDEX 0 when unlisted.
fork_ledger_match() {
  local fork_md="${1:-FORK.md}"
  awk -F'\t' "$FORK_AWK_GLOB"'
    FILENAME == ARGV[1] {
      n++; pat[n] = $1; re[n] = glob2re($1); st[n] = $2; area[n] = $3; why[n] = $4; next
    }
    {
      hit = 0
      for (i = 1; i <= n; i++) if (pat[i] == $2) { hit = i; break }
      if (!hit) for (i = 1; i <= n; i++) if ($2 ~ re[i]) { hit = i; break }
      if (hit) print $1 "\t" $2 "\t" hit "\t" st[hit] "\t" area[hit] "\t" why[hit]
      else print $1 "\t" $2 "\t0\t\t\t"
    }
  ' <(fork_ledger_rows "$fork_md") -
}

# The vp binary, loading the user's Vite+ env when it is not on PATH yet.
fork_ensure_vp() {
  command -v vp >/dev/null 2>&1 && return 0
  # shellcheck disable=SC1091
  [[ -f "$HOME/.config/vite-plus/env" ]] && . "$HOME/.config/vite-plus/env"
  command -v vp >/dev/null 2>&1
}

# "TERM<TAB>ERE" for each rule of EGRESS_DENYLIST in `$1` (packages/shared/src/fork/phoneHomeDenylist.ts),
# read straight from the TypeScript source. TERM is the host plus any path prefix.
fork_denylist_terms() {
  local rule host prefix re
  awk '/EGRESS_DENYLIST/ { on = 1 } on { printf "%s ", $0 } on && /^\];/ { exit }' "$1" |
    grep -oE '\{[^{}]*host:[^{}]*\}' |
    while IFS= read -r rule; do
      host="$(sed -nE 's/.*host: *"([^"]+)".*/\1/p' <<<"$rule")"
      prefix="$(sed -nE 's/.*pathPrefix: *"([^"]+)".*/\1/p' <<<"$rule")"
      re="$(sed 's/[.]/\\./g' <<<"$host$prefix")"
      [[ -n "$prefix" ]] && re="$re([^A-Za-z0-9._-]|\$)"
      printf '%s\t%s\n' "$host$prefix" "$re"
    done | sort -u
}
