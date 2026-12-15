#!/usr/bin/env bash
#
# release.sh — cut a new Seeker release from `main`.
#
# Refuses to run OUTSIDE the dev container: releases are cut from the container.
#
# What it does, in order:
#   1. Preflight — must run from the repo root, on `main`, with a clean working
#      tree that is in sync with origin. A release built from a dirty or stale
#      tree is not reproducible, so we refuse rather than guess.
#   2. Basics — probe the HTTPS hosts the gates download from (fails fast with a
#      plain message instead of stalling for minutes), then install deps (npm ci,
#      from the lockfile), typecheck, test, build,
#      then the E2E retrieval gate and the E2E Obsidian gate (npm run
#      test:e2e:retrieval, then npm run test:e2e:obsidian). A release that does
#      not build green, or whose shipped ranking has regressed, never leaves this
#      machine. The retrieval gate launches a real Chromium and needs NETWORK on
#      its first run to download the ~100 MB embedding model into .bench-cache/
#      (cached thereafter); it fails loudly up front if no Chromium is resolvable.
#      The Obsidian gate drives the real Obsidian app; on macOS (no auto-download)
#      it defaults OBSIDIAN_PATH to /Applications/Obsidian.app and fails up front
#      if that binary is missing.
#   3. Bump — `npm version <part>` (default: patch). Via .npmrc (empty tag
#      prefix) and version-bump.mjs this rewrites manifest.json + versions.json,
#      commits all three, and tags the commit with the BARE version — no leading
#      "v", which Obsidian's installer and BRAT require to match manifest
#      "version" exactly.
#      SKIPPED when HEAD already carries the current version's tag, that tag
#      is not on origin yet (the normal state after ./rev-tag.sh), and no
#      patch|minor|major was passed: the release then publishes THAT version
#      as-is. Otherwise it bumps; older local-only tags stay local and are
#      never published.
#   4. Push — push the branch and tag to origin in ONE atomic push. Pushing the
#      tag fires .github/workflows/release.yml, which rebuilds the assets and
#      publishes the GitHub Release. This is the default because a tag left
#      unpushed is a release that silently never happened (see GOTCHA). Pass
#      --no-push to stop after tagging; the script then prints the exact push
#      command to run when you are ready.
#
# GOTCHA — the tag is what publishes, and a plain `git push` does NOT push
# tags. Pushing only the version commit leaves GitHub with "No releases
# published". So never push version commits or tags by hand (no `git push
# --tags`: it would publish stale local-only versions): run ./release.sh, which
# pushes branch + ONE tag together.
#
# Usage:
#   ./release.sh [patch|minor|major] [--no-push]
#   ./release.sh [patch|minor|major] --tag-only
#
# --tag-only: preflight + bump/commit/tag (steps 1 and 3) only. Skips the
# basics/E2E gates and never pushes — for revving the version without cutting a
# release. A local-only current tag is the normal state between releases, not
# an error. Refuses when HEAD already carries the current version's tag (no
# commits to version). The next full ./release.sh publishes the tag only if
# HEAD is still on it (see step 3).
#
# Escape hatch: set RELEASE_ALLOW_BRANCH=1 to release from a branch other than
# main (rarely correct — normally a release commit belongs on main).

set -euo pipefail

readonly MAIN_BRANCH="main"

part="patch"
part_given=0 # 1 = patch|minor|major passed explicitly: always bump
push=1
tag_only=0
# Set by preflight (full release only): 1 = HEAD already carries the current
# version's tag, which is not on origin yet, so publish it instead of bumping.
publish_current_tag=0

parse_args() {
  for arg in "$@"; do
    case "${arg}" in
      patch | minor | major)
        part="${arg}"
        part_given=1
        ;;
      --no-push) push=0 ;;
      --tag-only)
        tag_only=1
        push=0
        ;;
      -h | --help)
        # Print the usage block above (the leading comment lines) and exit.
        sed -n '2,/^set -euo/{/^set -euo/!p}' "$0" | sed 's/^# \{0,1\}//'
        exit 0
        ;;
      *)
        echo "release.sh: unknown argument [${arg}]" >&2
        echo "usage: ./release.sh [patch|minor|major] [--no-push | --tag-only]" >&2
        exit 2
        ;;
    esac
  done
}

step() { printf '\n=== %s ===\n' "$1"; }
die() {
  echo "release.sh: $1" >&2
  exit 1
}

# Releases are cut from the dev container, never from the host. Same marker
# files the shell helper `is_in_container` checks; inlined because release.sh must not
# depend on a profile-only function. RELEASE_CONTAINER_MARKERS exists ONLY so
# a test driving release.sh from inside the container can point the check at
# a file that does not exist.
is_in_container() {
  local marker
  for marker in ${RELEASE_CONTAINER_MARKERS:-/.dockerenv /run/.containerenv}; do
    [[ -f "${marker}" ]] && return 0
  done
  return 1
}
refuse_out_of_container() {
  if ! is_in_container; then
    die "release is cut from container"
  fi
}

