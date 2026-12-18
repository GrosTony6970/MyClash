# Pool rounds for team Tournaments, part 2 (levels, reserves, "move up") — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team Tournament plays a round with levels (Upper and Lower Pools), ranks Upper teams
above Lower ones after it, gives the seat of a team that left to a reserve team, and moves the best
Lower team up into an Upper seat, as an individual Tournament does today.

**Architecture:** One writer per job (ruling 1430). The three seat writers of 0316, 0318 and 0321
find a seat and its bouts by the entrant's id in all four side columns (an id is a Registration's or
a team's, never both: `pool_members_one_entrant`, 0282), and check the reserve in both entrant
tables: a Tournament holds one kind (`entrant_kind_holds`), so only its own table can answer. The level of each seat (`tiersOfRounds`) and the reserve's seat
and out reads key by side key. The words that say "Fighter" on the Pools page get a team twin.

**Tech Stack:** Postgres 17 (plpgsql/sql migration), NestJS API (vitest), Next.js web-admin
(vitest + RTL), `@myclash/i18n`, Playwright e2e on the isolated stack.

**Spec:** `docs/superpowers/specs/2026-12-18-team-pool-rounds-design.md`, "Levels, reserves and
move up (part 2)", "The screens and the words", "Done when" 9-11 (rulings 1427, 1431, 1435). Part 1's
plan, `docs/superpowers/plans/2026-12-18-team-pool-rounds.md`, is the form this one follows.

## What the recon found (2026-12-18, tip `9d57c6daf`)

Fighter-only today, on the path of a team round with levels or a reserve:

| Where                                                                                              | What it does wrong for a team Tournament                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pool_seat_replace_refusal` (0318:26-64)                                                           | finds "her bouts" by `red/blue_registration_id`: a team's started bout is never `started`                                                                                                                                                                                                                                                                                                                               |
| `replace_pool_seat` (0316:77-155)                                                                  | finds the seat and bouts by Registration; checks the reserve in `registrations`: a team is always `gone`, then `taken`                                                                                                                                                                                                                                                                                                  |
| `move_up_pool_seat` (0321:28-82)                                                                   | finds both seats by `registration_id`: a team is always `gone`                                                                                                                                                                                                                                                                                                                                                          |
| `tiersOfRounds` (`pool-standings/pool-tiers.ts:21-43`)                                             | keys levels by `registration_id`: a team row has no `tier`, so the ranking does not put Upper above Lower (so the final places mix the levels), the cut line (`cut-line.ts:55-64`), the overall table and the "way back" seats (`last-round-seeding.ts:75, 92-95`) find no Upper team, and the reserve order (`reserve.service.ts:57`) is empty. (`last-round-seeding.ts:52` reads the Pool's own tier: already right.) |
| `ReserveService.nextReserve` (`reserve.service.ts:197`)                                            | reads out entrants as `'individual'`                                                                                                                                                                                                                                                                                                                                                                                    |
| `seatsIn` (`reserve.service.ts:287-307`)                                                           | reads seats by `registration_id`: every seated team looks free                                                                                                                                                                                                                                                                                                                                                          |
| `ReserveButton.tsx:20-25`, `round-actions.ts:103-146`, `RoundPanel.tsx:205`, `RoundNotices.tsx:50` | 12 Pools page messages say "Fighter(s)" to a team organiser (4 deferred from part 1)                                                                                                                                                                                                                                                                                                                                    |
| `FormatFields.tsx:27, 31, 139`, `TiersFields.tsx:90`, `useTournamentFormat.ts:38, 40`              | 6 format-screen words say "Fighter(s)": the two level sizes, two rules of the cuts, two ranking cards                                                                                                                                                                                                                                                                                                                   |

Already kind-aware, no change: `seatWordsOf` and `tellRoundDrawn` (both side columns; the notice
after a reserve reads the kind), `BoutWritesService.replaceSeat`'s out follow (`tournamentScope`),
`prepare_pool_round` and `write_pool_round` (levels, 0320/0327), `draw-into.ts` (levels per Pool),
`countBracketEntrants` (`entrant-reads.ts:208`), `my-team-seats.ts` (the last round's Pool and level),
`round-states.ts:211` (counts seats, any column).

## Global Constraints

- Hard rule 4: the migration keeps RLS as it is; each function stays `security invoker`,
  `set search_path = public, pg_catalog`, execute revoked from `public, anon, authenticated`,
  granted to `service_role`.
- Hard rule 6: every new string EN + FR (FR with the straight apostrophe), whole keys, no composed
  key; `pnpm --filter @myclash/i18n test` run directly; rebuild `@myclash/i18n` after editing it.
- Hard rule 9: one task = one commit, message written to a file, `git commit -F`.
- Hard rule 10: each "Done when" 9-11 item has its test; each guarding test seen red by a break
  that models the old bug, the break proven landed, the bytes restored.
- Migration number = max + 1 at build time (0328 if nothing landed meanwhile).
- An individual Tournament changes in nothing (anti-goal): every individual probe and test stays
  green unchanged.
- A team seat never holds a Registration, a team bout never names one (anti-goal); a reserve of the
  other kind is `taken`, never a 500.
- Database behaviour is proven by the probes (`db-probes.sh`, `db-break.mjs`), never by
  `packages/db/test` alone.
- Mocks ignore `.select()` columns and `.rpc()` arguments: every changed select string and rpc
  payload is asserted as a literal.
- `scripts/side-readers-ledger.json`: each reader made kind-aware flips `individual-only` →
  `side-key` and drops "teams: … slice 6 part 2 (ruling 1435)" from its `why`, with its new `hits`,
  in the task that changes it (spec "The record").
- A replaced team bout is a new bout: the old one's line-ups (0296), order (0301) and Armoury
  weapons and rolls (0325) go with it, for both teams, as at a re-fill (0300) and as 0325 item 6
  rules for a pair that changes. The plan builds that, and the report to the operator says so.

## Review Focus

1. **A reserve team that is out** (taken out after round 1, `teams.out_status` set): never offered
   by "Replace", and `taken` if sent anyway. Tests in Task 1 (probe) and Task 3 (offer).
2. **A team that left after the draw**: MyClash forfeited its Pool bouts by itself
   (`auto_created`): "Replace" is allowed; a forfeit or card recorded by hand refuses it. Probe in
   Task 1.
3. **A Registration id sent as the reserve of a team Tournament** (a stale or forged request):
   `taken`, no seat written, never the 500 of `matches_sides_same_kind` (0282:96-98). Probe in
   Task 1, break (i).
4. **"One common table" way back for teams**: the common order ignores the level, as for Fighters;
   the reserve of a Lower seat comes from it. Test in Task 2 (ranking) and Task 3 (reserve order).
5. **"At random" inside levels for teams** (spec "At random": it applies inside each level): no team
   crosses from Upper to Lower by the shuffle. Test in Task 2.

---

### Task 1: The database gives a team's seat to a reserve team, and moves a Lower team up

**Files:**

- Create: `packages/db/migrations/0328_team_pool_seats.sql`
- Create: `scripts/lib/pool-seat-team-probe.mjs` (team cases; `pool-seat-reserve-probe.mjs` is at
  324 lines)
- Modify: `scripts/db-cascade-probe.mjs` (import, the case list, `EXPECTED_CHECKS`, the header list)
- Create: `packages/db/test/team-pool-seats.test.ts` (0328's text)
- Modify: `scripts/side-readers-ledger.json` (0316, 0318, 0321 lines; the new files)

**Interfaces:**

- Produces: `replace_pool_seat(p_phase, p_out, p_in, p_match_rules)`,
  `pool_seat_replace_refusal(p_phase, p_out)`, `move_up_pool_seat(p_phase, p_out, p_up, p_in,
p_match_rules)`: signatures, answers and their order unchanged; `p_out`, `p_up`, `p_in` are
  entrant ids of the Tournament's kind.

- [ ] **Step 1: Write the probe cases** (`poolSeatTeamCases`, on `drawWorld(q, event, slug, { kind:
    'team' })` and `planOf` from `pool-round-draw-world.mjs`, modelled on
      `pool-seat-reserve-probe.mjs` and `pool-move-up-probe.mjs`; each rolled back unless named):
      Cases marked (GbC) are green by construction on today's code: kept as the record, each named with
      the break that turns it red or "none".
  - **replace**: round 2 drawn, Pool 5 = teams Ann v Ben (on Piste 1 at 13:30 with a referee). Ann
    is taken out first (`out_status = 'withdrawn'`, `out_since`) and her bout forfeited by MyClash
    (`match_forfeits`, `forfeiting_team_id = ann`, `auto_created = true`), as the individual probe
    does. `replace_pool_seat(r2, ann, cleo, copy)` = `done`; Pool 5's seats are Cleo and Ben by
    `team_id`, every `registration_id` null; its bout is a NEW id with `red_team_id` or
    `blue_team_id` = Cleo, both Registration columns null, the same `lice_id`, `scheduled_at` and
    referee duty; the old id, its forfeit and its `match_weapons` rows are gone (a pair that
    changes loses its weapons, 0325 item 6; the new bout has no live `match_weapons`).
  - **taken**: a reserve team with `out_status = 'withdrawn'` (break (f)); a seated team, Ben
    (break (h)); a Registration id (break (i): drop the reserve check's `tournament_id` filter, and
    the bout insert fails 23514 on `matches_sides_same_kind`, 0282:96-98). Each answers `taken`;
    nothing written.
  - **gone**: a team with no seat in the round answers `gone` (GbC: the read matches no row either
    way; none).
  - **refusal**: Ann's bout with `started_at` set → `pool_seat_replace_refusal` = `started`, and
    `replace_pool_seat` answers `started` (break (a)); a live hand forfeit (`forfeiting_team_id =
