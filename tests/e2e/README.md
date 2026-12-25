# Prod E2E tests (`tests/e2e/`)

Browser tests that run against a **deployed** MyClash admin app and **write real
data**. They are isolated from the local a11y/perf suites (`tests/a11y`,
`tests/perf`), which boot the apps locally via `scripts/run-e2e.mjs`.

## How it works

- **`playwright.e2e.config.ts`** (repo root) — targets `E2E_BASE_URL`,
  `ignoreHTTPSErrors`, single worker, reuses one session.
- **`global-setup.ts`** — logs in once (cookie session), resolves the org from
  its slug, and creates a uniquely-named **throwaway event** that scopes every
  test's writes. Writes the session + run context under `.auth/` (git-ignored).
- **specs** — read the run context via `_context.ts` and drive the flows.
- **`global-teardown.ts`** — by default **preserves** the test event and prints
  its admin URL so you can inspect what was created. Set `E2E_CLEANUP=1` to
  hard-delete it instead. The event is first reclassified as a **club event**,
  which that needs; then, in an order kept from older deploys, each tournament's
  pools (→ matches) are cleared before the tournament and finally the event go.
  - The **club flip** is what makes the delete possible at all. Six specs score
    real matches, and a `standard` event holding recorded results refuses both
    deletes ("Submit a deletion request instead") — correct for a real event,
    exactly wrong for a throwaway one. `allowsDirectHardDelete` is true for club
    and test kinds, and the flip is deliberately the LAST thing that happens:
    the event must stay `standard` all run, because club events do not count
    toward league standings and cannot be submitted to HEMA Ratings, which `11`
    and `12` depend on.
  - The **pool clearing** is an order kept from before 0237, when the cascade
    stalled on the `registrations`/`matches` keys; it now cascades on its own.

## Running locally

```bash
cp .env.e2e.example .env.e2e          # then fill in the E2E_* values
pnpm exec playwright install chromium  # first time only
pnpm test:e2e:prod                    # runs all specs; preserves the event + prints its URL
E2E_CLEANUP=1 pnpm test:e2e:prod      # delete the test data afterwards
pnpm e2e:cleanup --dry-run            # list every leftover event from ANY past run
pnpm e2e:cleanup                      # …and delete them
pnpm test:e2e:prod tests/e2e/07-*.spec.ts  # run one test by number (here: test 7)
```

Specs are numbered `01`…`76` (see the index below and the Status table), so you can run one by number.

### Cleaning up leftovers — `pnpm e2e:cleanup`

`E2E_CLEANUP=1` only disposes of **the event the current run created**. Every run that
finishes without it — the default — leaves its event behind, and no later run can see it.
Spec `17` makes this sharper: it creates its own disposable events (an archive source and
its restored copy) that the run context never records at all.

`pnpm e2e:cleanup` sweeps the whole org instead of one run, so it collects leftovers
regardless of which run made them or whether that run finished. `--dry-run` lists without
touching anything and always exits `0`; a real sweep exits non-zero if anything survives.

Two things it is careful about, both learned the hard way:

- **It verifies against `GET /organizations/:orgId/events`, never a per-id lookup.**
  `GET /events/:slug` is the _public_ resolver and 404s an event whose `event_kind` is
  `test` — by design. A checker built on it reports "already gone" for exactly the rows it
  failed to delete, which is the worst way for a cleanup to fail.
- **It reuses the stored session** (`tests/e2e/.auth/admin.json`) when it is fresh, and only
  logs in otherwise. Password login is throttled 10/hour per email, and a cleanup run must
  not spend the budget the next test run needs.

It matches an `^e2e-` slug prefix, anchored: a real event merely containing "e2e" is never
touched, because this deletes hard and does not ask.

### Spec index

Generated from `tests/e2e/*.spec.ts`. Section headings below are prose titles, so this table is
the way to get from a spec number to what it does. The Status table at the end of the file carries
the pass/fail record.

<div style="overflow-x:auto">

| #    | Spec                     | Opt-in flag                                                                                                                                                                                                              |
| ---- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `01` | participants import      | `E2E_PARTICIPANTS_CSV`                                                                                                                                                                                                   |
| `02` | create tournament        | — always runs                                                                                                                                                                                                            |
| `03` | create event             | — always runs                                                                                                                                                                                                            |
| `04` | schedule                 | — always runs                                                                                                                                                                                                            |
| `05` | referee board            | — always runs                                                                                                                                                                                                            |
| `06` | offline sync             | `E2E_STAFF_URL`                                                                                                                                                                                                          |
| `07` | populate event           | `E2E_LIVE_DURATION_S`, `E2E_LIVE_SIDESWORD`, `E2E_PACE_MS`, `E2E_PARTICIPANTS_CSV`, `E2E_POPULATE`                                                                                                                       |
| `08` | offline custom ruleset   | `E2E_STAFF_URL`                                                                                                                                                                                                          |
| `09` | double elim              | `E2E_DOUBLE_ELIM`                                                                                                                                                                                                        |
| `10` | scoring pad              | `E2E_SCORING_PAD`                                                                                                                                                                                                        |
| `11` | league                   | `E2E_LEAGUE`                                                                                                                                                                                                             |
| `12` | exports                  | `E2E_EXPORTS`                                                                                                                                                                                                            |
| `13` | privacy                  | `E2E_PRIVACY`                                                                                                                                                                                                            |
| `14` | compensation             | `E2E_COMPENSATION`                                                                                                                                                                                                       |
| `15` | public site              | `E2E_PUBLIC_SITE`, `E2E_PUBLIC_URL`, `E2E_SCORING_URL`                                                                                                                                                                   |
| `16` | pad ui                   | `E2E_PAD_UI`, `E2E_STAFF_URL`                                                                                                                                                                                            |
| `17` | archive restore          | `E2E_ARCHIVE`                                                                                                                                                                                                            |
| `18` | staff pad                | `E2E_STAFF`, `E2E_STAFF_URL`                                                                                                                                                                                             |
| `19` | workshops                | `E2E_WORKSHOPS`                                                                                                                                                                                                          |
| `20` | schedule                 | `E2E_SCHEDULE`                                                                                                                                                                                                           |
| `21` | referee assign           | `E2E_SCHEDULE`                                                                                                                                                                                                           |
| `22` | swiss                    | `E2E_SWISS`                                                                                                                                                                                                              |
| `23` | swiss seeding            | `E2E_SWISS`                                                                                                                                                                                                              |
| `24` | swiss public             | `E2E_PUBLIC_URL`, `E2E_SWISS`                                                                                                                                                                                            |
| `25` | swiss data               | `E2E_SWISS`                                                                                                                                                                                                              |
| `26` | print pack               | — always runs                                                                                                                                                                                                            |
| `27` | super admin              | `E2E_PLATFORM_ADMIN_EMAIL`, `E2E_PLATFORM_ADMIN_PASSWORD`, `E2E_PLATFORM_VIEWER_EMAIL`, `E2E_PLATFORM_VIEWER_PASSWORD`, `E2E_SUPER_ADMIN`; the console half also reads `E2E_SUPERADMIN_EMAIL`, `E2E_SUPERADMIN_PASSWORD` |
| `28` | live control room        | `E2E_LIVE_BOARD`                                                                                                                                                                                                         |
| `29` | league multi event       | `E2E_LEAGUE`                                                                                                                                                                                                             |
| `30` | ai settings              | `E2E_AI`, `E2E_SUPERADMIN_EMAIL`, `E2E_SUPERADMIN_PASSWORD`                                                                                                                                                              |
| `31` | ai generation            | `E2E_AI`, `E2E_AI_KEY`, `E2E_AI_PROVIDER`                                                                                                                                                                                |
| `32` | ai organiser tools       | `E2E_AI`, `E2E_AI_KEY`, `E2E_AI_MODEL`, `E2E_AI_PROVIDER`                                                                                                                                                                |
| `33` | staff desk               | `E2E_STAFF`                                                                                                                                                                                                              |
| `34` | seeding drift            | `E2E_DRIFT`                                                                                                                                                                                                              |
| `35` | forfeit cascade          | `E2E_FORFEIT`                                                                                                                                                                                                            |
| `36` | uncomplete cascade       | `E2E_UNCOMPLETE`                                                                                                                                                                                                         |
| `37` | api failure seam (admin) | `E2E_SUPERADMIN_EMAIL` / `E2E_SUPERADMIN_PASSWORD` — every test in it skips without them                                                                                                                                 |
| `38` | api failure seam (org)   | none                                                                                                                                                                                                                     |
| `39` | late presses             | `E2E_SCORING_PAD`                                                                                                                                                                                                        |
| `40` | offline bout             | — always runs                                                                                                                                                                                                            |
| `41` | next bout, no network    | `E2E_STAFF_URL`                                                                                                                                                                                                          |
| `42` | swiss status             | `E2E_SWISS`                                                                                                                                                                                                              |
| `43` | protests                 | `E2E_CLEANUP`, `E2E_PROTESTS`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`                                                                                                                                                         |
| `44` | desk screens             | `E2E_STAFF`, `E2E_STAFF_URL`                                                                                                                                                                                             |
| `45` | forfeit settings         | `E2E_FORFEIT`                                                                                                                                                                                                            |
| `46` | workshop join            | `E2E_CLEANUP`, `E2E_FIGHTER_A_EMAIL`, `E2E_FIGHTER_A_PASSWORD`, `E2E_FIGHTER_B_EMAIL`, `E2E_FIGHTER_B_PASSWORD`, `E2E_PUBLIC_URL`, `E2E_WORKSHOP_JOIN`                                                                   |
| `47` | fightbook                | `E2E_CLEANUP`, `E2E_FIGHTBOOK`, `E2E_FIGHTER_A_EMAIL`, `E2E_FIGHTER_A_PASSWORD`, `E2E_FIGHTER_B_EMAIL`, `E2E_FIGHTER_B_PASSWORD`, `E2E_PUBLIC_URL`                                                                       |
| `48` | mcp connector            | `E2E_API_URL`, `E2E_FIGHTER_A_EMAIL`, `E2E_FIGHTER_A_PASSWORD`, `E2E_PUBLIC_URL`                                                                                                                                         |
| `49` | team tournament          | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                   |
| `50` | team members             | `E2E_CLEANUP`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                     |
| `51` | schedule person clash    | `E2E_CLEANUP`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                     |
| `52` | team lineup              | `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                 |
| `53` | team swap                | `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                   |
| `54` | team survivor            | `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                   |
| `55` | team page                | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `56` | team tv                  | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `57` | team blind lineup        | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `58` | team duels               | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `59` | team rules               | `E2E_CLEANUP`, `E2E_HEMA_SNAPSHOT`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                               |
| `60` | team women               | `E2E_CLEANUP`, `E2E_FIGHTER_A_EMAIL`, `E2E_FIGHTER_A_PASSWORD`, `E2E_FIGHTER_B_EMAIL`, `E2E_FIGHTER_B_PASSWORD`, `E2E_PUBLIC_URL`, `E2E_TEAM_TOURNAMENT`                                                                 |
| `61` | team seat weapons        | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `62` | team out                 | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                   |
| `63` | bracket fill and size    | `E2E_BRACKET_FILL`                                                                                                                                                                                                       |
| `64` | pool writers out         | `E2E_CLEANUP`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                     |
| `65` | bracket seating          | `E2E_BRACKET_FILL`, `E2E_CLEANUP`, `E2E_PUBLIC_URL`                                                                                                                                                                      |
| `66` | referee names arrive     | `E2E_CLEANUP`, `E2E_NAME_ARRIVALS`, `E2E_WORKER_CONTAINER`                                                                                                                                                               |
| `67` | pool rounds              | `E2E_CLEANUP`, `E2E_POOL_ROUNDS`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`                                                                                                                                                      |
| `68` | pool levels              | `E2E_CLEANUP`, `E2E_POOL_TIERS`, `E2E_PUBLIC_URL`                                                                                                                                                                        |
| `69` | format cards             | `E2E_CLEANUP`, `E2E_FORMAT_CARDS`                                                                                                                                                                                        |
| `70` | team multi-weapon format | `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                   |
| `71` | team armoury call        | `E2E_CLEANUP`, `E2E_PUBLIC_URL`, `E2E_STAFF_URL`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                  |
| `72` | team draw                | `E2E_CLEANUP`, `E2E_TEAM_TOURNAMENT`                                                                                                                                                                                     |
| `75` | public no network        | `E2E_FIGHTER_A_EMAIL`, `E2E_FIGHTER_A_PASSWORD`, `E2E_PUBLIC_SITE`, `E2E_PUBLIC_URL`                                                                                                                                     |

</div>

Note that **PowerShell does not expand globs and Playwright reads its argument as
a regex**, so `tests/e2e/18-*.spec.ts` silently matches nothing there — pass the
literal path (`pnpm test:e2e:prod tests/e2e/18-staff-pad.spec.ts`).

> Login is rate-limited (10/hour per IP, and 10/hour per email) — the suite logs
> in **once** per run and reuses the session for 45 min. Don't loop runs rapidly
> on the same account.
>
> Data is **kept by default** for inspection; CI sets `E2E_CLEANUP=1`. Each run
> creates a fresh, uniquely-slugged event, so preserved events accumulate until
> you clean up / redeploy.

## Rate limits & pacing

The API throttles **every request** per client IP (120/min), not just writes. IPs
listed in the API's `THROTTLE_IP_WHITELIST` env var skip throttling entirely, so
runs from a whitelisted network are **unpaced** (fast).

**The operator's own workstation is on that allowlist**, so a local
`pnpm test:e2e:prod` is not rate-limited and does not need pacing. Read that as
standing permission on the throttling question specifically: there is no need to
re-raise "will this hit a rate limit / will this get me banned" before every run.
It is **not** a statement about writing to a live event — that judgement is
unchanged, and `global-setup` still creates and deletes its own throwaway event.

The allowlist covers more than the 120/min global limit. `skipIf` is wired at the
module level (`throttler-options.ts`) **and** re-checked inside the per-email
guard, because a per-throttler `skipIf` replaces the module-level one instead of
composing with it (`throttle-by-email.ts`). So from an allowlisted IP all three
ceilings are skipped: the global 120/min, `AUTH_ACTION_THROTTLE` (10/h per IP)
and `AUTH_EMAIL_THROTTLE` (10/h per email). Traefik's `fail2ban` jails carry the
same address via `TRAEFIK_BAN_ALLOWLIST`, derived from the same variable by
`infra/scripts/lib/traefik-env.sh` — one trusted-IP list, not two — so an
allowlisted run is never banned either.

> **The address is not written down anywhere in this repo, on purpose.** It lives
> in `THROTTLE_IP_WHITELIST` in the API's deployed environment and nowhere else.
> `throttle-whitelist.ts` says why in its own docstring: the repo is public, so a
> literal would publish both a personal address and the precise list of IPs that
> bypass login throttling. `infra/docker-compose.prod.yml` defines the fail2ban
> middlewares as Compose labels rather than file-provider config for the same
> reason. To check the current value, read the deployed env — do not copy it back
> into the tree.
>
> If unpaced runs suddenly start returning 429s, that env var is the first thing
> to check: a changed home IP is the usual cause.

From a **non-whitelisted IP** (or CI), set `E2E_PACE_MS=550` to pace writes under
the limit, e.g. `E2E_PACE_MS=550 pnpm test:e2e:prod`. There, login throttling
applies regardless of pacing — pacing spreads requests out, it does not raise a
per-hour ceiling — which is why the suite logs in once per run and reuses the
stored session.

## Participants CSV

The import spec (01) resolves its CSV in this order: `E2E_PARTICIPANTS_CSV` →
`fixtures/participants.local.csv` → `fixtures/participants.sample.csv`. The
populate spec (07) reads `fixtures/participants.local.csv` first, then
`E2E_PARTICIPANTS_CSV`, and falls back to `fixtures/participants.populate.csv`:
70 invented people in five invented Clubs. Spec 07 needs 67 people for its
Pools, referees and instructors (fewer with testers), and it stops with that
number, before any Pool is made, when a roster gives fewer. Drop your **real
roster** at `fixtures/participants.local.csv` — it is git-ignored (contains PII)
and picked up automatically. Only the synthetic `participants.sample.csv` and
the invented `participants.populate.csv` are committed; CI uses the sample.

> To use the real roster, leave `E2E_PARTICIPANTS_CSV` **blank** in `.env.e2e`
> (it auto-resolves to `participants.local.csv`). If it's set to the sample path,
> spec 01 uses the sample instead; spec 07 still takes the local roster first.

## Populate a rich demo event (opt-in)