preflight() {
  step "Preflight"

  # Run from the repo root so npm scripts and relative paths resolve.
  cd "$(dirname "$0")"

  local branch
  branch="$(git rev-parse --abbrev-ref HEAD)"
  if [[ "${branch}" != "${MAIN_BRANCH}" && "${RELEASE_ALLOW_BRANCH:-0}" != "1" ]]; then
    die "on branch [${branch}], not [${MAIN_BRANCH}]. Release from ${MAIN_BRANCH}, or set RELEASE_ALLOW_BRANCH=1 to override."
  fi

  # A release must be reproducible from committed sources; refuse a dirty tree.
  # main.js and other build artifacts are gitignored, so they do not count.
  if [[ -n "$(git status --porcelain)" ]]; then
    die "working tree is not clean. Commit or stash changes before releasing."
  fi

  # Make sure we are not tagging a commit that is already stale relative to
  # origin, which would ship an out-of-date build.
  git fetch --quiet origin "${branch}"
  local behind
  behind="$(git rev-list --count "HEAD..origin/${branch}")"
  if [[ "${behind}" != "0" ]]; then
    die "local ${branch} is ${behind} commit(s) behind origin. Pull first."
  fi

  if [[ "${tag_only}" == "1" ]]; then
    refuse_rev_without_commits
  else
    decide_publish_current_tag
  fi
}

# Prints the current version (= its tag name) if that tag points at HEAD, else
# nothing.
current_tag_at_head() {
  local tag tag_commit
  tag="$(current_version)"
  tag_commit="$(git rev-parse --quiet --verify "refs/tags/${tag}^{commit}" || true)"
  if [[ -n "${tag_commit}" && "${tag_commit}" == "$(git rev-parse HEAD)" ]]; then
    echo "${tag}"
  fi
}

# Succeeds if tag $1 is on origin. Dies if origin cannot be asked: guessing
# "not there" would publish without a bump on a failed lookup.
tag_on_origin() {
  local refs
  refs="$(git ls-remote --tags origin "refs/tags/$1")" ||
    die "cannot list tags on origin (git ls-remote failed). Check network and auth, then re-run."
  [[ -n "${refs}" ]]
}

# A version per change: revving a HEAD that already has its version would only
# burn a version number on identical code.
refuse_rev_without_commits() {
  local head_tag
  head_tag="$(current_tag_at_head)"
  if [[ -n "${head_tag}" ]]; then
    die "HEAD is already version [${head_tag}]; there are no commits to version. Land a change first."
  fi
}

# ./rev-tag.sh after every change leaves the current version's tag local-only
# until the next release. If HEAD is exactly that tagged commit, the release
# publishes it as-is (no bump), so the gates run on the very commit the tag
# publishes. Otherwise bump: the new version covers all commits since the last
# release and older local-only tags are never published.
decide_publish_current_tag() {
  local tag
  tag="$(current_version)"
  if [[ -z "$(current_tag_at_head)" ]] || tag_on_origin "${tag}"; then
    return 0 # HEAD has commits after its version, or that version is published — bump
  fi
  if [[ "${part_given}" == "1" ]]; then
    echo "HEAD is tagged [${tag}] (not on origin), but [${part}] was passed: bumping ([${tag}] stays local)."
    return 0
  fi
  publish_current_tag=1
  echo "HEAD is tagged [${tag}], which is not on origin yet: publishing it as-is (no bump). Pass patch|minor|major to bump instead."
}

current_version() {
  node -p "require('./package.json').version"
}

# HTTPS hosts the gates download from: the npm registry (npm ci), jsdelivr
# (transformers.js + tesseract.js runtimes) and tessdata (the OCR language pack,
# streamed by the Obsidian gate's OCR test). If one is unreachable the gates do
# not fail, they stall. npm ci retries for minutes, and the OCR test waits out its
# 3-min load timeout in silence, so the release looks hung. Probing first turns
# that into a fast, plain error.
readonly NETWORK_PROBE_URLS=(
  "https://registry.npmjs.org/-/ping"
  "https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/package.json"
  "https://tessdata.projectnaptha.com/4.0.0/"
)
readonly NETWORK_PROBE_TIMEOUT_SECS=15

refuse_broken_network() {
  step "Network"
  local url
  for url in "${NETWORK_PROBE_URLS[@]}"; do
    # Without --fail, any HTTP response (even a 404) exits 0. Only "no answer"
    # (DNS, connect, TLS stall, timeout) exits non-zero, and that is what we
    # are checking for.
    if ! curl --silent --show-error --output /dev/null --max-time "${NETWORK_PROBE_TIMEOUT_SECS}" "${url}"; then
      die "no HTTPS response from [${url}] within ${NETWORK_PROBE_TIMEOUT_SECS}s. The release gates download from this host and would hang without it.
Check the network, then re-run. If 'curl -v ${url}' connects but stops after 'Client hello',
the container's MTU is larger than the host's path MTU (typical behind a WireGuard VPN).
See README_DEVELOPERS.md#release-hangs-on-network."
    fi
  done
  echo "network ok"
}