ann`, `auto_created = false`) → `forfeit_recorded` (break (a)); every bout completed →
    `round_over` (GbC: the check reads the whole phase, 0318:47-51; none).
  - **race**: on committed rows, a pad's Start of Ann's bout held open while `replace_pool_seat`
    runs: the replace waits, then answers `started` (the twin of `reserve-race-start`,
    `pool-seat-reserve-probe.mjs:263-304`, through `raced`; break (g)).
  - **move up**: Pool 5 Upper Ann v Ben, Pool 6 Lower Cleo v Dan, a fifth team Eve inserted at home
    (`drawWorld` has four names, `pool-round-draw-world.mjs:15`; as `moveUpWorld` adds Eve,
    `pool-move-up-probe.mjs:42-45`, with a team). `move_up_pool_seat(r2, ann, cleo, eve, copy)` =
    `done`: seats `Pool 5:ben, Pool 5:cleo, Pool 6:dan, Pool 6:eve` by `team_id`; each bout a new id
    naming teams (break (e)). Ben named to move up → `not_tiers`; Cleo's Lower bout started →
    `up_started` and nothing written.
  - **levels**: a team round 2 prepared with an Upper and a Lower Pool, drawn by
    `write_pool_round` with teams in both and each Pool's `tier` in the writes (`planOf` writes
    none, and 0327 sets `tier = w->>'tier'`): every seat holds `team_id`, each Pool keeps its
    `tier` (GbC since 0327; none; the record of "Done when" 9's probe).
  - The individual cases of both old probes run unchanged.
- [ ] **Step 2: Run the probes, see the team cases fail**
      Run: `bash C:/Users/Tony/.claude/plans/multi-weapon-tools/db-probes.sh <out>`
      Expected: replace and move-up answer `gone`; the refusal answers null where `started` is
      wanted; `EXPECTED_CHECKS` short by the new count.
- [ ] **Step 3: Write `0328_team_pool_seats.sql`**: `create or replace` the three functions from
      their last bodies (0318 for the refusal, 0316 for `replace_pool_seat`, 0321 for the move-up):
  - every "her bouts" and "her seat" read, the pad-Start lock of `replace_pool_seat` (0316:103-105,
    `for update`) included, matches `p_out` (or `p_up`) against both kinds' columns
    (`p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id)`,
    `p_out in (pm.registration_id, pm.team_id)`): no kind branch, as ids never collide across the
    two tables;
  - `replace_pool_seat` checks the reserve with no kind read: `exists` a Registration of the
    Tournament still in (as today) `or exists` a team of the Tournament with `out_status is null`.
    A Tournament holds one kind of entrant (`entrant_kind_holds`, 0281:207-217), so only the
    right table can answer yes; "already sits in the round" matches both seat columns;
  - the new bout and the seat update swap `p_out` for `p_in` in whichever column holds it
    (`case when old.red_team_id = p_out then p_in else old.red_team_id end`, and the same for the
    other three columns; the seat's two columns likewise);
  - comments, grants and `notify pgrst` as 0316/0318/0321; the header tells Lyon's story (a team
    leaves round 2, the reserve team takes its bouts; an Upper team leaves, the best Lower team moves
    up). Re-check the max migration number first.
- [ ] **Step 4: Write `team-pool-seats.test.ts`** over 0328's text: the four-column bout match in
      the refusal, the replace and its `for update` lock; the two-column seat match in all three;
      the `teams` reserve check with `out_status is null`; the grants of the three functions.
- [ ] **Step 5: Run the probes and `pnpm db:review`**: all green, `EXPECTED_CHECKS` matches; the
      individual probe cases unchanged.
- [ ] **Step 6: Falsify** with `db-break.mjs` (a `db-break-6.2.mjs` cases file): (a) the refusal's
      bouts by Registration only → the team `started` case red; (b) the seat read of
      `replace_pool_seat` by Registration only → team replace `gone`, red; (c) the reserve check in
      `registrations` only → team replace `taken`, red; (d) the bout rewrite on Registration columns
      only → team bout sides red; (e) the move-up's seat reads by Registration only → team move-up
      `gone`, red; (f) the `teams` check without `out_status is null` → the out reserve case red;
      (g) the pad-Start lock on the Registration columns only → the race case red; (h) "already
      sits in the round" on `registration_id` only → the seated-Ben case red (23505 on
      `pool_members_pool_team_key`, 0282:75-76); (i) the reserve check without its `tournament_id`
      filter → the Registration-id case red (23514).
- [ ] **Step 7: Ledger**: add 0328, `pool-seat-team-probe.mjs`, `team-pool-seats.test.ts`; the 0316,
      0318, 0321 lines and the two old probes' lines say "since 0328 the writer seats either kind"
      (they stay `individual-only`: their own text names Registrations; 0328 is `side-key`).
      Run `node scripts/check-side-readers.mjs`.
- [ ] **Step 8: Commit** `feat(db): a reserve team takes a seat, a Lower team moves up (rulings 1427, 1430)`.

### Task 2: Levels rank teams: Upper above Lower, and the bracket after

**Files:**

- Modify: `apps/api/src/modules/pool-standings/pool-tiers.ts:7-43`, `pool-tiers.test.ts`
- Modify: `apps/api/src/modules/pool-standings/pool-rounds.fixtures.ts` (a `kind` for
  `roundsWorld`: team seats, bouts and winners in the team columns),
  `pool-rounds.service.test.ts` (or `pool-rounds.service.team.test.ts` if the file would pass 400)
- Modify: `apps/api/src/modules/phases/pool-rounds/draw-round.levels.test.ts` (or the team test
  `draw-round.team.test.ts`), `apps/api/src/modules/phases/last-round-seeding.test.ts`
- Modify: `scripts/side-readers-ledger.json` (`pool-tiers.ts`)

**Interfaces:**

- Produces: `tiersOfRounds(db, phaseIds)` unchanged in signature; its maps are keyed by side key
  (`sideKey(registration_id, team_id)`, `@myclash/types`).

- [ ] **Step 1: Tests**:
  - `tiersOfRounds` over team seats (`team_id` set, `registration_id` null) answers each team's
    level; the select literal is `'id, registration_id, team_id, pools!inner(tier, phase_id)'`.
  - `rankingAfter` of a team Tournament, round 2 with levels (`roundsWorld` with `kind: 'team'`,
    the "a round with levels" story with teams): rows `['chloe', 'anna', 'dan', 'ben']` with tiers
    `['upper', 'upper', 'lower', 'lower']`; with `common`, `commonRows` ignores the level (Review
    Focus 4).
  - `lastRoundSeeds(after, 4)` (`last-round-seeding.ts:56`) and `lastRoundSeating(after, { seatCount:
4, seedingMode: 'overall', … })` (`:157`) over those team rows: "places only" seeds the Upper
    teams alone; "seats: 1" gives the best Lower team the last seed (spec "Done when" 9: "by places
    only or by the way back"; GbC on rows that carry tiers: the red is in `rankingAfter`).
  - `overallTable('t-1', 2)` of the team world shows Upper first (`places`) or one table
    (`common`), and the cut line of a team round reads the levels (`cut-line.ts:55-64`).
  - `roundsWorld` with `kind: 'team'`: `tournamentRow` (`pool-rounds.fixtures.ts:89-95`) gains
    `entrant_kind`, seats embed `teams` (the form of `pool-standings.team.test.ts`).
  - A team round 2 with levels drawn `how: 'random'` (`drawWorld`-style fixture of
    `draw-round.fixtures.ts`, `kind: 'team'`): every Upper team of the field sits in an Upper Pool,
    every Lower team in a Lower Pool (Review Focus 5).
- [ ] **Step 2: Run** `pnpm --filter @myclash/api exec vitest run src/modules/pool-standings
    src/modules/phases/last-round-seeding.test.ts src/modules/phases/pool-rounds`: the
      `tiersOfRounds` and `rankingAfter` team tests red; the seeding and random tests green by
      construction (they take rows with tiers), kept as the record of 9.
- [ ] **Step 3: Implement**: select `team_id` too; key each seat by `sideKey`; the docstring says
      "by round, then entrant (side key)".
- [ ] **Step 4: Run**: green; the individual tests of these files unchanged.
- [ ] **Step 5: Falsify**: the key back to `registration_id` → the team `tiersOfRounds`,
      `rankingAfter`, `overallTable` and cut-line tests red; `team_id` dropped from the select → the
      literal red. Ledger: `pool-tiers.ts` flips `individual-only` → `side-key`.
- [ ] **Step 6: Commit** `fix(pool-standings): a team's level counts in the ranking across rounds (ruling 1427)`.

