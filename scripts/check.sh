#!/bin/sh
# Run the repo's checks locally: the list in docs/ci-cd.md ("Run the same checks locally"),
# plus the Visual mode browser check. Keeps going after a failure and prints a summary.
#
#   sh scripts/check.sh            lint, format, types, unit tests, desktop build + drift guard,
#                                  Rust fmt/clippy/tests, Visual mode browser check
#   sh scripts/check.sh --build    also `next build` for apps/web and apps/editor (turbo)
#   sh scripts/check.sh --e2e      also the desktop end-to-end suite (builds the Rust binary;
#                                  Linux needs a display, so it runs under xvfb-run there)
#   sh scripts/check.sh --audit    also the dependency advisory gate (needs network)
#
# Needs: bun, cargo; for the browser checks, Playwright's Chromium (cd apps/tauri && bun run e2e:install).
set -u
root=$(cd "$(dirname "$0")/.." && pwd)
build=0 e2e=0 audit=0
for arg in "$@"; do
  case "$arg" in
    --build) build=1 ;;
    --e2e) e2e=1 ;;
    --audit) audit=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

passed="" failed=""
step() { # step <name> <dir> <command...>
  name=$1 dir=$2; shift 2
  printf '\n\033[1m== %s\033[0m  (%s)\n' "$name" "$dir"
  if (cd "$root/$dir" && "$@"); then passed="$passed\n  ✓ $name"; else failed="$failed\n  ✗ $name"; fi
}

step "lint (all workspaces)"        .                     bun run lint
step "format check (all workspaces)" .                    bun run format:check
step "types: editor"                apps/editor           bun x tsc --noEmit
step "types: web"                   apps/web              bun x tsc --noEmit
step "tests: web"                   apps/web              bun test
step "tests: editor"                apps/editor           bun test
step "tests: compiler"              apps/compiler         bun test
step "tests: collaboration"         apps/collaboration    bun test
step "tests: CI scripts"            .                     bun test ./.github/scripts/audit-gate.test.ts
step "desktop: typecheck"           apps/tauri            bun run typecheck
step "desktop: lint"                apps/tauri            bun run lint
step "desktop: format check"        apps/tauri            bun run format:check
step "desktop: web build"           apps/tauri            bun run web:build
step "desktop: tests + drift guard" apps/tauri            bun test
step "rust: fmt"                    apps/tauri/src-tauri  cargo fmt --check
step "rust: clippy"                 apps/tauri/src-tauri  cargo clippy --all-targets -- -D warnings
step "rust: tests"                  apps/tauri/src-tauri  cargo test
step "visual mode: browser check"   apps/tauri            bun scripts/visual-mode-check.ts

[ "$build" = 1 ] && step "next build (web + editor)" . bun run build
[ "$audit" = 1 ] && step "dependency advisories" . bun .github/scripts/audit-gate.mjs
if [ "$e2e" = 1 ]; then
  step "desktop: binary for e2e" apps/tauri/src-tauri cargo build
  if [ "$(uname)" = Linux ]; then
    step "desktop: e2e" apps/tauri xvfb-run -a bun run e2e
  else
    step "desktop: e2e" apps/tauri bun run e2e
  fi
fi

printf '\n\033[1m== Summary\033[0m'
[ -n "$passed" ] && printf "$passed"
[ -n "$failed" ] && printf "$failed"
printf '\n'
[ -z "$failed" ]
