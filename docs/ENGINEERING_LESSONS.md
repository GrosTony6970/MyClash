# Engineering lessons

Reusable rules distilled from past errors and bad calls in this repo. Read on demand — when you
are about to touch one of these areas — not cover-to-cover.

Each entry is phrased as an instruction. If one turns out to be wrong, **correct or delete it**;
a stale lesson is worse than none. Verification-gate rules live in the `myclash-gates` skill, not
here.

---

## Architecture & design

- Scores are **derived** from per-exchange data via the ruleset engine, never stored as an
  independent source of truth. Stored aggregates drift; derived ones keep stats and rankings
  consistent.
- Deeply relational data (Organization → Event → Tournament → Phase → Match → Exchange, plus
  cross-cutting Global Person / Club) belongs in Postgres, not a document store. See
  [`HIERARCHY.md`](HIERARCHY.md) — it is authoritative for these terms.
- Use Supabase for what it is good at (auth, storage, realtime, the DB) and NestJS for business
  logic. Domain code lives in the API. The exception is a decision that must read and write in one
  transaction: merging fighters, settling a fighter's status, Swiss pairing, FightBook asks. Each
  is a Postgres function, proven on a replayed database by a CI probe (`pnpm db:merge-probe`,
  `pnpm db:fightbook-probe`, `pnpm db:fightbook-race-probe`; the status and Swiss functions inside
  `pnpm db:rls-probe`). A rule moved into SQL is one no API test can see, so it gets a probe or it
  does not move.
- A failed database call answers through `databaseFailed`, and a failed file-store call through
  `storageFailed`: never `new BadRequestException(error.message)`, which puts the database's English
  and its values on a screen, and calls our own fault the caller's. The database's code decides,
  never its text. A read that fails is not an empty read: dropping its error deleted Pools, reseeded
  brackets and named reserves over nothing.
- A side-effect write after the save is **reported, not thrown**, when its caller cannot retry
  safely (`reportDatabaseFault`). A colour swap sent again swaps back; an undo sent again takes the
  hit before the one meant. Throw when the retry is safe, or when the next step would judge what was
  not written (a clock End reads the sheet first). A read that decides a write goes BEFORE the write.
- An error nobody read hides a write that never worked. The seat of a reserve named a column its
  table never had, in silence, for months; the day the error was read, every reserve's bout was put
  back. When you start reading an error, sweep the writes behind it against the replayed schema.
- Separate frontend apps over a shared `packages/ui` beats one mega-app, because the staff app has
  materially different constraints (offline-first PWA). Three consume `packages/ui` — web-public,
  web-staff, web-admin. The fourth, web-marketing, is Astro and shares the palette by copy rather
  than by import; that is a known deviation, not the pattern.
- Every `uuid` column pointing at a public-schema table needs a real `REFERENCES ...` clause in
  the migration, not just a naming convention. PostgREST embeds resolve through
  `information_schema.referential_constraints`, so without the FK the embed 400s with "Could not
  find a relationship" — the column works fine for reads and writes, and only the embed fails.
  `auth.users` references are the deliberate exception: different schema, no cross-schema FK on
  purpose. (This lesson used to require the same reference in a Drizzle column too; that mirror
  was deleted in 2026-08 — the SQL is now the only declaration, which is one fewer place to
  forget.)
- A multipart upload is read through `readUpload` (`apps/api/src/common/read-upload.ts`), never
  `req.file()` by hand. A limit passed to `req.file({ limits })` overrides the plugin's own limit
  key by key, so a route limit above `MULTIPART_MAX_BYTES` silently raises the ceiling; the reader
  clamps. Its `toBuffer` past the limit throws `FST_REQ_FILE_TOO_LARGE`, which no Nest filter
  knows: by hand, it was a reported 500. A file part left unread holds the request open until the
  client gives up: drain it (`part.file.resume()`).
- Never use `import type { Foo }` for a class-validator DTO that NestJS reads through
  `@Body()/@Query()/@Param()`. The `type` keyword erases the import, so
  `Reflect.getMetadata('design:paramtypes', …)` sees `Object` instead of `Foo`, the global
  ValidationPipe builds an empty whitelist, and `forbidNonWhitelisted: true` rejects every
  property the client sends with `property X should not exist` — citing whichever field came
  first in the payload. `import type` is safe only for return-type-only DTO references. A unit
  test won't guard this: vitest's default esbuild transform doesn't emit `design:paramtypes`.

## Domain integrity

- The **TF_v1 golden test** against FAL 2026 reference data is sacred. A failing snapshot means a
  broken engine — fix the engine, never the snapshot.
- Voiding an exchange must never delete the row. Set `voided=true` and recompute; replays stay
  lossless.
