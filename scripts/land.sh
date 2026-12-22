#!/usr/bin/env bash
# Lands the current worktree branch: tests, merges into main, builds the root main.js
# (the dev vault's live plugin) and tags a version. Nothing is pushed.
#
# Usage, from the branch's worktree with everything committed:
#   scripts/land.sh [patch|minor|major]   (default: patch)
set -euo pipefail

readonly MAIN_BRANCH="main"
die() { echo "land.sh: $1" >&2; exit 1; }

part="${1:-patch}"
[[ "${part}" =~ ^(patch|minor|major)$ ]] || die "unknown argument [${part}]. Usage: scripts/land.sh [patch|minor|major]"

cd "$(dirname "$0")/.."
branch="$(git symbolic-ref --quiet --short HEAD)" || die "no branch is checked out. Check out the branch to land."
[[ "${branch}" != "${MAIN_BRANCH}" ]] || die "already on ${MAIN_BRANCH}. Run it from the worktree of the branch to land."
root="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")"

refuse_unlandable() {
  [[ -z "$(git status --porcelain)" ]] || die "this worktree has uncommitted changes. Commit them first."
  [[ "$(git -C "${root}" branch --show-current)" == "${MAIN_BRANCH}" ]] || die "[${root}] is not on ${MAIN_BRANCH}."
  [[ -z "$(git -C "${root}" status --porcelain)" ]] || die "[${root}] has uncommitted changes. Find out whose they are first."
  # The tests must run on exactly what main will hold.
  git merge-base --is-ancestor "${MAIN_BRANCH}" HEAD || die "${MAIN_BRANCH} has commits that [${branch}] lacks. Run: git merge ${MAIN_BRANCH}"
}

refuse_unlandable
commits="$(git rev-list --count "${MAIN_BRANCH}..HEAD")"
[[ "${commits}" != "0" ]] || die "[${branch}] has no commits to land."
tested="$(git rev-parse HEAD)"

[[ -d node_modules/minisearch ]] || npm ci --prefer-offline --no-audit --no-fund
npm run typecheck & typecheck_pid=$!
npm test || { wait "${typecheck_pid}" || true; die "tests failed; nothing was merged."; }
wait "${typecheck_pid}" || die "typecheck failed; nothing was merged."

refuse_unlandable # main can move while the tests run
[[ "$(git rev-parse HEAD)" == "${tested}" ]] || die "[${branch}] changed while the tests ran. Run it again."
if [[ "${commits}" == "1" ]]; then
  git -C "${root}" merge --ff-only "${tested}"
else
  git -C "${root}" merge --no-ff -m "Merge branch '${branch}'" "${tested}"
fi
npm --prefix "${root}" run build
"${root}/rev-tag.sh" "${part}"
echo "Landed [${branch}]. Reload the plugin in Obsidian to use it."
