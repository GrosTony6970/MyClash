---
name: myclash-gates
description: The real verification chain for this repo — what to run before pushing, in what order, and the build-ordering traps that make a green local run lie. Use before any push or commit, when a gate goes red, when touching packages/ui or packages/rulesets or the API, and when the complexity baseline needs re-pointing.
---

# MyClash verification gates

`pnpm lint && pnpm typecheck && pnpm test` is **not** the CI check. CI's Lint job runs twenty-nine
further steps — twenty-six gates and three builds. Running only the three and pushing is the most
common way to turn `main` red here.

Those three numbers **are** gated, as of 2026-08-20. `check-docs-drift.mjs` derives them from
`ci.yml` and compares them against prose, and this file is now named in its corpus — the one
exception to a corpus that otherwise reads `README`/`CONTRIBUTING`/`CLAUDE`/`myclash`/`DESIGN.md`
plus `docs/**`. It has to be named rather than found, because `.claude/` is excluded from every
repo scan, which is precisely how this line sat stale by one gate until 2026-08-19 with every gate
green. Keep the opening sentence in the shape it has — spelled-out total, an em dash, then the
gates and the builds. The gate matches that shape; a reword that drops the dash, or that says
"plus" where it says "and", silently stops it matching and the number goes unchecked again.

Source of truth: `.github/workflows/ci.yml`. If this file and that file disagree, the workflow wins.

## Order matters: build shared packages first

The API and the apps resolve workspace deps from `dist/index.d.ts` **on disk**, not through the
pnpm symlink. Typechecking against a stale or missing `dist/` produces either phantom errors or —
worse — phantom passes.

```bash
pnpm turbo run build --filter="./packages/*"
```

- **`@myclash/rulesets` must be built before the API typechecks** (the API reads its `dist`).
- **Rebuild `@myclash/ui` before typechecking any app**, or the app checks against old prop types
  and passes on code that will not compile in Docker.
- **The API's own typecheck must go through `nest build`.** Incremental `tsc` stale-passes: it
  trusts `.tsbuildinfo` and reports clean on code that does not compile from scratch.

## The chain

```bash
pnpm turbo run typecheck
pnpm turbo run lint
pnpm turbo run test

pnpm quality:peers               # peerDependencyRules — a non-camelCase key is ignored (one WARN line)
pnpm security:client-secrets     # no server secrets reachable from client bundles
pnpm quality:todos               # untracked debt markers
pnpm quality:source-bytes        # a raw NUL makes git call the file binary — no diff, no rg hit
pnpm quality:api-docs            # API doc coverage
pnpm quality:complexity          # per-function/file line budget (see below)
pnpm quality:test-code-leak      # test code kept out of the emit surface
pnpm quality:side-readers        # every reader of a Match side is listed in scripts/side-readers-ledger.json
pnpm quality:client-env          # client env build-arg contract
pnpm --filter @myclash/api build # required: OpenAPI is emitted by booting dist/app.module
pnpm quality:openapi-drift       # generated client vs live routes
pnpm quality:shared-types        # shared-type leaks
pnpm design:lint                 # designmd's own lint of DESIGN.md
pnpm quality:design-drift        # DESIGN.md vs packages/ui/src/theme.css
pnpm quality:css-vars            # every var(--x) resolves with no fallback; shared motion has one owner
pnpm quality:docs-drift          # prose vs engines, ci.yml, tests/e2e and the tracked files
pnpm db:review                   # schema/RLS review gates
pnpm db:realtime-bindings        # an unpublished table in any binding kills the channel
pnpm db:perf:fixture
pnpm infra:review
pnpm observability:review
pnpm perf:review
pnpm --filter @myclash/web-marketing build   # the bundle budgets need something to weigh
pnpm perf:bundle:build                       # …and so do the page-load budgets
pnpm perf:bundle -- --include-next --require-build   # without the flags it weighs nothing and passes
pnpm test:scripts                # root scripts/, infra/ops-runner/ and eslint-rules/ — outside the turbo graph
pnpm docs:mermaid                # a broken diagram renders as grey text, it does not throw
pnpm format:check                # last: prettier
```

Each is an independent verdict. In CI they each carry `if: '!cancelled()'` for a reason:
they were once a single `&&` chain, and because `quality:complexity` was red on `main`,
eight gates behind it silently did not run for roughly six weeks. Never re-chain them with `&&`
locally either — you will reproduce the same blindness.

CI's `Dependency audit` job runs two more, outside this chain: `pnpm security:audit` and
`pnpm security:repo-advisories` (the advisories a direct dependency's own GitHub repository
publishes before GitHub's global database lists them, rulings 776-777; it needs `GITHUB_TOKEN`,
`GH_TOKEN` or `gh auth token`, and GitHub out of reach is a warning). Run both after any bump.

