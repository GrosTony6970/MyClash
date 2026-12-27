# Contributing to MyClash

MyClash is built slice by slice, largely by AI coding agents working against a live test event.
This document covers the contribution process, required status checks, and development setup.

---

## Required status checks

Every pull request targeting `main` runs the following GitHub Actions jobs, all of which must pass before merging:

| Check                     | Workflow                                                 | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Install dependencies**  | `CI / Install dependencies`                              | `pnpm install --frozen-lockfile`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Build shared packages** | `CI / Build shared packages`                             | `pnpm turbo run build --filter="./packages/*"` — every shared package, by path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Typecheck**             | `CI / Typecheck`                                         | `pnpm turbo run typecheck` across all workspaces                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Lint**                  | `CI / Lint`                                              | `pnpm turbo run lint` **plus twenty-six further independent gates and three builds** — see [Before pushing](#before-pushing) for the full list. Each runs as its own step with `if: '!cancelled()'`, so one failure never hides the rest.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Test**                  | `CI / Test`                                              | `pnpm turbo run test` (Vitest), run **twice** — once under `TZ=UTC`, once under `TZ=Europe/Paris`. Both are separate gates: a bug that only appears when the dev box, the fixture and the default timezone agree is invisible to one run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| **Shellcheck**            | `CI / Shellcheck infra scripts`                          | ShellCheck over `infra/scripts/`, the service-roles init script, `scripts/check-service-db-users.sh`, `infra/realtime/start.sh`, `scripts/check-realtime-socket.sh` and `scripts/check-api-boot.sh`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Dependency audit**      | `CI / Dependency audit`                                  | `pnpm audit --audit-level high`, then `pnpm security:repo-advisories`: a high or critical advisory that a direct dependency's own GitHub repository publishes, on a locked version, while GitHub's global database (the one `pnpm audit` reads) does not list it yet (`scripts/check-repo-advisories.mjs`, rulings 776-777). GitHub out of reach is a warning and an annotation, not a red; `auditConfig.ignoreGhsas` is the one ignore list. Locally it reads `GITHUB_TOKEN`, `GH_TOKEN` or `gh auth token` (60 unauthenticated calls an hour do not cover the ~66 repositories)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Coverage**              | `CI / Coverage`                                          | `pnpm coverage` (enforced coverage thresholds)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Playwright and Axe**    | `CI / Playwright and Axe`                                | `pnpm test:e2e` — Playwright end-to-end + Axe accessibility checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Database replay**       | `CI / Database replay`                                   | Replays every migration on a fresh Postgres 17 (`pnpm db:migrations:replay`), then runs the twenty-five checks of `pnpm db:rls-probe`: read as the anonymous visitor, any read error, leaked private row or view without `security_invoker` fails; so does a web role that can write, a signed-in token that can read anything, a read rule no reader can pass, and a function open to a web role that no read rule needs (0247, 0272-0275); then runs the fighter merge and its revert, and the save of a Fighter's medals, clubs and weapons (0343), on seeded profiles (`pnpm db:merge-probe`); then presses the presentation of a bout, starts, resets and locks it, and takes a side away, on seeded bouts (`pnpm db:presentation-probe`, 0359); then asks, answers, blocks, reviews, flags, picks open calls, scans QR codes and fills a daily limit in FightBook on seeded profiles (`pnpm db:fightbook-probe`); then picks one open call twice and scans one QR code twice, saves one Fighter's medals twice, presses the presentation of two bouts of one piste, and starts a bout during a press on another one, AT ONCE, on two connections and committed rows (`pnpm db:fightbook-race-probe`, 0270); then deletes an Event, a Tournament, a phase and a club on committed rows, and checks every refusal that protects live data still holds (`pnpm db:cascade-probe`, 0237)                                                                                                                                                                                                |
| **Deploy migration run**  | `CI / Deploy migration run`                              | Runs `infra/scripts/deploy.sh`'s own migration command twice, through `infra/docker-compose.prod.yml` (the built api image, prod's `supabase/postgres` as `supabase_admin`, fresh, with `.env.example` as the env file): the first run applies every migration file, the second skips every one (`scripts/check-deploy-migrations.mjs`). Then it starts GoTrue, PostgREST and Storage and proves each logs in as its own database user with its own password, not the superuser, and that the database console (postgres-meta, Studio) cannot be reached from their network (`scripts/check-service-db-users.sh`, rulings 390-399). Then it starts Realtime, which writes its own tenant, and proves its management API refuses the anon and service keys and an anon socket receives a database change (`scripts/check-realtime-socket.sh`, rulings 424, 504-507). Then it starts the API from the image and proves it answers, logs no warning or error before it has started, maps exactly the operations of the committed API client, and that a broken start ends its process with code 1 (`scripts/check-api-boot.sh` and `scripts/check-api-boot.mjs`, rulings 778-781). It reads Redis's client list while the API runs alone: the API holds no queue consumer and runs no auto-lock scan; then it starts the worker service from its compose command, alone: one consumer of each queue an `@Processor` names, `/health` alone served, its start and auto-lock lines with no warning before them (rulings 807-812). CI only: it starts containers with production's fixed names |
| **Secret scan**           | `CI / Secret scan`                                       | Gitleaks secret scan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **Trivy image scan**      | `CI / Trivy production image scan`                       | Builds the api / web-admin / web-public / web-staff / web-marketing production images and scans them with Trivy (HIGH,CRITICAL)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **CodeQL**                | `CodeQL Security Scan / Analyze (javascript-typescript)` | Static security analysis                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