`E2E_POPULATE=1 pnpm test:e2e:prod` additionally runs `07-populate-event.spec.ts`
(**test 7**; run it alone with `E2E_POPULATE=1 pnpm test:e2e:prod tests/e2e/07-*.spec.ts`),
which builds a fully-featured, **published** tournament + workshop in the test
event: registers a fighter who is also a referee (with skills + pool
assignment), runs the pool matches, creates + populates a bracket, tags an
instructor, and creates + publishes a workshop. Each step logs `✓`/`✗` and the
end prints links to the tournament / schedule / referees / workshops tabs.

It **scores matches**, so the event can no longer be hard-deleted (by the
recorded-results guard) — keep it for inspection or recreate the env.

**The roster it imports cannot reach real people.** Importing sends nothing, but
each row is matched to an existing profile by HEMA Ratings id, name + club, or
email, and a row whose address matches an account is claimed by it at once. A
real roster on prod would then send the demo's duty, bout, Workshop and results
notices to those people, alert their followers, and leave their addresses on rows
a broadcast or the pass mail-out can email. So before uploading, `_roster.ts`
blanks `email`, `hema_ratings_id`, `club`, `club_abv` and `club_city` on every
row **except** the people named in `E2E_POPULATE_LINKED` (`"Given Family"`,
separated by `;`, in `.env.e2e` — never in the repo). Those few agreed to be
linked and to get the demo's notices; each must match exactly one row, or the run
stops before importing. Everyone else becomes a fresh profile with no account
and no address, and no club. The demo's bouts are dated 2027: hide or delete the
demo Event before then, or the bout reminders of the linked people and their
followers fire.

Each workshop also gets a **random set of attendees** enrolled (most seats filled,
some waitlisted), with the cast (below) and every tester guaranteed a seat in a workshop
they don't teach — via the organizer enroll endpoint
`POST /workshop-sessions/:id/enrollments/:personId` (workshop_lead+).

**The cast.** `E2E_POPULATE_CAST` (`"Given Family"`, separated by `;`, in `.env.e2e`
only) names up to three roster people, in order: the lead, who fights Longsword and
referees, then two competitors whose bouts are scripted (out at the quarter-final,
then referees of a semi-final). Blank, the first person of the roster leads and
nobody is scripted. Each name must match exactly one person.

**Testers.** The people named in `E2E_POPULATE_TESTERS` (`"Given Family"`,
separated by `;`, in `.env.e2e` only) fight in **both** tournaments and are seated
first in a workshop they don't teach. Each name must match exactly one roster
person, and the run ends by checking that every tester holds a seat (not a
waiting-list place) in both tournaments and a confirmed workshop seat. Each tester
also becomes an **editor of the organisation**. That needs their email, so name them
in `E2E_POPULATE_LINKED` too, a MyClash account on that email, and an
`E2E_ADMIN_EMAIL` login that owns the organisation. When one is missing, the run prints a
`✗ editor of the organisation` line and goes on.

The Event takes photos (`photoMode: 'live'`). Before publishing, the run repairs
the referee duties its own build order made impossible (hard rule 8): a bracket
crew is assigned before the later rounds have their fighters, and the Workshop
seats come after every crew. It drops each duty the one checker
(`GET tournaments/:id/conflict-check`) calls impossible, refills from the
conflict-aware board, and fails if one is left.

Every completed match is driven through the match clock (`start → adjust → end`),
giving `matches.duration_active_ms` a realistic **random 5–10 min** active time —
the one field every referee time stat reads. Without it, "Average/Total time
refereed" (`/me/profile?tab=referee`) and the admin referee-workload "Avg time"
column render _None/—_. It costs ~2 extra API calls per match and adds no real
wall-clock time.

### Watch the "Live now" section update in real time

`E2E_LIVE_SIDESWORD=1` (with `E2E_POPULATE=1`) leaves the **Sidesword** bracket at
the semi-finals and, as the last step, runs **one semifinal live** — posting a
clean hit every ~6–22s in real wall-clock time and then leaving the match
**running**. With the event published, open the public `/e/<slug>/home` (or
`/e/<slug>/live`) and watch the "Live now" card climb. Longsword still plays
through to a champion (the finished reference). `E2E_LIVE_DURATION_S` (default
`240`) tunes how long it climbs.

```bash
E2E_POPULATE=1 E2E_LIVE_SIDESWORD=1 pnpm test:e2e:prod tests/e2e/07-*.spec.ts
```

## Play a double-elimination bracket for real (opt-in)

`E2E_DOUBLE_ELIM=1 pnpm test:e2e:prod tests/e2e/09-*.spec.ts` runs
`09-double-elim.spec.ts` — the only test in the repo that generates a
`double_elim` phase **against a real database** and plays it to a champion.

It exists because double-elim advancement is **string matching**, not FK
traversal: the generator writes `source_a_ref: 'loser of WBR1P3'` and
`buildSelfRef` stamps the completed slot `WBR1P3`. Disagree by one character and
nothing fills the downstream slot, **nothing throws**, and the tournament stalls
forever (Slice 1 shipped exactly that bug). The in-memory harness
(`apps/api/src/modules/phases/double-elim-simulation.harness.ts`) catches ref
mismatches but re-implements propagation itself, so it never exercises the
persistence and advancement paths this spec does.

Five scenarios, ~78 matches:

| Scenario                              | Field | What only it proves                                                                                                    |
| ------------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------- |
| A. play-in + grand-final reset played | 12    | Round-0 `WBR0P{n}` refs resolve; **the reset match row is created on demand** (it is the one slot with no placeholder) |
| B. reset skipped                      | 8     | `grandFinalEndsBracket` leaves the reset unplayed, and the tournament still ranks (the empty-ranking trap)             |
| C. bronze mode                        | 8     | No grand final at all; truncated ladder ends on a real bronze match                                                    |
| D. repechage cutoff (last 8)          | 16    | Re-indexed losers bracket; winners-round-1 losers are out on a single loss and never enter it                          |
| E. bronze mode, no bronze match       | 8     | Ladder truncated one round further; two survivors take distinct 3rd/4th without ever meeting                           |

Each scenario builds its own tournament in the throwaway event with **no pools** —
`populateBracket` then seeds straight from registration seeds, so the draw is
deterministic (the lower seed always wins, so seed 1 is always champion) and no
pool matches have to be played.

Matches are played the way the **pad** plays them: clean exchanges until one side
reaches the point cap (pinned to 5 per tournament), with the ruleset engine
completing the match and choosing the winner. The spec asserts that every
completed slot has a winner whose score sits exactly on the cap — proof the
engine ended it, not the test.

> This matters more than realism. An earlier version declared winners with
> `PATCH /matches/:id/status`, which **no frontend calls**: web-staff posts
> exchanges and drives the clock. For a while that endpoint and forfeits were the
> only paths wired to `BracketAdvanceService`, so a bracket scored on the pad
> never advanced at all. Testing through the endpoint hid it; scoring for real is
> what covers the path an organizer actually uses.

The driver (`_bracket.ts`) is a **fixed-point loop**, not a round walk: in double
elim a losers slot's readiness depends on a winners round it doesn't follow
numerically, and the reset slot doesn't exist until the grand final is decided.
Its termination condition **is** the stall detector — when a pass plays nothing
and slots remain, it fails with each stalled slot's round/position and the exact
`source_a_ref` / `source_b_ref` that never resolved.

Each scenario finishes on the admin final-ranking page
(`/org/<slug>/events/<id>/finalranking?tournamentId=<id>`), which runs the same
`computeFinalRanking` every product surface uses — that is what proves an
enabled-but-unplayed reset doesn't return an empty ranking for the whole
tournament.

> Like the populator, this spec **completes matches**, so the event can no longer
> be hard-deleted afterwards. Run it on a sandbox org.

## Score a league season for real (opt-in)

`E2E_LEAGUE=1 pnpm test:e2e:prod tests/e2e/11-*.spec.ts` runs `11-league.spec.ts`
— the only test in the repo that drives `TournamentPlacementService` and the
shared `computeFinalRanking` **against a played tournament**. Both are heavily
unit-tested over hand-built slot arrays, but nothing had ever asked them "given
a tournament that was actually played, who finished where" — and league points,
medals, club standings and the season report all hang off that one answer.

What makes the assertions exact: `playDoubleElim` lets the **lower seed win every
match**, and the fighters are named in seed order (`League 01 … League 08`), which
is also how `computeFinalRanking` breaks ties between fighters knocked out in the
same round. So the finishing order of the 8-fighter bronze-mode bracket is known
in advance — seeds 1..8, no ties — and the league table has to reproduce it.

The league is created with its own `customPointsByRank` (100/50/30/20/12/9/6/3)
rather than the FFAMHE table, so a placement read one row off is a visible
100-vs-50 diff and the spec never has to track what the shared registry says
today.

Two tournaments, ~24 matches, ~30 s. The second exists for the freeze contract:

| Stage                  | What only it proves                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------- |
| link, before recompute | An approved-but-uncounted tournament reads as **pending**, not as missing              |
| recompute              | Standings are the bracket's placements, scored through the league's points table       |
| club standings         | Points aggregate by `global_persons.club_id`, with a separate unaffiliated bucket      |
| publish → CSV → draft  | Public standings + `final-report.csv` ride the `status`/`public_visibility` pair       |
| finalize               | Manual recompute 400s, and a **late event ticking over leaves the frozen table alone** |
| clone                  | A new season copies config + groups as new rows, and **no links, results or rankings** |
| reopen                 | Recompute resumes and the second event finally counts — every total exactly doubles    |

Fighters are a dedicated `League NN` roster (not the shared `Seed NN` one) because
club standings needs club affiliations: seeds 1–3 in one club, 4–5 in another,
6–8 unaffiliated. Both clubs are created once by name and reused on every rerun.

> The spec plays in its **own `standard` Event** and publishes it and each
> Tournament once played: a draft Tournament, or any Tournament of a draft Event,
> earns no league points (ruling 178), and the shared throwaway Event must stay a
> draft for the specs after `11`. Publishing announces the Event to the
> organisation's followers once; the E2E organisation has none. Spec `29` does
> the same with its three Events, through the same `publishTournamentAndEvent`
> helper.
>
> A league is not owned by an event, so it survives any Event's teardown. The
> spec returns it to `draft` before finishing and deletes both leagues when
> `E2E_CLEANUP` is set, printing their admin URLs otherwise. Its Event is flipped
> to `test` at the end, which takes it off the public site and makes it
> deletable (`E2E_CLEANUP`, or later `pnpm e2e:cleanup`).

## Generate and parse every export (opt-in)

`E2E_EXPORTS=1 pnpm test:e2e:prod tests/e2e/12-*.spec.ts` runs
`12-exports.spec.ts`. Exports fail **silently**: a CSV with the wrong winner, a
dropped match or the wrong escaper still parses, still opens, still looks right,
and the mistake surfaces months later in someone else's database. A unit test
over hand-built rows cannot catch that, because the rows it checks are the rows
it wrote.

So every assertion reconciles the export against something the spec knows
independently — the bracket the API returned, the exchanges the pad posted, and
arithmetic that has to balance:

| Export                          | What it is reconciled against                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| `exports/matches.csv`           | Every winner must equal the **bracket's** `winnerRegistrationId`; every score is 5–3       |
| `exports/exchanges.csv`         | The exported hits must **add up to** the exported scores, match by match                   |
| `exports/rankings.csv`          | One win per match; points scored == points conceded, in total                              |
| `hema-ratings/preview` + `.zip` | The pre-flight's file list must equal the zip's entries — it is a promise about a download |

The **two escapers** are the sharpest edge, and one fighter is named
`=Export 08` for that reason alone:

- `escapeCsvCell` (RFC 4180 **+ formula neutralisation**) for files a person
  opens in a spreadsheet — `rankings.csv` must carry `"'=Export 08"`;
- `escapeCsvField` (RFC 4180 only) for the HEMA Ratings bundle, which no person
  reads — `fighters.csv` must carry `=Export 08` **raw**, because an injected
  apostrophe would corrupt the name their importer stores.

One roster, one run, both proved. The bundle is also checked against HEMA
Ratings' own contract: **no header row** (their reference exporter, HEMA
Scorecard, drops straight into the row loop), fighter names byte-identical
between `fighters.csv` and the tournament file, club names likewise between
`clubs.csv` and the fighters' club column, round labels in their vocabulary
(`Final`, `Bronze Final`, `Winners Semi Final`, …), and the tournament name
preserved verbatim in the filename — spaces, case and all — because that is
where they read it from.

Finally it flips the event to `event_kind: 'test'` and asserts both HEMA
endpoints 400, then restores it in a `finally`: only standard events may reach a
global rating pool.

## Subject export + deletion requests (opt-in)

`E2E_PRIVACY=1 pnpm test:e2e:prod tests/e2e/13-*.spec.ts` runs
`13-privacy.spec.ts`. It holds the GDPR subject bundle
(`GET /me/data-export.zip`) to its **own** promises — every file the manifest
names exists, carries the row count it claims, and stamps each row with the
`_table` its README advertises — and drives the deletion-request lifecycle that
is the one thing allowed through the archived-event read-only guard.

> **It found three production bugs on its first run**, all fixed and awaiting a
> redeploy: the subject export 500d for every user (a column dropped by
> migration 0063 was still declared), archived events were never actually
> read-only (the guard never read the `:id` param its own routes bind), and the
> deletion-request "has scored matches" fallback queried a column that does not
> exist. Until the API is redeployed those three assertions are red — check
> `/api/v1/version` against `main` before blaming the spec.

The event-target lifecycle creates its **own** `event_kind: 'test'` event rather
than using the shared one: archiving is one-way, and only that kind stays
hard-deletable while archived, so the spec can clean up after itself.

Deliberately out of scope: retention runs and person anonymisation. Both are
destructive well beyond a throwaway event and both sit behind `SuperAdminGuard`,
which the E2E account (an org owner) cannot pass — so the spec pins the
**boundary** instead, asserting all three admin privacy routes refuse it, and
skips itself if the credentials ever gain platform rights.

## Referee compensation (opt-in)

`E2E_COMPENSATION=1 pnpm test:e2e:prod tests/e2e/14-*.spec.ts` runs
`14-compensation.spec.ts` — the only surface in MyClash that produces a number
somebody is **paid**, derived through four hops no test had ever run together:
assignment → completed matches in that scope → tokens at the plan's rate → a
tier band → clamped to the event's floor and cap.

The payout is knowable in advance rather than read back: a 4-fighter round robin
is exactly **six** matches, the spec plays exactly **four**, and one referee is
assigned to that pool at three tokens a match. Twelve tokens lands in a band
worth 40. The two unplayed matches are the control — a report that counted
scheduled matches would read eighteen tokens and land in a different band. The
plan also carries extravagant bracket and finals rates that must never appear,
since this referee only worked a pool.

Then the clamps, including the case an organiser reaches by mistake: a floor
**above** the cap, where the floor wins (`clampCompensationAmount` applies it
last).

> **It found the fourth production bug of this spec family.** The report emitted
> `userId: claimed_by_user_id ?? person_id` while payments keyed on the auth uid
> only, so marking an **unclaimed** referee paid — nearly every referee at a real
> event — wrote a row nothing could read back, and the UI's optimistic checkbox
> hid it until the next reload. Fixed by migration 0163 (payments now key on
> `person_id`). Shipped in 0163 (commit 64330c4f) and long since redeployed — the assertion is
> green; this note is kept for the bug's provenance, not as a standing excuse.

## The public site, showing real data (opt-in)

`E2E_PUBLIC_SITE=1 pnpm test:e2e:prod tests/e2e/15-*.spec.ts` runs
`15-public-site.spec.ts`. `tests/a11y` already opens these pages, but it stubs
`**/api/**` — it proves the markup is reachable and says nothing about whether
the site can show a real tournament. This is the other half.

Every assertion is on a string that did not exist before the run started, so no
fixture, cache or stub can satisfy it. The sharpest is the **champion's name in
the gold-medal row** of the final-ranking tab: that ranking is computed in the
BROWSER by `computeFinalRanking` from bracket rows the API served, so seeing it
proves the whole chain from scored exchanges to rendered podium.

Two things this spec had to learn the hard way, both worth knowing before
touching it:

- **A draft tournament hides the bracket and final-ranking tabs** (`!isDraft`),
  and the ranking content gates a second time on `status === 'completed'`. An
  unpublished tournament falls back to the participants tab — where every
  fighter's name is listed, so a bare "is the champion's name on the page" check
  passes while proving nothing. The spec drives the real flow instead: publish
  the event, publish the tournament, mark it completed.
- **Every tab panel stays in the DOM**, inactive ones marked `hidden`. A
  page-wide text lookup matches a name on a tab nobody is looking at, and
  `.first()` returns that hidden copy. Assertions are scoped to `#panel-<key>`.

