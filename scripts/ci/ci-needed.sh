#!/usr/bin/env bash
# Which CI jobs does a change need (.github/workflows/ci.yml, job "changes")? Actions minutes cost money since the
# repo went private (Srini, 2026-12-20); coverage stays the same because a job is skipped only when no file it
# tests changed.
#
# Reads the changed file paths (one per line) on stdin and prints three lines for $GITHUB_OUTPUT:
#   server=true|false     API, web/admin, Docker images, e2e, Railway-shaped stack, deploy stack, generated code
#   code=true|false       Mobile typecheck/lint (anything that is not docs)
#   terraform=true|false  Terraform fmt + validate
# When unsure it says true: an empty list, a workflow or CI script change, or any path not listed below runs
# everything. Docs-only means docs/, store/ (Play listing files) and *.md. Mobile-only (apps/mobile/) skips the
# server jobs; the mobile job and the emulator check on the PC (docs/runbooks/mobile-device-tests.md) cover it.
#
#   printf 'docs/a.md\n' | scripts/ci/ci-needed.sh     -> server=false code=false terraform=false
#   scripts/ci/ci-needed.sh --self-test                -> checks the rules on known cases
set -euo pipefail

is_docs() {
  case "$1" in
    docs/* | store/* | *.md) return 0 ;;
    *) return 1 ;;
  esac
}

decide() {
  local any=0 server=false code=false terraform=false file
  while IFS= read -r file || [ -n "$file" ]; do
    [ -z "$file" ] && continue
    any=1
    case "$file" in
      .github/workflows/* | scripts/ci/*) server=true code=true terraform=true ;;
      infra/terraform/*) terraform=true code=true ;;
      apps/mobile/*) code=true ;;
      *) is_docs "$file" || { server=true code=true; } ;;
    esac
  done
  if [ "$any" = 0 ]; then server=true code=true terraform=true; fi
  printf 'server=%s\ncode=%s\nterraform=%s\n' "$server" "$code" "$terraform"
}

if [ "${1:-}" = "--self-test" ]; then
  fail=0
  check() { # $1 = expected output on one line, rest = files
    local want=$1 got
    shift
    got=$(printf '%s\n' "$@" | decide | tr '\n' ' ')
    if [ "$got" != "$want " ]; then
      echo "ci-needed self-test FAILED for [$*]: got '$got' want '$want'"
      fail=1
    fi
  }
  check "server=false code=false terraform=false" docs/qa/x.png README.md store/android/a.png
  check "server=false code=true terraform=false" apps/mobile/app/index.tsx docs/a.md
  check "server=true code=true terraform=false" apps/api/app/main.py
  check "server=true code=true terraform=false" packages/i18n/src/en.ts
  check "server=true code=true terraform=false" pnpm-lock.yaml
  check "server=false code=true terraform=true" infra/terraform/envs/qa/main.tf
  check "server=true code=true terraform=true" .github/workflows/ci.yml
  check "server=true code=true terraform=true" scripts/ci/check-doc-images.mjs
  check "server=true code=true terraform=false" deploy/Caddyfile
  check "server=true code=true terraform=false" some/new/path.txt
  check "server=true code=true terraform=true" ""
  [ "$fail" = 0 ] && echo "ci-needed self-test: ok"
  exit "$fail"
fi

decide
