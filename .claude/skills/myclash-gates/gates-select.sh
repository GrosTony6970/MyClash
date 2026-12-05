#!/usr/bin/env bash
# Between commits: run only the gates this diff can break. NOT the pre-push check — before a push,
# run the full chain in SKILL.md ("The chain"). See SKILL.md, "Between commits".
#
# Usage (from anywhere inside the repo or a worktree of it):
#   bash .claude/skills/myclash-gates/gates-select.sh [BASE]
#     BASE defaults to HEAD: the uncommitted work (run it before committing).
#     After a commit: HEAD~1. For a whole branch: origin/main.
#   DRY=1 lists what would run, and runs nothing.
#   GATES_OUT=<dir> puts the logs there (default: inside the git dir, never tracked).
# Output: <out>/summary.txt ("0 <name>" = green, "skip <name> (<why>)" = not needed), one log per
# gate. It always exits 0: read the summary.
ROOT="$(git rev-parse --show-toplevel)" || exit 1
cd "$ROOT" || exit 1
BASE="${1:-HEAD}"
OUT="${GATES_OUT:-$(git rev-parse --absolute-git-dir)/gates-select}"
rm -rf "$OUT"; mkdir -p "$OUT"
: > "$OUT/summary.txt"
export NO_COLOR=1

# Every file changed since BASE, committed or not, plus untracked files (git-ignored ones left out).
{ git diff --name-only "$BASE"; git ls-files --others --exclude-standard; } | sort -u > "$OUT/changed.txt"
echo "BASE=$BASE, $(wc -l < "$OUT/changed.txt") files changed" >> "$OUT/summary.txt"

has() { grep -qE "$1" "$OUT/changed.txt"; }
gate() {
  local name="$1"; shift
  if [ -n "$DRY" ]; then echo "run $name: $*" >> "$OUT/summary.txt"; return; fi
  "$@" > "$OUT/$name.log" 2>&1
  echo "$? $name" >> "$OUT/summary.txt"
}
skip() { echo "skip $1 ($2)" >> "$OUT/summary.txt"; }
# Existing paths only, each as ./<path>: a name that starts with "-" is then never read as an option.
existing() { while IFS= read -r f; do [ -n "$f" ] && [ -e "$f" ] && printf './%s\n' "$f"; done; }

ENGINE='^packages/(rules|rulesets|types)/'
SHARED='^packages/(rules|rulesets|types|ui|i18n|time|schedule-core|api-client)/'

# Shared packages first: apps check against their dist on disk. Turbo's cache makes an unchanged
# package free.
if has '^packages/'; then gate build-packages pnpm turbo run build --filter="./packages/*"; else skip build-packages "no package changed"; fi

# Typecheck the changed workspaces AND every workspace that depends on them (a widened union breaks
# an exhaustive map in another app). Lint only the changed workspaces.
if has '^(apps|packages)/'; then
  gate typecheck pnpm turbo run typecheck --force --filter="...[$BASE]"
  gate lint pnpm turbo run lint --force --filter="[$BASE]"
else
  skip typecheck "no code changed"; skip lint "no code changed"
fi
# The API type-checks for real only through nest build (incremental tsc stale-passes).
if has "^apps/api/|$ENGINE"; then gate api-build pnpm --filter @myclash/api build; else skip api-build "unchanged"; fi

# Tests, run directly: turbo caches a green on a package's own inputs.
if has '^packages/rules/'; then gate rules-test pnpm --filter @myclash/rules exec vitest run; else skip rules-test "unchanged"; fi
if has '^packages/(rules|rulesets)/'; then gate rulesets-test pnpm --filter @myclash/rulesets exec vitest run; else skip rulesets-test "unchanged"; fi
# i18n too: types' rules-change test reads the i18n source dictionary (each change key resolves).
if has '^packages/(rules|types|i18n)/'; then gate types-test pnpm --filter @myclash/types exec vitest run; else skip types-test "unchanged"; fi
if has '^packages/(ui|types|rules|i18n)/'; then gate ui-test pnpm --filter @myclash/ui exec vitest run; else skip ui-test "unchanged"; fi
if has '^packages/i18n/'; then gate i18n-test pnpm --filter @myclash/i18n test; else skip i18n-test "unchanged"; fi
# The API: its whole suite when the engine or the database moved (vitest cannot trace a change
# through a package's dist); otherwise only the tests related to the changed API files.
if has "$ENGINE|^packages/db/"; then
  gate api-test pnpm --filter @myclash/api exec vitest run
elif has '^apps/api/'; then
  gate api-test-related pnpm --filter @myclash/api exec vitest run --changed "$BASE"
else
  skip api-test "unchanged"
fi
# The scoring pad (hard rule 3): its whole suite whenever it, or anything it runs on, moved.
if has "^apps/web-staff/|$SHARED"; then gate web-staff-test pnpm --filter @myclash/web-staff exec vitest run; else skip web-staff-test "unchanged"; fi
if has '^apps/web-admin/|^packages/(ui|i18n)/'; then gate web-admin-test pnpm --filter @myclash/web-admin exec vitest run; else skip web-admin-test "unchanged"; fi
if has '^apps/web-public/|^packages/(ui|i18n)/'; then gate web-public-test pnpm --filter @myclash/web-public exec vitest run; else skip web-public-test "unchanged"; fi

# Repo-wide checks that are cheap, or that the changed areas can break.
gate complexity pnpm quality:complexity
if has '^(apps|packages)/'; then gate side-readers pnpm quality:side-readers; else skip side-readers "no code changed"; fi
if has '^(packages/(types|rules|ui)|apps/web-staff)/|^docs/ARCHITECTURE.md|check-package-purity'; then gate package-purity pnpm quality:package-purity; else skip package-purity "unchanged"; fi
if has '^apps/api/'; then gate test-code-leak pnpm quality:test-code-leak; else skip test-code-leak "unchanged"; fi
if has '^docs/|\.md$'; then gate docs-drift pnpm quality:docs-drift; else skip docs-drift "no doc changed"; fi
if has '^apps/api/.*\.(dto|controller)\.ts$'; then gate openapi-drift pnpm quality:openapi-drift; else skip openapi-drift "no DTO or controller changed"; fi
grep -E '^scripts/.*\.test\.mjs$' "$OUT/changed.txt" | existing > "$OUT/script-tests.txt"
mapfile -t script_tests < "$OUT/script-tests.txt"
if [ "${#script_tests[@]}" -gt 0 ]; then gate script-tests node --test "${script_tests[@]}"; else skip script-tests "no script test changed"; fi
if has '^packages/db/migrations/'; then echo "note a migration changed: replay it (pnpm db:migrations:replay) and run the DB probes" >> "$OUT/summary.txt"; fi

# Format: the changed files only.
grep -E '\.(ts|tsx|js|mjs|cjs|json|md|css|yml|yaml)$' "$OUT/changed.txt" | existing > "$OUT/format-files.txt"
mapfile -t format_files < "$OUT/format-files.txt"
if [ "${#format_files[@]}" -gt 0 ]; then
  gate format pnpm exec prettier --check "${format_files[@]}"
else
  skip format "no formatted file changed"
fi
echo "DONE" >> "$OUT/summary.txt"
echo "$OUT/summary.txt"
