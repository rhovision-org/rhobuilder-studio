#!/usr/bin/env bash
# Publish to the gh-pages branch without disturbing anything else on it.
#
#   pages-publish.sh root <dir>      the live demo: replace the site root,
#                                    keeping every pr-*/ preview
#   pages-publish.sh pr-<n> <dir>    a PR preview at /pr-<n>/
#   pages-publish.sh pr-<n> --remove drop a PR preview
#
# Needs GITHUB_TOKEN and GITHUB_REPOSITORY (set in Actions).
set -euo pipefail
target="$1"; source="$2"
case "$target" in root|pr-[0-9]*) ;; *) echo "bad target: $target" >&2; exit 2 ;; esac
[ "$source" = "--remove" ] || source="$(cd "$source" && pwd)"

work="$(mktemp -d)"
remote="${PAGES_REMOTE:-https://x-access-token:${GITHUB_TOKEN}@github.com/${GITHUB_REPOSITORY}.git}"
if git clone --quiet --depth 1 --branch gh-pages "$remote" "$work" 2>/dev/null; then :; else
  git init -q -b gh-pages "$work"; git -C "$work" remote add origin "$remote"
fi
cd "$work"
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

apply() {
  if [ "$target" = root ]; then
    # Keep CNAME: the custom domain (visual.rholo.org) is a file on this branch; deleting it
    # makes GitHub Pages drop the custom domain and every request 404s.
    find . -mindepth 1 -maxdepth 1 ! -name .git ! -name 'pr-*' ! -name .nojekyll ! -name CNAME -exec rm -rf {} +
    cp -R "$source"/. .
  else
    rm -rf "$target"
    [ "$source" = "--remove" ] || { mkdir -p "$target"; cp -R "$source"/. "$target"/; }
  fi
  touch .nojekyll
  git add -A
}

apply
if git diff --cached --quiet; then echo "nothing to publish"; exit 0; fi
git commit -q -m "pages: ${target} ${GITHUB_SHA:-}"
for attempt in 1 2 3 4; do
  if git push -q origin gh-pages; then echo "published ${target}"; exit 0; fi
  # Someone else published meanwhile: start again from their tip.
  sleep $((attempt * 3))
  git fetch -q --depth 1 origin gh-pages
  git reset -q --hard origin/gh-pages
  apply
  git diff --cached --quiet && exit 0
  git commit -q -m "pages: ${target} ${GITHUB_SHA:-}"
done
echo "could not publish ${target}" >&2; exit 1