To configure these as required checks in GitHub:

1. Go to **Settings → Branches → Branch protection rules** for `main`.
2. Enable **Require status checks to pass before merging**.
3. Add each job name from the table above.
4. Enable **Require branches to be up to date before merging**.

---

## Development setup

```bash
# Prerequisites: Node 26+, pnpm 12.30+, Docker Desktop

# 1. Clone
git clone https://github.com/GrosTony6970/MyClash.git
cd MyClash

# 2. Install
pnpm install

# 3. Environment
cp .env.example .env
# Edit .env — at minimum set POSTGRES_PASSWORD and SUPABASE_JWT_SECRET

# 4. Start data services (Postgres, Redis, Supabase)
docker compose --env-file .env -f infra/docker-compose.dev.yml up -d db redis supabase-auth supabase-rest supabase-realtime supabase-storage traefik
# A dev database made before each service had its own user (ruling 390) has those users without a
# password, and Auth/REST/Storage cannot log in: recreate it once with `... down -v`, then `up` again.

# 5. Start apps in dev mode (hot reload)
pnpm dev

# 6. Only if you work on a job (notifications, clean-ups, the monitors): `pnpm dev` runs none.
#    Once the API's first compile is done, start the worker in a second terminal, and restart it
#    after you edit a job (it does not reload).
PORT=4001 node apps/api/dist/main.js --worker
```

Local URLs:

- `http://localhost:3001` — web-public
- `http://localhost:3002` — web-staff
- `http://localhost:3003` — web-admin
- `http://localhost:3004` — web-marketing (Astro)
- `http://localhost:4000` — NestJS API
- `http://localhost:4000/api/docs` — Swagger UI

---

## Before pushing

`pnpm lint && pnpm typecheck && pnpm test` is **not** the full check — CI's Lint job runs
twenty-nine further steps, and shared packages must be built first or a local pass proves nothing
(`tsc` resolves workspace deps from `dist/` on disk, not through the pnpm symlink).

`.github/workflows/ci.yml` is the source of truth. If this list and that file disagree, the
workflow wins.

```bash
# 1. Shared packages first — the API and apps typecheck against their dist/
pnpm turbo run build --filter="./packages/*"

# 2. The three everyone knows about
pnpm turbo run typecheck
pnpm turbo run lint
pnpm turbo run test

# 3. The gates that actually fail CI, in the order CI runs them
pnpm quality:peers               # peerDependencyRules — a non-camelCase key no-ops silently
pnpm security:client-secrets     # no server secrets reachable from client bundles
pnpm quality:todos               # untracked debt markers
pnpm quality:source-bytes        # a raw NUL makes git call the file binary — no diff, no rg hit
pnpm quality:api-docs            # API doc coverage
pnpm quality:complexity          # per-function/file line budget
pnpm quality:test-code-leak      # test code kept out of the emit surface
pnpm quality:package-purity      # @myclash/rules stays dependency-free; the engine stays off the pad
pnpm quality:side-readers        # every reader of a Match side is listed in scripts/side-readers-ledger.json
pnpm quality:client-env          # client env build-arg contract
pnpm --filter @myclash/api build # required: OpenAPI is emitted by booting dist/app.module
pnpm quality:openapi-drift       # generated client vs live routes
pnpm quality:shared-types        # shared-type leaks
pnpm design:lint                 # designmd's own lint of DESIGN.md
pnpm quality:design-drift        # DESIGN.md vs packages/ui/src/theme.css
pnpm quality:css-vars            # every var(--x) resolves with no fallback; shared motion has one owner
pnpm quality:docs-drift          # prose vs engines, ci.yml, tests/e2e and the tracked files
pnpm db:review                   # schema / RLS review gates
pnpm db:realtime-bindings        # an unpublished table in any binding kills the channel
pnpm db:perf:fixture
pnpm infra:review
pnpm observability:review
pnpm perf:review
pnpm --filter @myclash/web-marketing build   # required before the bundle budget
pnpm perf:bundle:build                        # required: builds the Next apps to measure
pnpm perf:bundle -- --include-next --require-build   # without both flags it weighs nothing
pnpm test:scripts                # root scripts/, infra/ops-runner/ and eslint-rules/ — outside the turbo graph
pnpm docs:mermaid                # a broken diagram renders as grey text, it does not throw
pnpm format:check
```

