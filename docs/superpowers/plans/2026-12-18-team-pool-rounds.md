# Pool rounds for team Tournaments, part 1 — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team Tournament plays 2 or 3 pool rounds (everyone goes on or a cut), each round
prepared and drawn as an individual one is, placed balanced, by strength or at random; "at random"
comes to individuals too.

**Architecture:** One writer per job (ruling 1430): `write_pool_round` and every reader of a round
learn the team columns, chosen by the Tournament's `entrant_kind`, through the helpers round 1
already uses (`poolEntrantColumns`, `seatColumns`, `sideKey`). "At random" is a third `how` of the
one pure draw (`drawRound`, `@myclash/rules/scheduling`), seeded; the seed rides in the round's
stored draw (`config_json.draw.seed`) and "Draw again" reads it back (ruling 1436).

**Tech Stack:** Postgres 17 (plpgsql migration), NestJS API (vitest), `@myclash/rules` and
`@myclash/types` (vitest), Next.js web-admin (vitest + RTL), Playwright e2e on the isolated stack.

**Spec:** `docs/superpowers/specs/2026-12-18-team-pool-rounds-design.md` (rulings 1427-1436).
Part 2 (levels, reserves, "move up") gets its own plan after this one ships.

## Global Constraints

- Hard rule 4: the migration keeps RLS as it is; `write_pool_round` stays `security invoker`,
  `set search_path = public, pg_catalog`, execute only for `service_role`.
- Hard rule 6: every new string EN + FR (FR with the straight apostrophe), whole keys, no composed
  key; `pnpm --filter @myclash/i18n test` run directly.
- Hard rule 9: one task = one commit, message written to a file, `git commit -F`.
- Hard rule 10: each "Done when" item of the spec has its test; each guarding test seen red by a
  break (falsify), the break proven landed, the bytes restored.
- Migration number = max + 1 at build time (0327 if nothing landed meanwhile).
- An individual Tournament changes in nothing but the new "at random" (anti-goal).
- A team bout never names a Registration; a team seat never holds one (anti-goal).
- Database behaviour is proven by the probes (`db-probes.sh`), never by `packages/db/test` alone.
- Mocks ignore `.select()` columns: every changed select string is asserted as a literal.
- After editing `@myclash/types` or `@myclash/rules`, rebuild them: consumers read `dist`.
- API DTO change: build the API, `node scripts/check-openapi-drift.mjs --write`, commit
  `schema.ts` with the task.
- `scripts/side-readers-ledger.json`: each reader made kind-aware flips from `individual-only` to
  `side-key` in the task that changes it, with its new `hits`.
- web-admin lint: set state only in a `.then` of an answer.

## Review Focus

1. **A team out before the draw** (withdrawn after round 1): not drawn, not told; the count of the
   round leaves it out. Tests in Task 4 (count) and Task 5 (field), Task 6 (message).
2. **"Draw again" after a change of way** (random, then balanced, then random): only random → random
   reuses the stored seed; any other pair draws a new one. Test in Task 5.
3. **An individual round's "Draw again" on balanced** still draws a new seed, as today. Test in Task 5.
4. **A team member with no account, or a team with no named member**: told nothing, nothing thrown,
   the others told. Test in Task 6.
5. **A team bout that had names, drawn again**: replaced (new id, same piste, time, referees),
   never renamed. Probe in Task 1.

---

### Task 1: The database seats teams in a later round

**Files:**

