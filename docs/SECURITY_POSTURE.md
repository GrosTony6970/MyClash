# MyClash Security Posture

Posture first recorded 2026-05-12 and **maintained since — `git log` is the authority on freshness, not this line.**

This document records the production-review security posture for MyClash. It is intentionally operational: each section points to the code, CI gate, or owner task that proves the control.

## Application Layer

- All API traffic is served by NestJS/Fastify from `apps/api`.
- Global validation is configured in `apps/api/src/common/http-bootstrap.ts` with `whitelist: true`, `forbidNonWhitelisted: true`, and `transform: true`.
- Every uploaded file is read by `readUpload` / `readUploadParts` (`apps/api/src/common/read-upload.ts`), each route under its own limit (logos 10-15 MB, CSV imports 10 MB, archives 50 MB with their data at 25 MB, a backup upload's chunk 16 MiB), clamped to `MULTIPART_MAX_BYTES`, with one file and 8 parts at most. The read stops at the limit; over it the answer is a 413 coded `file_too_large`, not reported. `read-upload.guard.test.ts` fails on a multipart read written anywhere else, and `upload-limits.routes.test.ts` pins each route's limit.
- A backup file arrives in chunks (`admin/backups/uploads`, super admin only): the ops runner owns the upload and refuses a file over `BACKUP_UPLOAD_MAX_BYTES` (2 GiB by default) or one the disk cannot hold, before a byte is sent (`infra/ops-runner/upload-chunks.mjs`).
- The ops runner has six read-only windows on its host, under `/host` (`HOST_WINDOWS`, held by
  `infra:review`). They give it no power that the Docker socket does not give it already, and they
  are not harmless: read-only stops a write to a file, not a call to a control socket under `/run`; the
  journal holds every service's log; `/etc/apt` could hold a private source's password. What counts is
  what leaves it: figures, package names, and for a sign-in that succeeded its account, method, time and
  half its address. Never a whole address, a name from a failed attempt, or a log line, and nothing of
  it goes into the runner's own log, which the ops agent can read (`infra/ops-runner/host-logins.mjs`,
  `apps/api/src/modules/ops-agent/mask-server.ts`).
- An SSH sign-in whose account and key are not on `HOST_KNOWN_LOGINS` wakes the ops agent within
  minutes (`apps/api/src/workers/sign-in-watch.ts`). With no list nobody is checked, and the daily email
  says so. Somebody who is root can erase the log: the alarm is what helps then, not the page.
- Traefik serves its counters inside the stack only (`:8080`, never published, held by `infra:review`).
  They hold router names, status codes and numbers, no path and no address. The ops runner keeps
  numbers by site and hour (`infra/ops-runner/traffic*.mjs`); a router's name does not leave it.
- CORS is an explicit allowlist built by `buildCorsOrigins()`:
  - `https://${DOMAIN}`
  - `https://app.${DOMAIN}`
  - `https://admin.${DOMAIN}`
  - `https://staff.${DOMAIN}`
  - `https://marketing.${DOMAIN}`, which only dev uses: in production the marketing site is the apex above, and this host resolves nowhere
  - localhost ports 3001, 3002, and 3003 for development only