It builds its **own** `event_kind: 'club'` event. The shared throwaway event is
`standard`, and publishing a standard event ANNOUNCES it to the organisation's
followers — a test run must never do that to real people. Club is the one kind
that is fully public, silent on publish, and hard-deletable with results
recorded. Teardown deletes it under `E2E_CLEANUP`, and otherwise flips it to
`event_kind: 'test'` — the public resolver gates on KIND, not status, so merely
unpublishing would leave it reachable by slug.

Set `E2E_PUBLIC_URL` if web-public is not at `https://app.myclash.fr`.

## The pad's other buttons (opt-in)

`E2E_PAD_UI=1 pnpm test:e2e:prod tests/e2e/16-*.spec.ts` runs
`16-pad-ui.spec.ts`. It exists because of `4075243e`: the pad could not record a
single exchange, and the fault broke **all four** exchange types — the pad fills
the fields a type does not use with `?? null`, Zod's `.optional()` accepts
undefined only, so every POST 400d and `SyncEngine` DROPPED the entry with a
console warning. It survived to production because the only exchange any browser
test ever clicked was `clean-hit-button` (`06`/`08`).

`10-scoring-pad.spec.ts` covers the same endpoints and cannot close that gap: it
composes its own request bodies. What was missing is proof the **pad** composes
them correctly. So this spec clicks — double, no exchange, afterblow, a penalty
card, and the clock through `start → halt → resume → end` — and asserts what the
server ended up holding after each one.

Since the clock runs on the tablet, that last part needs care. A Start, a Pause, a
Resume and an End act on the screen at the tap and are sent behind, through the
tablet's queue, each with an id. So `clock-status` on screen is the TABLET's clock:
it turns to `running` before any request leaves. The spec asks the server's own
clock (`GET matches/:id/clock`) after each press. The bodies with no id that `10`
sends are no longer the pad's for those doors; the pad's bodies, and a press sent
twice with one id, are `39-late-presses.spec.ts` (same flag as `10`). A whole bout
with no network, a reload on the tablet's copy included, is `40-offline-bout.spec.ts`.
`39` and `40` were written by reading the code on 2026-10-12, when the deployed build
was older than these doors: read their first run as a first run.
`41-next-bout-no-network.spec.ts` is "Next match" with no network for a bout the tablet
never opened: a PIN session on a piste of three bouts, on the STAFF address
(`E2E_STAFF_URL`; a PIN session's piste pages leave the admin mount, and the spec skips
without it). Written by reading the code on 2026-10-13, as `39` and `40` were.

Things worth knowing before touching it:

- **The clock goes last.** Ending it completes the match and raises the result
  overlay, which is `fixed inset-0 z-overlay` and intercepts every later click.
- **A running clock LOCKS scoring** (`canScore = scoringEnabled &&
!clockRunning`) — a real product rule that had no coverage. Steps 6–7 assert
  the buttons go disabled and come back.
- **Every control exists twice**, once per side. Assertions go through
  `[data-testid="scoring-column"][data-side="…"]`, never a bare `.first()` —
  clicking blue's penalty picker must card BLUE, and that is only provable if the
  locator is side-scoped.
- **The score expectation is derived, not restated**: the persisted
  `red_score`/`blue_score` is compared against the sum of the engine's own
  per-row deltas plus each penalty's `score_delta`. A click that lands the wrong
  type, side or value fails there rather than quietly matching a literal.
- **The penalty entry is read from the deployed ruleset**
  (`GET matches/:id/penalty-ruleset`, which falls back to the built-in FFAMHE
  set) and the first entry that actually issues a card is used. Naming one by ref
  number would break the day the rulebook is revised.

It needs the `data-testid`s in `apps/web-staff` — added with it — so a
**web-staff redeploy** is a precondition for it going green.

## Archive export → restore round-trip (opt-in)

`E2E_ARCHIVE=1 pnpm test:e2e:prod tests/e2e/17-*.spec.ts` runs
`17-archive-restore.spec.ts`. `archive.service.ts` is ~1300 lines and had no
end-to-end coverage: `archive.migration-coverage.test.ts` proves tables are
**listed**, never that a restore reproduces anything, and `archive.service.test.ts`
mocks Supabase — a mock inserts any column without caring what it references,
which is exactly how `matches.referee_id` stayed unmapped.

It plays a tournament to a champion, exports the archive, restores it, and holds
the copy to the original: persons **copied under new ids** (and reset to
`unclaimed`), the registrations, the bracket slot by slot with its scores, the
champion **by name** — every id was regenerated, so a name is the only comparable
identity — and every match result plus every exchange, compared through the
archive's own `resultsCsv`/`exchangesCsv` reports. Then it checks the **source is
untouched**.

Both restore paths, because they are different code with different rules:

| path                                 | what only it does                                            |
| ------------------------------------ | ------------------------------------------------------------ |
| event scope                          | forces the copy to `draft`, **copies** the person rows       |
| tournament scope, into its own event | forces the tournament to `draft`, **shares** the person rows |
| tournament scope, into another event | copies the persons instead (the clone-last-year flow)        |

Two things it checks that no unit test can:

- **Nothing in the copy still names the source.** After each restore it
  deep-walks every archived row and refuses any string equal to a SOURCE row id.
  `mapFk` returns early on anything that is not a top-level string, so every id
  nested in an array or an object used to survive verbatim — with the FK
  satisfied, because the source rows still exist, so nothing ever complained.
  There is a unit-level version of this sweep, but it runs against the mocked
  Supabase described above; this one walks rows a real restore really wrote.
  Source ids are collected as the `id` column of archived rows and nothing else,
  which keeps the legitimate pass-throughs (a global person, an org-level venue
  or plan, an auth user) out of the set by construction.
- **A second-black-card review names the COPY's penalties.**
  `tournament_penalty_reviews.payload_json` holds `{ penaltyIds: [...] }` —
  `match_penalties.id`s, inside a JSON column. There is no FK on a JSON key, so
  a copy that kept the source's ids satisfied every constraint and looked fine,
  while confirming or dismissing the copy's review reasoned about another
  event's black cards. Found by the schema-scan gate rather than by review, and
  this is where it is exercised end to end — on its own disposable event, so it
  perturbs none of the exact counts the main test asserts. The built-in card
  rules disqualify on a 2nd black card, which opens no review, so the test
  makes its own club card rules ("E2E TEST (auto) cards — …", private, whose
  2nd card ends the bout only) and pins them to its Tournament. Under
  `E2E_CLEANUP` they are deleted after the events.

Notes worth having before touching it:

- **`GET events/:slug` resolves by SLUG and is public** — the wrong door for an
  id-addressed draft. The restored event row is read from the copy's own archive
  export, which is the org-admin route and returns the raw row.
- **Row order is not part of the contract.** `listRowsByIds` has no `ORDER BY`,
  so the CSV comparisons are multisets of sorted rows, and `exchangesCsv` has its
  two id columns dropped first.
- It builds its **own `event_kind: 'test'` event**: an event-scope archive of the
  shared throwaway event would drag in every other spec's tournaments and vary
  run to run, and `test` is the one kind that stays hard-deletable with results
  recorded — which the copy inherits, since `restoreEventCopy` spreads the source
  row. `E2E_CLEANUP` deletes both; otherwise both URLs are printed.

## The referee's real login (opt-in)

`E2E_STAFF=1 pnpm test:e2e:prod tests/e2e/18-staff-pad.spec.ts` runs
`18-staff-pad.spec.ts`. Every other scoring spec (`06`, `08`, `10`, `16`)
authenticates with the **organizer's** cookie from `global-setup`, which takes
the first branch of `authorizeMatchScoring`. A referee at an event does not have
that cookie — they sign in on a shared tablet with a PIN
(`POST /api/v1/staff-auth/login`), landing in the second branch, whose **five**
rules nothing had ever driven:

| rule                                          | the failure it describes                                |
| --------------------------------------------- | ------------------------------------------------------- |
| `requireStaffFromRequest(req, SCORING_ROLES)` | a check-in or gear volunteer on a scoring surface       |
| `match.eventId !== staff.event_id`            | a tablet signed into yesterday's event                  |
| `!match.liceId`                               | **the organizer never assigned the piste** — a live 403 |
| `!isLiceAssigned(...)`                        | the referee reaching for someone else's piste           |
| `canOverrideLocked: false`                    | staff may never reopen a locked match                   |

The role gate arrived with the staff roles in `fa15528f` and fires **first** — a
desk account is refused before the piste checks it could never pass anyway.

Things worth knowing before touching it:

- **The storage state is the whole trick.** `playwright.e2e.config.ts` applies
  the organizer's `storageState` to every context, and the organizer branch wins
  whenever `sb-access-token` resolves — so calling the staff login from the
  shared fixtures would re-prove the branch already covered four times. The
  staff half runs in `browser.newContext({ storageState: undefined })`, and
  `context.request` shares that context's cookie jar, so the **browser's** PIN
  login is what authenticates the API assertions too.
- **The refusals are asserted by their REASON, not their status.** All three
  lice/event rules return 403; matching only the status would let any of them
  stand in for any other. A 4xx carries its real message in `detail`/`message` —
  only a 5xx hides it.
- **There is no `POST /matches/:id/lock`.** Locking is `MatchAutoLockService`, a
  60 s interval that locks a completed group once `autoLockDelayMinutes` has
  elapsed. The spec builds a one-match pool with the delay at 0 and polls, which
  makes it the only test that proves that scan runs in production at all. **The
  scan runs only in the worker** since 2026-11-15 (`--worker`, `7a55fa293`); the
  api process runs no job. So if that poll times out, first check the worker is
  deployed and healthy (the super-admin health card names who works each queue).
  Then: it skips a group whose latest `ended_at` is null, so suspect completion
  not stamping `ended_at` before suspecting the spec.
- **Both login legs carry `?event=`, and that is load-bearing.**
  `StaffPinForm` renders the `#eventSlugOrCode` input only on the deep-link
  branch, or when the event picker came back empty. The spec creates an active
  staff account before it navigates, which is exactly what puts the event in the
  picker — so a bare `/login` shows the picker and that input never mounts. The
  wrong-PIN leg used to navigate bare, and had been failing since the picker
  shipped in `e3464cd1`. Worse, with a picker rendered and nothing tapped the
  form sends nothing and asks for an event (since 2026-10-13; before, it posted
  an empty event slug and got a **400**), in an alert like the one of the
  **401** the leg means to prove — so that assertion would have gone green on
  the wrong failure. The deep link makes 401 the only reachable outcome.
- **The picker is asserted at the API, not in the UI.** `GET staff-auth/events`
  is `@Public()`, and the spec pins its six-field projection because that
  projection is the security boundary. Membership is deliberately not asserted:
  the list is capped at 50 ordered by `start_date`, and the run event's `2099`
  date sorts last behind every sibling a failed teardown left behind.
- It creates its own `event_kind: 'test'` event for the wrong-event case, and
  disables the staff account as its **last** act — nothing after that can log in.
  That event is deleted by the spec's **own** `afterAll`: `global-teardown` only
  ever removes the run's shared event, so this spec leaked one event per nightly
  until the hook existed.

## The desk, the gear table and the pass (opt-in)

`E2E_STAFF=1 pnpm test:e2e:prod tests/e2e/33-staff-desk.spec.ts` runs
`33-staff-desk.spec.ts` — the staff surfaces that are not the scoring pad. The
check-in desk, per-weapon gear checks and personal event passes all shipped on
2026-08-08 with no E2E coverage at all.

**Its value is wiring, and the header says so.** The services underneath are
thoroughly unit-tested and this spec does not re-litigate them. What a mock can
never tell you is that the module is mounted at the real paths, that a real
`mc_staff` cookie round-trips Fastify and the real JWT, that migrations
0174–0176 are actually deployed (the UNIQUE index behind an idempotent
double-arrive, the CHECK behind a reason-less conditional), that a base64url
pass token survives a real path parameter, and that the weapon chain resolves
against the real `weapon_catalog`.

Things worth knowing before touching it:

- **It builds its own event, and that is not fastidiousness.**
  `GET staff/checkin/missing` assembles a PostgREST `.or()` filter from every
  registration id in the event; on the shared event, which ends a full run at
  ~200 people, that is a ~22 KB query string a proxy rejects before PostgREST
  sees it. `summary` also counts every person in the event, so shared-event
  numbers are meaningless, and the roster is capped at 40 rows by family name,
  which hides a fixture outright. Its own event makes `total` an exact number.
- **The weapon name is load-bearing.** Gear resolves
  `registrations → tournaments.weapon → slugify → weapon_catalog.slug`, and the
  catalog seeds exactly ten slugs. An invented weapon fails **silently** — the
  fighter still appears, with `weapons: []`, and there is no id to check
  against. The spec uses capitalised `Longsword` so the slugify hop does real
  work, and names the catalog in the failure message.
- **Four cookie jars, none of them the `request` fixture by accident.** The
  organizer jar is `request`; the desk, gear and participant jars are
  `playwright.request.newContext(...)`, which inherits **neither** `baseURL` nor
  `ignoreHTTPSErrors` from the config — both must be passed or every call dies
  at the TLS handshake against prod's dev cert.
- **The participant jar must carry no organizer cookie.** `resolvePersonId`
  tries the claimed user first, and the login auto-link can attach the E2E admin
  to a person row — so a stray organizer cookie could issue somebody else's
  pass.
- It never touches `POST events/:id/passes/mail`: that emails real people.

### The desk and gear screens, tapped (`44`)

`E2E_STAFF=1 pnpm test:e2e:prod tests/e2e/44-desk-screens.spec.ts` drives the
two pages `33` never opens, signed in with a real PIN on the same kind of Event
(both build it through `_desk.ts`):

| leg   | what it proves                                                                                                                                            |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| desk  | the tabs count the roster; Not arrived names the next bout; a tap is an arrival `via: 'search'` on the server; a reload keeps it; Undo reaches the server |
| scan  | the QR lane opens and its "Desk" button comes back (no camera is driven; `33` proves a scanned token)                                                     |
| gear  | Pass records at once; Conditional cannot be saved without a reason, and the reason reaches the server; a fighter with no weapon says so                   |
| roles | a scoring account on `/desk` gets "Wrong account for this screen"                                                                                         |

- **The login lands outside the mount.** After a PIN login the page goes to the
  role's root-absolute path; under the admin host's `/staff` mount that is the
  admin app's `/desk`, which does not exist. The spec asserts the session, then
  opens `${staffBase}/desk` itself, as `18` does.
- **No row has a role or a test id.** The spec types a unique family name into
  the search so one row is left, then asks for page-level buttons. Every tap is
  a POST followed by a full roster GET, so the tab counts are the settle signal.
- Written from the code, not yet seen passing: read its first run as a first run.

## Workshops: who actually got the seat (opt-in)

`E2E_WORKSHOPS=1 pnpm test:e2e:prod tests/e2e/19-workshops.spec.ts` runs
`19-workshops.spec.ts`. Workshops are **31 endpoints that had zero assertions**:
`07` touches them, but its `step()` helper catches every error and carries on
(1714 lines, 10 `expect`s, excluded from the prod workflow).

That gap matters more here than almost anywhere else, because **the failure mode
is silent mis-allocation, not a throw**. A seat given to the wrong person reads
exactly like a seat given to the right one, and a waitlist promoted out of order
looks identical to one promoted in order. So every assertion is about **which
person ended up in which slot** — the whole roster compared as one object, keyed
by name — never about counts.

A 2-seat workshop and five people, enrolled one at a time (position is derived
from how many are already waiting, so a batch would prove nothing about order):

| step                    | what only it proves                                                                                                                      |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| enrol 5                 | the first two sit; the rest queue 1, 2, 3 in arrival order                                                                               |
| refuse a seated one     | the freed seat goes to the **top** of the queue, and `recompactWaitlist` closes the gap behind them rather than leaving a hole           |
| re-enrol the refused    | 403, and the row is **not** resurrected                                                                                                  |
| promote a seated person | 400 — promote only applies to someone waiting                                                                                            |
| accept the last waiter  | a deliberate override: seats **past capacity**                                                                                           |
| instructors             | `workshops.instructors` keys on `global_persons.id` while enrolment keys on the event-scoped `persons.id` — two identities for one human |
| breaks, public list     | the public read is status-gated; a **draft** workshop must not leak                                                                      |

> **`POST workshops/:id/notify` is deliberately out of scope** — it messages real
> people, the same rule that keeps `15` on a club-kind event.
>
> Promotion _does_ notify, but safely: `waitlistPromoted` returns early unless
> the person has a `claimed_by_user_id`, and every attendee here comes from
> `ensureRoster` unclaimed. That is a precondition, not a coincidence — **never
> enrol a claimed person in this spec.**

