#!/usr/bin/env bash
# Between commits: run only the gates this diff can break. NOT the pre-push check — before a push,
# run the full chain in SKILL.md ("The chain"). See SKILL.md, "Between commits".
#
# Usage (from anywhere inside the repo or a worktree of it):
#   bash .claude/skills/myclash-gates/gates-select.sh [BASE]
#     BASE defaults to HEAD: the uncommitted work (run it before committing).
#     After a commit: HEAD~1. For a whole branch: origin/main.
#   DRY=1 lists what would run, and runs nothing.
#   GATES_OUT=<dir> puts the logs in <dir>/gates-select (default: inside the git dir, never
#   tracked). The script clears and writes only that subfolder, never <dir> itself.
# Output: <out>/summary.txt ("0 <name>" = green, "skip <name> (<why>)" = not needed), one log per
# gate. It always exits 0: read the summary.
ROOT="$(git rev-parse --show-toplevel)" || exit 1
cd "$ROOT" || exit 1
BASE="${1:-HEAD}"
OUT="${GATES_OUT:-$(git rev-parse --absolute-git-dir)}/gates-select"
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
# The workspaces a turbo filter selects, one name a line. The workspace graph (each package.json's
# dependencies) is the one owner of "who depends on whom"; turbo reads uncommitted and untracked
# files too, and a change to a turbo global dependency (tsconfig.base.json, …) selects everything.
selected() { pnpm turbo ls --filter="$1" 2>/dev/null | sed -nE 's/^  (@[^ ]+) .*/\1/p'; }
selected "[$BASE]" > "$OUT/changed-workspaces.txt"
selected "...[$BASE]" > "$OUT/test-workspaces.txt"
echo "workspaces changed: $(paste -sd' ' "$OUT/changed-workspaces.txt")" >> "$OUT/summary.txt"

# A root lint or type config moves every workspace (turbo's graph does not see eslint's files).
ROOT_CONFIG='^(eslint-rules/|eslint\.config\.mjs$|tsconfig[^/]*\.json$)'
if has "$ROOT_CONFIG"; then ALL=1; fi

# Shared packages first: apps check against their dist on disk. Turbo's cache makes an unchanged
# package free.
if has '^packages/' || [ -n "$ALL" ]; then gate build-packages pnpm turbo run build --filter="./packages/*"; else skip build-packages "no package changed"; fi

# Typecheck the changed workspaces AND every workspace that depends on them (a widened union breaks
# an exhaustive map in another app). Lint only the changed workspaces.
if [ -n "$ALL" ]; then
  gate typecheck pnpm turbo run typecheck --force
  gate lint pnpm turbo run lint --force
elif [ -s "$OUT/changed-workspaces.txt" ]; then
  gate typecheck pnpm turbo run typecheck --force --filter="...[$BASE]"
  gate lint pnpm turbo run lint --force --filter="[$BASE]"
else
  skip typecheck "no workspace changed"; skip lint "no workspace changed"
fi
# The API type-checks for real only through nest build (incremental tsc stale-passes).
if grep -qx '@myclash/api' "$OUT/test-workspaces.txt"; then gate api-build pnpm --filter @myclash/api build; else skip api-build "the API depends on nothing that changed"; fi

# Tests. Each changed workspace and every workspace that depends on it, through turbo with
# --force (turbo caches a green on a package's own inputs; --force runs it again). The scoring pad
# (hard rule 3) is in whenever it, or anything it runs on, moved: the graph says so.
# One cheaper path: when the API is the only workspace that changed, only the API tests related to
# the changed files (vitest follows the API's own imports).
TESTS=()
if [ "$(paste -sd' ' "$OUT/changed-workspaces.txt")" = '@myclash/api' ]; then
  API_RELATED=1
elif [ -s "$OUT/changed-workspaces.txt" ]; then
  TESTS+=("...[$BASE]")