- Hard scheduling constraints (hard rule 8: refereeing while fighting, refereeing elsewhere,
  teaching, or outside one's availability) have NO setting at all — not a switch pinned to true:
  a pinned switch still reads as configurable, and gated nothing (dropped in 0209). Soft ones have
  one switch each (ADR-016).
- Every scoring exchange carries a **client-generated UUID**, and server inserts are idempotent on
  it. That is what makes offline-first sync safe.
- **A foreign key whose child and parent both die by cascade from one ancestor is NO ACTION
  DEFERRABLE INITIALLY DEFERRED** (0237). Postgres fires a table's cascade triggers in NAME order,
  the name holds the OID as text, and an immediate key is checked when its parent's cascade step
  ends: whether an Event delete worked depended on where the OID counter stood. A RESTRICT key is
  checked at once even when deferrable, so it is never the fix. `pnpm db:cascade-probe` refuses
  any key of the shape, and its positive control lists the nine of 0237 and those added since
  (0281's team slot, 0282's Team sides of a Match and a forfeit, 0296's slot of a line-up, 0297's slot of
  a hit's two stamps, a card's and a protest's): a new, correctly deferred key of the shape is added to that list on purpose. Two consequences: a migration that writes rows
  of those tables and then ALTERs one runs `SET CONSTRAINTS ALL IMMEDIATE` first (55006 "pending
  trigger events"); and a delete of rows inserted by the SAME transaction is re-checked on every
  update the cascade makes, so test a delete on committed rows.
- **An error that hid a branch was a guard; ending the error wakes the branch.** 0201 ended the
  anonymous RLS helper loop, which had failed every anonymous read in prod, and so woke 0187's
  directory branch: a listed fighter's email and date of birth went to anyone (0272 closed it).
  Before ending an error, list what it was stopping, and decide each one.
- **An id from a model or from stored JSON is checked for its shape before it reaches `.in()` on
  a uuid column.** One value Postgres cannot read as a uuid fails the WHOLE read (22P02), not its
  own row: a draft action holding `"matchId": "LSW-P2-M04"` would have made the Event's draft list
  and the chat answer 500. Filter with `isUuidShape` (`apps/api/src/common/uuid-shape.ts`, the
  shared copy; four older copies of the regex remain in the fighters, photos, programme and
  live-state services) and read the rest as missing. Where the id is a draft's own, the draft
  check refuses it (`checkIds` in `organizer-ai-assistant.service.ts`).
- **A "does it exist yet" read that guards an insert fails CLOSED.** Read as "none" on an error,
  a database blip would let Generate Pools insert a second Pool phase; with no unique index, every
  one-row read of it then fails on two rows, reads "none" again, and the app cannot repair the
  Tournament. Throw on the error (`apps/api/src/modules/phases/existing-phase.ts`): a retry costs a
  click, a duplicate costs the Tournament.
- **A policy subquery needs SELECT on the table it names, checked when the query starts**, even on
  an empty table and whatever the `OR` order (measured on Postgres 17). Revoking a web role's read
  of table B fails every read of table A whose policy names B with 42501: take the branch out of
  A's policy in the same migration (0272), and let the anon probe's check 1 guard it.
- **Web read grants go to `anon` only.** `authenticated` holds no SELECT in `public` since 0273: a
  signed-in read loops in the RLS helpers, and on the live channel one such subscriber stopped every
  viewer's updates (one shared poll). The "to anon, authenticated" in 0205's and 0260's TRAP
  comments is history. A probe that reads as `authenticated` now gets 42501 on the missing SELECT,
  whatever else it meant to test: read write grants off the catalogue (check 5), and make a refusal
  name what it refuses (check 11: "permission denied for function").
- **A new function starts closed, and that reaches further than `public`** (0275). PUBLIC's EXECUTE
  on a new function is Postgres's global default, so 0275 removes it globally for `postgres` and
  `supabase_admin`. A read rule that calls a NEW helper must `grant execute … to anon` (or every
  anonymous read of its table fails: probe checks 1 and 24). A function made outside `public` gets
  only its schema's own defaults: grant `service_role` by name. Software that makes its own
  functions after the migrations is hit too: on a fresh deploy six of Realtime's functions started
  closed to visitors until 0275 kept PUBLIC's default in `realtime` (ruling 838). Measure such a
  change on a fresh volume in the deploy's order, not on a database that already ran it.
- **A function in `public` keeps `service_role`'s EXECUTE** (check 24): the old "migration-only
  function granted to no role" pattern (0229) needs a ruling now.
- **A text rule over SQL reads statements, in order.** db:review's definer rule once ran a
  `REVOKE` on to the next `ON FUNCTION` and the first `FROM` after it, across statement ends: a
  function named in another statement (a `GRANT … TO anon`, a `COMMENT ON FUNCTION`) read as
  revoked when that `FROM` named anon and authenticated. It now splits
  the corpus on `;` outside quotes and replays each function's grants in order
  (`scripts/lib/definer-rule.mjs`).

## Offline & realtime

- Sports halls have hostile wifi. Anything running at the piste must work fully offline, verified
  on real tablets in real venues — not only in CI.
- The scoring app must always show explicit network state (online / syncing / offline /
  sync_error, and who is refused: `SyncStatus`, ARCHITECTURE §10.2). The scorekeeper must never
  have to guess. Red is for an answer of the server; a send that met only "no network" is
  offline, with one entry as with ten.
- Realtime broadcast piggybacks on Postgres row changes (Supabase Realtime). Never broadcast as a
  separate publish step — that creates a "what's stored vs what's sent" split.
- **`!res.ok` on the scoring pad is the OFFLINE path, not the not-found path.** The service worker
  RESOLVES a synthetic `503 { error: 'offline' }` for every `/api/` call rather than throwing, and
  it claims the page as soon as it activates. So `fetch` succeeds, `ok` is false, and any branch
  that reads that as "the record is gone" fires on every request the moment wifi drops. The match
  page did exactly that: the first hit a referee scored offline cleared the match and replaced the
  whole scoring surface with "match unavailable", while the sync bar reported the hit safely
  queued. Classify with `classifySyncFailure` before concluding anything is missing. The
  corollary bites too — a `catch` block commented "offline: keep what we have" is UNREACHABLE for
  `/api/` while the worker is active.
- **A test that asserts only the queue can't see a blank pad.** Both offline E2E specs checked the
  outbox row count, the pending badge and the server count, and every one of those passed with the
  scoring surface gone, because the network bar renders outside the guard that cleared it. When the
  thing under test is "the referee can keep working", assert that the controls are still there.
- Cache setup data (a tournament's scoring rules, the penalty catalogue) in IndexedDB. A bout is
  kept there too since the offline bout (ARCHITECTURE §10.4), under one rule: its copy is shown
  only when the server cannot be reached, and the screen always says so. Never serve a copy of a
  bout as the server's. The pad's buttons default to the federal `+2`/`+1`, so a config fetch that fails
  silently arms the wrong values on a custom ruleset and the queued hit is permanently wrong. A
  stale button beats a defaulted one — but only if the surface says which it is showing.
- **A copy kept AHEAD must be a copy the screen can open whole.** The tablet reads its whole piste
  so "Next match" works with no network. A bout read ahead has its row and its names and nothing
  else. Two things that read as "kept" were not: a bout whose Tournament's rules had not landed
  (it opened with the default buttons, in silence), and a bout in play on another tablet (it
  opened at 0:00 with Start, with no double counted). Keep ahead only what is the whole truth of
  the thing: a bout not started, with its rules. Leave the rest "not loaded", which is true.
- **Two reads that write one copy need the time of the ASK, not of the write.** The slow read's
  answer can land last and be the older one. Stamp a copy with the moment its read was asked, and
  let an answer replace only a copy of an earlier ask, inside one transaction.
- **A value the write derives is decided inside the write's transaction; what a dialog showed is
  a preview.** The pad's "Change fighter" dialog read "a correction" and showed Chloé as Anna's
  number 1. While it was open, a queued hit was sent, so Confirm wrote a new change, where Chloé
  takes Ben's number 2. Carry what the person chose (who), never what was derived from it (her
  number), and derive it again from the same read that decides the write (`turnFor`,
  ARCHITECTURE §10.2).
- **A page with an id in its address must read the id from the address when a service worker can
  serve it as a shell.** The `params` Next hands the page are those of the address the shell was
  KEPT under. One shell per route (asked as `/matches/_`) then serves every bout.
- **A cache that follows the deploy must be complete at install, and must not replace a whole
  cache with half of one.** Before, the pad's cache name never changed (a `sed` in the deploy
  script had stopped matching, behind `|| true`), so everything a tablet had ever opened stayed
  on it, and nobody saw what was missing from a fresh cache. With a cache per commit: keep every
  shell and every file it names at install; fail the install when the network cut it short and
  an older worker is active; and check after a deploy that the pad serves the new version.
- **The stubbed browser suite blocks service workers.** What only the worker can show needs the
  worker: `next build`, `next start`, a Chromium with workers allowed, and the server STOPPED
  for "no network" (not a flag in the page). The run of 2026-10-13 is in ARCHITECTURE §10.4.

## Frontend & UX

- For UI, **`DESIGN.md` is canonical** — the "Tournament Manual" language (Fraunces + Geist,
  `#b91c1c` accent, gold for placings, FoilMark as the only ornament). Per-surface deltas live in
  `docs/design/`; token values in `packages/ui/src/theme.css`, gated by `pnpm quality:design-drift`.
  - **Why the gate exists (2026-07-17):** this line once claimed a Cinzel + Inter "prototype"
    language was canonical and pointed at `docs/prototype/`, a directory that only ever held a
    README. Three docs plus a dead `packages/design-tokens` all asserted a language the product
    had abandoned, and agents dutifully built UI in it. **A design doc that is not machine-checked
    against the tokens will drift, and every reader downstream inherits the drift.**
- Personas are non-exclusive: one user can be Competitor + Referee + Workshop attendee at the same
  event. Onboarding must be multi-select.
- "My Schedule" aggregates all of a user's commitments and surfaces conflicts. It is the most-used
  screen of the public PWA.
- `t('foo.bar') || 'fallback'` does **not** work here. The translator in
  `packages/i18n/src/index.ts` returns `[foo.bar]` — a truthy bracketed string — when a key is
  missing, so the `||` never fires and users see `[admin.x.y]`. Visible bracketed keys are always
  a missing-translation signal. Fix by adding the key to **both** `en` and `fr`; the
  `as const satisfies Messages` constraint turns a one-locale addition into a build failure.
- Accessibility tests should capture page errors, keep colour-contrast checks on, and assert
  keyboard activation on representative controls. An Axe-only smoke test passes while real runtime
  and keyboard regressions survive.
- **A timer a cleanup stops must be one the setup starts again.** React may clean an effect up and
  set it up again while the component stays, its state kept: Strict Mode does it once as a page
  hydrates, a hidden `<Activity>` does it when shown again. A timer that only a click starts and
  only a cleanup stops is then lost. "Copied!" stayed on the Share button, and the browser suite went red on CI
  about once in 450 runs: CI tapped while the page was still hydrating (2026-11-03; the lice
  display's bar and the HEMA Ratings sync wait had the same shape). Let the effect start the timer,
  keyed on the state the timer ends. Work kept out of state (a pending refetch inside the
  schedule board's gate; a 2 GB upload, held in a ref so a render never touches it) is noted by
  the cleanup and started again by the next setup; the upload follows its upload id from where
  the server is (ruling 419). Test it by hiding and showing an `<Activity>` mid-timer.

## Build & packaging

- When a workspace package becomes a new dependency of `@myclash/ui` (or any widely-imported
  shared package), audit **every** app Dockerfile: it must (a) `COPY packages/<new-pkg>/` into
  both the deps and builder stages, (b) add `--filter @myclash/<new-pkg>` to the install step, and
  (c) run `pnpm --filter @myclash/<new-pkg> build` **before** the consuming package's build.
  `tsc` resolves `workspace:^` deps from `dist/index.d.ts` on disk, not through the pnpm symlink,
  so the wrong order gives `TS2307: Cannot find module` despite a successful `pnpm install`.
  Local `pnpm typecheck` cannot catch this — it builds in topological order automatically; only
  Docker does it by hand.
- NestJS module cycles (`A → B → C → A`) can boot fine under vitest and `pnpm dev` yet crash
  in Docker with `UndefinedModuleException: The module at index [N] is undefined`. The cycle is
  often already present — adding any service that participates in cross-module DI just shifts init
  order. Fix by wrapping **one** side in `forwardRef(() => OtherModule)`, choosing the side where
  the module is consumed at provider-construction time rather than module-decoration time. Vitest
  never resolves the full module graph, so prove it by booting `docker compose up api` (or the
  compiled `node dist/main.js`) before merging.
- **A CommonJS app importing ESM-only packages needs TypeScript `module: node20`.** Every NestJS
  12 package is ESM-only; Node loads them into our CommonJS API through `require(esm)`, but
  `module: Node16` answers TS1479 on each import (981 errors). `node20` (or `nodenext`) models
  `require(esm)`; the emitted JavaScript is the same.
- **Check a `module` or `moduleResolution` change cold.** The base tsconfig sets
  `incremental: true`, and a run that reads the old `.turbo/*.tsbuildinfo` reports the old error
  count either way (it once showed `node20` failing and `Node16` passing). Delete the buildinfo
  or pass `--incremental false`, and build the workspace packages first.
- Next 15/16 server-component `params` and `searchParams` are Promises. Always
  `const { x } = await params;`. Reading `.x` synchronously yields `undefined`, which
  template-literals into the string `"undefined"` — producing redirects to `/org/undefined/...`
  and auth gates that bounce the user to `/login` while `/api/v1/me` still returns 200.
  `pnpm typecheck` does **not** catch it: the sync type is still legal in Next 16. After every
  Next major bump, `grep -rln "params: { " apps/*/app/` and convert every hit.
- Each Next app's `next-env.d.ts` is generated, not tracked (`.gitignore`). `next dev`, `next build`
  and `next typegen` all rewrite it, and `next dev` points it at `.next/dev/types`, so the tracked
  copies dirtied the tree after every E2E run. `tsc --noEmit` passes without it: no app uses Next's
  generated route types, and `next build` (CI's bundle build) checks pages against their routes.
  Each layout's `globals.css` import still type-checks only because `next.config.ts` imports from
  `'next'`, which loads Next's `*.css` declaration: remove every such import and CI's Typecheck
  fails with TS2882 while a local run, which has a generated file, stays green.
  Do not make `typecheck` run `next typegen` first: it loads `next.config.ts` as a production
  build, and the required-env guard throws without the build-time `NEXT_PUBLIC_*` values.
- No manifest of Next names a chunk that `import()` loads. When web-admin's words moved behind an
  `import()` (ruling 1085), a budget that reads the manifests would have gone down by 240 KB because
  it stopped looking. What a page always loads that way needs a mark the minifier keeps
  (`exports.id = "words:fr:core"`), and a budget that finds the chunk by its mark and fails when it
  finds none (`scripts/lib/admin-words-budget.mjs`).
- Keep the promise of a refused `import()` when `use()` waits on it. React draws again and asks for
  the promise again, and a cache that forgets a refused file asks the server without end (69 requests
  in 4 seconds, in a scratch app). Turbopack asks a second time by itself, once.

## Identity & auth

- The organizer is the source of truth for the roster. Participants never self-register; they find
  themselves in a list and confirm. That is what makes guest sessions safe.
- Guest sessions sign with a **separate** JWT secret from Supabase auth. Crossing the streams is
  an escalation vector.
- Mask emails on any endpoint a participant can hit anonymously. `j***@g***.com` is enough to
  recognise your own address and not enough to harvest a roster.
- Name + club is the HEMA disambiguator. Two "Jean Dupont" exist; "Jean Dupont · Lyon AMHE" and
  "Jean Dupont · Cercle PRMD" are distinct enough in practice.
- Treat `hema_ratings_id` as an external identity key only — never as a skill signal. Seeding uses
  weapon-specific HEMA Weighted Rating rows with a defined staleness fallback.
- Fuzzy-match with `pg_trgm` + `unaccent`, server-side. Accents and typos are language-specific and
  the index lives where the data lives.
- Draw the Guest/Claimed capability boundary at "crosses devices" or "edits". Casual users never
  need to claim; power users get a one-time magic link.
- **Migrate user-owned data atomically on claim** — follows, push subscriptions, workshop
  enrollments, persona selections all move from `guest_session_id` to `user_id` in the same
  transaction. Otherwise the user simply loses their state.
- **Default visibility follows physical reality.** What happens in shared physical space at the
  event (matches, referee slots, workshops) is public by default; personal contact details are
  private. The test is "would the user be surprised to learn this is visible?"
- **Follows are private and one-directional.** Don't notify the followed person, don't show
  "X is following you". It is a bookmark, not a social graph.
- **Store one-time confirmation tokens as hashes only** — persist a SHA-256 hash, never the raw
  bearer token.
- On any organizer-side route under `/organizations/:orgId/...` that does not use
  `@UseGuards(SuperAdminGuard)`, resolve the caller with `resolveRequestUserId(req, supabase)` of
  `common/auth/request-user.ts` (no new local copy, never `anon.auth.getUser`: ruling 345). Do
  **not** copy the sync `getActorId(req)` shortcut from super-admin controllers: `req.actorUserId` is only populated by `SuperAdminGuard`, so on a
  guard-less route it is undefined, the helper returns the literal `'unknown'`, and every
  `assertOrgRole(orgId, 'unknown', …)` refuses regardless of the caller's real role — a 401 since
  ruling 154, so the web client renews the login, retries, and is refused again. Symptom: "session
  ended" on a page that should work for me as org admin, while other org-gated endpoints succeed in
  the same session.

- **A guard reads the route the router matched, never `request.url`.** Fastify decodes an address
  before it matches it: `/api/v1/m%61tches/<id>/exchanges` reaches the matches handler while
  `request.url` still says `m%61tches`. Read `request.routeOptions.url` (the pattern) and
  `request.params` (decoded). The archived-Event lock was passed this way on every route it
  found by its address: `events`, `matches`, `lices`, `swiss-rounds`, `referee-assignments`
  (ruling 222).

- **The API has two login checks, and a wall must hold at both.** AuthGuard verifies a token's
  signature locally and sets the caller's identity. Many routes then ignore that identity and
  re-read the raw Bearer or cookie, and ask GoTrue through `SupabaseService.getAuthUser`. A rule
  that only changes the guard's identity (make the caller anonymous) stops the first path and
  leaves the second open. The Claude connector token (a login plus a `client_id` claim) is
  refused in both places: the guard throws 403 off the MCP door, in `shadow` mode too, and
  `getAuthUser` returns `null` for it (§28.3).
- **A wall reads every place a login can ride.** `presentedLogin` returns the Bearer when there is
  one, so a junk Bearer hid a connector token in the cookie. The wall reads Bearer and cookie both,
  unverified, and fails closed: a claim can only refuse a request, never identify one. What the
  door then trusts is the separate, verified claim.

## Auth & cookies

- **`@fastify/cookie` must be registered via `require()`** under the Fastify adapter — the ESM
  default import type-mismatches `app.register()`. Use
  `const fastifyCookie = require('@fastify/cookie')` and read `.default` if present.
- **Never hardcode `SUPABASE_URL`.** It is Traefik-fronted per environment
  (`https://api.myclash.localhost` in dev compose, `https://app.${DOMAIN}` in prod), not a
  container name — Kong was removed from the stack. Always read the env var.
- For self-hosted Supabase OAuth, provider redirect URIs point at **GoTrue**
  (`/auth/v1/callback`). App callback routes belong in `GOTRUE_URI_ALLOW_LIST`, never in the
  Google Cloud OAuth client.
- For server-side auth checks prefer the internal GoTrue URL (`SUPABASE_AUTH_INTERNAL_URL`).
  Public routing can be correct for browser OAuth flows and still be the wrong path for token
  exchange or `/user` validation.

## Email & transactional messaging

- Use the **Resend SDK directly** in NestJS, not SMTP: typed, structured errors, no connection
  management. GoTrue keeps its own SMTP for verification/reset mails — separate concern.
- Send **bilingual (FR + EN)** emails. The platform is French-first, not French-only.
- **Never reveal whether an email is registered** in magic-link endpoints. Return the same generic
  message either way, or the roster becomes enumerable.

## Observability

- **A Sentry project slug lives at sentry.io, not in this repo.** `web-scoring` in
  `apps/web-staff/next.config.ts` and `NEXT_PUBLIC_SENTRY_DSN_SCORING` across nine files are
  deliberately stale after the `web-scoring` → `web-staff` rename. Renaming them repo-side first
  points uploads at a project that does not exist, and nothing fails loudly — the gap only shows
  when a stack trace is needed and arrives unminified. Rename at sentry.io and reissue the DSN
  first. The full reasoning sits at the literal itself.

## Ruleset engine

- **`doublePenalty(-0)` trap**: `n*(n-1)/3` returns `-0` at `n=0`. Guard with
  `if (n <= 1) return 0` — `-0 !== 0` breaks tests.
- **FAL 2026 golden fixture**: two entries carry `_published_score` notes where the source page
  shows a different value than the formula produces (rounding boundaries 1.545→1.5 and
  1.645→1.6). The fixture stores the formula-correct value; this is expected.
- Docker builds must copy workspace package **sources** and build them in the image — a local
  `dist/` can mask a missing Docker build input.

## Scheduling & bracket generation

- **Pool size math**: with K clubs × M fighters and P pools, zero same-club pairs is only possible
  when M ≤ P. At M=4, P=3 the minimum is 6 pairs — fixtures must assert what is mathematically
  achievable.
- **Bracket seeding**: build the standard recursive seeding by starting from `[1]` and repeatedly
  inserting `complement - seed` after each seed, where `complement = currentLength * 2 + 1`. The
  naive "double by inserting size+1-pos" approach produces wrong pairings.
- Expose both `poolCount` and `targetSize` for pools, and `bracketSize` for brackets — organizers
  think in target sizes, not counts.
- Keep scheduling algorithms as pure functions in `packages/rules/src/scheduling/`; the NestJS
  layer (`apps/api/src/modules/phases/`) does DB access and orchestration. That keeps them independently
  testable and usable in a Web Worker. The referee assigner and the fighter/referee conflict check
  stay in `packages/rulesets/src/scheduling/` — they read staff availability and registration
  identities, which is resolution, not application.

## Testing

- **Do not use `Test.createTestingModule()` with `useValue` mocks in vitest.** The DI container
  needs `emitDecoratorMetadata` active at test runtime, which vitest doesn't guarantee — mocks
  silently fail to inject and dependencies land as `undefined`. Instantiate directly:
  `new MyService(mockDep1 as never, mockDep2 as never)`. Reserve `Test.createTestingModule()` for
  integration tests that genuinely need the module graph.
- **`@Global()` modules can re-instantiate unexpectedly** in test modules even with `useFactory`.
  Same remedy: direct instantiation.
- **NestJS Throttler named profiles are additive globally.** In `@nestjs/throttler` v6 every named
  throttler applies to every route unless skipped. For route-specific limits keep the module-level
  profile simple and override `global` with `@Throttle(...)` on the route.
- **Supabase mock chains** — never put a `then` property on a mock chain object, and never spread
  a Promise. ESLint's `no-misused-promises` treats any object with `then` as a Promise and flags
  it. Two patterns, chosen by how the service consumes the chain:
  1. **Plain chain** (service calls `.maybeSingle()`/`.single()` as terminal): `makeChain(result)`
     returns a plain object whose builder methods return `this`; terminals return
     `Promise.resolve(result)`.
  2. **Awaitable chain** (service does `const { data } = await q` with no terminal):
     `Object.assign(Promise.resolve(result), methods)`, where every builder method returns _the
     Promise object itself_. If a builder returns a different object,
     `await chain.select().eq()` awaits the wrong thing and resolves `undefined`.
- **A mocked database error with no `code` is a fault**, so the door answers a 500
  (`OwnWordsError`, `'<what>: no code'`). That is the real shape of a failed fetch (`code: ''`). A test
  of a refusal gives a refusal's code (`23505`, `P0001`) and expects the 400 `database_refused`. A test
  that drives a failure on purpose calls `quietFailedCalls()` (`common/testing/`), and a mock takes any
  column: assert the exact row (`toEqual`), never `updated_at: expect.anything()` on a table you did
  not check.
- **TS2352 on `Promise & {...}` intersections**: cast through `unknown` first —
  `(chain as unknown as Record<string, unknown>)[key] = …`. Applies whenever you `Object.assign`
  onto a Promise and then mutate its properties.
- **A UTC-only test run cannot see a wall-clock bug.** The programme once did its wall-clock
  arithmetic on the SERVER's clock (`setHours`/`getHours`); it now reads the Event's zone through
  `common/event-clock.ts` (ruling 411), so a test's Event must sit in a zone no run uses (New York,
  Tokyo), or a server-clock read passes unseen. Code that reaches for `getUTCHours` agrees with a
  UTC runner and nowhere else. Measured then: reintroducing the `getUTCHours` bug
  `moveBlock` once shipped left the API suite **fully green under `TZ=UTC` (45 passed)** and red
  four specs under `TZ=Europe/Paris`. Since ruling 411 the programme's fixtures are Paris Events and
  its New York and Tokyo cells are red on BOTH legs, so for the programme the UTC leg is now the one
  that catches a slip back to the server's clock; the Paris leg guards the other wall-clock code.
  Several specs already documented themselves as only meaningful
  off UTC; until CI grew a second leg they asserted nothing there. GitHub runners are UTC, so CI now
  runs `pnpm turbo run test` twice — `TZ=UTC` then `TZ=Europe/Paris` (the operator's own zone) —
  with `!cancelled()` on the second so a UTC failure cannot mask a zone-only one. The suite is green
  under UTC, Paris, `America/New_York` and `Pacific/Kiritimati`; pick a real offset, not a synthetic one.
- **`TZ` must be declared an input on turbo's `test` task or the second leg runs nothing.** Turbo
  hashes declared env vars only. Before `"env": ["TZ"]` both zones hashed to the identical key
  (`27e1ac188b496903`), so the non-UTC leg was a **cache hit that replayed the UTC logs and executed
  zero tests** — green, and meaningless. Same class as the cached i18n sweep. Any future "run the
  suite again under a different X" needs X in that `env` array. Turbo also **rejects unknown keys**
  in `turbo.json`, so the usual `"// comment"` trick is a parse error there — explain it here instead.

## Lint rules that bite

- **`react-hooks/set-state-in-effect`**: never call `setState` synchronously in a `useEffect` body.
  Updates belong in async callbacks. For fetching, use AbortController + `.then()/.catch()` with a
  `cancelled` flag; to re-fetch, increment a `refreshKey` from a `refresh` callback.
- **`react-hooks/purity`**: no impure calls (`Date.now()`) in the render body or in values derived
  during render — move them into `useEffect`/`useCallback`.
- **`react-hooks/refs`**: never write `ref.current` during render; do it in a `useEffect`.
- **`@next/next/no-html-link-for-pages`**: internal navigation uses `<Link>`, never `<a>`.

## Cross-platform & deployment

- The owner's machine is **Windows**. Anything that runs on a developer machine must be
  cross-platform — prefer Node scripts (`scripts/*.ts` via pnpm) over bash.
- Bash is fine for server-only work on the VPS. Keep it in `infra/scripts/` and label it.
- Enforce LF via `.gitattributes` — Windows checkouts otherwise corrupt Docker entrypoint scripts.
- **A large browser upload goes in chunks.** Traefik v3's entrypoint `readTimeout` defaults to
  60 s; ours is 120 s, as the API's `requestTimeout` (rulings 1383, 1384): one request body that
  takes longer is cut. The backup upload sends
  chunks of at most 16 MiB, each sized to take about 20 s (`chunked-upload.ts`). A server that
  refuses a request before reading its body must not add `connection: close`: with undici and a
  16 MiB body that lost the answer 49 times in 50 on Windows (a reset); Node's own handling
  drains the body and the client reads the status on Windows and Linux.
- Migrations run **before** new containers replace old ones, never after. A failed migration aborts
  the deploy and leaves the previous version serving.
- Docker images running a workspace package script must package that workspace's production
  dependencies and execute from its package path; copying the script to `/app` breaks
  package-local module resolution.
- Don't use Drizzle's metadata migrator for hand-maintained raw SQL folders. Production runners
  must match the repo's migration format and track applied raw files explicitly.
- Self-hosted Supabase migrations must bootstrap `auth.uid()`/`auth.jwt()` compatibility helpers
  before any RLS policy references them.
- Supabase Realtime must run its internal migrations with
  `DB_AFTER_CONNECT_QUERY='SET search_path TO _realtime'` against a provisioned `_realtime` schema,
  or its internal tables collide with application tables in `public`.
- Take a `pg_dump` immediately before every production migration. Without it, "roll back the bad
  deploy" is a slogan, not a procedure.
- Production deploy stays manual; auto-deploy is for staging. Friction on prod is a feature.
- Deploy automation may generate cryptographic secrets but must never invent provider-owned
  configuration (DNS names, addresses, API keys, OAuth credentials) — prompt or fail.
- Validate file bind-mount sources before `docker compose up`: a missing host path makes Docker
  create a _directory_ and mount it, so generated file artifacts must be recreated as files and
  checked with `-f`/`-s`.
- A container that runs `docker compose` through the host's Docker socket must see the repo at
  the host's own path. Compose resolves relative bind sources in the client's filesystem and the
  daemon reads them in the host's: at another path every container that mounts a repo file
  "changed", and an `up -d` from inside re-creates them, the calling container included (the ops
  runner killed a console restore that way, 2026-11-20). A restart of stopped containers is
  `up -d --no-recreate`.
- A containerised Next.js **standalone** server binds to `process.env.HOSTNAME`, and the container
  runtime injects `HOSTNAME=<container id>` — so it listens on its own eth0 address, not
  `127.0.0.1`. Traefik and published ports still reach it (DNAT lands on the container IP), so the
  service looks healthy from outside while every loopback healthcheck is refused. Our own images
  set `ENV HOSTNAME="0.0.0.0"` in their Dockerfiles; a third-party Next image (`supabase/studio`)
  must be given `HOSTNAME: '0.0.0.0'` in compose. Pinned by `pnpm infra:review`.
- A healthcheck that asserts a **cross-service** invariant needs a matching `depends_on` gate on
  that service (`condition: service_healthy`), or it cannot do anything but fail on every cold
  start. `web-public`'s probe is an SSR fetch of the API; ungated, it ran while the API was still
  booting and left two `[health/api-reachable] … ECONNREFUSED` lines at the tail of `status.sh` for
  the life of the container — a healthy stack that reads as an outage. Dev had gated all three web
  apps from the start and prod had not: **check dev/prod compose pairs for ordering drift**, nothing
  reports it. Pinned by `pnpm infra:review`. Note `depends_on` only applies to `up`; Docker's restart
  policy ignores it, so a host reboot still races.
- Adding a `service_healthy` dependency lengthens `docker compose up -d`, and a timeout there is not
  harmless: compose exits with the gated services never recreated, their **old** containers still
  running and healthy, and a health poll passes on them — a deploy that reports success while
  services run the previous image. Give `up -d` headroom and retry it once before trusting the poll.
- `docker compose logs` without `--timestamps` makes a line written at boot indistinguishable from
  one written ten seconds ago. Any tool that shows a log tail to an operator must date it.
- Trimming a vendored upstream compose service leaves the vars you dropped at **upstream's
  defaults**, which are tuned to upstream's `.env` and may contradict this stack. `supabase-studio`
  went without `POSTGRES_DB` from the day the console shipped: its Database pages build their own
  connection string rather than using `supabase-meta`'s, defaulted the name to upstream's invariant
  `postgres`, and read the empty maintenance database for weeks. Nothing errored — pg-meta-backed
  pages render an **empty state**, so it surfaced as "no tables in schema public", an Advisor
  reporting no issues, and a healthy container. When adopting an upstream service, diff its env
  block against upstream's compose, not just against what makes the container boot.
- A published Docker port **bypasses UFW** — Docker writes its own iptables chain, so
  `ports: ['5432:5432']` on `db` would be world-reachable under `ufw default deny incoming`. That is
  why production publishes nothing for Postgres and is reached by `compose exec` or an SSH tunnel to
  the container IP (ARCHITECTURE §17.6). If a publish is ever needed, bind it:
  `127.0.0.1:5432:5432`.
- The app images' runner stages run `apk upgrade --no-cache`, so they carry Alpine's security
  fixes before `node:26-alpine` or `caddy:2-alpine` is republished. **On a host that layer is
  cached and then stands still.** `deploy.sh` and `redeploy.sh` build without `--pull` or
  `--no-cache`, and `destroy.sh` keeps the build cache unless given `--prune-cache` and never
  removes the base tags. So production keeps the packages from the layer's first build while CI
  builds and scans a fresh image on a fresh base, and a green Trivy leg stops describing
  production. `destroy.sh --prune-cache` makes the next build re-run `apk upgrade`, but it keeps
  the local base image (Node and npm included) and takes the stack down. What matches CI is a
  fresh base without the cache, then a recreate:
  `MYCLASH_ROOT_DIR="$PWD" docker compose --env-file .env -f infra/docker-compose.prod.yml build --pull --no-cache <svc>`
  then `infra/scripts/redeploy.sh <svc> --no-build`. (`redeploy.sh --pull` is a git pull, not a
  docker pull.)

## Ops script conventions (inherited from MyFAL)

The owner's MyFAL deployment scripts are in production and work; MyClash follows them verbatim.

- A shared `lib/log.sh` sourced by every script — colours auto-disabled off-TTY, helpers
  `ok`/`err`/`warn`/`hdr`/`info`. One owner for output style.
- `set -Eeuo pipefail` everywhere.
- `ROOT_DIR` via `cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd`, so scripts run from anywhere.
- `docker compose --env-file .env` always explicit, never relying on default detection.
- `.env` validated up front; missing critical variables abort with a clear message.
- Idempotent initialisation (`[[ -f X ]] || touch X`, `: > log.txt`) so re-runs don't fail.
- Health checks use the `RETRIES × DELAY` loop with progress logging.
- Auto-generate VAPID keys when missing — never block a deploy on an automatable manual step.

When in doubt about a deploy convention, read the MyFAL scripts first.

## Formatting

- Use **lint-staged + simple-git-hooks** for pre-commit formatting, not a CI auto-commit step. CI
  committing back to branches is fragile and breeds merge conflicts.
- After adding many new files at once, run `pnpm format` — `format:check` fails on files that were
  never formatted.