- Wildcard CORS is not used.
- Swagger/OpenAPI is disabled when `NODE_ENV=production`.
- Throttling is globally enabled through `ThrottlerModule` and `ThrottlerGuard`. Eleven throttlers are registered (`apps/api/src/common/throttling/throttler-options.ts`): `global` (120 req/min per client IP, overridden per route via `@Throttle` — auth actions drop to 10/hour), `auth-email` (10 login attempts/hour per email address, on routes marked `@ThrottleByEmail`), `auth-mail` (10 mails/hour per email address, on the doors that mail one, marked `@ThrottleMailByEmail`; a bucket apart from `auth-email`), `auth-account` (10 checks of a current password/hour per signed-in account, on the password change and the account deletion, marked `@ThrottleByAccount`), four FightBook ones, each per signed-in account in its own bucket: `fightbook-ask` (20 spar requests/hour), `fightbook-call` (20 open calls/hour), `fightbook-scan` (20 QR scans/hour) and `fightbook-qr-mint` (60 QR codes/hour), `hema-medals` (5 looks at one's own HEMA Ratings page/hour per signed-in account, marked `@ThrottleHemaMedals`, because each one downloads a page from hemaratings.com), and two for the MCP door, marked `@ThrottleMcp`: `mcp` (120 req/min per signed-in account) and `mcp-anon` (60 req/min per client IP, for requests with no login). Staff PIN sign-in is bounded by `@ThrottleByStaffAccount`, an interceptor and not a throttler: 10 **wrong** PINs/hour per event + username, keyed on the account rather than `req.ip` because an entire venue shares one NAT'd address; a good PIN never counts (operator, 2026-10-16). IPs in `THROTTLE_IP_WHITELIST` skip all of them. See ARCHITECTURE.md §14.3 for the full table.
- The throttler store is in-memory, so counters are per API container and reset on redeploy. There is no account lockout — login is protected by the throttlers above plus Supabase GoTrue's own internal limits.
- Traefik adds a **Fail2Ban** backstop at the edge, deliberately looser than the app throttler and aimed only at the two surfaces the throttler cannot reach: `/auth/v1/*` (proxied straight to GoTrue, so `ThrottlerGuard` is never in that path) and staff PIN login, where the app-side wrong-PIN count is keyed on the account rather than the IP, so the jail is the volumetric layer behind it. It counts 401/403/429 responses — 20/10m on auth, 60/10m on the scoring PIN, where an entire venue shares one NAT'd IP. Its allowlist is derived from `THROTTLE_IP_WHITELIST`, so both layers honour one trusted-IP list. Ban state is in-memory and per-Traefik-process. See INFRASTRUCTURE_REVIEW.md § "Edge plugins".
- Traefik also applies **GeoBlock**: a country allow-list (FR + neighbours) on admin surfaces that fails closed, and a block-list on public surfaces that fails open so a geo-IP API outage cannot dark the site.
- Authentication is global. `AuthGuard` (`apps/api/src/common/auth/`) runs on every request and rejects
  callers with no identity unless the route is marked `@Public()`, so forgetting a guard fails closed.
  It resolves all four identity types (claimed / guest / staff / anonymous) locally, with no GoTrue
  round-trip; the bounded trade-off is that a revoked token stays accepted until it expires (<=1h,
  `GOTRUE_JWT_EXP`). Authorization stays in the service layer behind `assertOrgRole`.
- The public surface is pinned by `apps/api/src/common/auth/public-routes.test.ts`, which reflects the
  real decorator metadata (not a hand-written list) and bans DELETE/PUT/PATCH from it. Exposing a route
  to the internet is therefore a reviewed diff.
- `apps/api/src/common/routes/frontend-route-contract.test.ts` asserts every `/api/v1` path the frontends
  call resolves to a real route.
- NOTE: `AUTH_GUARD_MODE` defaults to `shadow`, where AuthGuard logs the 401 it WOULD have thrown and
  lets the request through. Until it is flipped to `enforce`, the guard is observing, not protecting.
- Retired: `pnpm security:routes` maintained a hand-written map of controller -> posture. It never read a
  guard, so it could not detect that its own labels were false (7 were), and it sat red for its entire
  life. The two tests above replace it by checking behaviour instead of a declaration.

## Cookie And CSRF Posture

Cookie-backed sessions:

| Cookie             | Purpose                     | Flags                                                        |
| ------------------ | --------------------------- | ------------------------------------------------------------ |
| `sb-access-token`  | Supabase auth access token  | `httpOnly`, `sameSite=lax`, `path=/`, `secure` in production |
| `sb-refresh-token` | Supabase auth refresh token | `httpOnly`, `sameSite=lax`, `path=/`, `secure` in production |
| `mc_guest`         | Event guest session JWT     | `httpOnly`, `sameSite=lax`, `path=/`, `secure` in production |
| `mc_staff`         | Event staff session JWT     | `httpOnly`, `sameSite=lax`, `path=/`, `secure` in production |
| `mc_photo_device`  | Event photo sender id JWT   | `httpOnly`, `sameSite=lax`, `path=/`, `secure` in production |

`mc_signed_out`, `mc_guest_left` and `mc_staff_left` are no sessions: a page writes them (so they are not
`httpOnly`) when the sign-out of an account, of a guest or of a PIN session could not reach the server. Each holds a time. The API never reads them;
the web apps end that login at the next page, the staff app at its doors (never at a piste or a bout, and it
opens all the same when the server is in trouble). Whoever could forge one could only sign
the browser out.

Clear-cookie calls use matching `path`, `sameSite`, and production `secure` posture. The shared cookie helpers are tested in `apps/api/src/security/http-security.test.ts`.

CSRF posture for v1:

- API CORS allows only known MyClash origins and localhost development origins.
- Cookies use `sameSite=lax`, which blocks cross-site subresource POSTs while preserving normal top-level navigation flows.
- Mutations are additionally protected by application authorization: Supabase user sessions, event guest sessions, staff sessions, org-role checks, or super-admin checks.
- Remaining hardening: add a dedicated CSRF header/token requirement for high-risk cookie-backed mutation endpoints before broad spectator-facing cookie features are enabled.

## Auth And Supabase

- Supabase Auth handles claimed-user identity, refresh tokens, and session lifetime.
- Server-side Supabase access is isolated in `SupabaseService` and uses `SUPABASE_SERVICE_ROLE_KEY` only inside the API/server scripts.
- Frontend packages read only public values: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_API_URL`, the four app addresses (`NEXT_PUBLIC_PUBLIC_APP_URL`, `NEXT_PUBLIC_ADMIN_URL`, `NEXT_PUBLIC_STAFF_URL`, `NEXT_PUBLIC_MARKETING_URL`) and the `NEXT_PUBLIC_SENTRY_*` keys (a DSN per app, environment, release, trace sample rate). None is a secret.
- `pnpm security:client-secrets` scans frontend source for server-only secret env keys.
- Guest and staff JWTs use separate secrets from Supabase JWTs. Existing tests confirm guest tokens cannot be verified with the Supabase secret; staff tests cover separate staff-token validation.
- Logout/revoke flows clear the local cookie. Supabase refresh-token revocation depends on Supabase Auth session semantics and should be verified against the production Supabase project during final sign-off.
- MFA is not a Phase 2 production blocker for first deploy; it is a roadmap item for organizer/super-admin accounts.
- Pre-takeover by sign-up is closed for both sign-up forms (ruling "Pre-takeover", 2026-10-16): `POST /auth/public-signup` and `POST /auth/signup` store no password, and the password is chosen only after the mailed code is spent (`POST /auth/public-choose-password`, `POST /auth/signup-choose-password`, one owner `choosePasswordFromCode`, ARCHITECTURE.md §12.7). GoTrue's own `POST /auth/v1/signup`, which stores the password it is given, is refused at the edge for everyone (router `myclash-auth-signup`, an `ipallowlist` of one TEST-NET address, named literally so `TRAEFIK_PLUGINS=off` cannot empty it; asserted by `infra:review` for prod and dev). So no sign-up leaves an unconfirmed account with a password anyone knows. The one door that still does is the super admin's "regenerate temporary password", which confirms nothing; that is why the public sign-in keeps its `email_not_confirmed` answer (ruling 2026-10-17).

## Secrets And Rotation

`.env.example`, `scripts/ensure-prod-env.mjs`, Docker Compose production config, and deploy scripts are the source of truth for required production secrets.

Rotation procedure:

1. Generate the replacement secret in the canonical provider or with a cryptographically strong local generator.
2. Update the production `.env` on the VPS with file mode `600`.
3. Redeploy the affected service.
4. Revoke the old provider secret where applicable.
5. Run smoke tests for the affected flow.

Rotation targets:

| Secret                         | Rotation owner | Notes                                                          |
| ------------------------------ | -------------- | -------------------------------------------------------------- |
| `SUPABASE_JWT_SECRET`          | Owner          | Rotate with Supabase JWT keys; expect auth/session impact.     |
| `SUPABASE_SERVICE_ROLE_KEY`    | Owner          | Server-only; redeploy API and ops scripts.                     |
| `SUPABASE_REALTIME_API_SECRET` | Owner          | Rotate freely: no token is stored; Realtime re-mints at start. |
| `MYCLASH_GUEST_JWT_SECRET`     | Owner          | Invalidates active guest sessions after rotation.              |
| `MYCLASH_STAFF_JWT_SECRET`     | Owner          | Invalidates active staff sessions after rotation.              |
| `PHOTO_TOKEN_SECRET`           | Owner          | Retires every printed photo QR code; reprint after rotation.   |
| `PHOTO_DEVICE_JWT_SECRET`      | Owner          | Resets every phone's photo limit; nothing else is lost.        |
| `COOKIE_SECRET`                | Owner          | Rotate with care; signed cookies may be invalidated.           |
| `VAPID_PRIVATE_KEY`            | Owner          | Requires push subscription validation after deploy.            |
| `AI_KEY_SECRET`                | Owner          | Re-encrypt stored BYOK keys before retiring the old secret.    |
| SMTP/Resend keys               | Owner          | Rotate in provider dashboard and production env.               |
| `OPS_RUNNER_SECRET`            | Owner          | Rotate with deployment automation consumers.                   |

Gitleaks runs in CI as the automated secret-scan gate.

## Data Layer And RLS

- For anonymous reads, RLS is the authorization boundary of Supabase-exposed tables. A signed-in reader holds no SELECT in `public` since migration `0273` and reads through the API (RLS probe check 22); fighter profiles are API-only for both web roles since `0272` (check 21). For writes, privilege is: since migration `0247` neither `anon` nor `authenticated` holds INSERT, UPDATE or DELETE on any relation of `public`, no policy lets them write, and a new table starts closed (RLS probe check 20, `packages/db/test/web-write-doors.test.ts`). Only the API writes, as the service role, behind its own checks.
- What anon may and may not read is proved on a replay of every migration by `pnpm db:rls-probe` (checks 1 and 2, on a seeded database); the migration-text tests in `packages/db/test/` pin what each migration leaves behind. A TypeScript copy of the policies, tested against itself, was deleted in ruling 827.
- No web role writes any table (RLS probe checks 5 and 20, `packages/db/test/web-write-doors.test.ts`).
- RLS is verified live on every push: CI's `Database replay` job replays every migration on Postgres 17 and runs `pnpm db:rls-probe` (and the other probes); its `Deploy migration run` job applies them with the deploy's own script on the Supabase image and opens a live-channel socket as anon.
- RLS does not apply to views or functions. Views must set `security_invoker = on`. Since `0275` the web roles run only the RLS helpers their read rules need among the functions of `public`, and a new function or sequence the migrations' roles make there starts closed (RLS probe check 24); Realtime's own functions in `realtime` stay open to PUBLIC (ruling 838); a `SECURITY DEFINER` function is still revoked from PUBLIC **and** from `anon` and `authenticated` by name — either alone leaves a grant. Both are enforced offline by `pnpm db:review`.

### Supabase Linter Warnings We Accept

The Studio linter's ERROR-level findings were fixed in migration 0184. The remaining WARNs are
deliberate, recorded here so they are not re-litigated at every Studio visit.

**`function_search_path_mutable` (21 functions) — accepted.** All 21 are `SECURITY INVOKER`, where
a mutable `search_path` grants no escalation: the function already runs with the caller's own
rights. Shadowing is impossible regardless, because `anon`/`authenticated` hold only `USAGE` on
`public` (`infra/db/init/supabase-postgrest.sh`), never `CREATE`, and PG15+ removed `PUBLIC`'s
default CREATE on the schema. The five functions that genuinely needed pinning, the `SECURITY
DEFINER` ones, already have it: `admin_runtime_db_stats` (0156), `record_query_error` (0180),
`record_device_sync_report` (0182), `account_emails` (0217: the addresses of a list of accounts,
read from `auth.users` for the API alone) and `platform_activity` (0349: how much MyClash is used, as
numbers and one date, for the API alone). The first three pin `public, pg_catalog`; the last two have
an empty path, and spell every name with its schema.

Pinning the rest would cost measurable performance: PostgreSQL will not inline an SQL function
carrying a `SET` clause (a non-null `proconfig` disqualifies it in `inline_function`). Ten of the 21
are RLS helpers (`is_org_member`, `event_org_id`, `has_org_role`, `is_super_admin`, …) evaluated
per row across 276 policy clauses in 29 migrations, and `immutable_unaccent` is baked into four GIN
index expressions. If this is ever revisited, use the repo's existing
`SET search_path = public, pg_catalog` form (0156/0180/0182) and **not** the `SET search_path = ''`
of 0217, which would break the unqualified `similarity()` calls in `lookup_persons`, `find_club_by_name` and
`lookup_global_persons`.

**`extension_in_public` (`pg_trgm`, `unaccent`) — accepted.** Relocating them breaks
`immutable_unaccent`, which hardcodes `public.unaccent` as both the function and the dictionary
argument (0001), the four GIN indexes built on that expression, and the three functions calling
bare `similarity()`. The lint targets multi-tenant hosted hygiene; this is a single-tenant
self-hosted database where the blast radius far exceeds the benefit.

## Supply Chain And Containers

- CI runs `pnpm audit --audit-level high`. An advisory with no fixed release that reaches no running
  service is listed, with its reason, under `auditConfig.ignoreGhsas` in `pnpm-workspace.yaml`. That
  list is empty since 2026-11-17.
- The same CI job runs `pnpm security:repo-advisories` (`scripts/check-repo-advisories.mjs`): it reads
  the advisories each direct dependency's own GitHub repository publishes, and fails on a high or
  critical one that holds a locked version before GitHub's global database, which `pnpm audit` reads,
  lists it. GitHub out of reach is a warning, not a red. It shares the ignore list above.
- Dependabot is enabled for npm and GitHub Actions. Its Docker entry watches `/infra/ops-runner` only;
  the apps' Dockerfiles and the images named in the compose files are not watched.
- Gitleaks scans committed secrets.
- Trivy scans production images for high/critical vulnerabilities.
- Production Dockerfiles are multi-stage and run as non-root users.
- Known issue: app Dockerfiles currently use `node:26-alpine` style base tags through `ARG NODE_VERSION=26`. Pinning by digest is recommended before final production sign-off if the review requires zero mutable-base exceptions.

## Phase 2 Verification Commands

```bash
pnpm security:client-secrets
pnpm --filter @myclash/api test -- src/security src/modules/auth src/modules/staff src/modules/persons src/modules/admin
pnpm --filter @myclash/db test
pnpm lint
pnpm typecheck
pnpm test
pnpm coverage
pnpm audit --audit-level high
pnpm test:e2e
pnpm format:check
```
