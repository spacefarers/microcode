#!/usr/bin/env bash
# Run inside the Fork release queue, again at publish time for "re-run failed jobs".
set -euo pipefail

fail() { echo "::error::$*" >&2; exit 1; }
pattern='^v[0-9]+\.[0-9]+\.[0-9]+-microcode\.[0-9]+$'
[[ "$(git rev-parse HEAD)" == "$GITHUB_SHA" ]] || fail "Expected checkout of $GITHUB_SHA"
git merge-base --is-ancestor HEAD origin/main || fail "$GITHUB_SHA is not on main"

latest=""
while read -r candidate; do
  if [[ "$candidate" =~ $pattern ]]; then latest="$candidate"; break; fi
done < <(git tag --sort=-v:refname -l 'v*-microcode.*')

published="$(gh release list --exclude-drafts --limit 1 --json tagName --jq '.[0].tagName')"
if [[ -n "$published" ]]; then
  git merge-base --is-ancestor "$published" HEAD || fail "$GITHUB_SHA does not include $published"
fi
if [[ -n "$latest" ]]; then
  git merge-base --is-ancestor "$latest" HEAD || fail "$GITHUB_SHA does not include $latest"
fi

if [[ -n "${1:-}" ]]; then
  tag="v${1#v}"
elif [[ -n "$latest" && "$(git rev-parse "$latest^{commit}")" == "$GITHUB_SHA" ]]; then
  tag="$latest"
else
  prefix="v$(jq -er .version apps/server/package.json)-microcode."
  next=1
  if [[ "$latest" == "$prefix"* ]]; then next=$((10#${latest##*.} + 1)); fi
  tag="$prefix$next"
fi
[[ "$tag" =~ $pattern ]] || fail "Invalid release tag: $tag"
if [[ "$GITHUB_REF" == refs/tags/* && "$GITHUB_REF" != "refs/tags/$tag" ]]; then
  fail "Expected $GITHUB_REF, got $tag"
fi
if [[ "$tag" == "$latest" ]]; then
  [[ "$(git rev-parse "$tag^{commit}")" == "$GITHUB_SHA" ]] || fail "$tag belongs to another commit"
  if [[ "$published" == "$tag" ]]; then
    echo "::notice::$tag already published"
    exit 0
  fi
else
  [[ "$(printf '%s\n' "$latest" "$tag" | sort -V | tail -1)" == "$tag" ]] || fail "$latest supersedes $tag"
  # A GITHUB_TOKEN push will not start either workflow. Both already run on the main push.
  git push origin "$GITHUB_SHA:refs/tags/$tag"
fi
echo "Releasing $tag from $GITHUB_SHA"
echo "version=${tag#v}" >> "$GITHUB_OUTPUT"
echo "tag=$tag" >> "$GITHUB_OUTPUT"