fi
# Tests that read another workspace's FILES, or a file outside every workspace, with no dependency
# edge for the graph to follow. Each: what changed, then the workspace whose tests read it.
# scripts/gates-select-readers.test.mjs reads the need and needApi lines below, and fails naming
# each test of apps/* or packages/* that reads another workspace's files with neither a
# dependency edge nor a line here (its header says what it cannot see).
need() { if has "$1"; then TESTS+=("$2"); fi; }
# packages/types/src/rules-change.test.ts reads the i18n source dictionary (types does not depend on i18n).
need '^packages/i18n/' @myclash/types
# packages/i18n: the rules-change readers guard reads web-public, web-staff and packages/ui; the key
# sweep reads every tree in `ROOTS` (packages/i18n/src/t-key-references.test.ts).
I18N_READ='^packages/(ui|types|next-i18n|feature-flags|api-client)/|^packages/rulesets/src/scheduling/'
I18N_READ="$I18N_READ|^apps/(web-public|web-staff|web-admin)/"
I18N_READ="$I18N_READ|^apps/api/src/modules/(notifications/notice-texts|tournament-query|organizer-chat|teams/drawn-name)/"
need "$I18N_READ" @myclash/i18n
# packages/i18n/src/guide-labels.test.ts reads the guide's pages: their bold words are app labels.
need '^apps/web-marketing/src/content/guide/' @myclash/i18n
# The API's migration readers (migration-schema, the archive and export coverage, the league
# parity, rpc-function-conformance, …) read packages/db/migrations; the API does not depend on db.
need '^packages/db/' @myclash/api
# packages/db tests read the DB probes in scripts/ (db-rls-probe, scripts/lib/*-probe.mjs, …).
need '^scripts/' @myclash/db
# web-staff and web-public tests read the specs they mirror (tests/a11y, tests/e2e); web-staff's
# served-commit test reads infra/scripts.
need '^tests/' @myclash/web-staff
need '^tests/' @myclash/web-public
need '^infra/scripts/' @myclash/web-staff
# web-marketing's tests read packages/types/src/legal.ts (it depends on no workspace).
need '^packages/types/src/legal\.ts$' @myclash/web-marketing
# Pad tests read the API's words (hard rule 3): direct-card.test.ts the card DTO,
# reset-phrase.test.ts the reset phrase in matches.service.ts.
need '^apps/api/src/modules/(penalties/dto/penalties\.dto|matches/matches\.service)\.ts$' @myclash/web-staff
# web-public tests read the API (hub-follow-switch, security-requests, fighter-profile-checks,
# share-link) and the organiser's display page (display-href.test.ts).
need '^apps/api/src/(modules/(people-context/me-people\.controller|auth/dto/security\.dto|fighters/(dto/fighters\.dto|public-visibility))|common/auth/competition-visibility)\.ts$' @myclash/web-public
need '^apps/web-admin/app/display/' @myclash/web-public
# web-staff's login link opens the organisers' dashboard.
need '^apps/web-admin/app/dashboard/' @myclash/web-staff
# web-admin's round-actions.refusals.test.ts reads the refusal codes of the API's pool rounds.
need '^apps/api/src/modules/phases/pool-rounds/' @myclash/web-admin
# web-admin's standings-column-words.test.ts reads the Swiss standings service and the per-bout column.
need '^apps/api/src/modules/(swiss/swiss-standings\.service|pool-standings/per-bout)\.ts$' @myclash/web-admin
# packages/db tests read DECISION_EDITIONS and PLATFORM_ROLES from rules and types (db depends on
# no workspace).
need '^packages/(rules/src/match-format|types/src/platform-role)\.ts$' @myclash/db
# packages/ui's status-label.test.ts reads the migrations (ui does not depend on db).
need '^packages/db/migrations/' @myclash/ui
# Four API test files read another app's files or CI's: run those files alone.
API_READERS=()
needApi() { if has "$1"; then API_READERS+=("$2"); fi; }
needApi '^apps/(web-public|web-staff|web-admin)/' src/common/routes/frontend-route-contract.test.ts
needApi '^\.github/workflows/' src/modules/admin/ci-health/gates.drift.test.ts
needApi '^apps/web-admin/public/csv-samples/' src/modules/persons/csv-import.service.test.ts
needApi '^apps/web-marketing/src/content/guide/' src/modules/mcp/tools/guide-address.test.ts

FILTERS=(); for t in "${TESTS[@]}"; do FILTERS+=("--filter=$t"); done
[ "${#FILTERS[@]}" -gt 0 ] && selected_tests="$(pnpm turbo ls "${FILTERS[@]}" 2>/dev/null | sed -nE 's/^  (@[^ ]+) .*/\1/p')"
if printf '%s\n' "$selected_tests" | grep -qx '@myclash/api'; then API_RELATED=; API_READERS=(); fi
if [ -n "$API_RELATED" ]; then
  gate api-test-related pnpm --filter @myclash/api exec vitest run --changed "$BASE"
fi
if [ "${#API_READERS[@]}" -gt 0 ]; then
  gate api-test-readers pnpm --filter @myclash/api exec vitest run "${API_READERS[@]}"