## The schedule and the referee board, held to their own rules (opt-in)

`E2E_SCHEDULE=1` runs **`20-schedule.spec.ts`** and **`21-referee-assign.spec.ts`**.
`04` asserts `matchesScheduled > 0` and nothing else — which a generator that
dumped every match onto one piste at the same instant would satisfy — and `05`
has six assertions for 33 referee endpoints.

**`20`** holds the generator to the contract written in
`match-scheduler.ts`'s own header, as four independent invariants over real
generated rows:

| invariant                                                         | the day it saves                                          |
| ----------------------------------------------------------------- | --------------------------------------------------------- |
| one piste runs one match at a time                                | two bouts called to the same strip                        |
| no fighter is in two matches at once                              | a fighter called to two pistes and able to answer neither |
| each Pool breaks once, for `minRestMinutes`, after half its bouts | the crew's pause the planner sheet promises (ADR-018)     |
| a pool stays on one piste (and the two pools do not share one)    | "pool 2 is over there" stops being true                   |

It also pins the one validation `resize` actually performs (end after start) and
does **not** pretend overlap is validated, because it isn't.

**`21`** covers what `05` never asks: whether the board respects the two facts an
organiser curates. A referee cast of three qualified, one qualified-but-marked-
unavailable, and one with no qualification at all — then manual assign refuses
the unqualified one **by message**, auto-assign's applied board contains neither
the unqualified nor the unavailable referee, and everyone it _did_ place is from
the eligible set (so the two exclusions cannot pass by assigning nobody).
Finally the lock: `DELETE` 409s while confirmed, and succeeds after unlock —
which is what proves the 409 came from the lock and not from the row.

> **Both build their own `event_kind: 'test'` event.** `programme/generate` and
> referee auto-assign are **event-wide**, so run inside the shared throwaway
> event they would be grading whatever `04`, `05` and `18` happened to leave
> behind rather than what the spec set up.
>
> `lock-referee-assignments` fires three notification paths. All three return
> early without a `claimed_by_user_id` (and the follow path needs a follower),
> and every referee here is a fresh unclaimed `ensureRoster` person — so nothing
> is sent. **Never put a claimed person on this board.**
>
> `20` found a production bug on its first run: **moving a programme block never
> moved its matches** on any non-UTC container. The scheduler writes
> `scheduled_at` with `setHours` (container-local `TZ`) and `moveBlock` read it
> back with `getUTCHours()`, so a 09:00 block stored as 08:00Z failed the
> "at or after the block start" filter and every match was skipped — silently.
> Fixed in `ef5b4e74`; `deleteBlock`'s comment had predicted it.

## Swiss rounds pair themselves (opt-in)

`E2E_SWISS=1 pnpm test:e2e:prod tests/e2e/22-swiss.spec.ts` runs
**`22-swiss.spec.ts`**, the only test that plays a Swiss phase against a real
database.

Swiss earns this more than any other format, because **round N+1 does not exist
until round N is scored**. `SwissAdvanceService.onMatchCompleted` pairs it, from
inside `MatchCompletionService`, wrapped in a catch that swallows — a completion
side effect must never fail the exchange that triggered it. So a broken advance
edge throws nothing, logs a warning nobody is watching, and the tournament
simply stops after round 1. That is the double-elim `source_a_ref` failure mode
again: silent, permanent, and invisible to every unit test, because the unit
tests mock Supabase and never let the edge run.

Two more things only real rows reach:

- **the DI graph.** `SwissCoreModule` is a leaf precisely so `PhasesModule` can
  import it for auto-advance without closing a cycle. A NestJS module cycle is
  invisible to `tsc` **and** to vitest (esbuild emits no decorator metadata) —
  it surfaces only when the API boots. Calling these endpoints against a
  deployed API is the check.
- **`swiss_rounds UNIQUE (phase_id, round_number)`**, the backstop for two
  near-simultaneous completions both seeing "round complete".

Five scenarios over a 13-fighter, 4-round phase (~24 bouts each):

| Scenario                | What only it proves                                                                                                              |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| A. plays itself through | The next round pairs itself **off the pad**, four times running; one bye per round, nobody twice, no unflagged rematch           |
| B. standings            | Points and **Buchholz recomputed independently** agree — the one column that cannot be right by accident                         |
| C. override             | A swap preserves the round; a rematch-creating swap **409s with `creates-rematch`** and proceeds on confirm                      |
| D. withdrawal           | Played results stand: the opponent keeps the win **and** the Buchholz contribution, and the already-drawn round keeps the leaver |
| E. cut                  | `finalise` freezes the standings, and `by-swiss-rank` maps rank K onto **seed K** for the whole cut                              |

The round-1 draw is random (the default), so who plays whom differs per run.
Determinism comes from the winner **rule** instead — the lower seed always wins —
which makes `Seed 01` unbeaten in every run whoever they were drawn against, and
makes every assertion an invariant rather than a hardcoded table. Where a random
draw can legitimately produce two unbeaten fighters, the spec asserts "holds the
maximum score" rather than "is rank 1", so a correct outcome can never fail it.

Bouts are played the way the **pad** plays them — clean exchanges until the
ruleset engine trips `first_to_points` — reusing `scoreMatch` from `_bracket.ts`.
`expectEngineDecided` then asserts every winner sits exactly on the cap, which is
what separates "the test decided" from "the engine decided". A bout completed
with a **null** winner (both sides at the cap) can never close its round, so the
phase would stall; catching it at the bout beats a missing-round timeout four
rounds later.

> The driver (`_swiss.ts`) is **resumable**: it sequences on the latest round
> number and skips finished bouts, rather than counting from 1. Scenarios C and D
> score round 1 by hand — to set up a rematch swap, and to withdraw someone who
> fought — then hand over mid-phase.
>
> Like the other playthrough specs it **completes matches**, so the event can no
> longer be hard-deleted afterwards. Run it on a sandbox org.

## Swiss: seeding refusals, a broken round, and the data that escapes (opt-in)

`E2E_SWISS=1` also runs **`23-swiss-seeding.spec.ts`**, **`24-swiss-public.spec.ts`**
and **`25-swiss-data.spec.ts`** alongside `22`.

**`23`** covers the two edges around the playthrough. Every seeding strategy
shares one rule, written into `swiss-seeding.service.ts`'s own header: REFUSE
rather than degrade, because a draw that quietly falls back to registration order
looks seeded, gets defended as one, and nobody finds out until somebody checks.
Two refusals implement it (`by-pool-rank` without a finished pool phase,
`by-rating` under the coverage threshold) and neither had ever run. It also
breaks a round on purpose with `setMatchSides` — the one override that can leave
a fighter in two bouts — and proves the next round will not pair on top of it.