Run them as separate commands, not as one `&&` chain: each is an independent verdict, and chaining
is exactly how eight of these silently stopped running in CI for six weeks.

A change under `packages/db/` also needs the `Database replay` job's check, on a throwaway Postgres 17
(the migrations are not re-runnable, so start from a fresh container each time):

```bash
docker run -d --name myclash-replay-pg17 -e POSTGRES_PASSWORD=dev-password \
  -e POSTGRES_DB=myclash_replay -p 55432:5432 postgres:17
# -h: during first start-up the socket answers "ready" before the TCP server does
until docker exec myclash-replay-pg17 pg_isready -h 127.0.0.1; do sleep 1; done
export DATABASE_URL="postgres://postgres:dev-password@localhost:55432/myclash_replay"
pnpm db:migrations:replay
pnpm db:rls-probe                # 25 checks: anon sees only public rows; no web role writes; a signed-in token reads nothing
pnpm db:merge-probe              # the fighter merge and its revert keep their rules (0212)
pnpm db:presentation-probe       # one presentation on a piste, none on a bout that is not waiting or lost a side (0359)
pnpm db:fightbook-probe          # FightBook asks, answers, blocks, reviews, flags, picks, scans and the daily limit keep their rules (0264, 0267, 0269-0271)
RACE_PROBE_DISPOSABLE=1 pnpm db:fightbook-race-probe  # two picks or two scans at once: one wins (0270); two Saves of one Fighter: the last list stays (0343); two presses on one piste: one step stays (0359)
CASCADE_PROBE_DISPOSABLE=1 pnpm db:cascade-probe  # deletes cascade in any trigger order (0237)
docker rm -f myclash-replay-pg17
```

CI is the second line of defense, not the first.

---

## Workflow

Work is slice-based: the maintainer runs a live test event, reports issues, and each slice lands as
a scoped commit on `main`. There is no task queue: the git history is the record of how the project
was built.

Human contributions are welcome — open an issue first for non-trivial changes so the work can be
coordinated.

See `CLAUDE.md` for the full agent contract.

---

## Code style

- TypeScript strict mode everywhere.
- ESLint flat config (`eslint.config.mjs`) — no `any` without justification.
- Prettier for formatting (`.prettierrc`).
- All user-facing strings through `@myclash/i18n` — no hardcoded English.
- No `eval`, no `Function()`, no dynamic code execution.

---

## Code review tooling

The repository is analyzed by [code-review-graph](https://github.com/tirth8205/code-review-graph), which maintains a local knowledge graph of the codebase (files, symbols, and their relationships) at `.code-review-graph/graph.db`. It runs transparently and is gitignored — there is nothing to install or configure to contribute; it's an optional navigation aid for reviewers and AI agents working in the repo.

---

## Commit messages

**Conventional Commits**, enforced by commitlint through the `commit-msg` hook
(`commitlint.config.cjs`). A message in any other shape is rejected before the commit is created.

```text
feat(persons): add person lookup endpoint with pg_trgm fuzzy search

- GET /events/:id/persons/lookup?q=... returns masked email
- pg_trgm index on unaccent(given_name) + unaccent(family_name)
- Rate limited: 30 req/min per IP
```

Body and footer line length are unconstrained, so detailed bodies and long trailers are fine.

---

## Security

- Never commit secrets. Use `.env.example` as the canonical key list.
- RLS on, on every new Postgres table. Add a read rule only where the public (`anon`) may read the
  rows: RLS on with no rule is a closed table, on purpose. No web role writes, and a signed-in token
  reads nothing through the database: both go through the API (migrations `0247`, `0273`). A rule
  that calls a new helper function needs `grant execute … to anon` (`0275`). `pnpm db:review` and
  `pnpm db:rls-probe` hold these.
- Report security vulnerabilities privately via GitHub Security Advisories.