fi
if [ "${#FILTERS[@]}" -gt 0 ]; then
  echo "tests in: $(printf '%s\n' "$selected_tests" | paste -sd' ')" >> "$OUT/summary.txt"
  gate tests pnpm turbo run test --force --continue "${FILTERS[@]}"
  # Turbo's own count, and the workspaces that went red, from the end of its log.
  if [ -z "$DRY" ]; then grep -E '^ *(Tasks|Failed): ' "$OUT/tests.log" | sed 's/^ */  /' >> "$OUT/summary.txt"; fi
elif [ -z "$API_RELATED" ] && [ "${#API_READERS[@]}" -eq 0 ]; then
  skip tests "no workspace changed, and no file a test reads"
fi

# Repo-wide checks that are cheap, or that the changed areas can break.
gate complexity pnpm quality:complexity
if [ -s "$OUT/changed-workspaces.txt" ]; then gate side-readers pnpm quality:side-readers; else skip side-readers "no workspace changed"; fi
if has '^(packages/(types|rules|ui)|apps/web-staff)/|^docs/ARCHITECTURE.md|check-package-purity|^scripts/lib/(emit-program|relative-imports)'; then gate package-purity pnpm quality:package-purity; else skip package-purity "unchanged"; fi
if has '^(apps/api|packages)/|check-test-code-leak|^scripts/lib/(emit-program|relative-imports)'; then gate test-code-leak pnpm quality:test-code-leak; else skip test-code-leak "unchanged"; fi
# The explicit-any check reads every .ts under its roots, comments included (`scannedFiles` in
# scripts/check-shared-type-leaks.mjs); scripts/gates-select-shared-types.test.mjs holds this
# pattern to that list.
SHARED_TYPES='^(apps/api/src|packages)/.*\.ts$|^scripts/check-shared-type-leaks\.mjs$'
if has "$SHARED_TYPES"; then gate shared-types pnpm quality:shared-types; else skip shared-types "no file it scans changed"; fi
# The docs name repo paths, so a deleted or renamed file can turn the check red too.
if has '^docs/|\.md$' || git diff --name-status "$BASE" | grep -qE '^(D|R)'; then
  gate docs-drift pnpm quality:docs-drift
else
  skip docs-drift "no doc changed, nothing deleted or renamed"
fi
# The OpenAPI document: a DTO or a controller, any API file that builds a DTO (`createZodDto`), and
# the packages whose schemas a DTO embeds. It reads apps/api/dist, which api-build above leaves.
grep -E '^apps/api/src/.*\.ts$' "$OUT/changed.txt" | existing > "$OUT/api-files.txt"
mapfile -t api_files < "$OUT/api-files.txt"
if has '^apps/api/.*\.(dto|controller)\.ts$|^packages/(rules|rulesets|types)/src/' ||
  { [ "${#api_files[@]}" -gt 0 ] && grep -lq 'createZodDto' "${api_files[@]}"; }; then
  gate openapi-drift pnpm quality:openapi-drift
else
  skip openapi-drift "no DTO, controller or embedded schema changed"
fi
# The repo's own script tests, with CI's runner and loader (`node --import tsx --test`).
# A worker of the API counts too: check-api-boot.test.mjs names and counts the queues that they consume.
# Otherwise, a changed test or this script runs this script's own tests alone (the readers list,
# the shared-types pattern, this step's own pattern).
if has '^(scripts|infra/ops-runner|eslint-rules|apps/api/src/workers)/|(^|/)package\.json$'; then
  SCRIPT_TESTS=1
  gate script-tests pnpm test:scripts
elif has '^(apps|packages)/.*\.test\.(ts|tsx|mjs)$|^\.claude/skills/myclash-gates/gates-select\.sh$'; then
  gate gates-select-tests node --import tsx --test "scripts/gates-select-*.test.mjs"
else
  skip script-tests "no script, rule, manifest, test or readers list changed"
fi
# The map of web-admin's pages to their words is read from the app and from every package it imports
# (ruling 1085). A word of a new group in one of them makes the map stale; the full script tests
# above hold the same test.
if [ -n "$SCRIPT_TESTS" ]; then
  skip admin-words "script-tests runs it"
elif has '^(apps/web-admin|packages)/'; then
  gate admin-words node --import tsx --test scripts/lib/admin-word-routes.test.mjs
else
  skip admin-words "web-admin and the packages did not change"
fi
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