**`24`** RENDERS the admin route and the public tab. `22` never opens a page, so
between them `next build` proved the components compile and `t-key-references`
proved every static key resolves, but nothing proved they render. It builds its
own `event_kind: 'club'` event (publishing a `standard` event announces it to the
organisation's real followers) and **plays before it publishes**, because
`swiss_round_published` fires per round once the tournament and its event are public. Its
`expectNoRawKeys` is the only check that catches a dynamically-composed `t()` key
the i18n sweep is blind to.

**`25`** follows Swiss data OUT of the app — the archive round-trip and the HEMA
Ratings bundle. Both had zero Swiss coverage despite slices 1/7/8 changing them.

Between them these found four real bugs on their first runs:

| bug                                                                                                  | why nothing caught it                                                                                                                                                                                                                          |
| ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An invalid round paired the next one anyway                                                          | `swiss.dto.ts` DOCUMENTED the guard ("an invalid round blocks the next one from being committed"); nothing implemented it. `validateSwissRound` had only ever been called for reporting                                                        |
| `by-pool-rank` with no explicit `sourcePhaseId` persisted a phase whose config failed its own schema | The seeder resolves the pool phase itself, but the config recorded the request's `null`. The phase row and its entrants were written, THEN every read of it 400'd                                                                              |
| `swiss_rounds.bye_registration_id` was never remapped on restore                                     | Every other registration FK is in the list. The constraint is satisfied — the SOURCE row still exists — so a restored phase's byes silently point into another event, the holder renders blank, and their bye points vanish from the standings |
| The swap-confirm dialog could not name the warning                                                   | Found earlier by `22`; the RFC 9457 envelope moves `warnings` under `details` and `swissMutate` never read them                                                                                                                                |

> Like the other playthrough specs these **complete matches**, so their events
> cannot be hard-deleted afterwards. `24` and `25` build and tear down their own;
> `23` writes into the shared throwaway event.

## A league across several events (opt-in)

`E2E_LEAGUE=1` also runs **`29-league-multi-event.spec.ts`** alongside `11`.

`11` links two tournaments to a league, but both sit in the **same event**, with
the **same roster** finishing in the **same order** — so every total doubles and
no two fighters are ever tied. It proves placement → points. It cannot prove
aggregation, because there is nothing to aggregate that is not a duplicate.

Three events, eight fighters seeded differently in each, and the expected table
is knowable in advance because the lower seed wins every match:

| rung asserted         | how the pair is built                                                    |
| --------------------- | ------------------------------------------------------------------------ |
| `total_points`        | ordinary different sums                                                  |
| `participation_count` | 100 from one event against 50 + 50 from two                              |
| `medal_count`         | 3rd + 5th (30 + 20) against 4th + 4th (25 + 25) — one medal against none |
| `double_hit_average`  | level on all of the above, separated by one deliberate double            |

Three things worth knowing before touching it:

- **Identity is name + club.** A contribution's `fighterId` is
  `persons.global_person_id`, resolved by HEMA Ratings id, then name + club +
  DOB. A club-less fighter mints a FRESH identity in every event, so a season
  would silently split into one single-event row per person. Every fighter here
  has a club, and the spec asserts the global ids really did match before it
  asserts anything about points.
- **The two recomputes are not interchangeable.** `admin/leagues/:id/recompute`
  re-ranks from rows already in `league_tournament_results`; only the per-event
  one reads tournaments and writes those rows. A spec calling just the first
  watches an empty season forever.
- **The table is asserted in TIERS, not one flat order.** `compareRankings` ends
  in `fighterName.localeCompare`, but the path that builds standings sets
  `fighterName: ''` on every contribution — so names are all equal and fully-tied
  fighters are ordered by their global person **UUID**. Arbitrary, but stable;
  the spec pins the tier boundaries and then that the order does not reshuffle
  on a second recompute.
- **A tier shares one place.** Fighters level on every configured rung get the
  same rank, and the next tier skips the places they took (1, 2, 2, 2, 5 —
  `tiedOnChain` in `league-scoring.ts`). The spec builds the expected ranks from
  the tiers.

> **It found a real defect on its first run.** `removeEventTournamentLinks`
> marked links `removed` and nothing more — it never dropped that tournament's
> `league_tournament_results`, and `recomputeForEvent` only walks `approved`
> links, so the unlinked event could never clean up its own rows. Removing an
> event from a season left every total still carrying its points, silently.
> Fixed in `leagues.service.ts`; **that assertion is red until the API carrying
> the fix is deployed.**

## The platform console, and who is refused (opt-in)

`E2E_SUPER_ADMIN=1 pnpm test:e2e:prod tests/e2e/27-super-admin.spec.ts` runs
`27-super-admin.spec.ts`. 42 pages under `apps/web-admin/app/admin` and ~30
`PlatformRoleGuard` controllers had **no coverage at all** — `13` proves an org
owner is refused on three destructive privacy routes and nothing else.

**Four halves, and each needs its own account.** One per platform tier plus the
ordinary organizer, because a tier system is only proven by accounts that
actually hold the tiers:

**Half A** sweeps every guarded controller as the ordinary organizer — an
account with **no platform role at all** — and asserts each refuses with **403
specifically**. Not "some 4xx": a 404 means the route
moved, which is a different bug wearing the same colour, and a sweep that
accepted it would go green the day a controller is renamed. It asserts the
account is _not_ a super admin first, because otherwise the whole half is
vacuous.

> The sweep found on its first run that `admin/league-scoring-systems` guards
> **per method, not per class** — its two GETs are open on purpose so an org
> admin can pick a scoring system when creating a league, while every mutation
> carries the guard. Probing its list would have asserted the opposite of the
> truth, so that controller is probed with a write instead, sent with a
> deliberately invalid body: if the guard ever vanished, validation answers 400,
> the assertion fails loudly, and no row is created.
>
> **Adding an admin controller means adding a row to `GUARDED_ROUTES`.** The
> sweep can only catch what it names.
>
> Note what the list means now the guard has tiers: every row refuses an
> account holding **no** platform role. It says nothing about which tier
> passes — that is Halves C and D, and
> `apps/api/src/modules/admin/guards/platform-role-coverage.test.ts` pins it
> per route offline.

**Half B** drives the console — the reads, one inert write, and the audit row
that write must leave. It needs a **dedicated platform account**
(`E2E_SUPERADMIN_EMAIL` / `E2E_SUPERADMIN_PASSWORD` plus a `platform_roles` row)
and runs in its own browser context, because `playwright.e2e.config.ts` applies
the organizer's `storageState` everywhere. Without those vars it **skips**.

> **Never promote the shared E2E account to super admin to save a login.**
> `13-privacy` refuses to invoke retention/anonymise for real when the caller is
> a super admin — promoting the organizer silently disarms that interlock and
> empties its refusal assertions.

**Half C** is the platform admin
(`E2E_PLATFORM_ADMIN_EMAIL` / `E2E_PLATFORM_ADMIN_PASSWORD`, a `platform_roles`
row with `role='platform_admin'`). It asserts **both** directions: the
super-admin reserve refuses it (AI keys, AI settings, backups, feature flags,
audit-log export, data retention — plus one reserved _write_), and its own
domain admits it (review queue, organisations, rulesets, ratings, weapons,
dashboard, logs, versions, runtime health, AI usage, audit log, users). Asserting
only one direction is how a tier that is secretly a super-admin — or secretly
nothing — still goes green.

> Half C is **reads only**, deliberately. Every write in the admin domain is
> genuinely destructive here (approve a claim, sync ratings, delete a club), and
> Half B's inert write-back target is a feature flag, which is now reserved. A
> probe that has to break something to prove a tier is not worth the tier.

**Half D** is read-only
(`E2E_PLATFORM_VIEWER_EMAIL` / `E2E_PLATFORM_VIEWER_PASSWORD`,
`role='platform_viewer'`). The tier is defined by what it cannot do, so the
write probes are the point: `POST admin/weapons` with an empty body, and a
`PATCH .../disable`. The empty body is chosen for the same reason as Half A's
league-scoring-systems probe — if the guard ever vanished, validation would
answer **400**, the assertion fails loudly, and nothing is created.

Each half **skips** without its own credentials, so running the spec with only
`E2E_SUPERADMIN_*` set still behaves exactly as it did before.

The write is `disable_hema_sync` set to the value it already has, then re-read to
prove it did not move. Every registry flag is behavioural, so the choice is about
blast radius: a misbehaving write path there pauses an external sync, where
`admin_lockdown` or `read_only_mode` would take the platform out from under a
live event. Then the audit-log export must carry a row **attributed to the actor
who made the change** — `audit_log` has one writer and masking happens at write
time, so an action that succeeds and records nothing is invisible to every unit
test.

Out of scope on purpose, the same line `13` draws: retention runs, person
anonymisation, backups, AI keys and budgets, org deletion, HEMA Ratings
submission.

## The live control room, and whether its realtime is alive (opt-in)

`E2E_LIVE_BOARD=1 pnpm test:e2e:prod tests/e2e/28-live-control-room.spec.ts` runs
`28-live-control-room.spec.ts`. `live-board-merge.test.ts` and
`live-board-state.test.ts` cover the merge and health derivation as pure
functions; nothing proved a channel ever **subscribes**.

That gap is dangerous here because the failure is silent by construction.
`useLiveBoard` runs a 7 s structural poll that is the source of truth, and
`LiceRealtime`'s own fallback is deliberately a no-op because of it — so a board
with every socket dead still fills in, still updates, still looks right, roughly
seven seconds late. This project has already shipped that twice: the realtime
tenant taken from the Host's first label, and an unpublished table in a
`postgres_changes` binding.

**So the proof is the channel's console line, not the score.** Asserting the
board eventually shows `2–0` passes identically whether realtime delivered it or
the poll did. `useRealtimeWithFallback` logs `[realtime] connected: <channel>` on
SUBSCRIBED and `[realtime] dropped (<status>): <channel>` otherwise, and those
are the only signals that tell the two apart (web-admin sets no `removeConsole`,
so they survive the production build).

Three assertions over two pistes with one bout each:

| assertion                                 | what only it proves                                                        |
| ----------------------------------------- | -------------------------------------------------------------------------- |
| a `connected` line per lice, no `dropped` | the channel reached SUBSCRIBED — the binding and the publication agree     |
| the scored piste shows the new score      | the realtime patch merges into the row it belongs to                       |
| the untouched piste does not move         | `filter: lice_id=eq.<id>` is per lice; a leaking filter shows up only here |

Two things worth knowing before touching it:

- **The bout is left unfinished on purpose.** The board queries
  `status in (running, paused, scheduled)`, so completing it removes the bout
  from the piste and the row falls back to Idle. It scores two clean hits rather
  than reusing `scoreMatch`, which plays to the cap.
- **Websocket opens are recorded but not asserted** — they exist so a failure can
  name the layer: no socket at all is the transport (cert chain, realtime tenant,
  proxy), while a socket that opened and a channel that never subscribed is the
  binding or the publication.
- It skips itself when `disable_realtime` is on for the environment — that is a
  decision, not a defect, and the spec says so rather than failing.

## The AI stack: configuration for free, generation for money (opt-in)

`E2E_AI=1 pnpm test:e2e:prod tests/e2e/30-ai-settings.spec.ts` runs the whole AI
configuration surface. Adding `E2E_AI_PROVIDER` + `E2E_AI_KEY` also runs
`31-ai-generation.spec.ts`, **one of the two specs in this suite that spend money** — `32-ai-organiser-tools.spec.ts` carries the same `E2E_AI_PROVIDER` + `E2E_AI_KEY` gate and also bills tokens.

Six API modules (`ai-providers`, `ai-usage`, `generated-content`,
`organizer-ai-assistant`, `organizer-chat`, and the platform `admin/ai-*`
controllers) and four admin pages had no E2E coverage at all. The only AI in the
suite was three `admin/ai-*` rows in `27`'s guard sweep — whose header ruled AI
keys and budgets out of scope as "handles real secrets". Right call for a sweep,
wrong as a permanent state: the key store is the one place in this codebase that
encrypts a user secret, and nothing checked that the secret stays in.

**Why the split is by cost and not by feature.** `30` proves everything that can
be proved without a provider, and creating a key is one of those things: `apiKey`
is validated as `z.string().min(10)` and never sent anywhere on create, so the
AES-256-GCM round-trip, the one-active-key invariant, masking, model validation,
the two kill-switches and the no-key refusals all run on a fake string. `31` is
the part that cannot be faked, and it is separated so that enabling AI coverage
is never accidentally a decision to bill tokens.

What `31` asserts, and deliberately does not:

| asserted                                                       | not asserted                                  |
| -------------------------------------------------------------- | --------------------------------------------- |
| a row lands in the usage log — the call is METERED             | the wording, tone or length of the output     |
| the facts pipeline had real data to narrate                    | that the champion's name appears in the prose |
| content is stored as a **draft**                               | that the model chose a good draft             |
| publish/unpublish moves it in and out of the public projection | how the public page renders it                |

Model output is nondeterministic and the cheap models are cheap. An assertion
that fails when a model paraphrases is testing the model, not MyClash.

Three things worth knowing before touching these:

- **Every key install is snapshot → install → run → restore.** Activating a key
  goes through the scope's `set_active_*_ai_key` RPC, which deactivates every
  other key in that scope. A spec that installs its own key and walks away
  leaves the operator's real key switched off, and nothing reports it — the
  settings page just quietly says the wrong thing. `_ai.ts` owns that dance for
  all three scopes (org, fighter, platform); deleting the active key promotes
  some _other_ key on its own, which is why restore deletes first and
  re-activates second.
- **The data-quality scan runs in `mode: 'deterministic'`.** The default `ai`
  mode scans the entire real platform through an LLM at unbounded cost and
  writes findings about real people on every run. The deterministic mode
  exercises the same scan → findings → dismiss pipeline for nothing, which is
  what it was added for.
- **The kill-switch assertions check the STATUS only, on purpose.** The services
  throw `ServiceUnavailableException` with a message that says which switch is
  off, but `api-exception.filter.ts` replaces the message of every response with
  a status `>= 500` with a flat `"Internal server error"`. So all four AI
  kill-switch messages reach the client as a generic crash, and an organizer who
  turned AI off for their own org is told the server broke. Right scrubbing for a
  real 500, wrong for a 503 the product throws deliberately — worth fixing in the
  filter, but it is a repo-wide change, not a test change. Don't re-add a message
  assertion here; it will fail.
  `32-ai-organiser-tools` covers the organiser tools that _do_ something rather
  than write prose: applying a reviewed setup draft, confirming or dismissing an
  action the chatbot proposed, the natural-language tournament query, and the two
  organiser AI pages. Two of those had never worked in production — apply was
  unreachable because no draft could parse, and the NL query 400'd on every
  request — so this spec is the first thing that has ever asserted them.

**Its apply test edits the draft before applying, on purpose.** It creates a real
AI draft, then PATCHes `proposedActions` to a known action. That is the product's
own flow ("organizers review or edit drafts before applying") and the only way to
assert the _apply_ path rather than the model's choice of slug. The AI half still
has to parse and validate first.

- **The fighter-insight leg needs a claimed profile.** `E2E_ADMIN_EMAIL` must own
  a `global_persons` row or the personal-space AI has no identity to work from.
  The spec cannot claim one for itself — claiming goes through a
  super-admin-reviewed request, and a test must not self-approve that — so it
  skips with the reason until the account is claimed once by hand.

## A bracket seeded from standings that then changed (opt-in)

`E2E_DRIFT=1 pnpm test:e2e:prod tests/e2e/34-seeding-drift.spec.ts` runs
`34-seeding-drift.spec.ts`, which walks a bracket through all four
`seedingDrift` states against real pool results.

`seedingDrift` is computed on a READ by recomputing the seeding plan and diffing
it against the slots. Its whole claim is that the plan it recomputes is the plan
`populateBracket` would actually WRITE — and the unit tests mock the standings
service, so they prove the state machine and the wiring but never that the two
code paths agree. Only a real playthrough can.

The walk is the feature, not a sequence of independent checks:

| Step                            | Drift                                            |
| ------------------------------- | ------------------------------------------------ |
| pools played, bracket populated | `fresh`                                          |
| an R1 bout is started           | `fresh`, `blockingMatchIds` now names it         |
| a pool bout is put back on      | `pending` — the bracket will heal itself         |
| it is replayed the other way    | `stale` — the auto re-seed was refused, silently |
| the started R1 bout is reset    | `stale`, unblocked                               |
| the bracket is re-populated     | `fresh`, and the slots really moved              |

The last row is what makes the rest mean anything: drift said the draw disagreed
with the standings, and re-seeding moved **exactly the slots `changedSlotIds`
named**. Without it every earlier assertion only proves the endpoint agrees with
itself.

The page assertion reads `data-drift-state` and `data-remedy` rather than the
banner's text. Every label on that page exists in English and French, so a text
assertion would really be asserting on whichever language the session happens to
be in — `09-double-elim.spec.ts` sidesteps the same problem by asserting on
fighter names. What must hold is the ORDER: the cheap remedy (reset the one
started bout) is offered before Regenerate, which deletes every bout already
fought.

> The fixture flips the head-to-head between a POOL's top two, not the overall
> top two — pool assignment spreads the seeds, so the two fighters at the top of
> the overall standings are usually in different pools and never met. The spec
> asserts the flip actually reordered the standings, so a fixture that stops
> creating drift fails loudly instead of passing vacuously.

## A withdrawal, undone (opt-in)

`E2E_FORFEIT=1 pnpm test:e2e:prod tests/e2e/35-forfeit-cascade.spec.ts` runs
`35-forfeit-cascade.spec.ts`: one pool of four, an injury that withdraws a
fighter, one of the cascaded bouts put back on, a fresh forfeit written on it,
and then the whole withdrawal undone.

Two invariants, neither checkable against a mocked Supabase because both are
about what OTHER rows say afterwards:

- **the thread holds.** A forfeit re-recorded on a reopened bout hangs off the
  ROOT withdrawal, not off the child it replaced, so voiding the withdrawal
  brings it back too (ruling 105). The spec asserts `cascaded_forfeit_count`
  covers the re-recorded record too, and that every bout is playable again
  afterwards. The bout put back by hand stays back while the fighter is out: the
  status reconcile leaves it alone (slice B, B2).
- **the cascade context is honest.** `GET /matches/:id/forfeit` reports
  `{role, childCount, parentActive}`, which the admin page branches its void
  confirmation on. `parentActive` cannot be derived on the frontend: the row
  says a parent EXISTS, never whether it still stands.

Nothing is played first — an injury in the first bout of the day is the
realistic shape, and it keeps every count in the spec exact.

A second test withdraws a fighter by hand (`PATCH /registrations/:id/status`,
ruling 110): each of their Pool bouts gets a voluntary forfeit, and the undo
voids them and puts every bout back.

## A result undone, and replayed the other way (opt-in)

`E2E_UNCOMPLETE=1 pnpm test:e2e:prod tests/e2e/36-uncomplete-cascade.spec.ts` runs
`36-uncomplete-cascade.spec.ts`: a bracket played forward, a decided bout reset,
and the same bout replayed with the other fighter winning.

Two things it holds that a unit test cannot, because both are about what the rest
of the bracket says afterwards:

- **the replay's winner is the one who advances.** Score R1P1 for red, reset it,
  replay it for blue — the final must carry blue and must no longer carry red. On
  `4ba8ce63` the final still named red, which is the defect in one assertion. It
  also covers a quieter invariant: exchange sequences continue past the voided
  ones, so `UNIQUE(match_id, sequence)` still holds across a replay.
- **the pre-flight tells the truth about risk.** `GET /matches/:id/uncomplete-preflight`
  reports `blocked`, `foughtCount` and `affected`. With nothing downstream played it
  must not block yet must still name the final as affected; once the final has been
  fought it must say so, and the reset then needs an explicit confirmation.

## Forfeit rules, set on screen and audited (opt-in)

`E2E_FORFEIT=1 pnpm test:e2e:prod tests/e2e/45-forfeit-settings.spec.ts` drives
the organiser's forfeit rules on a Tournament's Match rules tab, on one Match of the
shared Event:

| step       | what it proves                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| plain save | before a bout runs, a changed injury rule (a loss at 9, the fighter continues) saves and reads back     |
| audit      | once a bout runs, Save opens the audit dialog; confirm stays disabled until a reason and the typed name |
| disclosure | the change lands, and the Tournament's public header lists it (`kind: 'settings'`) with its reason      |
| decision   | an injury forfeit then reads 0 – 7, the opponent wins, `end_reason: 'forfeit'`, the record `fixed_loss` |

The default injury rule keeps the score as it stood, so a forfeit under it on a
bout with no hits would read 0 – 0: a 0 – 7 can come only from the saved rule.
Written from the code, not yet seen passing: read its first run as a first run.

## The fighter accounts (`46`, `47`, `48`, `60`)

Every other spec runs as the organisation's owner. The fighter-side specs need
**personal accounts holding a claimed fighter profile**, and FightBook needs two.
The operator provisions them once and sets `E2E_FIGHTER_A_EMAIL`/`_PASSWORD` and
`E2E_FIGHTER_B_EMAIL`/`_PASSWORD` (locally in `.env.e2e`, in CI as secrets):

- each account's claim on a fighter profile is **approved** (a claim waits for
  a super admin's review);
- neither is a member of the E2E organisation, and neither holds a platform role;
- each holds an organiser role in a club of its own: the password login the specs use lets in
  only an account with such a role somewhere (`hasAdminAccess`);
- FightBook sends real push/email notices to both, through the worker.

Without all four, `46`, `47` and `60` skip and say which variables are missing. `48`
needs fighter A only. `60` changes fighter A's profile gender and makes fighter B a `read_only`
member of the E2E organisation for one step; its `afterAll` puts both back.
`_fighters.ts` signs each in once per spec, in a context with no organizer
cookie, and reads its profile id from `me/personal-space`.

## Joining an Event from a Workshop page (opt-in)

`E2E_WORKSHOP_JOIN=1 pnpm test:e2e:prod tests/e2e/46-workshop-join.spec.ts`, on
its own published `club` Event with two Workshops (Longsword with an instructor,
Sabre without):

| step    | what it proves                                                                                  |
| ------- | ----------------------------------------------------------------------------------------------- |
| closed  | fighter B's join is refused, 409 `SELF_JOIN_CLOSED`, while the switch is off                    |
| switch  | the organiser turns "People may join this Event by themselves" on, and it reaches the Event     |
| filters | the public Workshops list filters by weapon and by instructor                                   |
| join    | B, not on the roster, taps Register → "Join and book": on the roster with their profile, seated |
| again   | a second join answers `joined: 'already'` with the same row                                     |

The instructor is a throwaway roster person: adding an instructor marks a profile
an instructor for good. Written from the code, not yet seen passing.

## FightBook between two fighters (opt-in)

`E2E_FIGHTBOOK=1 pnpm test:e2e:prod tests/e2e/47-fightbook.spec.ts`: fighter A
asks fighter B for a spar on a published `club` Event of its own, dated **today**
on its own clock (an Event spar falls on one of the Event's days, and "we
sparred" opens on the spar's day). A joins the Event by themselves first: only
the asker must be on the roster.

| step    | what it proves                                                                                        |
| ------- | ----------------------------------------------------------------------------------------------------- |
| on      | both switch FightBook on; A's `/me/fightbook` shows the FightBook tabs with "Use FightBook" checked   |
| ask     | asking oneself is 400 `self`; A asks B; a second ask while one is pending is 409 `already_asked`      |
| yes     | B's Inbox shows the request on screen; B taps Yes; both read the spar as `agreed`                     |
| heart   | A hearts B and takes it back (`askable` reads `favourite`)                                            |
| sparred | "we sparred" reaches B as `done`; undo; then cancel, so no public "sparred N times" is left           |
| flag    | A flags the spar; the organisation's list shows it unhandled, then handled                            |
| block   | B blocks A: A's next ask answers 201 and is stored as `not_this_time` — a block is silent; B unblocks |
| limit   | B's daily limit reads back                                                                            |

- **Both accounts' FightBook settings are read first and restored at the end.**
- **The safety flag alerts every admin of the E2E organisation** (push, or
  email). Run it only on an organisation whose admins expect that.
- The ask, the yes and "we sparred" send notices to the two fighter accounts.
- **Not covered:** "free to spar now", open calls and the QR log (they need the
  Event open on the real clock at the venue), the 10-minute reminder and the
  end-of-day expiry (both in the worker), and thank-yous (a review opens only
  two days after the spar).
- Written from the code, not yet seen passing: read its first run as a first run.

## Connecting Claude to an account (`48`)

`pnpm test:e2e:prod tests/e2e/48-mcp-connector.spec.ts` plays Claude Code (its
local callback on `127.0.0.1:53682`, answered by the browser context) as fighter
A. It runs whenever fighter A is set. The API is `api.` beside `E2E_PUBLIC_URL`
unless `E2E_API_URL` says otherwise.

| step       | what it proves                                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------------------------- |
| login      | a password login still reads `claimed` from `/me` after `GOTRUE_JWT_ISSUER` changed every `iss`                |
| discovery  | the door's metadata names a sign-in server whose RFC 8414 document has that issuer, and DCR is on              |
| flow       | register, authorize with PKCE, Approve, swap the code; `initialize`, `tools/list` (ten), `whoami`, `my_events` |
| other door | the connector token on `GET /api/v1/me/events` is 403                                                          |
| stranger   | a client whose callback is `https://evil.example/cb` gets the refusal and no Approve button                    |
| /user      | GoTrue 2.198 refuses the connector token on `PUT /user` and `/user/oauth/grants` (403); `GET /user` is 200     |
| disconnect | a refresh works; Disconnect on `/me/security`; the next refresh is refused (4xx)                               |

- **It leaves two OAuth clients registered in GoTrue on every run.** Only
  GoTrue's admin can delete one; neither grants anything once step 7 (or the
  clean-up) has disconnected the approved one.
- **Step 6 makes two deliberate 403s on `/auth/v1/user*`.** The
  `myclash-fail2ban-auth` jail counts 401, 403 and 429 (20 in 10 minutes, a 30-minute
  ban), so about ten back-to-back runs from one address ban it from the login doors. Run
  from an address in `TRAEFIK_BAN_ALLOWLIST`, or space the runs.
- **The `/user` step goes red when GoTrue stops answering `GET /user`** with a
  connector token (announced for a later release). That is the upgrade working:
  move the check to `/oauth/userinfo`.
- Written from the code, not yet seen passing: read its first run as a first run.

## Protests, from the settings to the TV (opt-in)

`E2E_PROTESTS=1 pnpm test:e2e:prod tests/e2e/43-protests.spec.ts` runs a protest
through every surface that reads it, on a real Match of its own published
`club` Event (public, silent on publish):

| step     | what it proves                                                                                       |
| -------- | ---------------------------------------------------------------------------------------------------- |
| settings | the Scoring pad tab stores `display.protests = { limit: 2, offerPenaltyRef }` from the admin app     |
| API      | a bout not started refuses (409 `bout_not_started`); a stranger refuses (400); a void sticks, once   |
| pad      | the chip reads `2/2`, a voided protest does not count, and the tap past the limit offers the penalty |
| TV       | the display shows the same `3/2` and `0/2`                                                           |
| history  | the public Match history has one "Protest N" row per live protest, N its count, and none has a `#N`  |

- **The server never enforces the limit.** A protest past it is saved like any
  other; the limit is the pad's, which offers the card. The spec declines the
  offer and checks that no card was given.
- **Not covered:** the referee statistics' protest count. It counts only bouts
  with a match-scope head referee, which only auto-assign writes, and only for
  bracket and Swiss bouts.
- Written from the code, not yet seen passing: read its first run as a first run.

## A team Tournament to its champion (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/49-team-tournament.spec.ts` plays a team
Tournament of four made-up teams (`_team.ts`) on a published `club` Event of its own. Every bout
is scored through the API, the lower seed winning:

| step    | what it proves                                                                                   |
| ------- | ------------------------------------------------------------------------------------------------ |
| Pool    | one Pool, six bouts, each completed with a winner team; the standings rank the teams 1-4         |
| bracket | single elimination of four, seeded from the Pool: semi-finals 1-4 and 2-3, no Registration on it |
| play    | the semi-finals, the final and the bronze bout complete; seed 1 is champion, seed 3 takes bronze |
| done    | the Tournament completes by itself once its bracket has a champion                               |
| public  | the public final ranking (`#finalranking`) lists the four teams in seed order, the gold on row 1 |
| League  | linking the team Tournament to a League is 409 `team_tournament_league`, and no link is written  |

- The League is deleted at the end. The Event is hard-deleted with `E2E_CLEANUP=1`, else
  flipped to `test` kind, as `15` does.

## A team's named members and referee rule 8 (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/50-team-members.spec.ts` names the members of
made-up teams (`_team.ts`) on a `test` Event of its own. Every Person it makes has a Global Person,
so rule 8 can see them. Tournament A has one Pool of four teams, every seat named, and a Reserve on
the first team; the Reserve is an Event referee with the role's skill:

| step      | what it proves                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| bout crew | the Reserve on a bout of their team is 409 `referee_impossible`, `own_match`; a Person on no team takes it |
| Pool crew | the Reserve on their team's Pool, own-Pool rule on, no confirm: 409 `referee_needs_confirmation`           |
| size cut  | a size below a named seat is 409 `team_seat_above_size`, `details.params` name the seat and Person         |
| notice    | the Pools page shows no cannot-check notice for A, and shows it for B (one team, one empty seat)           |

- Neither referee check needs bout times: the Pools are drawn and never scheduled.
- The Event is hard-deleted with `E2E_CLEANUP=1`, else kept: a `test` Event nobody sees.
- Written from the code, not yet seen passing: read its first run as a first run.

## One person in two places on the schedule board (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/51-schedule-person-clash.spec.ts` builds a
`test` Event of its own on Paris time. Anna holds a Registration in an individual Tournament and a
Slot on a team of a team Tournament. Her Pool bouts sit on piste 1 at 13:30 and 14:40; her team's
bout sits on piste 3 at 14:10. The board's banner says, once, that she is in two places at 14:10,
naming both Tournaments. It is a warning: every placement is saved as given.

- The Event is hard-deleted with `E2E_CLEANUP=1`, else kept: a `test` Event nobody sees.

## Who is on the piste in a team bout (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/52-team-lineup.spec.ts` scores team bouts of
the run's Event on the real pad (`E2E_STAFF_URL`, else `<base>/staff`). For the public live page
(`E2E_PUBLIC_URL`) it builds an Event and a Tournament of its own, publishes both (the anonymous
channel reads a line-up only then), and reads the page with no login. An `afterAll` with a request
context of its own flips that Event to `test`, then hard-deletes it with `E2E_CLEANUP=1`, also after
a test that timed out. The red team is named (Anna, Ben and Cara on the seats, Dora a Reserve); the blue team
has no names:

| test     | what it proves                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------ |
| one side | "Who starts?" asks the red side only; the hits stamp red only; Dora takes Ben's number 2; a Reset asks again |
| two pads | two tablets offline change the same turn: the later tap wins, whatever reaches the server first              |
| public   | the public live page names who is on, follows a change by its channel alone, and names nobody once completed |
| re-fill  | a line-up refused after a re-fill moved its team out waits in the inbox with its reason; the next hit goes   |

- `06-offline-sync.spec.ts` and `40-offline-bout.spec.ts` prove the same rows with no network.

## The swap rule of a team Tournament (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/53-team-swap.spec.ts` saves a swap rule on the
organiser's screens, then scores team bouts of the run's Event on the real pad (`E2E_STAFF_URL`,
else `<base>/staff`) under "both teams together, every 3 exchanges". The red team is named (Anna,
Ben and Cara on the seats); the blue team has no names.

- **The rule**: the wizard stores "together, every 30 seconds"; "No swap rule" on the settings tab
  stores no rule.
- **The cue**: with no network the 3rd Exchange lights "Swap due". "Swap" puts Ben on, and the
  answer holds at the next halt, after a reload and at the 4th Exchange. The change of fighter
  reaches the server once. A Reset and a new Start forget the answer. "Change fighter" at a halt
  answers its own side with no Resume.
- **Not now**: "Not now" keeps who is on and writes no change of fighter; the answer holds after a
  reload with no network.
- **With the network** (the service worker blocked, so the spec can hold the page's requests): a
  Pause inside the Start's round trip reads the clock below 0:00, and the "no exchange" entered
  then reaches the server at 0:00; the 3rd Exchange sent and not yet in the list keeps "Swap due"
  lit, and "Change fighter" answers it; with neither team named, a Reset and a Start with no "Who
  starts?" forget the answers.
- The window's keyboard and axe are in `tests/a11y/pad-offline-drill.spec.ts`.

## Survivor: each team on its own (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/54-team-survivor.spec.ts` plays team bouts of
the run's Event under "each team on its own, 5 points", teams of 3: a Fighter is used up after 5
points taken, and a team with no names is out at 15 taken in total.

- **The rule**: on the settings tab, "Each team on its own" counts points only, and the point cap
  box goes; the stored rule is read back through the API.
- **Online, through the API**: in a bracket of four teams, the hit that puts a team out ends the
  bout `team_out` for the other team, and the bracket advances; the organiser voids that hit, and
  the bout is back in play. An End at 9-3 with time left and nobody out is refused
  `time_not_finished` (ruling 1289), and the bout stays in play.
- **Offline, on the real pad**: "End match" at 9-3 is refused on the tablet with survivor's own
  words, and nothing is queued; the hit that puts blue out paints red's score gold, the End is
  taken, and the reconnect ends the bout on the server with the same winner.
- **With the network** (the service worker blocked): Anna's 5th point sent and not yet in the list
  keeps "Swap due" lit, and a change to Ben in the gap answers it (ruling 1295): once the list
  lands, Anna back on the piste is not due.

## A series of duels, from the switch to the public page (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/58-team-duels.spec.ts` fights team bouts as a
series of duels (slice 6): duel N is seat N against seat N, one round each, and the duels won
decide the bout. Lyon (Anna, Ben, Chloé; Reserve Dan) meets Paris (Xavier, Yann, Zoé), on the real
pad (`_duels.ts`). Each test names the break that turns it red.

| step | what it proves                                                                                                |
| ---- | ------------------------------------------------------------------------------------------------------------- |
| 1    | the organiser turns "Series of duels" on, on the match format: 3 per phase, the Pools fight all               |
| 2    | "Who fights?" at every duel; Anna, who fought duel 1, not pickable for duel 2; at 2–0 a Pool fights duel 3    |
| 3    | the hall TV: "next" during duel 1, the pill "Duel 2 of 3 · 1–0" and the strip of finished duels during duel 2 |
| 4    | the public bout page lists the three duels once the bout is over                                              |
| 5    | the Pool standings count every duel's points: Lyon 14 scored, 10 conceded                                     |
| 6    | a bracket bout of 4 duels at 2–2 offers "Start the extra duel", and any member may fight it                   |
| 7    | "Duel lost" at 3–3 with no network closes duel 2 for Paris on the tablet; online, the server agrees           |
| 8    | "Wrong Fighter" puts Chloé on for duel 2; the first hit still names Ben, who is offered for duel 3            |
| 9    | Ben's card in duel 2 is a first offence after Anna's in duel 1: the tablet prices it yellow with no network   |
| 10   | an individual best-of-3 bout still reads "Round 2/3", and its Pool list prints its last round's points        |

- Axe reads the duel pill and the duel lines while a duel runs (the TV, the public bout page, the
  Event's live page) and once the bout is over (the TV's top scorers, the bout page's list of
  duels, the Pool list).
- Steps 1-5 and 10 run in Events of their own, published, then flipped to `test` (or deleted with
  `E2E_CLEANUP=1`), as `57` does.

## Team rules, from the tab to the pad (opt-in)

`E2E_TEAM_TOURNAMENT=1 E2E_HEMA_SNAPSHOT=seeded pnpm test:e2e:prod tests/e2e/59-team-rules.spec.ts`
judges teams against team rules (slice 7a) on the real organiser screens. "Team Longsword" holds
Lyon, Paris and Nantes; their Persons come from four invented Clubs (`_team-rules.ts`). Each step
names the break that turns it red.

| step | what it proves                                                                                                   |
| ---- | ---------------------------------------------------------------------------------------------------------------- |
| 0    | with no HEMA Ratings snapshot, a roster save of a rated Tournament says "HEMA Ratings could not be read"         |
| 1    | the "Team rules" tab saves size 3 to 3, Reserves at most 1, one Club at least 3, a total of at most 3400         |
| 2    | Paris, a seat empty and a Reserve of its Club: "Not complete", the Reserve not counted by the Club rule (1315)   |
| 3    | Nantes breaks the Club rule: the save is refused with the rule's line, "Save and accept" keeps it                |
| 4    | a new member in Nantes' third seat: refused again, the acceptance was for the old roster                         |
| 5    | Lyon meets the rules on frozen ratings (3 best: 3400); under a cap of 3200 it breaks, "Accept as it is" holds it |
| 6    | the readiness row "Team rules": 2 teams break a rule, 0 miss data                                                |
| 7    | the Pools page names Paris and Nantes, not Lyon, and Generate still draws the Pools                              |
| 8    | on the pad a Reserve comes on in Lyon's Pool bout and nothing refuses: the pad reads no team rule (hard rule 3)  |

- **HEMA Ratings.** A save with no snapshot takes no rating for a member who holds a HEMA Ratings
  id (Call 42), so the story needs one; a member with no id is unrated whatever the snapshot says.
  `E2E_HEMA_SNAPSHOT` names the stack's state: `none` runs step 0 only, `seeded` runs steps 1-8
  only; unset, the spec skips. The seeded state is one snapshot, the latest, holding three invented
  fighters at longsword: ids `9905901` (1250), `9905902` (1050) and `9905903` (900), last competed
  30 days before the seed (`RATED` in `_team-rules.ts`). Step 0's Gil holds `9905904`, an invented
  id in no snapshot. Every other Person has no HEMA Ratings id: unrated.
- **The seeder**, `pnpm e2e:hema-59 <phase>` (`scripts/e2e-hema-59.mjs`), puts a local stack in
  each state. It reads `E2E_DATABASE_URL` (`.env.e2e` or the environment) and refuses any host but
  `localhost`, `127.0.0.1` or `::1`: never production, whose nightly sync writes the real
  snapshot. A tunnel to another server can listen on `127.0.0.1` too, so the seeder also needs a
  deliberate opt-in: `E2E_HEMA_SEED_DATABASE` names the test stack's database, and the first
  statement of each phase reads `current_database()` on the connection. Unset, or a database of
  another name, and the phase refuses before it writes anything. Each phase is one transaction
  and can run twice.

  ```bash
  pnpm e2e:hema-59 none      # every snapshot set aside (schema e2e_hema_59_aside), none left
  E2E_TEAM_TOURNAMENT=1 E2E_HEMA_SNAPSHOT=none pnpm test:e2e:prod tests/e2e/59-team-rules.spec.ts
  pnpm e2e:hema-59 seed      # the invented snapshot, dated 2099, the latest one
  E2E_TEAM_TOURNAMENT=1 E2E_HEMA_SNAPSHOT=seeded pnpm test:e2e:prod tests/e2e/59-team-rules.spec.ts
  pnpm e2e:hema-59 restore   # the invented snapshot gone, the real rows back
  ```

- **A dead run.** After `none` the stack has no snapshot: every roster save of a rated
  Tournament says "HEMA Ratings could not be read". After `seed` the invented snapshot stays in
  front of every real one. In both cases run `pnpm e2e:hema-59 restore`: it deletes the invented
  row, puts back the rows set aside, and drops the aside schema. A phase that died half-way left
  nothing, because its transaction rolled back.
- Each run makes its own Event, flipped to `test` after (or deleted with `E2E_CLEANUP=1`).

## The women rule, a claimed link and who may read it (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/60-team-women.spec.ts`, with the two fighter
accounts (see "The fighter accounts"), judges teams against the women rule (slice 7b) on the real
organiser screens and fighter A's own profile page. "Team Longsword" holds Paris, Lille and Nantes.
"Zoé" of the story is fighter A: Marc adds her entry with her address and her profile, so the save
claims it for her account. Every other Person is invented (`_team-women.ts`). Each step names the
break that turns it red.

| step | what it proves                                                                                            |
| ---- | --------------------------------------------------------------------------------------------------------- |
| 0    | fighter A's gender, Club and visibility map read; one save clears the gender and the map's `gender` key   |
| 0b   | ruling 1329: beside Lyon AMHE, "+ Create new club Lille AMHE" gives Léa the Club Lille AMHE               |
| 1    | the "Team rules" tab saves "Women on the seats, at least" 1                                               |
| 2    | the Participants edit dialog sets Xavier and Yann "Man"                                                   |
| 3    | Paris (Xavier, Yann, Zoé): "Missing data", the line names Zoé only: a gender not known is no woman (1224) |
| 4    | fighter A says "Woman" on her profile page: Paris meets the rule through the claimed link (1319)          |
| 5    | Lille seats her namesake, linked to her profile by name and Club and claimed by nobody: "Missing data"    |
| 6    | Nantes, three men: refused with "Women on the seats: 0; at least 1.", "Save and accept" keeps it          |
| 7    | her public profile, read with no cookie, carries no `gender_category` (1318)                              |
| 8    | fighter B, a `read_only` member, sees Lille's chip and "Another team rule needs…", no name (C12)          |
| 9    | the readiness row "Team rules": 0 teams break a rule, 1 misses data (Lille)                               |

- **Fighter A's own values are put back.** Step 0 reads her profile gender and visibility map
  before it changes them; `afterAll` writes both back with the sign-in step 0 kept
  (`tests/e2e/.auth/fighter-a-60.json`), not a second password login. It also removes the
  membership step 8 added (his account id read from his own `/me`; a 404 says he was not added).
  Step 8 first reads the organisation's members: the add is an upsert that would demote a member,
  so a fighter B already listed fails the step, nothing is added and nothing is removed.
  Each clean-up runs even when another failed.
- **Her profile with no Club.** The namesake reaches her profile only by name and Club, so step
  5 then seats an invented Wanda instead and says so in the run's annotations; the API's unit
  case of the claim check is the proof.
- Each run makes its own Event, flipped to `test` after (or deleted with `E2E_CLEANUP=1`).

## A weapon label per seat, from the tab to the TV (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/61-team-seat-weapons.spec.ts` names a weapon
per number on a team Tournament (slice 7c) and reads it on every screen that shows it. Lyon (Anna
1, Ben 2, Chloé 3; Reserve Dan) meets Paris (Xavier 1, Yann 2, Zoé 3); the list is 1 Longsword, 2
Rapier, 3 Sabre. The label decides nothing: each step reads what a screen shows. Each test names
the break that turns it red.

| step | what it proves                                                                                          |
| ---- | ------------------------------------------------------------------------------------------------------- |
| 1    | the closed block reads no weapon list; "Name a weapon per seat" reads it once; a null entry round-trips |
| 1    | a save of labels alone sends no `teamRules` key                                                         |
| 2    | the Teams screen's line "Weapon per seat: …"; Lyon's dialog, "Fighter 2" shows "Rapier"                 |
| 3    | the pad online, "Who fights? Duel 1 of 3": Anna, Xavier and Dan (as 1) show "Longsword"                 |
| 4    | no network, the page reloaded onto the tablet's copy: duel 2 shows "Rapier", Dan as 2                   |
| 5    | the TV: "Rapier" under "On piste: Ben"; at 1920×1080 the corner's lines end on the screen               |
| 5    | a survivor bout's fullest corner (label, "next", "1 of 3 out") at 1920×1080 ends on the screen too      |
| 6    | a relay: Dan came on as 1, Anna came back, Ben (2) is on; "Change fighter" lists Dan as 1, "Longsword"  |
| 7    | the blind Order: "Number 2" shows "Rapier"; Chloé moved to the top, "Number 3" shows "Sabre"            |

- **Short team names.** Steps 1-5 rename the bout's two teams "Lyon" and "Paris", the ordinary case
  of ruling 1304: a long name that wraps pushes the corner past a 1080-px screen by design. Each TV
  measure logs its bottoms (px) and saves a screenshot in the test's output folder.
- **A hit after each change.** Step 6 scores a hit after each "Change fighter": a change with no
  hit since is a correction of the one before (ruling 1187), not a new one.
- Steps 1-5 make their own Event, published for the TV, flipped to `test` after (or deleted with
  `E2E_CLEANUP=1`); steps 6 and 7 use the run's Event.

## A team out of its Tournament (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/62-team-out.spec.ts` takes a team out of its
Tournament (slice 8; rulings 1337-1351, 1354, 1364-1367) on the organiser screens, the public pages
and the server, and checks the bracket seeding rule for teams and Fighters. The teams (Lyon, Paris,
Nice, Metz, Lille, Brest) and the Fighters (Anna to Fay) are invented. Each test names the breaks
that turn it red.

| step | what it proves                                                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | the bracket of 4 is generated before any bout, as an organiser does in the morning                                                          |
| 1    | "Take out", "Withdrawn": the answer and the row's badge; the unfought Pool bout forfeited by the ruleset's rule                             |
| 1    | a bout already fought and a bout forfeited by hand stay as they were                                                                        |
| 2    | a running bout of the team refuses "Take out" with its sentence; the bout is unchanged (1344)                                               |
| 2    | the cap: an out team frees its place; "Bring back" while full answers 409 `team_back_full`, with its sentence                               |
| 2    | the public participants: the out team's members leave the list and its count (1367)                                                         |
| 3    | the public Teams tab and the team page name it "Lyon Withdrawn" (accessible names, never run together)                                      |
| 4    | the Pool standings, Marc's and the public per Pool and overall: "Lyon Withdrawn"; Lyon keeps its rank and F                                 |
| 5    | four teams for four seats: nobody can replace Lyon, every team at its rank's seed, no "out of date" banner                                  |
| 6    | "3 team(s)" on the Event page; "Bring back": the bout back at 0-0, the hand forfeit kept, the pending banner (`data-drift-state="pending"`) |
| 7    | "Disqualified": the record's reason is `conduct_violation`; the re-fill seats the four teams by rank, Lyon included                         |
| 8    | six teams: Lyon, out, is replaced by the 5th team; Paris, out after the fill, keeps its seed through a re-fill (1351), no banner (1349)     |
| 1365 | out before the bracket was made gives its seat before a team out since, whatever their ranks                                                |
| 9    | a Fighter withdrawn before the fill is replaced; one withdrawn after keeps her seed, no banner (1349); "Re-seed" moves her                  |
| 10   | a rating bracket seats a withdrawn Fighter nobody can replace: no seed left empty                                                           |
| 11   | double elimination seeds a withdrawn Fighter as before (1354)                                                                               |

- **One write per settled bout.** Bouts that a step does not need fought are settled by a hand
  forfeit (teams) or a result entered by the organiser (Fighters, an `admin_correction`): the API
  throttles 120 writes a minute per route, and fighting every bout runs past it.
- **"Kept" is read for 8 s.** An automatic re-fill runs after the bout that fires it answers, so
  a step that expects nothing to move reads the bracket eight times, a second apart.
- **Steps 5 and 7 cannot test the drift or the re-fill mode.** Four teams for four seats: nobody
  can replace Lyon, so no rule could move it. Step 8 (re-fill mode, 1351; banner, 1349) and step
  9's banner (1349) are the coverage.
- **Never seen red here:** the "3 team(s)" / "4 team(s)" counts (1347) and step 1's score (1345).
  Unit tests hold both. The built-in ruleset scores `voluntary` and `conduct_violation` alike, so
  step 1's score tells the ruleset's rule from a guess, not one reason's rule from another's.
- Each test makes its own Event (the team ones published for the public pages), flipped to `test`
  after (or deleted with `E2E_CLEANUP=1`).

## The stored fill and the size refusals (opt-in)

`E2E_BRACKET_FILL=1 pnpm test:e2e:prod tests/e2e/63-bracket-fill-and-size.spec.ts` checks the
stored fill choice (slice 9, ruling 1349; with no N since slice 10, ruling 1393) and the size
refusals (ruling 1373) on the bracket page and the server. The twelve Fighters (Ana to Noé) are
invented. The spec header names the break that turns each step red.

| step | what it proves                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------- |
| 1    | a fill by Pool place, then a Pool bout fought again: the re-fill keeps the stored mode, the same seats, no banner   |
| 2    | the page reloaded shows "By Pool place", and has no "Top N" box                                                     |
| 3    | a fill by overall rank stores overall                                                                               |
| 4    | six still in: Generate refuses a qualify count of 8 and a bracket of 16, with their numbers; a bracket of 8 is made |
| 5    | the bracket page says "Fighters still in: 6", and 8 typed in the qualify box leaves 6                               |

- **The re-fill has run when the bout's answer comes back.** The scoring door awaits the automatic
  fill, so step 1 reads the bracket once, with no poll.
- Both tests use the run's Event: three Pools of four with a bracket of 8 made before any bout, and
  a Tournament of six with no Pool.

## A Pool writer and an entrant who is out (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/64-pool-writers-out.spec.ts` checks that a
Pool writer forfeits the new bouts of an entrant who is out (slice 9, rulings 1375, 1378). After
its write, every Pool writer (Generate Pools, a seat added, moved or removed, a bout made by hand)
re-checks the out entrants of the Tournament and runs their status's follow. The teams (Lyon,
Paris, Nice, Rennes) and the Fighters (Anna, Ben, Chloé) are invented. Each test names the break
that turns it red.

| step | what it proves                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1378 | Lyon out, its two records voided by hand; Rennes seated in Lyon's Pool: the Pool's new bouts of Lyon are forfeited, three stay |
| 1375 | Anna withdrawn; a bout of Anna v Ben made by hand in her Pool is forfeited at once, with an automatic record                   |

- **Every writer's answer says `outFollowFailed: false`.** The field is always there; `true` means
  the write was saved but the follow failed (the Pools page then shows a warning line).
- **Only through the API.** The spec writes nothing to a database: it runs where none is reachable.
  The race itself (a status written while the writer runs) cannot be timed from here; the unit
  tests and a check on a real database outside the repo hold its end state.
- Each test makes its own Event, flipped to `test` after (or deleted with `E2E_CLEANUP=1`).

## Bracket seating (opt-in)

`E2E_BRACKET_FILL=1 pnpm test:e2e:prod tests/e2e/65-bracket-seating.spec.ts` checks the bracket
seating of slice 10 on the bracket page and the server. Part 1 (push 1, item 17 and ruling 1391):
the bracket follows its fill, and the reseed is a fill. Part 2 (push 2, rulings 1387, 1388,
1392-1395): who a fill by Pool place seats, at which seed, and the places that stay empty. Part 3
(push 3, rulings 1390, 1400): the "In the bracket" mark on Marc's Standings tab and on the public
Standings (`_bracket-marks.ts`). Its worlds are those of `63` (`_bracket-fill.ts`), and so are its
invented Fighters (Ana to Noé). The spec header names the break that turns each test red.

| step | what it proves                                                                                                                |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- |
| 1    | Pools won by the higher seed; "Re-seed Round 1", "Standard": the fill's seats, "fresh", no banner                             |
| 1    | "Random draw", then a swap by hand: the re-fill after a Pool bout fought again runs, and puts the draw back                   |
| 2    | seven Fighters, a bracket of 8 for 6: seed 1 withdraws, and the new seed 1 replaces her in round 2 after her bye              |
| 3    | double elimination by rating: seed 4 withdraws, nobody is left to take it, so its bout is empty and Start is refused          |
| 4    | four Pools of three, a bracket of 8, "By Pool place" on the page: eight seated, no round-1 bout of two Pool-mates, "fresh"    |
| 5    | two Pools of six, a bracket of 10 (a play-in), Pool 1's winner withdraws: five of each Pool seated, Pool 2's sixth not        |
| 6    | a Fighter removed from her Pool before the bouts: twelve places, eleven seated, and the page says one place holds nobody      |
| 7    | a bracket of 8 made after three Pools: no mark; the fill by overall rank marks the eight seated, admin and public, both views |
| 7    | one placed by hand in round 2 is marked too (1400), on the tab at Refresh; no row has the old "made the bracket" rule         |

- **Pool rank and Registration seed differ on purpose.** The higher seed wins every Pool bout, so a
  reseed that seeds by Registration seed (the old reseed) cannot seat as the fill.
- **A swap by hand proves the re-fill ran.** A re-fill replays the stored draw, so without the swap
  the seats after it are the same whether it ran or not.
- It shares the flag of `63`: both fight Pools and fill brackets.
- **The Standings tab reads no bracket write.** It reads the bracket again at its Refresh button,
  a Pool bout's realtime event or its 30 s poll. A switch between the overall view and the Pools'
  opens a new realtime channel. It re-reads the bracket only when that channel is off
  (`disable_realtime`) or down, through its catch-up read. With the channel up, a switch reads
  nothing and restarts the 30 s poll. So part 3 presses Refresh after the hand placement and waits
  for the tab's bracket read before it reads a mark.
- **Part 3 needs the public site** (`E2E_PUBLIC_URL`). Its test makes an Event of its own and
  publishes it, since the public page reads only a published Tournament; the Event goes back to
  `test` after (deleted with `E2E_CLEANUP=1`).

`E2E_NAME_ARRIVALS=1 pnpm test:e2e:prod tests/e2e/66-referee-names-arrive.spec.ts` checks a bracket
prepared before anybody knows who fights in it (ADR-016, 2026-12-13): its timetable, and the referee
who is replaced when his own name enters a bout. Each test makes a `test` Event of its own.

| test | what it proves                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------- |
| 1    | four quarter-finals without names start together on four pistes, each semi-final after both of its quarter-finals    |
| 1    | Paul wins his quarter-final: he is off both his roles on the semi-final; Maya has one, locked; the other stays empty |
| 2    | a Pool of another Tournament at the time of his final goes too; a result corrected at once takes nobody off          |
| 3-6  | a reserve for a no-show, a seat moved, a bout by hand, a Swiss pairing changed, a member who joins a team            |
| 7    | the worker stopped: the bout is saved, the winner advances, and the duty is replaced once the worker starts          |

- **It needs the worker.** The worker replaces the referee, and reads a new name ten seconds after it
  came, so every wait is a poll. `pnpm dev` runs no worker.
- **Test 7 stops a container** (`E2E_WORKER_CONTAINER`, its name). Set it on an isolated stack only;
  without it the test skips.

`E2E_POOL_ROUNDS=1 pnpm test:e2e:prod tests/e2e/67-pool-rounds.spec.ts` fights a Tournament of two
pool rounds (S2 part 2) from its settings to its final ranking: twelve Fighters, eight go on, two
Pools each round, then a bracket of four. It makes a `club` Event of its own, publishes it for the
public final ranking, and puts it back to `test` after (deleted with `E2E_CLEANUP=1`).

| step | what it proves                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 1-2  | two rounds set on the Format tab; round 2 prepared on the Pools page, its two Pools placed on two pistes at the same start, with a referee |
| 3    | the last bout of round 1 fills no bracket                                                                                                  |
| 4    | the draw keeps every bout's piste and time, and the referee                                                                                |
| 5    | a round 1 result corrected: the Pools page says round 2 no longer agrees, and nobody moves                                                 |
| 6    | "Replace": the reserve takes the seat and the bouts, on the same pistes and times                                                          |
| 7    | a bout of round 2 scored on the pad with no network reaches the server                                                                     |
| 8    | round 2's last bout fills the bracket; the API, the admin and the public final rankings give one list                                      |

- **It needs the staff app and the public site** (`E2E_STAFF_URL`, `E2E_PUBLIC_URL`).
- The referees are invented people with no account, so only the organisation's admins get a message.

`E2E_POOL_TIERS=1 pnpm test:e2e:prod tests/e2e/68-pool-tiers.spec.ts` fights a Tournament of two
pool rounds with levels (S2 part 3) from its settings to its bracket: twelve Fighters, 6 in the
Upper level and 6 in the Lower, two Pools each, then a bracket of four with 2 seats for the Lower
Pools. It makes a `club` Event of its own, publishes it for the public Pool list, and puts it back
to `test` after (deleted with `E2E_CLEANUP=1`).

| step | what it proves                                                                             |
| ---- | ------------------------------------------------------------------------------------------ |
| 1    | levels set on the Format tab: 6 Upper, 6 Lower, 2 seats for the Lower Pools, overall       |
| 2    | round 2 prepared on the Pools page: 2 Upper Pools and 2 Lower, listed under each level     |
| 3    | the draw puts the 6 best in the Upper Pools; the public Pool list says "Upper" and "Lower" |
| 4    | round 2's last bout fills the bracket: 2 seats from the Upper Pools, 2 from the Lower      |

- **It needs the public site** (`E2E_PUBLIC_URL`).

`E2E_FORMAT_CARDS=1 pnpm test:e2e:prod tests/e2e/69-format-cards.spec.ts` makes one Tournament per
format card (S3) in the creation wizard, on a `club` Event of its own put back to `test` after
(deleted with `E2E_CLEANUP=1`). For each card: the stored format is the card's, the phases it runs
are generated (a bracket sent no type gets the format's own), one phase it does not run is refused
409 `phase_not_in_format`, and that phase's page does not offer the Tournament.

## The multi-weapon relay, to its three ends (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/70-team-multi-weapon-format.spec.ts` plays
Lyon AMHE's multi-weapon team relay (rulings 1402, 1403) with the settings that exist: hit points
counting down to zero, 3 minutes, both teams changing every 30 seconds, afterblow in full. Nothing
in it is new code: it proves the format plays to each of its ends.

| test | what it proves                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------- |
| 1    | on the tablet, blue's team at zero ends the bout on the server by itself (`first_to_points`), red |
| 2    | at time, the team with more points left wins (`time_limit`)                                       |
| 3    | at time, a level Pool bout is a draw: no winner                                                   |
| 4    | at 25 seconds Resume asks nothing; at 30 it asks both teams, and each number 2 comes on           |

- **No 3-minute wait.** Tests 2 and 3 run on a 3-second limit; test 1 reads the stored 180 seconds.
- It uses the run's Event: nothing in it reads the public site.

## The Armoury call (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/71-team-armoury.spec.ts` rolls an Armoury call
(spec "An Armoury call") on an Event of its own, published, and put back to `test` after (deleted
with `E2E_CLEANUP=1`): two Pools of two teams of 3, every Fighter named, a stock of 5 weapons
(Longsword 2, Rapier 2, Sabre 1) for 12 Fighters.

| step | what it proves                                                                                   |
| ---- | ------------------------------------------------------------------------------------------------ |
| 1    | the picker ticks the bout of each Pool and warns "12 Fighters, 5 weapons: 7 will have none"      |
| 2    | "Roll for everyone" twice: no tie, the first 5 of the queue hold the 5 weapons, the rack reads 0 |
| 3    | a Fighter's weapon in the TV payload, on the public bout page and on the tablet's "Who starts?"  |
| 4    | "Set by hand" gives a 6th Fighter a Rapier: kept, the rack reads "Rapier -1" in the danger tone  |
| 5    | "Exchange" swaps two weapons on the board, and on the public page loaded after                   |
| 6    | a press sent with a stale step is refused 409 `armoury_call_moved`                               |

A second test, on an Event of its own, rolls the same call by the two other ways:

| step | what it proves                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- |
| 7    | "Fighter by Fighter": the first Fighter by order rolls; her dice's final face is her face on the list                             |
| 8    | the page reloaded with the full screen open: opened again, it comes back on the second Fighter                                    |
| 9    | "Type the dice": a Rapier typed for a 6th Fighter is kept, and her row says the rack holds fewer                                  |
| 10   | "Roll again" puts her weapon back first: a Rapier holder is refused (rack empty), keeps hers; a Longsword holder gets a Longsword |

## Team draw (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/72-team-draw.spec.ts` draws teams (spec "Team
draw") on an Event of its own, put back to `test` after (deleted with `E2E_CLEANUP=1`): a team
Tournament of size 3 with no team and the rule "Fighters of one Club on the seats, at most 2", seven
unrated Persons, three of them of one Club.

| step | what it proves                                                                                        |
| ---- | ----------------------------------------------------------------------------------------------------- |
| 1    | by order, seven ticked: two teams in a snake (1, 4, 5 and 2, 3, 6), the seventh left over and named   |
| 2    | the team of three of one Club is made anyway, marked "Breaks a rule", and "Accept as it is" clears it |
| 3    | once the Pools are drawn, "Draw teams" is refused with the sentence, and no team is added             |

## Team pool rounds (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/73-team-pool-rounds.spec.ts` plays a team
Tournament of two pool rounds (slice 6, rulings 1427 to 1436) on an Event of its own, put back to
`test` after (deleted with `E2E_CLEANUP=1`): eight teams seeded 1 to 8, the best 4 go on.

| step | what it proves                                                                                    |
| ---- | ------------------------------------------------------------------------------------------------- |
| 1    | round 1 in two Pools of four by seed, scored through the API, the lower seed winning              |
| 2    | the Pools page's round 2: "Teams going on", no club box; one Pool drawn "At random"               |
| 3    | its six bouts name seeds 1 to 4 (the cut), never a Registration                                   |
| 4    | round 2 fought; the bracket of four seeded from the last round (1-4, 2-3); seed 1 is the champion |
| 5    | the public Pools tab: round 2's Pool names seeds 1 to 4, and none of the four that went home      |

## Team pool levels (opt-in)

`E2E_TEAM_TOURNAMENT=1 pnpm test:e2e:prod tests/e2e/74-team-pool-levels.spec.ts` plays a team
Tournament of two pool rounds with levels (slice 6 part 2, ruling 1427) on an Event of its own, put
back to `test` after (deleted with `E2E_CLEANUP=1`): eight teams seeded 1 to 8, 4 Upper, 2 Lower.

| step | what it proves                                                                                |
| ---- | --------------------------------------------------------------------------------------------- |
| 1    | the Format tab sets the levels in the words of teams ("Upper level: teams")                   |
| 2    | round 2 prepared and drawn on the Pools page: seeds 1 to 4 Upper, seeds 5 and 6 Lower         |
| 3    | seed 4 taken out; "Replace" moves the best Lower team up and gives its seat to a team at home |
| 4    | round 2 fought; the bracket of four takes the Upper level alone; seed 1 is the champion       |
| 5    | the public final ranking lists the four Upper teams first, in the bracket's order             |

## The public app with no network (opt-in)

`E2E_PUBLIC_SITE=1 pnpm test:e2e:prod tests/e2e/75-public-no-network.spec.ts` publishes a `club`
Event of its own, deleted after, and cuts the network of a browser. It needs a production build: in
development the public app's worker answers no request.

| step | what it proves                                                                                           |
| ---- | -------------------------------------------------------------------------------------------------------- |
| 1    | a guest reaches her pass and her schedule by taps; closed and with no network, both open, with an age    |
| 2    | her pass as the first page of a browser, before any worker, is kept too                                  |
| 3    | she ends her guest session: nothing of hers opens any more, or is listed                                 |
| 4    | a signed-in fighter's two pages, until she logs out (skips without `E2E_FIGHTER_A_*`)                    |
| 5    | the Event's pages a visitor opened, each cold; no live score; the live board and a bout need the network |
| 6    | a team's page, which draws itself again on a timer, does not load itself again                           |

## The organiser guide's screenshots (by hand)

`tests/guide/screenshots.spec.ts` is not part of this suite. It has its own config,
`playwright.guide.config.ts`, and reuses this suite's login (`global-setup.ts`) and helpers.

```bash
E2E_CLEANUP=1 pnpm guide:screenshots
```

- It builds one `test` Event named "Testville Open 2099". It never publishes it and never changes
  its kind. It imports the invented roster in `tests/guide/fixtures/guide-roster.csv` through the
  import screen, plays the Pools and a bracket to a champion, drives one bout on the scoring pad
  through its states (running, paused, penalties, corrections, offline, ended), plays a double
  elimination and draws a Swiss round, and saves 26 PNGs to
  `apps/web-marketing/src/assets/guide/`. Then it hard-deletes the Event, even after a failure.
- **The import links, it never duplicates.** Deleting the Event leaves its people as profiles, so
  every run after the first finds all 18 as duplicates. The script makes every row link to the
  existing profile, and stops (before committing the import) when not all 18 can link. Earlier
  versions created them anew: about 90 invented profiles were left on the stack that way.
- `E2E_CLEANUP=1` also deletes the throwaway Event that `global-setup.ts` creates.
- It writes to the stack that `E2E_BASE_URL` names. Re-run it when a screen the guide shows
  changes, and look at every PNG before committing: English UI, no real person.

## Status

| #   | Flow                                    | Spec                                  | State                                                    |
| --- | --------------------------------------- | ------------------------------------- | -------------------------------------------------------- |
| 1   | CSV participant import                  | `01-participants-import.spec.ts`      | active                                                   |
| 2   | Create tournament (wizard step 1)       | `02-create-tournament.spec.ts`        | active                                                   |
| 3   | Create event (wizard)                   | `03-create-event.spec.ts`             | active (step 1 + full happy path)                        |
| 4   | Schedule / programme                    | `04-schedule.spec.ts`                 | active (page load + generate)                            |
| 5   | Referee auto-assign board               | `05-referee-board.spec.ts`            | active                                                   |
| 6   | Offline scoring sync (PWA)              | `06-offline-sync.spec.ts`             | active                                                   |
| 7   | Populate rich demo event                | `07-populate-event.spec.ts`           | opt-in (`E2E_POPULATE=1`); see above                     |
| 8   | Offline scoring on a custom ruleset     | `08-offline-custom-ruleset.spec.ts`   | active                                                   |
| 9   | Double-elimination playthrough          | `09-double-elim.spec.ts`              | opt-in (`E2E_DOUBLE_ELIM=1`); see above                  |
| 10  | Scoring-pad server contract             | `10-scoring-pad.spec.ts`              | opt-in (`E2E_SCORING_PAD=1`)                             |
| 11  | League season                           | `11-league.spec.ts`                   | opt-in (`E2E_LEAGUE=1`); see above                       |
| 12  | Exports + HEMA Ratings bundle           | `12-exports.spec.ts`                  | opt-in (`E2E_EXPORTS=1`); see above                      |
| 13  | Subject export + deletion requests      | `13-privacy.spec.ts`                  | opt-in (`E2E_PRIVACY=1`); see above                      |
| 14  | Referee compensation                    | `14-compensation.spec.ts`             | opt-in (`E2E_COMPENSATION=1`); see above                 |
| 15  | Public site on real data                | `15-public-site.spec.ts`              | opt-in (`E2E_PUBLIC_SITE=1`); see above                  |
| 16  | The pad's other buttons + the clock     | `16-pad-ui.spec.ts`                   | opt-in (`E2E_PAD_UI=1`); see above                       |
| 17  | Archive export → restore round-trip     | `17-archive-restore.spec.ts`          | opt-in (`E2E_ARCHIVE=1`); see above                      |
| 18  | Staff PIN login + the staff rules       | `18-staff-pad.spec.ts`                | opt-in (`E2E_STAFF=1`); see above                        |
| 19  | Workshops: seats, waitlist, staff       | `19-workshops.spec.ts`                | opt-in (`E2E_WORKSHOPS=1`); see above                    |
| 20  | Schedule generator invariants           | `20-schedule.spec.ts`                 | opt-in (`E2E_SCHEDULE=1`); see above                     |
| 21  | Referee qualification + availability    | `21-referee-assign.spec.ts`           | opt-in (`E2E_SCHEDULE=1`); see above                     |
| 22  | Swiss rounds, auto-advance, the cut     | `22-swiss.spec.ts`                    | opt-in (`E2E_SWISS=1`); see above                        |
| 23  | Swiss seeding refusals + set-sides      | `23-swiss-seeding.spec.ts`            | opt-in (`E2E_SWISS=1`); see above                        |
| 24  | Swiss admin route + public tab render   | `24-swiss-public.spec.ts`             | opt-in (`E2E_SWISS=1`); see above                        |
| 25  | Swiss archive + HEMA Ratings labels     | `25-swiss-data.spec.ts`               | opt-in (`E2E_SWISS=1`); see above                        |
| 26  | Print pack route builds its document    | `26-print-pack.spec.ts`               | always                                                   |
| 27  | Platform tier sweep + the console       | `27-super-admin.spec.ts`              | opt-in (`E2E_SUPER_ADMIN=1`); see above                  |
| 28  | Live control room + its realtime        | `28-live-control-room.spec.ts`        | opt-in (`E2E_LIVE_BOARD=1`); see above                   |
| 29  | League across several events            | `29-league-multi-event.spec.ts`       | opt-in (`E2E_LEAGUE=1`); see above                       |
| 30  | AI keys, budgets, kill-switches         | `30-ai-settings.spec.ts`              | opt-in (`E2E_AI=1`); see above                           |
| 31  | AI generation against a real provider   | `31-ai-generation.spec.ts`            | opt-in (`E2E_AI=1` + key); **spends**                    |
| 32  | Organiser AI tools + their pages        | `32-ai-organiser-tools.spec.ts`       | opt-in (`E2E_AI=1` + key); **spends**                    |
| 33  | Check-in desk, gear table, passes       | `33-staff-desk.spec.ts`               | opt-in (`E2E_STAFF=1`); see above                        |
| 34  | Bracket seeding drift, all 4 states     | `34-seeding-drift.spec.ts`            | opt-in (`E2E_DRIFT=1`); see above                        |
| 35  | Pool forfeit cascade + re-record        | `35-forfeit-cascade.spec.ts`          | opt-in (`E2E_FORFEIT=1`); see above                      |
| 36  | Un-completing a bracket match           | `36-uncomplete-cascade.spec.ts`       | opt-in (`E2E_UNCOMPLETE=1`); see above                   |
| 37  | The api-failure seam, `/admin` consoles | `37-api-failure-seam.spec.ts`         | needs super-admin; skips without it                      |
| 38  | The api-failure seam, org + public      | `38-api-failure-seam-org.spec.ts`     | always                                                   |
| 39  | The tablet's presses, sent twice        | `39-late-presses.spec.ts`             | opt-in (`E2E_SCORING_PAD=1`); see `16`                   |
| 40  | A whole bout with no network            | `40-offline-bout.spec.ts`             | active; see `16`                                         |
| 41  | "Next match" with no network            | `41-next-bout-no-network.spec.ts`     | opt-in (`E2E_STAFF_URL`)                                 |
| 42  | Swiss pairings follow the status        | `42-swiss-status.spec.ts`             | opt-in (`E2E_SWISS=1`), it runs with `22`                |
| 43  | Protests, settings to TV                | `43-protests.spec.ts`                 | opt-in (`E2E_PROTESTS=1`); see below                     |
| 44  | Desk and gear screens, tapped           | `44-desk-screens.spec.ts`             | opt-in (`E2E_STAFF=1`), it runs with `33`                |
| 45  | Forfeit rules set on screen, audited    | `45-forfeit-settings.spec.ts`         | opt-in (`E2E_FORFEIT=1`), runs with `35`                 |
| 46  | Join an Event from a Workshop page      | `46-workshop-join.spec.ts`            | opt-in (`E2E_WORKSHOP_JOIN=1`) + the fighter accounts    |
| 47  | FightBook between two fighters          | `47-fightbook.spec.ts`                | opt-in (`E2E_FIGHTBOOK=1`) + the fighter accounts        |
| 48  | Connect Claude, then disconnect it      | `48-mcp-connector.spec.ts`            | needs fighter A; skips without it                        |
| 49  | A team Tournament to its champion       | `49-team-tournament.spec.ts`          | opt-in (`E2E_TEAM_TOURNAMENT=1`); see above              |
| 50  | A team's named members and rule 8       | `50-team-members.spec.ts`             | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 51  | One person in two places on the board   | `51-schedule-person-clash.spec.ts`    | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 52  | Who is on the piste in a team bout      | `52-team-lineup.spec.ts`              | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 53  | The swap rule, and its cue offline      | `53-team-swap.spec.ts`                | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 54  | Survivor: a team out ends the bout      | `54-team-survivor.spec.ts`            | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 55  | A team's public page and who scored     | `55-team-page.spec.ts`                | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 56  | The team lines on the hall TV           | `56-team-tv.spec.ts`                  | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 57  | A blind line-up, entered and revealed   | `57-team-blind-lineup.spec.ts`        | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 58  | A series of duels, pad to public page   | `58-team-duels.spec.ts`               | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 59  | Team rules, from the tab to the pad     | `59-team-rules.spec.ts`               | opt-in (`E2E_TEAM_TOURNAMENT=1`), `E2E_HEMA_SNAPSHOT`    |
| 60  | The women rule and who may read it      | `60-team-women.spec.ts`               | opt-in (`E2E_TEAM_TOURNAMENT=1`), fighter accounts       |
| 61  | A weapon label per seat, tab to TV      | `61-team-seat-weapons.spec.ts`        | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 62  | A team out of its Tournament            | `62-team-out.spec.ts`                 | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 63  | The stored fill and the size refusals   | `63-bracket-fill-and-size.spec.ts`    | opt-in (`E2E_BRACKET_FILL=1`); see above                 |
| 64  | A Pool writer and an entrant who is out | `64-pool-writers-out.spec.ts`         | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 65  | Seating, and the "In the bracket" mark  | `65-bracket-seating.spec.ts`          | opt-in (`E2E_BRACKET_FILL=1`); see above                 |
| 66  | A referee whose name enters a bout      | `66-referee-names-arrive.spec.ts`     | opt-in (`E2E_NAME_ARRIVALS=1`); see above                |
| 67  | Two pool rounds, settings to ranking    | `67-pool-rounds.spec.ts`              | opt-in (`E2E_POOL_ROUNDS=1`); see above                  |
| 68  | Two pool rounds with levels, to bracket | `68-pool-tiers.spec.ts`               | opt-in (`E2E_POOL_TIERS=1`); see above                   |
| 69  | Each format card, wizard to phases      | `69-format-cards.spec.ts`             | opt-in (`E2E_FORMAT_CARDS=1`); see above                 |
| 70  | The multi-weapon relay, its three ends  | `70-team-multi-weapon-format.spec.ts` | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 71  | An Armoury call, rolled three ways      | `71-team-armoury.spec.ts`             | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 72  | Seven people drawn into two teams       | `72-team-draw.spec.ts`                | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 73  | A team Tournament of two pool rounds    | `73-team-pool-rounds.spec.ts`         | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 74  | A team round with levels and a move-up  | `74-team-pool-levels.spec.ts`         | opt-in (`E2E_TEAM_TOURNAMENT=1`), runs with `49`         |
| 75  | The public app with no network          | `75-public-no-network.spec.ts`        | opt-in (`E2E_PUBLIC_SITE=1`), runs with `15`             |
| 76  | An organiser logs out with no network   | `76-sign-out-no-network.spec.ts`      | the next app opened, hers or the public one, is nobody's |

Every spec in the table above runs — there are no `test.fixme` flows left. The
opt-in ones are gated on their env flag, and a few also need more, as the table says: the AI key
of `31` and `32`, the fighter accounts of `46`, `47` and `60`, `E2E_HEMA_SNAPSHOT` of `59`.
The prod workflow (`.github/workflows/e2e-prod.yml`) is **manual dispatch only**: its nightly
schedule has been off since 2026-11-01, so nothing runs these specs unless someone starts it. It
sets every flag but
one: `07` is excluded on purpose. `41` also needs the repository variable `E2E_STAFF_URL`
(the staff app's own address), and skips until it is set. `59` also needs `E2E_HEMA_SNAPSHOT`
besides its flag, and the workflow does not set it, so `59` skips there: it cannot pass against
production, whose HEMA Ratings snapshot is the real one (see "Team rules, from the tab to the pad").

`31` also needs more than its flag: `E2E_AI_PROVIDER` + `E2E_AI_KEY`, which are opt-in by
**secret** rather than by flag precisely because setting them means every workflow run bills
tokens.
