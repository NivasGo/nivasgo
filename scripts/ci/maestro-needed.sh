#!/usr/bin/env bash
# Does a change set need the Maestro flows on the Android emulator (run on this PC before merging; docs/runbooks/mobile-device-tests.md)?
#
# Reads the changed file paths (one per line) on stdin and prints "true" or "false". When unsure it says true:
# only a change made entirely of files that cannot reach the app skips the emulator (Srini, 2026-12-07). Those are
# the web and admin apps, the web-only session package, the Playwright suite, the API's own tests, and docs.
# Everything else runs it: apps/mobile, apps/api (responses), packages/api-client, packages/i18n,
# packages/ui-tokens, packages/config, workflows, scripts, infra, root package.json / pnpm-lock.yaml, and any
# path not listed here. An empty list also runs it (we could not tell what changed).
#
#   printf 'apps/web/x.tsx\n' | scripts/ci/maestro-needed.sh   -> false
#   scripts/ci/maestro-needed.sh --self-test                   -> checks the rules on known cases
set -euo pipefail

cannot_reach_app() {
  case "$1" in
    apps/web/* | apps/admin/*) return 0 ;;
    packages/web-session/* | packages/e2e/*) return 0 ;;
    apps/api/tests/*) return 0 ;;
    docs/* | store/*) return 0 ;;
    *.md) return 0 ;;
    *) return 1 ;;
  esac
}

decide() {
  local any=0 file
  while IFS= read -r file || [ -n "$file" ]; do
    [ -z "$file" ] && continue
    any=1
    if ! cannot_reach_app "$file"; then
      echo true
      return
    fi
  done
  if [ "$any" = 0 ]; then echo true; else echo false; fi
}

if [ "${1:-}" = "--self-test" ]; then
  fail=0
  check() {
    local want="$1" got
    shift
    got=$(printf '%s\n' "$@" | decide)
    if [ "$got" != "$want" ]; then
      echo "self-test: expected $want for: $*" >&2
      fail=1
    fi
  }
  check false apps/web/src/app/page.tsx apps/admin/src/x.ts packages/e2e/tests/a.spec.ts docs/qa/x.png README.md
  check false apps/api/tests/test_owner.py packages/web-session/src/index.ts
  check true apps/mobile/app/owner/index.tsx
  check true apps/web/src/a.tsx apps/api/app/routers/owner.py
  check true packages/api-client/src/sdk.gen.ts
  check true packages/i18n/src/en.ts
  check true packages/ui-tokens/tokens.json
  check true packages/config/eslint.js
  check true .github/workflows/ci.yml
  check true pnpm-lock.yaml
  check true package.json
  check true infra/docker-compose.yml
  check true scripts/ci/maestro-device.sh
  check true apps/mobile/.maestro/owner.yaml
  check true some/new/place.ts
  check true ""
  [ "$fail" = 0 ] && echo "self-test passed"
  exit "$fail"
fi

decide