### Task 3: "Replace" and "move up" offer teams

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/reserve.service.ts:190-220, 285-307`
- Create: `apps/api/src/modules/phases/pool-rounds/reserve.service.team.test.ts`
  (`reserve.service.test.ts` is at 399 lines)
- Create: `apps/api/src/modules/phases/pool-rounds/reserve.service.fixtures.ts`: `World`,
  `tablesOf`, `world` moved out of `reserve.service.test.ts:~40-130` so both test files share them;
  `tablesOf` gains a `tournaments` table (`{ id, entrant_kind }`, `w.kind ?? 'individual'`), and team
  worlds seat `team_id`. Today the world has no `tournaments` row: `storedKindOf` would answer 404
  in every individual test. Exclude the file in `apps/api/tsconfig.build.json`.
- Modify: `scripts/side-readers-ledger.json` (`reserve.service.ts`)

**Interfaces:**

- Consumes: `storedKindOf(db, tournamentId)` (`phases/entrant-reads.ts:109`),
  `outSinceByEntrantOf(db, t, kind)`, `sideKey`; Task 1's functions; Task 2's tiers.
- Produces: `ReserveService.reserveOf` / `replaceSeat` unchanged in signature; `entrantId`,
  `reserveId`, `upId` are team ids for a team Tournament.

- [ ] **Step 1: Tests** (team world: round 2 drawn, Pool 5 teams Ann v Ben; the ranking after
      round 1 Ann, Ben, Cleo, Dan, Eve; Dan out):
  - `reserveOf(pool5, ann)`: reserve Cleo (place 3); the out read is `from('teams')` (assert the
    `not('out_status', 'is', null)` filter), never `registrations`;
  - Cleo out too: reserve Eve, Dan skipped (Review Focus 1);
  - the seat read selects `'registration_id, team_id, pools!inner(phase_id, tier, name)'`, and a
    seated team (Ben) is never the reserve;
  - with levels (Pool 5 Upper Ann v Ben, Pool 6 Lower Cleo v Dan): an Upper seat offers
    `moveUp` Cleo from Pool 6 and reserve Eve; "common" way back: the reserve of a Lower seat is
    read from `commonRows` (Review Focus 4);
  - `replaceSeat(pool5, ann, { reserveId: cleo })` calls `replace_pool_seat` with
    `{ p_phase, p_out: ann, p_in: cleo, p_match_rules }`, and with `upId` calls
    `move_up_pool_seat` with `p_up` (assert the rpc payloads).
- [ ] **Step 2: Run**: red (out read as Registrations, seated teams look free).
- [ ] **Step 3: Implement**: `nextReserve` reads `storedKindOf` and passes the kind to
      `outSinceByEntrantOf`; `seatsIn` selects both columns and keys by `sideKey`; docstrings say
      "entrant" where they said "Registration" for the reads changed.
- [ ] **Step 4: Run** the new file and `reserve.service.test.ts`: green; the individual file's
      cases unchanged (only their world moved to the fixtures file).
- [ ] **Step 5: Falsify**: kind forced to `'individual'` → the out team offered, red; `seatsIn` keyed
      by `registration_id` → Ben offered, red. The rpc payload and `commonRows` reserve cases are GbC
      (`reserve.service.ts:167-173` takes any id): the record of Review Focus 4. Ledger:
      `reserve.service.ts` flips `individual-only` → `side-key`.
- [ ] **Step 6: Commit** `feat(pool-rounds): a reserve team, and a Lower team moving up (ruling 1427)`.

### Task 4: The Pools page speaks of teams

**Files:**

- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.pools.rounds`)
- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/pools/_rounds/round-actions.ts:103-146`
  (`refusalSentence` takes `team`), `ReserveButton.tsx` (a `team` prop; the WAITS twin),
  `useRoundWrites.ts:38`, `RoundPanel.tsx:205`, `RoundNotices.tsx:50` (a `team` prop),
  `pools/page.tsx:892` and `:1012` (pass `team={seatKind === 'team'}` to `RoundNotices` and
  `ReserveButton`)
- Tests: `_rounds/round-actions.refusals.test.ts` (`refusalSentence` with `team`); a new
  `pools/page.pool-rounds.team-words.test.tsx` on `page.pool-rounds.fixtures.tsx` (`kind: 'team'`)
  for the Replace toast, the tie line and the repeated line (`page.pool-rounds.test.tsx` and
  `.tiers.test.tsx` are at 231 lines each, and hold the individual cases that must stay green)

**Interfaces:**

- Produces: `refusalSentence(r, t, fallback, team = false)`: for a team, a code with a twin in
  `organizer.pools.rounds.refusalTeams` reads it; every other code reads `refusal` as today.

- [ ] **Step 1: Tests**: for a team Tournament, "Replace" on a seat whose bout has a hand forfeit
      toasts the `replaceForfeitTeams` words; a 409 `seat_started` reads "A bout of this team has
      started: the seat can no longer change."; the tie line reads `tieWaitsTeams`; the repeated
      line `repeatedTeams`; a draw refused `tie_at_cut` and a prepare refused `pool_size_below_two`
      (through `useRoundWrites`) toast the team sentences; for an individual Tournament every one of
      them reads as today.
- [ ] **Step 2: Run** `pnpm --filter @myclash/web-admin exec vitest run <the files>`: red.
- [ ] **Step 3: Implement** the keys (EN below; FR twins of the existing FR sentences, with
      "équipe"), then the `team` plumbing. Rebuild `@myclash/i18n`; run its test directly.
  - `tieWaitsTeams: 'Teams are level for the last places: pick which goes on first.'`
  - `repeatedTeams: 'Bouts between teams that already met: {count}.'`
  - `replaceForfeitTeams: 'A forfeit or a card was recorded by hand on a bout of {name}. Take it back first, then take the team out on the Teams page.'`
  - `refusalTeams.tie_at_cut`: as `tieWaitsTeams`;
    `pool_size_below_two: 'Too many Pools for the teams: a Pool would have fewer than 2.'`;
    `seat_gone: 'This team has no seat in the round any more.'`;
    `seat_started: 'A bout of this team has started: the seat can no longer change.'`;
    `seat_forfeit_recorded: 'A forfeit or a card was recorded by hand on a bout of this team: take it back first.'`;
    `move_up_gone: 'The Lower team has no seat in the round any more. Read the round again.'`;
    `move_up_out: 'The Lower team left the Tournament: it can no longer move up.'`;
    `move_up_started: 'A bout of the Lower team has started: it can no longer move up.'`;
    `move_up_forfeit_recorded: 'A forfeit or a card was recorded by hand on a bout of the Lower team: take it back first.'`
- [ ] **Step 4: Run**: green; `node scripts/check-complexity.mjs`; re-point a moved line of
      `pools/page.tsx` with `baseline-audit.mjs`.
- [ ] **Step 5: Falsify**: `team` not passed to `ReserveButton`, to `RoundNotices`, or by
      `useRoundWrites` to `refusalSentence`; `refusalSentence` ignoring `team`; `RoundPanel` reading
      `tieWaits` for both: each red.
- [ ] **Step 6: Commit** `feat(web-admin): the Pools page speaks of teams in a team round (ruling 1427)`.

### Task 5: The format screens speak of teams at the levels and the ranking cards

**Files:**

- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.tournaments.poolRounds`,
  near `:1245-1290`)
- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_shared/FormatFields.tsx:20-35`
  (the ranking cards' texts by `team`), `:139` (the Upper size), `TiersFields.tsx:85-103` (a `team`
  prop; the Lower size), `useTournamentFormat.ts:37-45, 126` (the rule's twin for a team; grep
  `formatIssues` for any other screen that names a rule, the wizard's step 2 included)
- Tests: the FormatFields / TiersFields / `useTournamentFormat` tests (find them by
  `grep -l "tiers.upper\|RULE_KEYS\|stageFirstText"` in `tournaments/`)

**Interfaces:**

- Consumes: `state.team` (`FormatFields.tsx:85`, part 1).

- [ ] **Step 1: Tests**: for a team Tournament, with levels on, the two size labels read
      "Upper level: teams" and "Lower level: teams"; the ranking cards read the team texts; a save
      refused by `tiers_need_upper` or `round_three_too_many` toasts the team sentence. For an
      individual Tournament each reads as today.
- [ ] **Step 2: Run**: red.
- [ ] **Step 3: Implement** the keys and the `team` reads. EN (FR twins of the FR sentences, with
      "équipes"):
  - `tiers.upperTeams: 'Upper level: teams'`, `tiers.lowerTeams: 'Lower level: teams'`
  - `rule.tiersNeedUpperTeams: 'Levels need a number of teams for the Upper level.'`
  - `rule.roundThreeTooManyTeams: 'More teams cannot go on to round 3 than fought round 2.'`
  - `stageFirstTextTeams: "The average of a team's rounds. Going further always ranks higher."`
  - `scoreFirstTextTeams: "The average of a team's rounds. One that was cut can finish above one that went on."`
    Rebuild `@myclash/i18n`; run its test directly.
- [ ] **Step 4: Run**: green; complexity checked.
- [ ] **Step 5: Falsify**: `team` not passed to `TiersFields`; the rule map ignoring `team`: red.
- [ ] **Step 6: Commit** `feat(web-admin): the format screens speak of teams at the levels (ruling 1427)`.

### Task 6: Levels, a reserve and a move-up on the stack; the docs; the slice closed

**Files:**

- Create: `tests/e2e/74-team-pool-levels.spec.ts` (`E2E_TEAM_TOURNAMENT=1`), helpers of
  `73-team-pool-rounds.spec.ts`, `68-pool-tiers.spec.ts`, `_team.ts`
- Modify: `tests/e2e/README.md` (range `01`…`74`), `docs/ARCHITECTURE.md` ("A round seats either
  kind": levels, reserves and move-up for teams; the "part 2" sentence goes),
  `apps/web-marketing/src/content/guide/{en,fr}/pools.md`
- Move: `docs/superpowers/specs/2026-12-18-team-pool-rounds-design.md` →
  `docs/superpowers/archive/specs/`; delete both plans of slice 6

- [ ] **Step 1: Write the spec**: 8 teams in 2 Pools of 4; format two rounds, cut 4 with levels
      (`lower: 3`, way back "places only"); round 1 fought through the API helpers; round 2 drawn
      on the Pools page: an Upper Pool of 4 teams, a Lower Pool of 3, one team at home. An Upper team
      taken out on the Teams page before its first bout; "Replace" on its seat names the best Lower
      team moving up and the home team taking the Lower seat; confirmed: the Pools show it. Round 2
      fought; the bracket of 4 generated by Pool rank holds the four Upper teams; the final places on
      the public page put every Upper team above every Lower team.
- [ ] **Step 2: Rebuild the stack** (`stack-6-specs.sh` with 74 added; check each exit and the
      containers' creation time), run 74, then 73, 68 (`E2E_POOL_TIERS=1`), 67, 49 (regression).
- [ ] **Step 3: Sanity**: each expectation of 74 broken in turn turns it red (`sanity-74.mjs`).
- [ ] **Step 4: Docs**: ARCHITECTURE and the guide page (EN + FR) say a team round may have levels,
      a reserve team and a move-up.
- [ ] **Step 5: Commit** `test(e2e): spec 74, a team round with levels, a reserve and a move-up`,
      then `docs(pool-rounds): levels, reserves and move up for teams; slice 6 closed` (the spec
      archived, both plans deleted, ARCHITECTURE, the guide).

### Closing part 2

- `code-architecture-reviewer` over the part's commits; fix by TDD; full chain
  (`bash C:/Users/Tony/.claude/plans/wizard-tools/full-chain.sh <out>`); rebase; push to `main`;
  report.
- Named, not fixed (other tracks or out of scope): the API's English `message` of each reserve
  refusal says "Fighter" (the screen reads the code); `people-context.service.ts:578-591`; the round
  simulation never draws at random.