A change under `packages/db/` also needs CI's `Database replay` job locally: a fresh `postgres:17`
container, then `pnpm db:migrations:replay`, `pnpm db:rls-probe`, `pnpm db:merge-probe`, `pnpm db:presentation-probe`, `pnpm db:fightbook-probe`,
`RACE_PROBE_DISPOSABLE=1 pnpm db:fightbook-race-probe` and
`CASCADE_PROBE_DISPOSABLE=1 pnpm db:cascade-probe` (the last two commit rows, each deleting its own) with `DATABASE_URL` set (the commands are in CONTRIBUTING.md, "Before pushing"). They are sequential on purpose: a probe has no verdict on a half-replayed
database. CI's `Deploy migration run` job (ruling 386) also migrates: it runs deploy.sh's own
`migrate.mjs` command twice through the production compose file, then proves GoTrue, PostgREST
and Storage each log in as their own database user and cannot reach the database console
(`scripts/check-service-db-users.sh`, rulings 390-399), then starts Realtime and proves an anon
socket receives a database change while its management API refuses the anon key
(`scripts/check-realtime-socket.sh`, rulings 424, 504-507; locally: the dind box, never a host
that runs the stack), then starts the API from the image and proves it answers, logs no warning
before it has started, maps exactly the API client's operations, and that a broken start exits 1
(`scripts/check-api-boot.sh` + `.mjs`, rulings 778-781), and from Redis's client list that the API
holds no queue consumer while the worker service, started from its compose command, holds one per
`@Processor` queue and serves `/health` alone (rulings 807-812). It is CI only, because it starts
containers with production's fixed names (`myclash-db`, volume `myclash-postgres-data`); never run
it on a host that runs the stack.

## Between commits: only what the diff can break

The chain above is the pre-push check. Between commits of a slice, run only the gates your diff can
break (operator, 2026-12-05):

```bash
bash .claude/skills/myclash-gates/gates-select.sh          # before committing (BASE = HEAD)
bash .claude/skills/myclash-gates/gates-select.sh HEAD~1   # after a commit
DRY=1 bash .claude/skills/myclash-gates/gates-select.sh    # list what it would run
```

The workspace graph decides what runs, not a hand-kept list. Turbo finds the workspaces the changed
files belong to (`--filter="[BASE]"`, uncommitted and untracked files included), and every workspace
that depends on them (`--filter="...[BASE]"`).

- It type-checks the changed workspaces **and every workspace that depends on them** (a widened union
  breaks an exhaustive map in another app). It lints the changed ones. A change to `eslint-rules/`,
  `eslint.config.mjs` or a root `tsconfig*.json` type-checks and lints every workspace.
- It builds the shared packages first, only when a file under `packages/` or one of those root
  configs changed.
- It runs `nest build` only when the API changed, or depends on a workspace that changed.
- It runs the tests of the changed workspaces and of every workspace that depends on them
  (`turbo run test --force`: turbo caches a green, and `--force` runs it again). The scoring pad's
  suite is in whenever the pad, or a package it runs on, changed (hard rule 3). One cheaper path:
  when the API is the only changed workspace, only the API tests related to the changed files run
  (`vitest run --changed`).
- Some tests read another workspace's files with no dependency for the graph to follow. For
  example, `packages/types`' rules-change test reads the i18n dictionary. The script keeps a list of
  these readers, each with its reason in a comment, and adds their tests when the files they read
  change. `scripts/gates-select-readers.test.mjs` checks the list. It fails and names each test in
  `apps/*` or `packages/*` that reads another workspace's files with no dependency on it and no
  line in the list. It cannot see every path (a path built from a variable, for example); its
  header names its limits. It does not check a read of a file outside every workspace (`tests/`,
  `scripts/`, `infra/`, `.github/`).
- It runs the repo's script tests (`pnpm test:scripts`) when `scripts/`, `infra/ops-runner/`,
  `eslint-rules/`, `apps/api/src/workers/` (one of them counts the API's queues) or any
  `package.json` changed. Otherwise, when a test in `apps/*` or
  `packages/*`, or the script itself, changed, it runs the script's own tests alone
  (`scripts/gates-select-*.test.mjs`).
- It runs the test of web-admin's word map when `apps/web-admin/` or `packages/` changed (ruling
  1085). When it is red, run `pnpm i18n:routes`, then build `packages/i18n`.
- It runs `quality:shared-types` when a `.ts` file under `apps/api/src/` or `packages/` changed: the
  check reads comments too (ruling 1321). `scripts/gates-select-shared-types.test.mjs` holds the
  pattern to the check's own file list.
