#!/usr/bin/env bash
#
# rev-tag.sh — bump the version, commit and tag it. No gates, no push, no release.
#
# Thin wrapper over `release.sh --tag-only`, which owns the preflight and the bump
# logic (see its header). Run it after every change lands on main. The tag stays
# local (the normal state between releases); the next ./release.sh publishes the
# current version's tag if HEAD is still on it, else bumps past it.
#
# Usage:
#   ./rev-tag.sh [patch|minor|major]   (default: patch)
set -euo pipefail

exec "$(dirname "$0")/release.sh" "$@" --tag-only