verify_basics() {
  refuse_broken_network

  step "Install (npm ci)"
  npm ci

  step "Typecheck"
  npm run typecheck

  step "Test"
  npm test

  step "Build"
  npm run build

  step "E2E retrieval gate"
  # The gate (npm run test:e2e:retrieval) indexes the frozen corpus through the real stack
  # in a real Chromium and fails if the shipped ranking regressed. Chromium is the
  # system build in the dev container, else Playwright's bundled one — resolve it
  # the same way scripts/bench.mjs printLaunchInfo does and fail with a plain
  # message BEFORE the ~1-min run when none is found. A tiny node import from the
  # bench harness keeps this bash simple.
  #
  # The precheck reuses the bench harness's resolver, so run it only where that
  # harness (and thus playwright-core) is present — always the case in a real
  # release, whose `npm ci` above installs it. This guard lets a stubbed clone
  # with no bench/ tree (a release-flow test) fall straight through to a
  # stubbed `npm run test:e2e:retrieval`, exercising the push flow without a browser.
  if [[ -f bench/harness/run.mjs ]]; then
    if ! node --input-type=module -e '
      import { existsSync } from "node:fs";
      import { chromium } from "playwright-core";
      import { resolveChromiumPath } from "./bench/harness/run.mjs";
      const path = resolveChromiumPath() ?? chromium.executablePath();
      if (!existsSync(path)) {
        console.error(`No Chromium found at [${path}].`);
        process.exit(1);
      }
      console.log(`chromium=[${path}]`);
    '; then
      die "E2E retrieval gate needs a Chromium and none was found. Run \`npm run bench:setup\` to install Playwright's bundled Chromium (or install a system chromium), then re-run."
    fi
  fi
  npm run test:e2e:retrieval

  step "E2E Obsidian gate"
  # macOS has no auto-download (scripts/setup-obsidian-bin.sh is Linux-only), so
  # default OBSIDIAN_PATH to the standard install and fail BEFORE the multi-minute
  # run if it is absent. Guarded like the Chromium precheck above: a stubbed
  # test clone has no scripts/ tree and must fall through to its stubbed
  # `npm run test:e2e:obsidian`.
  if [[ -f scripts/run-e2e-obsidian.sh && "$(uname -s)" == "Darwin" ]]; then
    export OBSIDIAN_PATH="${OBSIDIAN_PATH:-/Applications/Obsidian.app/Contents/MacOS/Obsidian}"
    if [[ ! -x "${OBSIDIAN_PATH}" ]]; then
      die "E2E Obsidian gate needs Obsidian at [${OBSIDIAN_PATH}]. Install Obsidian, or set OBSIDIAN_PATH to its binary, then re-run."
    fi
  fi
  npm run test:e2e:obsidian
}

bump_and_tag() {
  step "Bump version (${part})"
  # npm version: bumps package.json, runs the "version" script (version-bump.mjs
  # rewrites + git-adds manifest.json and versions.json), then commits and tags.
  npm version "${part}"
}

finish() {
  local version tag branch
  version="$(current_version)"
  tag="${version}"
  branch="$(git rev-parse --abbrev-ref HEAD)"

  if [[ "${push}" == "1" ]]; then
    step "Push ${branch} + tag ${tag}"
    # One atomic push: either both the commit and the tag land, or neither.
    # Pushing them separately can leave the commit on origin with no tag — and
    # it is the tag that publishes the release.
    # --no-follow-tags: never publish older local-only version tags along with it.
    git push --atomic --no-follow-tags origin "${branch}" "${tag}"
    echo
    echo "Pushed. GitHub Actions (release.yml) is now building and publishing the release."
    echo "It will appear here once the run finishes:"
    echo "  https://github.com/nickolay-kondratyev/Obsidian-Seeker/releases"
  else
    step "Version ${tag} is tagged locally — NOT pushed, NO release yet"
    echo "The GitHub Release is created by pushing the TAG. A plain 'git push' pushes"
    echo "only the commit and leaves GitHub with 'No releases published'."
    echo "Push both when ready (this fires the release workflow):"
    echo "  git push --atomic --no-follow-tags origin ${branch} ${tag}"
  fi
}

main() {
  parse_args "$@"
  refuse_out_of_container
  preflight
  if [[ "${tag_only}" == "0" ]]; then
    verify_basics
  fi
  if [[ "${publish_current_tag}" == "0" ]]; then
    bump_and_tag
  fi
  finish
}

main "$@"