- Create: `packages/db/migrations/0327_team_pool_rounds.sql`
- Create: `scripts/lib/pool-round-team-probe.mjs`
- Modify: `scripts/db-cascade-probe.mjs` (import, the case list, `EXPECTED_CHECKS`, the header list)
- Create: `packages/db/test/team-pool-rounds.test.ts` (0327's text: the new CHECK without
  `poolrounds`, the function's team columns). `format-phases.test.ts:59-64` and
  `pool-rounds.test.ts:22` read 0322's and 0313's text, which do not change: they stay as they are.

**Interfaces:**

- Produces: `write_pool_round(p_phase, p_seen_drawn_at, p_discard, p_match_rules, p_writes, p_draw)`
  unchanged in signature and in its `p_writes` shape (`members` and `red`/`blue` are entrant ids);
  it writes `pool_members.team_id` and `matches.red_team_id`/`blue_team_id` when the phase's
  Tournament has `entrant_kind = 'team'`, the Registration columns otherwise.

- [ ] **Step 1: Write the probe cases** (`poolRoundTeamCases`, modelled on
      `pool-round-draw-probe.mjs` and `pool-round-draw-world.mjs`; each case its own Tournament,
      rolled back):
  - a team Tournament saved with `poolRounds: 2` and a cut is accepted; one with `start: 'swiss'`
    or `ending: 'double_elim'` is still refused (23514, `tournaments_team_format`);
  - a team round 2 prepared then drawn through `write_pool_round`: every `pool_members` row of
    round 2 has `team_id` set and `registration_id` null; every bout has both team columns set
    and both Registration columns null;
  - a prepared team bout (no names) takes its names in place (same id);
  - a drawn team round drawn again: a bout that had teams gets a NEW id, keeps `lice_id`,
    `scheduled_at` and its `referee_assignments`; the old id is gone;
  - the individual case of the same three writes still passes.
  - `scripts/lib/pool-rounds-probe.mjs:106-109` and `:119-125` assert today that a team
    Tournament of two rounds is refused (created, and switched with its format kept): both flip to
    `refusedBy: null`, and its header (`:15-16`) says so.
- [ ] **Step 2: Run the probes, see the team cases fail**
      Run: `bash C:/Users/Tony/.claude/plans/multi-weapon-tools/db-probes.sh <out>`
      Expected: the CHECK case is refused by `tournaments_team_format`; the seat and bout cases fail on
      their column assertions (the side keys of `matches` are checked at commit, 0237, and a
      rolled-back case never commits: the assertions are the only proof).
- [ ] **Step 3: Write `0327_team_pool_rounds.sql`**: drop and re-add `tournaments_team_format`
      without `poolRounds = 1` (keep the `start` and `ending` terms verbatim from 0322:179-183);
      `create or replace function public.write_pool_round` = 0320's body with: the Tournament's
      `entrant_kind` read once beside `ph`; the seat insert and the two bout inserts naming
      `team_id` / `red_team_id`, `blue_team_id` for a team Tournament (two branches, or dynamic
      column choice by `case`, no `execute`); the "had names" test reading all four side columns; the
      in-place rename setting the columns of the kind. Re-grant as 0320 does. End with the catalog
      check 0322 uses to prove the CHECK landed.
- [ ] **Step 4: Write `team-pool-rounds.test.ts`** over 0327's text (the CHECK's three terms, the
      team columns named in the seat and bout inserts, the four-column "had names" test).
- [ ] **Step 5: Run the probes and `pnpm db:review`**: all green, `EXPECTED_CHECKS` matches.
- [ ] **Step 6: Falsify** with `db-break.mjs`: (a) the old `poolRounds = 1` term put back,
      (b) the seat insert always `registration_id`, (c) "had names" reading only the Registration
      columns. Each turns its case red.
- [ ] **Step 7: Ledger**: `scripts/check-side-readers.mjs` pins every file with side tokens: add
      0327, `pool-round-team-probe.mjs` and `team-pool-rounds.test.ts`; rewrite the `why` of the
      0315-0321 lines and of `reserve.service.ts` ("pool rounds are for individual Tournaments only"
      becomes "teams: rounds in part 1, reserves and levels in part 2, ruling 1435"). Run
      `node scripts/check-side-readers.mjs` directly.
- [ ] **Step 8: Commit** `feat(db): a later pool round seats teams (rulings 1427, 1430)`.

### Task 2: The format allows rounds for teams

**Files:**

- Modify: `packages/types/src/format-cards.ts:54, 140-153`, `packages/types/src/format-cards.test.ts:130-145`
- Modify: `apps/api/src/modules/events/tournament-kind.ts:94-101` (message), its test

**Interfaces:**

- Produces: `teamFormatIssue(format): 'start' | 'ending' | null` (no `'poolRounds'`);
  `TEAM_CARDS = ['pools-single', 'pools-only', 'bracket-only', 'two-rounds-single']`.

- [ ] **Step 1: Tests**: `teamFormatIssue(card('two-rounds-single'))` is `null`; a Custom format
      with `poolRounds: 3` and a cut is `null`; Swiss start and double elimination keep `'start'` and
      `'ending'`; `TEAM_CARDS` equals the list above. API: a team save with 2 rounds is accepted; the
      400 for double elimination says `'A team Tournament runs no Swiss and no double elimination.'`