- It always runs `quality:complexity`. The other gates run when their area changed: `docs-drift`
  also on a deleted or renamed file. Prettier checks the changed files only.

A docs-only change takes seconds. A change to a shared package runs the tests of every workspace that
uses it, which takes minutes. The logs go to `gates-select/` inside `GATES_OUT`, or inside the git
directory by default; the script clears only that folder. It always exits 0: read the `summary.txt`
path it prints (`skip` lines are expected).

It never replaces the chain: **before every push, run the whole chain**, and a migration still needs
the replay and the probes above.

**Run the whole chain only then** (operator, 2026-12-08): once, before the push. Do not run it after
each task, nor at a checkpoint in the middle of a slice; each commit gets `gates-select.sh` alone. A
browser or stack run a plan names at a checkpoint (the offline specs, for example) still runs there:
it proves something this chain does not.

## Traps

**A red gate is not necessarily yours.** Before debugging, re-run the gate on a clean checkout of
the base (a separate worktree at that commit, or commit your work first). Never a bare
`git stash pop`: the stash list holds other sessions' backups (CLAUDE.md). If it is red there too, it belongs to whoever introduced it — say so and move on
rather than absorbing someone else's failure into your slice.

**Known flakes** (green alone, red under the load of the full run): run a red one alone before you
debug it. The API and web-admin give a test 30 s, and the three API files that start the whole API
180 s (2026-12-23: 5 s and 60 s were too short under load), so a time-out there is worth a look now.

- `apps/api/src/modules/admin/system-versions.service.test.ts`
- `apps/web-admin/app/admin/backups/page.upload.test.tsx`
- `apps/api/src/common/http-edge.logs.http.test.ts` (ECONNRESET)
- `apps/web-admin/app/org/[slug]/events/[eventId]/pools/page.seat-edit.test.tsx`
- `apps/api/src/common/auth/public-routes.test.ts`
- `packages/ui/src/scan/dist-check.test.ts`
- `apps/web-admin/app/org/[slug]/events/[eventId]/bracket/page.forfeit-fault.test.tsx`
- `apps/web-staff/src/components/blind-order-reads.test.ts` ("both sides cleared at once")
- `apps/web-staff/src/components/blind-order-start.test.ts`
- `apps/api/src/modules/supabase/storage-timeout-fetch.test.ts`
- `apps/api/src/modules/photos/photos.download.wire.test.ts`
- `apps/api/src/modules/photos/photo-bucket.test.ts`
- `apps/api/src/modules/photos/photo-bucket.get.test.ts`
- `apps/api/src/modules/photos/photo-bucket.link.test.ts`
- `packages/ui/src/components/MatchTimeline.render.test.tsx`
- `apps/web-admin/app/org/[slug]/events/[eventId]/workshops/page.roster-message.test.tsx`
- `apps/web-admin/app/org/[slug]/events/[eventId]/bracket/page.discard.test.tsx`
- `apps/api/src/app.module.boot.test.ts`
- `apps/web-staff/src/offline/keep-storage.test.ts`

**The complexity baseline is line-keyed.** Entries point at a file _and line_, so any edit above a
baselined function re-points it and the gate goes red on untouched code. Re-point rather than
refactor when the function itself did not change. Refresh with `--write-baseline` only when HEAD
is green and you have audited the diff — and re-run the identity check **after** committing, since
the pre-commit prettier pass shifts lines again.

The same gate prints a **hard-to-read list** (`! hard to read — path:line: score N`, score above 15,
worst 20 repo-wide). It is a warning only: it never fails and has no baseline. Measure a slice's own
files with `node scripts/check-complexity.mjs --files <paths>` (every function, uncapped, plus the
line limits of those files).

**Root `tests/` gets no typecheck and no lint.** Type errors and unused imports in the E2E suite
reach `main` unnoticed; read it carefully, because neither of those will catch them.

It is **not** outside every gate, though. `scripts/lib/repo-scan.mjs` does not ignore `tests`, so
`quality:complexity`, `quality:source-bytes` and `quality:todos` all walk it — and the complexity
baseline carries 24 entries under `tests/`. Editing above one of them re-points the line-keyed
baseline exactly as it would in `apps/`, which is the paragraph above biting in a directory nobody
expects it to.

**Concurrent sessions.** More than one agent commits to this repo. `git log --oneline -1` before
staging and `git fetch` before pushing; re-run the gates after the fetch, not only before staging.

**Multi-package changes.** Never trust `pnpm --filter X typecheck` alone. A change in a shared
package surfaces in consumers only under the full turbo pipeline.

## After a fresh clone

`pnpm install` — the `prepare` script re-registers the git hooks through `simple-git-hooks`.
Without it the pre-commit format hook never fires and `format:check` fails in CI.