- [ ] **Step 2: Run** `pnpm --filter @myclash/types test` and the API's `tournament-kind` tests: red.
- [ ] **Step 3: Implement**: drop the `poolRounds` line and its type member; add the card; fix the
      docstring ("and no Custom" goes); the API message as above. Rebuild `@myclash/types`.
- [ ] **Step 4: Run** both: green. `kindColumnsOfSave` keeps a two-round format on a switch to
      team (add that case to its test).
- [ ] **Step 5: Falsify** the `poolRounds` line put back, the card removed: red.
- [ ] **Step 6: Commit** `feat(types): a team Tournament may play pool rounds (ruling 1432)`.

### Task 3: "At random", one seeded shuffle

**Files:**

- Create: `packages/rules/src/scheduling/shuffled-with.ts` (+ export in `scheduling/index.ts`)
- Modify: `packages/rules/src/scheduling/round-draw.ts:25-30, 43-60`, its test
- Modify: `apps/api/src/modules/phases/team-pool-draw.ts:116-125` (its copy goes; it imports),
  `apps/api/src/modules/teams/team-draw.service.ts`, `team-draw-deal.test.ts`,
  `team-draw.service.test.ts` (imports only)

**Interfaces:**

- Produces: `shuffledWith<T>(items: readonly T[], seed: number): T[]` in `@myclash/rules/scheduling`
  (the API's body, moved verbatim: Fisher-Yates over `mulberry32(seed)`);
  `RoundDrawInput['how']: 'balanced' | 'by-strength' | 'random'`.

- [ ] **Step 1: Tests** in `round-draw.test.ts`: `random` with one seed gives the same Pools twice;
      two seeds give different Pools for 12 entrants; `random` deals the entrants sorted by id, then
      `shuffledWith(…, seed)`, as `balanced` deals a ranking (assert the Pools' members equal those of
      `drawRound({...input, how: 'balanced', entrants: shuffledWith(byId(entrants), seed)})` with no
      met pairs and no clubs); the same entrants given in another order draw the same Pools (the order
      is the ids', never the ranking's: a corrected rank moves nobody, ruling 1436); `met` pairs are
      still kept apart under `random`; each Pool still lists its members best first (the `rank` map
      stays the input order's). `shuffled-with.test.ts`: the API's existing expectations moved with it.
- [ ] **Step 2: Run** `pnpm --filter @myclash/rules test`: red.
- [ ] **Step 3: Implement**: `drawRound` sorts the entrants by id and shuffles them with
      `input.seed` when `how === 'random'` (as `team-pool-draw.ts:127-135` does for round 1), then
      starts from the balanced slots; `startSlots` takes only the two placing ways.
      Rebuild `@myclash/rules`. The API imports `shuffledWith` from `@myclash/rules/scheduling`.
- [ ] **Step 4: Run** rules tests and the API's `teams/` and `phases/` tests: green.
- [ ] **Step 5: Falsify**: random ignored (falls to balanced), the shuffle unseeded: red.
- [ ] **Step 6: Commit** `feat(rules): a pool round drawn at random (rulings 1428, 1429)`.

### Task 4: A team round is prepared and read by kind

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/round-context.ts` (select `entrant_kind`)
- Modify: `apps/api/src/modules/phases/entrant-reads.ts:112-190`
- Modify: `apps/api/src/modules/phases/pool-rounds/prepare-round.service.ts:37-40`
- Modify: `apps/api/src/modules/phases/pool-rounds/round-states.ts:30-100, 195-210`
- Modify: `apps/api/src/modules/pool-standings/cut-line.ts:33`
- Modify: `apps/api/src/modules/phases/phases.service.ts` near `:3313-3345` (`listUnassignedEntrants`)
- Tests beside each; `scripts/side-readers-ledger.json`

**Interfaces:**

- Produces: `roundContext(...)` returns `{ format, phases, organizationId, kind: EntrantKind }`
  (`storedKind(row.entrant_kind)`); `stillInIds(db, tournamentId, kind): Promise<string[]>` (teams
  that are in, `readTeamsForDraw`; else the active Registrations) and
  `countStillIn(db, tournamentId, kind): Promise<number>` in `entrant-reads.ts`;
  `countActiveRegistrations` stays for its other callers.

- [ ] **Step 1: Tests**: preparing round 2 of a team Tournament of 8 teams (one out) sizes from 7,
      not 0 (`prepare-round.service.test.ts`); `poolRoundStates` of a team Tournament reads the seats
      by `team_id` and the out teams (assert the select literal
      `'name, sort_order, tier, pool_members(registration_id, team_id), matches(…)'`);
      `countBracketEntrants(db, t, 'team')` of a two-round team Tournament with round 2 drawn counts
      the teams seated in round 2 still in, and before the draw the planned number; the cut line reads
      out teams; `roundContext` asserts `'format_json, entrant_kind, events(organization_id)'`; the
      bracket fill of a two-round team Tournament (`loadPoolSeedingContext`, `phases.service.ts:1462`)
      seeds the 4 teams of round 2 by the ranking across rounds, keyed by team id (spec "Done when" 7).
      `listUnassignedTeams` (`phases.service.ts:3358-3383`) of a team Tournament with round 2 drawn
      answers the teams of round 2's field not seated in round 2, each with `wentOn`, as the individual
      version does (`:3296-3309`): today it reads seats of every round and sends no `wentOn`, so round
      2's list is always empty.
- [ ] **Step 2: Run** the API tests of these files: red.
- [ ] **Step 3: Implement** the kind through each read; seat reads use `poolEntrantColumns(kind)
.member`; out reads `outSinceByEntrantOf(db, t, kind)`.
- [ ] **Step 4: Run**: green; the individual tests of the same files unchanged and green.
- [ ] **Step 5: Falsify** each kind branch to `'individual'`: red. Flip the ledger entries.
- [ ] **Step 6: Commit** `feat(pool-rounds): a team round is prepared and read by kind (ruling 1427)`.

### Task 5: A team round is drawn; "Draw again" keeps the shuffle

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/draw-round.service.ts:60-140`
- Modify: `apps/api/src/modules/phases/pool-rounds/draw-round-reads.ts:33-72`
- Modify: `apps/api/src/modules/phases/pool-rounds/draw-into.ts:13-30, 52-60`
- Modify: `apps/api/src/modules/phases/pool-rounds/pool-rounds.dto.ts:44`
- Modify: `apps/api/src/modules/phases/pool-rounds/round-states.ts:103-116` (`drawRecordOf`
  exported, and it reads `how` and `seed`)
- Modify: `apps/api/src/modules/exports/archive.tables.ts:326-330` (the five `config_json.draw`
  paths again with `map: 'teams'`; ids are UUIDs, so each pass rewrites only its own kind),
  test `archive-pool-rounds.test.ts` (a team round's draw restored names the copy's teams)
- Tests beside each; `packages/api-client/src/generated/schema.ts`; the ledger

**Interfaces:**

- Consumes: `roundContext().kind` (Task 4), `drawRound` with `'random'` (Task 3).
- Produces: `metPairsIn(db, phaseIds, kind)` (pairs over the kind's two bout columns);
  `clubsOf(db, tournamentId, kind)` (an empty map for a team); `DrawAsk.seed?: number` (given: used
  instead of a new `randomInt`); `drawRoundSchema.how: z.enum(['balanced', 'by-strength', 'random'])`.

- [ ] **Step 1: Tests** (`draw-round.service.test.ts`, split into a fixtures file first if it
      passes 400 lines):
  - a team round 2 drawn: the write's `p_writes` members are team ids; the field leaves out a
    team out since round 1;
  - "keep met apart" for teams: `metPairsIn` selects `'id, red_team_id, blue_team_id'` (assert
    the literal) and two teams that met are kept apart;
  - `how: 'random'` reaches `drawRound` and is stored in `config_json.draw.how`;
  - "Draw again", stored draw `how: 'random', seed: 42`, sent `how: 'random'`: the ask's seed is 42;
  - "Draw again" with a stored `'random'` and sent `'balanced'`, or stored `'balanced'` and sent
    `'random'`: a new seed (the mocked `randomInt`);
  - an individual "Draw again" on balanced: a new seed, as today;
  - "Draw again" at random, the same field with two ranks swapped by a correction: the same Pools;
  - hard rule 8: `event-commitments.ts` over a round 2 team bout makes each named member of both
    teams busy for its slot (`event-commitments.team-out.test.ts` style); green by construction,
    falsified by dropping round 2's phase from its read.
- [ ] **Step 2: Run**: red.
- [ ] **Step 3: Implement**: the kind through `field` (out by kind), `metPairsIn`, `clubsOf`; the
      seed rule in `drawRound` (service): `dto.again && dto.how === 'random' &&
drawRecordOf(phase).how === 'random'` → `ask.seed = drawRecordOf(phase).seed`. The DTO's `how`.
      Build the API, regenerate the OpenAPI schema.
- [ ] **Step 4: Run**: green, individual tests unchanged.
- [ ] **Step 5: Falsify**: met read on Registration columns; seed reuse removed; seed reused for any
      way; out read as `'individual'`: each red. Flip the ledger entries.
- [ ] **Step 6: Commit** `feat(pool-rounds): a team round is drawn, at random too (rulings 1428, 1436)`.

### Task 6: Each team member is told at the draw, and sees the last round's Pool

**Files:**

- Modify: `apps/api/src/modules/notifications/event-handlers/pool-round-notice.ts` (226 lines:
  split the team half into `pool-round-team-contacts.ts` if it passes 400)
- Create: `pool-round-notice.team.test.ts` (the team cases: `pool-round-notice.test.ts` is at 276
  lines); the ledger
- Modify: the two callers of `seatWordsOf`, `pool-rounds/draw-round.service.ts:84` and
  `pool-rounds/reserve.service.ts:165` (they pass the kind; else "Draw again" reads an empty
  `before` for a team and tells every member again)
- Modify: `apps/api/src/modules/me/my-team-seats.ts:72-89` (`teamPoolNames` reads
  `pools(name, tier, phases(round))` and keeps the last round's, through `lastRoundSeats`,
  `phases/last-round-pool.ts:9-21`, keyed by team id: today the last row wins in no fixed order)
- Modify: i18n EN + FR team twins of `notices.poolRound.*` (`pool-round-texts.ts:32-49`), whole
  keys: "Your team goes on to round {round}: …" and the team's place

**Interfaces:**

- Consumes: `teamRostersOf(db, { teamIds })` (`teams/team-roster-read.ts:100`), its
  `members[].personId`.
- Produces: `seatWordsOf(db, phaseId, kind)` keyed by entrant id over the kind's columns;
  `tellRoundDrawn` reads the kind with the round (`tournaments(entrant_kind, …)`) and, for a team,
  sends each line to every live member of the team (seats and reserves) with an account.

- [ ] **Step 1: Tests**: a team that goes on: each member with an account gets the team's Pool,
      piste and time (one job per member, the same body); a team still in that did not go on: each
      member gets the place; a team out: nobody; a member with no account and a team with no named
      member: no job, nothing thrown, the others told; a new draw tells only the members of teams
      whose seat changed. Assert the select literals of the round read and the seat read. In
      `draw-round.service.test.ts`: on "Draw again" of a team round, the seat read before the write
      selects `pool_members(team_id)`. In `my-team-seats` tests: a team in Pool A of round 1 and Pool
      C of round 2 shows Pool C.
- [ ] **Step 2: Run**: red. **Step 3: Implement.** **Step 4: Run**: green, individual cases green.
- [ ] **Step 5: Falsify**: reserves left out; the out filter removed; the kind read as individual: red.
- [ ] **Step 6: Commit** `feat(notifications): team members are told at a pool round's draw (ruling 1434)`.

### Task 7: The format screens offer rounds to teams

**Files:**

- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_shared/FormatCards.tsx:37`
  (a team gets `TEAM_CARDS` and `'custom'`; its docstring `:21`) and `…/_shared/FormatFields.tsx:55`
  (Custom for a team: no Swiss start, no double elimination offered)
- Modify: `…/tournaments/new/_wizard/Step2Format.tsx:41`,
  `…/tournaments/_components/TournamentVenuesEditor.tsx:109`, `…/pools/page.tsx:171` (the
  format's rounds for both kinds)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (team twins of the cut's
  "Fighters who go on", `organizer.ts:1247`: e.g. `goOnTeams: 'Teams who go on'`)
- Tests: `settings/page.pool-rounds.test.tsx:73` and the FormatFields / FormatCards tests

- [ ] **Step 1: Tests**: a team Tournament's cards include "Two pool rounds"; Custom is offered and
      hides the Swiss starts and double elimination; the wizard and the venues editor show a block per
      round for a two-round team format; the Pools page offers round 2 for a team Tournament; the cut
      reads "Teams who go on" for a team.
- [ ] **Step 2: Run** `pnpm --filter @myclash/web-admin test` on these files: red.
- [ ] **Step 3: Implement.** Rebuild `@myclash/i18n`; run its test directly.
- [ ] **Step 4: Run**: green. **Step 5: Falsify** the three `team ? 1` lines put back, Custom
      hidden again: red. Lint probe if a component is new.
- [ ] **Step 6: Commit** `feat(web-admin): the format screens offer pool rounds to teams (ruling 1432)`.

### Task 8: The round panel: at random, and no club box for teams

**Files:**

- Create: `apps/web-admin/app/org/[slug]/events/[eventId]/pools/_rounds/ChoiceFields.tsx` (moved
  out of `RoundPanel.tsx:347-392`, which is at 392 of 400 lines)
- Modify: `…/pools/_rounds/RoundPanel.tsx` (a `team: boolean` prop; the plan line's team twin),
  `…/pools/_rounds/round-actions.ts` (`DrawChoices['how']` gains `'random'`; a team sends
  `keepClubsApart: false`), `…/pools/page.tsx` (passes `team`)
- Modify: i18n EN + FR: `organizer.pools.rounds.random: 'At random'` / `'Au hasard'`;
  `organizer.pools.rounds.planTeams: 'Teams going on: {teams} · Pools: {pools}'` (FR twin)

- [ ] **Step 1: Tests**: three ways shown for both kinds; "At random" sends `how: 'random'`; for a
      team the "keep clubs apart" box is absent and the body has `keepClubsApart: false`; for an
      individual both boxes, as today; the plan line says "Teams going on" for a team.
- [ ] **Step 2: Run**: red. **Step 3: Implement.** **Step 4: Run**: green.
- [ ] **Step 5: Falsify** (the box shown for a team, `random` not sent): red; lint probe on
      `ChoiceFields.tsx`.
- [ ] **Step 6: Commit** `feat(web-admin): a pool round drawn at random; no club box for teams (rulings 1429, 1433)`.

### Task 9: The Armoury reads the round being fought

**Files:**

- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/armoury/proposed-bouts.ts:53-57`
  (docstring only: the reads hold every round; a Pool whose bouts are all fought offers none, a
  prepared Pool with no names offers none)
- Test: `…/armoury/proposed-bouts.test.ts`

- [ ] **Step 1: Test**: round 1 Pools all completed and round 2 Pools drawn: the first scheduled
      bout of each round 2 Pool is ticked; round 2 prepared (no teams): nothing of it offered.
- [ ] **Step 2: Run**: green already (the reads are by construction); falsify the
      `status !== 'scheduled'` filter and the team-known check: red. Fix the docstring.
- [ ] **Step 3: Commit** `test(armoury): the call picker ticks the next bout of the round being fought (ruling 1434)`.

### Task 10: The whole story on the stack, and the docs

**Files:**

- Create: `tests/e2e/73-team-pool-rounds.spec.ts` (`E2E_TEAM_TOURNAMENT=1`), helpers from
  `_pool-rounds.ts`, `_bracket.ts`, the team helpers of `49-team-tournament.spec.ts`
- Modify: `tests/e2e/README.md` (range `01`…`73`), `docs/ARCHITECTURE.md` (pool rounds; team
  Tournaments), the organiser guide's pool-rounds page (EN + FR)

- [ ] **Step 1: Write the spec**: 8 teams in 2 Pools; format two rounds, 4 go on; round 1 fought
      through the API helpers; round 2 drawn "at random" in the Pools page; its Pool holds 4 teams and
      its bouts name teams; one round 2 team bout scored on the pad like a round 1 one; round 2 fought;
      the bracket of 4 generated by Pool rank; the final places on the public page.
- [ ] **Step 2: Rebuild the stack** (`api-dockerfile.mjs`, `down.sh`, `build.sh`, `up.sh`; check
      each exit and the containers' times), run 73, then 67, 68, 49, 71, 72 (regression).
- [ ] **Step 3: Sanity**: each expectation of 73 broken in turn turns it red (a `sanity-73.mjs`).
- [ ] **Step 4: Docs**: ARCHITECTURE says a round seats either kind and "at random"; the guide page.
- [ ] **Step 5: Commit** `test(e2e): spec 73, a team Tournament of two pool rounds on the stack`
      and `docs(pool-rounds): rounds for teams and at random` (two commits).

### Closing part 1

- `code-architecture-reviewer` over the part's commits; fix; full chain
  (`bash C:/Users/Tony/.claude/plans/wizard-tools/full-chain.sh <out>`); rebase; `git push origin HEAD:main`; report with the builder's calls.
- The spec and this plan stay until part 2 ships; part 2's closing commit archives the spec and
  deletes both plans.
