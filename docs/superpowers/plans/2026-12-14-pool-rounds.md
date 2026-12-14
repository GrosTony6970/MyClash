# Two or three pool rounds (S2 part 2) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An individual Tournament runs one, two or three pool rounds; after each round the organiser's number of Fighters goes on, into Pools she prepared before, and one ranking over the rounds decides the seeds, the final places and the League points.

**Architecture:** Each round is its own `phases` row (`round` 1 to 3), and its Pools go on counting. The stored format (`tournaments.format_json`) says how many rounds there are. One module reads "the Pool phases of a Tournament"; one pure owner in `@myclash/rules` ranks over the rounds and one says who goes on. The preparation, the draw and the reserve are each one database function under the round's lock.

**Tech Stack:** Postgres 17 (triggers, plpgsql), NestJS, `@myclash/rules` (pure), Next.js, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`, all of it but "Levels (S2b)".

## Where this stands

```text
 store      read        rank & decide       around        draw                  edit & tell
 [1]   ─►   [2]   ─►   [3]─►[4]─►[5]─►[6] ─► [7]─►[8] ─► [9]─►[10]─►[11]  ─►  [12]─►[13]─►[14]
                                                                                    │
 docs [23]  ◄─  proof [22]  ◄─  other doors [21]  ◄─  screens [15]─►[16]─►[17]─►[18]─►[19]─►[20]
```

## Global Constraints

- Hard rule 1: the new ranking orders standings; it stores no score. Hard rule 2: no file under `packages/rulesets/src/tf_v1` changes, and `tf_v1.fal2026.test.ts` passes untouched.
- Hard rule 3: the pad's save path gets no new awaited read. Completing a bout asks for a bracket fill only in the format's last round (Task 6), which is less work than today.
- Hard rule 3 too: **a bout that had names never gets other names; a new bout takes its place.** A pad with no network may have started it, and its hits name a bout and a colour, never a Fighter: they would count for somebody else. A prepared bout has no names, and the pad refuses to start it, with no network too (`MatchView.tsx:532-551`), so the first draw may fill it in place.
- Hard rule 8: the draw and the reserve write names into bouts, so migration 0311's trigger notes them and part 1's scan checks the referees. No new referee code.
- Hard rule 4: no new table. New functions are SECURITY INVOKER, `search_path = public, pg_catalog`, execute revoked from `public, anon, authenticated` by name, granted to `service_role`.
- A Tournament with no stored format, and every one-round Tournament, gives the same standings, seeds, codes, exports and screens as before, but for the two faults corrected in Task 4 and the last seats of Task 5.
- Individual Tournaments only: a team Tournament has one round, in the API and in the database.
- Every text in `en` and `fr`. French: « tour de poules », « poule », « piste », « à définir ». English: "pool round", "to be decided".
- No id on a screen, in a notice or in a message for people.
- Next free migration is `0313`. Another track (`feat/multi-weapon`) also plans migrations: read `origin/main` before each one and take the next free number.
- After a migration: `C:\Users\Tony\.claude\plans\wizard-tools\db-probes.sh <out>` (Docker up), green. A new probe file runs only once `scripts/db-cascade-probe.mjs` imports it: that file and its `EXPECTED_CHECKS` (380) change in Tasks 1, 10, 11 and 13.
- A new or changed route: the generated client (`quality:openapi-drift`, after an API build), and `apps/api/src/common/auth/route-authz.test.ts` or `public-routes.test.ts`. A file or function that names a bout's sides: `scripts/side-readers-ledger.json`. A fixture: `apps/api/tsconfig.build.json`.
- A wire shape changes in the same commit as every screen, script and spec that reads it. No commit leaves a screen broken for a later one to repair.
- One task = one commit, through `wizard-tools\finish.sh <message file>`. The full chain runs once, before the push.
- A new file holds at most 400 lines and a new function 50. `phases.service.ts` (3805), `events.service.ts`, `programme.service.ts`, `pools/page.tsx` (1208), `MatchesTab.tsx`, `StandingsTab.tsx` and `schedule/grid.tsx` are in the complexity ledger: new logic goes in new files.
- `API` below is `apps/api/src/modules`; `EV` is `apps/web-admin/app/org/[slug]/events/[eventId]`; `PUB` is `apps/web-public/app/e/[eventSlug]/t/[tournamentSlug]`.

## Calls made in this plan (say so if one is wrong)

1. **The shape of the format is a plain type; its Zod schema is in the API's DTO, pinned to it.** The spec asks for the Zod schema in `@myclash/types`, which holds no Zod (`forfeit-rules.ts` says why). The words the ranking reads (`PoolRound`, `GoOnBy`, `RankingCard`, `RoundCut`) are declared in `@myclash/rules`, which may import nothing, and `@myclash/types` hands them on, as it does `SecondChanceTarget`.
2. **The pick at a tie travels with the draw.** "Draw" stays closed until Marie picked; the draw sends the names, the database stores them with the round, and the audit log has them. A pick that no longer fits the tie (a result was corrected in between) is refused. So nothing has to be cleared.
3. **The two final ranking pages stop calculating.** The API sends the whole final ranking. The spec asks for "the order"; sending the places makes one calculation instead of three.
4. **The Standings tab of round 2, "Overall", shows the ranking that decides who goes on** among that round's Fighters: their averages when the card says "all rounds". "By Pool" shows the round alone. Otherwise the cut line could not sit in the table (Done when 16).
5. **The message at the draw follows the existing choice "Swiss round paired"**, which gets the words "Next round drawn" and covers both. No new switch, no new column.
6. **A round 2 bar that starts before round 1's bar ends** is a warning in "Generate programme", not a refusal.
7. **Deleting round 1's Pools is refused while a later round exists**; making them again is allowed while nothing later is drawn (spec, call 9).
8. **"Draw again" and "Replace" write new bouts in place of the old ones**, on the same piste, time and referees, inside their one write. The spec says "puts those bouts back first" and "the same bouts": the screens show the same thing. But putting bouts back one by one could stop half-way and leaves their old forfeits on them, and a kept bout could get the hits of a pad that was offline (hard rule 3, above). The old bouts go with everything recorded on them, as with "Generate Pools".
9. **A reserve who takes a seat is told too**, with the words of the draw. The spec speaks of the draw only.
10. **"Draw again" on the last round is not refused when the bracket is filled.** The bracket page then says that its seeds no longer match, as after "Generate Pools" today.
11. **"Replace" waits while a forfeit or a card was recorded by hand on one of her bouts of the round.** It may be the reason why she is out (a disqualification), and it would go with the bout. Marie takes it back, withdraws her on the Fighters page, and then replaces her. The spec says that the forfeits made for her are closed first: that is so for the ones MyClash made by itself.

## Review Focus

1. **A Fighter withdraws between the preparation and the draw**, so 23 are left for 24 places and nobody else is in: the draw makes a Pool of 5 and names no missing place (Task 11).
2. **Round 1 is reopened after the draw and ends with the same result.** The page must say nothing: it compares who goes on, not when the bouts ended (Task 11).
3. **A reserve replaces a Fighter whose opponent had already withdrawn.** That bout is completed by the opponent's forfeit, never fought: the reserve gets the win, not a refusal. If the opponent then comes back, the bout is to be fought (Task 13).
4. **An archive made before this migration**, restored: one round, no format, its bars and venues on round 1 (Task 1).
5. **A phone with the old page open** while the API already sends rounds: the Fighter's schedule must still show her Pools (Task 8).

---

### Task 1: The format and the rounds are stored

**Files:**

- Create: `packages/db/migrations/0313_pool_rounds.sql`, `packages/db/test/pool-rounds.test.ts`, `scripts/lib/pool-rounds-probe.mjs`
- Create: `packages/rules/src/pool-rounds.ts` (the four words, types only, exported from `./pad` and the root as `SecondChanceTarget` is), `packages/types/src/tournament-format.ts` (subpath `./tournament-format`), `packages/types/src/tournament-format.test.ts`
- Create: `API/events/tournament-format.ts` (the DTO schema, the refusals), `API/events/tournament-format.test.ts`
- Modify: `API/events/dto/events.dto.ts:430` (`updateTournamentSchema`; the create schema does not take a format), `API/events/events.service.ts:3366` (`updateTournament`: one call), `API/events/tournament-kind.ts` (a switch to team clears `format_json`), `apps/api/src/common/entrant-kind-refusal.ts` (three prefixes), `apps/web-admin/src/lib/named-refusal.ts` (`KIND_REFUSALS`, EN and FR), `scripts/db-cascade-probe.mjs`, `API/exports/archive.migration-coverage.fixtures.ts:30`

**Interfaces:**

- Produces (`PoolRound`, `GoOnBy`, `RankingCard` and `RoundCut` in `@myclash/rules`, handed on by `@myclash/types/tournament-format`, which owns the rest):

```ts
export type PoolRound = 1 | 2 | 3;
export type GoOnBy = 'overall' | 'by-pool-place';
export type RankingCard = 'last-round' | 'stage-first' | 'score-first';
/** What happens after a round: how many go on (null: everyone), chosen how. */
export interface RoundCut {
  goOn: number | null;
  by: GoOnBy;
}
export interface TournamentFormat {
  poolRounds: PoolRound;
  /** One per round but the last: `cuts[0]` is after round 1. */
  cuts: RoundCut[];
  ranking: RankingCard;
}
export const ONE_ROUND: TournamentFormat; // { poolRounds: 1, cuts: [], ranking: 'last-round' }
/** The stored value as a format. Null is ONE_ROUND. A value that is no format THROWS. */
export function tournamentFormatOf(stored: unknown): TournamentFormat;
/** The order of a phase in a list or an export: rounds 1 to 3, Swiss 4, bracket 5. */
export function phaseOrderOf(phase: { type: string; round?: number | null }): number;
```

- Produces the schema (0313):

```sql
alter table public.tournaments add column if not exists format_json jsonb;
-- null, or an object whose poolRounds is 1, 2 or 3
add constraint tournaments_format_shape check (format_json is null or (
  jsonb_typeof(format_json) = 'object' and format_json ->> 'poolRounds' in ('1', '2', '3')));
add constraint tournaments_team_one_pool_round check (
  entrant_kind <> 'team' or coalesce(format_json ->> 'poolRounds', '1') = '1');
alter table public.phases add column if not exists round smallint not null default 1;
alter table public.phases add column if not exists drawn_at timestamptz;
add constraint phases_round_known check (round between 1 and 3 and (type = 'pool' or round = 1));
create unique index phases_one_pool_phase_per_round
  on public.phases (tournament_id, round) where type = 'pool';
```

- `phase_fits_entrant_kind` (0290) is written again, with `format_json` in its one read of the Tournament and `round` in the trigger's columns: same lock, same race argument. It also refuses, as `phase_fits_format:`, a Pool phase whose `round` is above the format's, and a `swiss` phase when the format has several rounds.
- Trigger `format_fits_phases` BEFORE UPDATE OF `format_json` ON `tournaments`: refuses a format below the highest Pool round that exists, and several rounds while a Swiss phase exists. The row lock of the update makes it wait for a phase being written.
- Each refusal raises `check_violation` with its name first. `entrantKindRefusal` answers 409: `pool_round_above_format`, `format_below_rounds`, `swiss_with_pool_rounds`.
- `PATCH /tournaments/:id` takes `format` (strict object). Refused 400: a `cuts` whose length is not `poolRounds - 1`, a `goOn` outside 2 to 500, a third-round cut above the second's. Refused 409: `format_round_drawn` when it changes the cut of a round whose next round is drawn; `ranking_card_settled` when it changes the card after a round 2 bout started (spec, calls 8 and 19).

- [ ] **Step 1: Write the failing tests.** Types: `tournamentFormatOf(null)` is `ONE_ROUND`; `{ poolRounds: 4 }` throws; `phaseOrderOf` gives `[1, 2, 3, 4, 5]` for rounds 1 to 3, Swiss, double elimination. Refusals: one case per line above, through `updateTournament`, with the stored `format_json` asserted. Migration test: the constraints, the partial index, both triggers, the revokes.
- [ ] **Step 2: Write the probe** on the cascade probe's seed, rolled back: a second phase for round 1 refused (23505); round 2 with no format refused; with `poolRounds: 2` taken; the format put back to 1 refused; a Swiss phase beside it refused; a team Tournament with 2 rounds refused, and an individual one of 2 rounds switched to team takes 1. Then two connections: a phase of round 2 written and not committed, the format lowered by another (it waits, then is refused); and the reverse.
- [ ] **Step 3: Run** → FAIL. Write the migration, the module, the DTO.
- [ ] **Step 4: Archive** (Review Focus 4): `format_json` in `JSON_COLUMNS_WITHOUT_IDS`. Test: an archive whose phases have no `round` key restores on round 1.
- [ ] **Step 5: Run** `db-probes.sh` → green; drop the `for share` line: the two-connection case goes red; restore.
- [ ] **Step 6: Commit** `feat(db): a Tournament stores its format, and a Pool phase its round (migration 0313)`

### Task 2: One reader of the Pool phases, and a round on every standings read

**Files:**

- Create: `API/phases/pool-phases.ts`, `API/phases/pool-phases.test.ts`, `apps/api/src/pool-phase-reads.test.ts` (the guard)
- Modify: `API/pool-standings/pool-standings.service.ts:126`, `pool-standings.controller.ts`, `API/phases/existing-phase.ts`
- Modify, one by one: `API/phases/phases.service.ts` (`generatePools` 331 and 491-547, `loadPoolSeedingContext` 1372, `computePoolGate` 2469, `listTournamentPools` 1550, `deleteAllPools` 3336, `addEmptyPool` 3393, `listPoolsWithMatches` 3464 and its view read 3515), `API/events/events.service.ts:1094, 1690, 1808, 4188`, `API/swiss/swiss-seeding.service.ts:161`, `API/swiss/swiss.service.ts:75`, `API/people-context/people-context.service.ts:606`, `API/event-stats/event-stats.service.ts:214`, `API/mcp/tools/tournament-standings.ts:167`, `API/mcp/tools/draft-tools.ts:148`, `API/tournament-query/tournament-query.tools.service.ts:436`, `API/tournament-placement/tournament-placement.service.ts:72`, `insertPoolBouts` (`phases.service.ts:3162`: the number from `sort_order`, not from the digits of a name typed by hand)
- Modify, the readers of the new shapes: `EV/pools/page.tsx:68, 244, 593, 1154, 1164` (round 1 until Task 16), `EV/print/print-types.ts`, `PUB/tournament-data.ts`, `tests/e2e/_bout-writes.ts:26`
- Modify: `API/exports/exports.service.ts:387`, `API/exports/archive-reports.ts:106` (order by `phaseOrderOf`, not the stored `sort_order`: no backfill, and an old archive sorts right)

**Interfaces:**

- Produces:

```ts
export interface PoolPhase {
  id: string;
  round: PoolRound;
  drawnAt: string | null;
  config: Record<string, unknown>;
}
/** Every Pool phase of the Tournament, by round. A failed read throws (`databaseFailed`). */
export function poolPhasesOf(db: SupabaseClient, tournamentId: string): Promise<PoolPhase[]>;
/** Round 1 always has its Fighters; a later round has them once it is drawn. */
export const isDrawn = (phase: PoolPhase): boolean => phase.round === 1 || phase.drawnAt !== null;
/** The round a reader who names none is shown: the last drawn one, else 1. */
export function shownRound(phases: readonly PoolPhase[]): PoolRound;
/** How many Pools stand before `round`'s first one: its numbers go on from there. */
export function poolsBefore(
  db: SupabaseClient,
  tournamentId: string,
  round: PoolRound,
): Promise<number>;
```

- `getPoolStandings(tournamentId, 'overall', round: PoolRound)` and `getPoolStandings(tournamentId, 'by-pool', round: PoolRound | 'every')`. The third argument is required, so the compiler names each caller. Every Pool of the answer carries `round`.
- `GET /tournaments/:id/pool-standings?mode=&round=`: with no round, `by-pool` answers every round and `overall` the shown one.
- `GET /tournaments/:id/pools` answers `{ rounds: Array<{ round, phaseId, drawnAt }>, pools }`, each Pool with its `round`; `pools-with-matches` and the two public reads carry `round` per Pool, and their bouts are read by the phase ids. The pad's hand-written types (`apps/web-staff/src/components/tournament-context-types.ts`) follow.
- `addEmptyPool` takes `round` (default 1). The Pools of a round are numbered from `poolsBefore`, in the name, in `sort_order` and in the stored label, whose Pool part is the number (`L1-P5-M01`), never a letter: past 26 Pools the letter is `[`.

What each silent reader does now: the dashboard and the public page count all rounds; the Swiss seeding reads round 1 (several rounds and Swiss do not mix); the audit snapshot takes every round, each row with its `round`; `computePoolGate` lets a failed read through as "not known", and the bracket page says so, instead of "Pools finished".

- [ ] **Step 1: Write the failing tests.** For each row of the two inventories (the six silent places of the spec, plus the dashboard count): a Tournament with two Pool phases, and the right answer. `listPoolsWithMatches`: 8 Pools named "Pool 1" to "Pool 8" over two rounds. One round: an inline snapshot of `GET pools`, `pool-standings` (both modes) and the HEMA Ratings export taken on the code of before, less the new `round` fields.
- [ ] **Step 2: Write the guard** `pool-phase-reads.test.ts`: it reads `apps/api/src` as text and refuses `.eq('type', 'pool')`, `.in('type', …)` with a pool in it, and `=== 'pool'` beside a `phases` read, outside `pool-phases.ts` and a list of files with a reason each (`out-bouts.ts`, `match-auto-lock.service.ts`, `assignment-board.service.ts`, `programme.service.ts`, `staffing.service.ts`, `tournament-clock.ts`, `event-readiness-snapshot.ts`, `venues.service.ts`, `schedule-grid.service.ts`, the Tournament list at `events.service.ts:2037`: they read every Pool phase as a list). Put one banned read back: red.
- [ ] **Step 3: Run** → FAIL, implement, run `npx vitest run src/modules src/pool-phase-reads.test.ts` → PASS.
- [ ] **Step 4: Commit** `refactor(api): one owner reads the Pool phases, and a standings read names its round`

### Task 3: One ranking over the rounds (pure)

**Files:**

- Create: `packages/rules/src/results/pool-rounds-ranking.ts`, `packages/rules/src/results/pool-rounds-ranking.test.ts`; export from `results/index.ts`
- Create: `API/pool-standings/pool-rounds.service.ts`, `API/pool-standings/pool-rounds.service.test.ts`

**Interfaces:**

- Produces:

```ts
/** One round's overall table, as `applyRanking` ranked it. */
export interface RoundTable {
  round: number;
  rows: readonly StandingsRow[];
}
export interface AcrossRow extends StandingsRow {
  /** The last round she is in. */
  lastRound: number;
  /** Level with the row above on everything that counts: only the alphabet parts them. */
  levelWithAbove: boolean;
}
export function rankAcrossRounds(
  tables: readonly RoundTable[],
  card: RankingCard,
  chain: readonly RankingRule[],
): AcrossRow[];
```

- `stats` are the last round's for `last-round`, else the average of each column over the rounds she fought, rounded to 4 decimals (three equal thirds must give the same number back). `rank` is 1…n.
- The order, first difference wins. `last-round`: last round reached (later first) → the chain on that round's stats → her rank in the round before, then the one before that. `stage-first`: last round reached → the chain on the averages → the rank in her last round, then the rounds before. `score-first`: as `stage-first` without its first step. Then `byCodepoint` of the name and the id, which sets `levelWithAbove`.
- One table in: the same rows, ranks and `decidingTiebreak` out.
- Produces (API, in `PoolStandingsModule`, a leaf): `PoolRoundsService.rankingAfter(tournamentId, round): Promise<RankingAfter>` with `{ format, phases, rows: AcrossRow[], byPool, roundOver }`. Only drawn rounds count; `roundOver` is "every bout of that round is completed or voided, and it has one".
- `GET pool-standings?mode=overall&round=2` answers `rankingAfter(2).rows` for the Fighters of round 2 (call 4).

- [ ] **Step 1: Write the failing tests**: Done when 10 (two, then three rounds fought alike keep the score of one, TF v1 columns and a wins-first chain); each card on one fixed example of 8 Fighters, 4 go on, with the whole order written out; a Fighter level on the whole chain is parted by her rank of round 1; level there too, `levelWithAbove` is true; `score-first` puts a cut Fighter above one who went on.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**, under 150 lines. **Step 4: Run** `npx vitest run` in `packages/rules` and `packages/rulesets` (the golden test) → PASS.
- [ ] **Step 5: Commit** `feat(rules): one ranking over the pool rounds, by the Tournament's card`

### Task 4: The final places

**Files:**

- Modify: `packages/types/src/final-ranking-core.ts:43, 185` (`PoolEntry.poolRank: number | null`; `byPoolScore` becomes `byPoolOrder`), `final-ranking.ts:166`, `final-ranking-double-elim.ts:129, 182`
- Modify: `API/tournament-placement/tournament-placement.service.ts`, `tournament-placement.module.ts`; create `API/tournament-placement/tournament-placement.controller.ts`
- Modify: `API/people-context/people-context.service.ts:595-660` (asks the placement service; its own copy goes), `API/event-stats/event-stats.service.ts:89` and `API/generated-content/types/tournament-recap.type.ts:87` (they pass no Pool entries, so two semi-final losers are parted by their names: they take the podium from the placement service too; if that edge closes a module cycle, the caller hands them the entries), `apps/api/src/common/auth/public-routes.test.ts`
- Modify: `EV/finalranking/useFinalRankingData.ts`, `EV/finalranking/page.tsx`, `PUB/FinalRankingTab.tsx`, `PUB/page.tsx`, `apps/web-public/app/me/events/[eventSlug]/t/[tournamentSlug]/page.tsx`

**Interfaces:**

- `byPoolOrder`: `poolRank` ascending, an entrant with none last, then the name. `poolScore` stays for the column. A required field: each caller of `computeFinalRanking` is a compile error until it says the rank.
- `getTournamentPlacements` takes its Pool entries from `rankingAfter(last drawn round)`. A failed read THROWS. Today it reads as "no Pools", and a League recompute then deletes points; its callers keep their own catch (`fighters.service.ts:1215`), and `leagues.service.ts:2299` must fail the recompute.
- Decided without a bracket: the format's last round exists, is drawn, and is over.
- Produces `GET /tournaments/:id/final-ranking` (public, the gate of `pool-standings`): `{ decided: boolean; source: 'bracket' | 'swiss' | 'pools' | null; entries: FinalRankingEntry[] }`. Both pages read it; the bracket read stays for the round labels.
- Realtime: the admin page follows the bracket's phase, else the last Pool phase.

- [ ] **Step 1: Write the failing tests**: the 3rd place of the recap and of the statistics is the one of the final ranking, with no bronze bout; two Fighters below the bracket level on score, parted by the ruleset's second tie-break, not by the name (decision 40); two losers of one bracket round, the same; round 1 finished and round 2 not made → `decided: false`, no League point (Done when 5); round 2 prepared and not drawn → the same; no bracket and the last round over → places on both pages (decision 41); one round and no equal score → the entries of before (snapshot). A standings read that fails → the League keeps its rows.
- [ ] **Step 2: Run** → FAIL, implement, run `src/modules/tournament-placement src/modules/leagues src/modules/fighters src/modules/people-context src/modules/event-stats`, `packages/types`, and both web apps' tests → PASS.
- [ ] **Step 3: Commit** `fix(results): the final places follow the Pool standings, with no bracket too`

### Task 5: Who goes on, one rule for a round and the bracket

**Files:**

- Create: `packages/rules/src/results/who-goes-on.ts`, `packages/rules/src/results/who-goes-on.test.ts`
- Modify: `packages/rules/src/results/pool-rounds-ranking.ts` (`rankWithinPools`), `API/pool-standings/pool-rounds.service.ts`
- Modify: `packages/rules/src/results/bracket-r1-seeding.ts:145` (`buildCrossPoolSnakeRanking`), `API/phases/out-entrants.ts:178` (`seatByPoolPlace`), `API/phases/phases.service.ts:1478`, `API/swiss/swiss-seeding.service.ts:219` (keeps its order: pass no overall rank)

**Interfaces:**

- `buildCrossPoolSnakeRanking(pools, overallRank?: ReadonlyMap<string, number>)`: place by place as today; with `overallRank`, the rows of one place are in that order. The bracket passes it, so a place that has too few seats gives them to its best (decision 49). Whole places: the same entrants, and `placePoolQualifiers` gives them the same seeds.
- Produces:

```ts
export interface GoOnInput {
  /** The Fighters of the round that ended, best first (`rankAcrossRounds`, that round's only). */
  order: readonly AcrossRow[];
  /** Each Pool's Fighters of that round, best first, each level or not with the one above. */
  byPool: ReadonlyArray<{ poolId: string; rows: ReadonlyArray<PoolPlaceRow> }>;
  cut: RoundCut;
  /** Withdrawn or disqualified: they keep their rank and do not go on. */
  out: ReadonlySet<string>;
  /** The names picked for the places of a tie. */
  pick?: readonly string[];
}
export interface GoOn {
  /** Who goes on, in ranking order. Empty while a tie waits for its pick. */
  entrantIds: string[];
  /**
   * Level at the last place: `places` left for `entrantIds`. By Pool place each Pool may have its
   * own (`poolId`), beside one between Pools. Empty with none, or once all are picked.
   */
  ties: Array<{ poolId: string | null; places: number; entrantIds: string[] }>;
  /** The last rank that goes on in `order`; null when everyone does. */
  lastRank: number | null;
  /** By Pool place: whole places, and the place shared between Pools. Null for 'overall'. */
  poolPlaces: { whole: number; shared: number | null } | null;
}
export function whoGoesOn(input: GoOnInput): GoOn;
```

- `PoolPlaceRow` is `{ entrantId; levelWithAbove }`: a Pool's table, two Fighters level on the chain parted by their rank of the round before, then level. `rankWithinPools(byPool, earlier: readonly RoundTable[], chain)` in `pool-rounds-ranking.ts` makes it. The standings alone cannot: `applyRanking` has parted them by their names already, and gives each a rank of its own. So "their rank of the round before" is a SHARED rank for those level in it (`decidingTiebreak` null): here and in `rankAcrossRounds`.
- `rankingAfter().byPool` is that order. The "By Pool" table from round 2 on, the cut line and the bracket's fill (`phases.service.ts:1478`) all read it, so the table, the line and the seats name the same Fighters.
- By Pool place, who is out leaves her Pool's list first and the places close up (the bracket's rule, ruling 1394). Then a tie is looked for twice: inside one Pool, at its last whole place or at the shared one; and between Pools, among the Fighters of the shared place, who are not neighbours in `order`: two are level when every row of `order` from one to the other is `levelWithAbove`.
- A pick is right when it gives each tie exactly its `places` names and holds no other name; else it throws `PickDoesNotFit` (the API's 409 `tie_pick_stale`).

- [ ] **Step 1: Write the failing tests**: Done when 2 (14 from 4 Pools: the two best fourths, for `whoGoesOn` and for `seatByPoolPlace`; 12 from 4 Pools: the bracket of before, from the snapshot of `bracket-r1-placement.grid.test.ts`); `goOn: null` → everyone still in; an out Fighter at the cut → the next one; a tie of three for two places, then with the pick; a tie above or below the cut → no tie; 12 from 4 Pools, the 3rd and the 4th of Pool 2 level: a tie of two for one place; 14 from 4 Pools, two fourths level with a fifth between them in `order`: a tie; Pools 2 and 3 each with a tie: two ties, and a pick of two names from Pool 2 is refused; one tie in a Pool beside one between Pools; two Fighters of one Pool level in round 1 as well: a tie, not the alphabet; fewer still in than `goOn` → all of them; Done when 13 (names A and B swapped: the same tie).
- [ ] **Step 2: Run** → FAIL, implement, run `packages/rules` and `src/modules/phases src/modules/swiss` → PASS. `tests/e2e/65-bracket-seating.spec.ts` uses whole places: check, and say so in the commit.
- [ ] **Step 3: Commit** `feat(rules): the last seats by Pool place go to the best of that place, in a bracket too`

### Task 6: The bracket waits for the last round

**Files:**

- Modify: `API/phases/phases.service.ts` (`loadPoolSeedingContext`, `resolveSeedingRankings` 1440-1515, `generateBracket` 628), `API/phases/entrant-reads.ts:132`, `API/phases/match-completion.service.ts:549`, `API/mcp/tools/draft-tools.ts:256`

**Interfaces:**

- `loadPoolSeedingContext` reads the round the FORMAT ends with. Missing, not drawn or not over: `pools_not_finished`, as today for open Pools.
- "Overall" seeds are `rankingAfter(last round)`, its Fighters only: a Fighter who was cut never takes a seat, whatever the card (spec, call 2).
- `countBracketEntrants` with several rounds: the Fighters still in of the last round once drawn; before that, the smallest `goOn` of the cuts, at most those still in (spec, call 11).
- `maybePopulateBracket` adds `round` and `tournaments(format_json)` to its one select and returns before the fill when the bout's round is not the format's last.

- [ ] **Step 1: Write the failing tests**: the last bout of round 1 of 2 calls no `populateBracket` and sends no `bracket_not_filled`; round 2's last bout fills it; `score-first` with a cut Fighter at rank 3: the seeds skip her; 40 Fighters, 24 go on: a bracket of 32 is refused with 24 (`refuseBracketAboveEntrants`); the select string is asserted.
- [ ] **Step 2: Run** → FAIL, implement, `npx vitest run src/modules/phases src/modules/mcp` → PASS.
- [ ] **Step 3: Commit** `feat(phases): the bracket is filled from the last pool round, and is no larger than it`

### Task 7: A venue per round

**Files:**

- Create: `packages/db/migrations/0314_phase_venue_and_bar_rounds.sql` (Task 8 uses its second half)
- Modify: `API/venues/venues.service.ts:629, 654-716, 730-793`, `venues.controller.ts:209-257`, `dto/venues.dto.ts:62`, `API/events/events.service.ts:2188`, `EV/tournaments/page.tsx:51, 79, 310`, and the one client of the wire, for round 1 (Task 15 adds the others): `EV/tournaments/_shared/usePhaseVenues.ts`, `PhaseVenuePicks.tsx`, `EV/tournaments/_components/TournamentVenuesEditor.tsx:89`, `tests/e2e/07-populate-event.spec.ts:881`

**Interfaces:**

- `tournament_phase_venues.round` and `event_programme_blocks.competition_round`: `smallint not null default 1`, the check of `phases_round_known` on each (`competition_phase is distinct from 'pool'` → 1). The venues' unique key becomes `(tournament_id, phase_kind, round)`, named `tournament_phase_venues_one_per_round`; the old one is dropped by its name, read from `pg_constraint`.
- The wire: `{ pools: Array<{ round, venue }>, swiss, bracket }` read, `{ pools: Array<{ round, venueId: string | null }>, swiss, bracket }` written; `POST phase-venues/:kind/apply?round=`. "Move now" moves that round's bouts only.
- **A fault of today:** `setTournamentPhaseVenues` ignores the error of its upsert and its delete, and `applyTournamentPhaseVenue` the error of its read. All three are read now. Without this, the new unique key would answer "saved" and store nothing.

- [ ] **Step 1: Write the failing tests**: two rounds, two venues, read back; one cleared, the other kept; a failed upsert → `databaseFailed` (red on the old code); Move now on round 2 leaves round 1's pistes; `onConflict` is asserted.
- [ ] **Step 2: Run** → FAIL, implement, `db-probes.sh` → green.
- [ ] **Step 3: Commit** `feat(venues): each pool round has its venue, and a save that fails says so (migration 0314)`

### Task 8: A time block per round

**Files:**

- Modify: `packages/types/src/programme.ts:2`, `API/programme/dto/programme.dto.ts:108, 214`, `API/programme/programme.service.ts` (`toBlockRow` 415, `buildSuggestion` 577 and 802, `generate` 1007-1102, `createBlock` 1870, `fetchCompetitionMatches` 2012, `validateBlocks` 2370, `mapBlock` 2395), `API/schedule/live-state.service.ts:305`
- Modify (hard rule 8, the end of a Pool's block): `API/schedule/pool-block-ends.ts`, `API/referees/block-commitments.ts:165`, `API/referees/assignment-board.service.ts:1325, 1714, 2001`, `API/persons/fight-spans.ts:41`, `API/persons/public-schedule.service.ts:438`, `API/schedule/schedule-grid.service.ts:124`
- Modify (the same end on the board): `EV/schedule/schedule-reads.ts:92`, `schedule-types.ts:57`, `pool-bar-windows.ts`, `person-clashes.ts:134`, `referee-conflict-rows.ts:177`, `programme.tsx:245`
- Modify (a Fighter's own schedule): `apps/web-public/app/me/events/[eventSlug]/schedule/page.tsx:46`, `apps/web-public/src/components/me/ScheduleView.tsx:278`, `schedule-model.ts:78`

**Interfaces:**

- `ProgrammeBlock.competitionRound: number` (1 for every bar that is not a Pools bar). DTO: optional. Left out on a bar that exists, its stored round stays: the save sends the whole programme, and a page opened before the deploy would move round 2's bar to round 1 in silence. Left out on a new bar: 1.
- `resolvePoolBlocks` and the board's `poolBarWindows` are keyed by `poolBarKey(tournamentId, round)`, one exported function in `@myclash/schedule-core`.
- The board's unit (`AssignmentBoardPool`), the schedule card and `ScheduleMatch` gain `poolRound: number | null`.
- Suggest: one Pools bar per round that has Pools, sized on its own Pools, round 2 after round 1. Label "X — Pools" for one round, "X — Pools, round 2" from two. Generate: a bar places its round's bouts at its round's venue; a bar of round n+1 that starts before round n's ends adds the warning `pool_round_overlaps` (call 6).
- A `ScheduleMatch` without `poolRound` reads as round 1 (Review Focus 5).

- [ ] **Step 1: Write the failing tests**: two Pools bars, 09:00-12:00 and 13:30-16:00: each bout inside its own bar (on the old code round 1 lands on the second); Suggest gives two bars; `persistProgramme` sends the round back; a round 1 Pool that overruns to 13:35 does not stretch to 16:00, for the checker, the board and the Fighter's page alike; an old phone copy with no round still shows her Pools.
- [ ] **Step 2: Run** → FAIL, implement; `npx vitest run src/modules/programme src/modules/schedule src/modules/referees src/modules/persons`, `packages/schedule-core`, the two web apps → PASS.
- [ ] **Step 3: Commit** `feat(programme): each pool round has its own time block`

### Task 9: The new Pools, drawn (pure)

**Files:**

- Create: `packages/rules/src/scheduling/round-draw.ts`, `packages/rules/src/scheduling/round-draw.test.ts`
- Modify: `packages/rules/src/scheduling/local-search.ts:44, 155`, `snake-seeding.ts:22`

**Interfaces:**

- Produces:

```ts
/** `count` Fighters in `pools` Pools: sizes one apart at most, the last Pools the short ones. */
export function roundPoolSizes(count: number, pools: number): number[]; // 14, 4 → [4, 4, 3, 3]
export interface RoundDrawInput {
  /** Who goes on, best first. */
  entrants: ReadonlyArray<{ entrantId: string; clubId: string | null }>;
  sizes: readonly number[];
  how: 'balanced' | 'by-strength';
  /** Each pair that met, as `pairKey(a, b)`; null: not kept apart. */
  met: ReadonlySet<string> | null;
  keepClubsApart: boolean;
  seed: number;
}
export interface RoundDraw {
  /** Per Pool, its Fighters best first. */
  pools: string[][];
  repeatedBouts: number;
}
export function drawRound(input: RoundDrawInput): RoundDraw;
export function pairKey(a: string, b: string): string;
```

- Start: by strength, Pool 1 takes the first `sizes[0]`, and so on. Balanced, row by row: each full row snakes over the Pools, and the last, short row goes to the first Pools.
- `localSearch` gains two optional costs; without them it draws the same numbers and returns the same Pools. `metPairs`: 100 for each pair that met, as for one club. `row` on an assignment and `homeRow` on a Fighter: 30 × (difference)². The row is the snake's row when balanced, the Pool when by strength. So a neighbour swap (60) is worth parting one pair, and two rows away (240) is not.
- Iterations: `max(2000, 40 × count)`.

- [ ] **Step 1: Write the failing tests**: the sizes, for every count from 4 to 60 and every number of Pools; no Fighter twice, none lost; balanced, 24 in 4: the four best in four Pools; by strength, 14 in 3: Pool 3 has 4 and holds ranks 11 to 14 but for swaps of one Pool; a repeated pair parted when a neighbour can swap, and kept (and counted) when none can; the same seed, the same draw; the Pools of `localSearch` on the five existing fixtures unchanged (snapshot of before).
- [ ] **Step 2: Run** → FAIL, implement, run `packages/rules` → PASS.
- [ ] **Step 3: Commit** `feat(rules): the Pools of a new round, balanced or by strength`

### Task 10: Prepare a round

**Files:**

- Create: `packages/db/migrations/0315_prepare_and_draw_pool_rounds.sql`, `scripts/lib/pool-round-draw-probe.mjs`
- Create: `API/phases/pool-rounds/` (in `PhasesModule`) with `pool-round-writes.ts` (the database calls), `plan-round-writes.ts` (pure), `prepare-round.service.ts`, `round-states.ts`, `pool-rounds.dto.ts`, and a test file for each
- Modify: `API/bout-writes/bout-writes.controller.ts` and `bout-writes.service.ts` (the new write routes and their wrappers: `BoutWritesModule` imports `PhasesModule`, and the edge back fails `module-graph.test.ts`), `bout-writes.guard.test.ts` (`WRITERS`, by hand), `API/phases/phase-reads.controller.ts` (the read), `API/phases/phases.service.ts` (`generatePools`, `deletePool`, `deleteAllPools`, `addEmptyPool`: the locks below)

**Interfaces:**

- `prepare_pool_round(p_tournament uuid, p_round integer, p_pools jsonb, p_match_rules uuid) returns jsonb`: in one transaction, the phase (`drawn_at` null), its Pools and their bouts with no side. `p_pools`: `[{ name, sort_order, labels: text[] }]`. A second writer meets the unique index: the API's 409 `round_already_prepared`.
- `write_pool_round(p_phase uuid, p_seen_drawn_at timestamptz, p_discard integer, p_match_rules uuid, p_writes jsonb, p_draw jsonb) returns text`: the one writer of a round that exists. Here it changes the number of Pools of a prepared round: with `p_draw` null the round before is not asked to be over, `drawn_at` and `config_json.draw` are not written, and every side stays empty. Task 11 draws with it; its answers and its lock are there. Its last statement is `renumber_prepared_rounds`, in the same transaction: a prepared round 3 goes on from round 2's new last Pool.
- `planRoundWrites(now: RoundPool[], target: Array<{ size: number; entrantIds: string[] | null }>): RoundWrites` (pure). Each Pool keeps its row, its referees and its bouts, in label order; the bouts take the pairs of `bergerSchedule(size)` in order. Bouts too many go, missing ones are added with no time, and a Pool whose size changed has ALL its labels written again: the number in a label is padded by the Pool's own total, and `M07` beside `M1` sorts wrong in the three SQL reads that sort by it (`berger.ts`). Pools too many go, the last ones first; a Pool left with fewer than 2 goes. New Pools take the next numbers.
- `renumber_prepared_rounds(p_tournament uuid) returns integer`: for each round not drawn, in order, its Pools take the numbers after the last Pool of the round before: `sort_order`, a name of the form `Pool <n>` (a name typed by hand stays), and the Pool part of the stored bout labels. It locks the phases it changes, and leaves a drawn round alone.
- `POST /tournaments/:id/pool-rounds/:round/prepare { poolCount? | targetSize? }` (org admin, `@BlockOnCompletedEvent`): the number of Fighters is `goOn`, at most those still in; a round 3 counts on round 2's `goOn`; everyone → those still in. It refuses `round_before_missing`, and a size with fewer than 2 per Pool. On a round prepared already, another number of Pools keeps the pistes, times and referees of the Pools that stay.
- `DELETE /tournaments/:id/pools?round=` deletes one round. Refused 409 `later_round_exists` while a later one exists.
- The locks of spec call 9: `generatePools(force)`, `addEmptyPool` and `deletePool` are refused `later_round_drawn` once a later round is drawn; else `renumber_prepared_rounds` runs after them, also when the write failed half-way (`finally`).
- `GET /tournaments/:id/pool-rounds` → one entry per round of the format:

```ts
export interface PoolRoundState {
  round: PoolRound;
  state: 'missing' | 'prepared' | 'drawn';
  fighters: number;
  pools: number;
  /** Bouts of the round before still to be finished; null for round 1. */
  boutsLeftBefore: number | null;
  /** Filled in Task 11. */
  ties: RoundTie[];
  agrees: RoundAgreement | null;
  repeatedBouts: number | null;
  /** Codes of its bouts with no time. */
  boutsWithoutTime: string[];
}
```

- [ ] **Step 1: Write the failing tests**: 40 Fighters, 24 go on, 4 Pools: Pools 5 to 8 of 6, 60 bouts without names; prepared, then placed by "Generate programme" on two pistes: the two Pools start together (part 1); round 1 made again with 3 Pools: the prepared ones become 4 to 7, with their pistes, times and referees; 4 prepared Pools made 5, then 3: the first three keep theirs; `planRoundWrites` for the same size, one Fighter less, one more (4 to 5: labels `M01` to `M10`), a Pool less; each lock above.
- [ ] **Step 2: Write the probe**: two connections prepare round 2 at once: one phase, the other 23505; an insert of a bout that fails leaves no phase; rounds 2 and 3 prepared, round 2 made from 4 to 5 Pools while round 1 is still fought: round 2 is not drawn, and no two Pools have one number; `renumber` moves a prepared round and not a drawn one; `anon` and `authenticated` refused.
- [ ] **Step 3: Run** → FAIL, implement, `db-probes.sh` → green.
- [ ] **Step 4: Commit** `feat(phases): a pool round is prepared before the round before it ends (migration 0315)`

### Task 11: Draw a round

**Files:**

- Create: `API/phases/pool-rounds/draw-round.service.ts`, `round-agreement.ts` (pure), and their tests
- Modify: `0315` (not pushed yet: `write_pool_round` takes names) and its probe; `round-states.ts`; `API/bout-writes/` (`drawRound`: the route, the wrapper with the follow of those who are out, ruling 1375, and its name in `WRITERS`); `API/exports/archive.tables.ts:313` (`config_json.draw.field[]` and `config_json.draw.tiePick[]`, as `pairing_meta_json.ranked[]`)

**Interfaces:**

- `POST /tournaments/:id/pool-rounds/:round/draw { how, keepMetApart, keepClubsApart, tiePick?: string[], poolCount?, targetSize?, again?: { drawnAt: string, discardScoredResults?: number } }`. The size is read only when nothing is prepared.
- `write_pool_round`, first statement: the phase FOR NO KEY UPDATE. Second: its bouts FOR UPDATE, so that a pad's Start being saved is waited for and then seen (the pad writes the bout alone). Then:
  - `already_drawn` when `drawn_at is distinct from p_seen_drawn_at`;
  - `not_over`, for a draw only, when a bout of the round before is neither completed nor voided, or that round has none;
  - `count_changed` when the bouts running, paused or completed are not `p_discard` (0 for a first draw);
  - `stale` when the round's bouts are not the ones planned from;
  - else every seat, side, added and removed bout and Pool, `drawn_at = now()`, `config_json.draw = p_draw`, and `done`. A bout that has a side is replaced, not started ones too, so on a round drawn before every bout is (and a bout with names added to a prepared round by hand): a new row with its Pool, piste, time and label, its referee duties moved to the new row (the key is immediate, 0179), then the old row deleted. An added or replaced bout takes `p_match_rules` (NOT NULL since 0232).
- `config_json.draw`: `{ how, keepMetApart, keepClubsApart, seed, field: string[], tiePick: string[], repeatedBouts }`.
- The service: reads `rankingAfter(round - 1)` and who is out, `whoGoesOn`, the pairs met in every earlier round, prepares first when nothing is prepared, draws, calls the function, and on `stale` plans again, twice at most, then 409 `round_changed_meanwhile`. 409s: `round_not_over`, `tie_at_cut` (each tie with its Pool, its names and its places), `tie_pick_stale`, `round_already_drawn`. `restampAfterInsert` after the write, as every writer of bouts. Audit `phase.pool_round_drawn` with the pick.
- **Again** (call 8): the owner with the exact count (`assertForceRegenerationAllowed`, as Generate Pools); the correction requests waiting on its bouts are read, then the one write (they go with the bouts), and their authors are told only after `done`, with the audit line of each (`exchange_edit_request.reject`, the only trace once the row is gone): a refused draw must not say that a request was closed. `count_changed` is the 409 `scored_bouts_would_be_discarded` with the new count, which the page's confirm shows already. Refused `later_round_drawn` while a later round is drawn.
- Then the wrapper follows those who are out. Nothing else is called: the notes of 0311 bring the referee check and the reminders (`name-arrivals.service.ts`, `refreshNames`) within seconds.
- The races named. Two draws: the lock. Round 1 made again by its owner while round 2 is being drawn: Generate Pools has read "nothing later is drawn" a few reads before its delete, so round 2 can stand drawn over a new round 1; the page says that they do not agree. Accepted, as the same gap of Generate Pools today. The format changed during a draw: the draw stands, and the page says the same.
- `roundAgreement(draw, now: GoOn): { agrees: true } | { agrees: false; shouldBeIn: string[]; shouldNotBeIn: string[] }`: who goes on now, with the stored pick, the Fighters of the draw who went out since counted as in (ruling 1349's rule for the bracket). It compares sets of names, never times (Review Focus 2).

- [ ] **Step 1: Write the failing tests**: each 409; a tie, then the pick; 23 left for 24 places (Review Focus 1); a hand-made seat in round 2 does not make the page say "no longer agrees"; a corrected result does, and moves nobody (Done when 6); in `again`, a refused write tells no author of a request.
- [ ] **Step 2: Extend the probe** (Done when 4 and 9): the draw keeps each kept bout's `lice_id` and `scheduled_at` and each referee assignment; a draw made to fail at its last bout leaves nothing; two draws at once: `done` and `already_drawn`; a bout of round 1 put back in play first: `not_over`; a count that is not the one found: `count_changed`; again over a bout ended by a forfeit, a voided one and one not started: no old bout id is left, each new one has the piste, time and referee of the old, and the new Fighter's own forfeit can be recorded (0295's index); rounds 2 and 3 prepared, round 2 drawn with one Pool less: round 3 follows; the sides written leave one note each (`bout_name_arrivals`).
- [ ] **Step 3: Run** → FAIL, implement, `db-probes.sh` → green. Delete the lock line: the two draws go red; restore.
- [ ] **Step 4: Commit** `feat(phases): the next pool round is drawn in one step, into its prepared Pools`

### Task 12: Seats by hand, inside one round

**Files:**

- Modify: `API/phases/phases.service.ts` (`seatEntrant` 2903, `addPoolMember` 2831, `removePoolMember` 3018, `listUnassignedFighters` 3201)

**Interfaces:**

- `seatEntrant` looks for her other seats in the Pool's own phase. On the code of today, a seat in round 2 is refused when her round 1 Pool was fought, and takes her out of round 1 when it was not.
- A prepared round refuses a seat: 409 `round_not_drawn`. Both are the writer's own refusals, so the assistant and the page get the same.
- `GET /tournaments/:id/unassigned-fighters?round=`: round 1 as today; later rounds: every Fighter still in with no seat in that round, each with `wentOn: boolean`.

- [ ] **Step 1: Write the failing tests**: Done when 11 (her seat and her bouts of round 1 stay); the refusal; the list with `wentOn`.
- [ ] **Step 2: Run** → FAIL, implement, `npx vitest run src/modules/phases src/modules/bout-writes` → PASS.
- [ ] **Step 3: Commit** `fix(phases): a seat edit stays inside its own pool round`

### Task 13: A reserve takes a seat

**Files:**

- Create: `packages/db/migrations/0316_replace_pool_seat.sql`, `scripts/lib/pool-seat-reserve-probe.mjs`, `API/phases/pool-rounds/reserve.service.ts` and its test
- Modify: `API/bout-writes/` (`replaceSeat`: the route, the wrapper, its name in `WRITERS`), `API/phases/phase-reads.controller.ts` (the read)

**Interfaces:**

- `GET /pools/:id/members/:entrantId/reserve` → `{ reserve: { entrantId, name, place } | null, why: 'ok' | 'started' | 'forfeit_recorded' | 'nobody_left' }`: the next Fighter of `whoGoesOn`'s ranking who is still in and has no seat in this round. Rounds 2 and 3 only.
- `POST /pools/:id/members/:entrantId/replace { reserveId }` (org admin, `@BlockOnCompletedEvent`).
- `replace_pool_seat(p_phase uuid, p_out uuid, p_in uuid, p_match_rules uuid) returns text`, the phase FOR NO KEY UPDATE first, then her bouts FOR UPDATE (as `write_pool_round`):
  - `gone`: she has no seat in the round; `taken`: the reserve is out, or seated in it;
  - `started`: a bout of hers is running or paused, has a `started_at`, or is completed with no live forfeit record;
  - `forfeit_recorded`: one of her bouts holds a live forfeit recorded by hand, or a card not voided (hers, or her opponent's: a card can be given before the Start, ruling 286a). It would go with the bout (call 11): the page says to take it back first, and to withdraw her on the Fighters page;
  - else `done`: each bout of hers is replaced by a new one with the reserve's name (call 8: same Pool, piste, time, label and referee duties), and the seat is the reserve's. The automatic forfeits go with the old bouts; they are no cause of her status.
- An opponent who is out forfeits the new bout by the follow below, so the reserve has the win; if the opponent comes back, the bout is to be fought (Review Focus 3). Nothing special is written for it.
- Then the follow of those who are out, as after the draw. Audit `pool.seat_replaced`.

- [ ] **Step 1: Write the failing tests and the probe**: Done when 14; she withdrew, so her 5 bouts were forfeited: the reserve has 5 bouts to fight, with their pistes, times and referees; the opponent who is out: the reserve has the win, then the opponent is back and the bout is to be fought; one bout started → `started`, one forfeited by hand, and one with a yellow card for her opponent before the Start → `forfeit_recorded`, and nothing is written; a Start not committed yet on another connection: the replacement waits, then answers `started`; two reserves at once: one `done`, one `gone`; she is put back in the Tournament after that: no bout of the reserve changes; no old bout id is left.
- [ ] **Step 2: Run** → FAIL, implement, `db-probes.sh` → green.
- [ ] **Step 3: Commit** `feat(phases): the next Fighter takes the seat of one who left the round (migration 0316)`

### Task 14: Each Fighter is told at the draw

**Files:**

- Create: `API/notifications/event-handlers/pool-round-notice.ts`, `API/notifications/notice-texts/pool-round-texts.ts`, and their tests
- Modify: `apps/api/src/workers/notification-scheduler.worker.ts` (the kind, and `replace` on `sendImmediateBulk`), `alert-visibility.ts`, `alert-still-wanted.ts` (`null`: checked when queued), `packages/i18n/src/messages/{en,fr}/notices.ts`, `publicApp.ts:915` (call 5)

**Interfaces:**

- Kind `pool_round_drawn`, entity the phase, preference `swiss_round_published`, push and email as the Swiss round's.
- `tellRoundDrawn(deps, phaseId, before: ReadonlyMap<string, SeatWords> | null)`, called after the draw and not awaited. `before`: who sat where before a new draw; only those whose Pool, piste or time changed, and those who went in or out, are told again (with `replace`, so the day-long job of the first message does not swallow it).
- Texts: "You go on to round 2 of {tournament}: {pool}, {piste}, {time}", without the piste or the time when there is none; "Round 1 of {tournament} is over: you are {place} of {count}". The time is the Event's own clock.
- The reserve of Task 13 gets the first text (call 9).
- Nothing for a draft or test Event (`isPublicTournamentEmbed`, as the Swiss round). A send that fails is logged; nobody is told twice for it.

- [ ] **Step 1: Write the failing tests**: Done when 15; a Fighter with no account; the main switch off; a hidden Tournament; a second draw where one Pool moved; a bout with no time; EN and FR texts whole.
- [ ] **Step 2: Run** → FAIL, implement, `npx vitest run src/modules/notifications src/workers` and `packages/i18n` → PASS.
- [ ] **Step 3: Commit** `feat(notifications): at the draw of a pool round, each Fighter reads her Pool or her place`

### Task 15: The format, in the settings and the wizard

**Files:**

- Create: `EV/tournaments/_shared/FormatFields.tsx`, `useTournamentFormat.ts`, `format-words.ts`, and their tests
- Modify: `EV/tournaments/_shared/PhaseVenuePicks.tsx:36`, `usePhaseVenues.ts`, `EV/tournaments/_components/TournamentVenuesEditor.tsx`, `EV/tournaments/new/_wizard/Step2Format.tsx`, `EV/tournaments/[tournamentId]/settings/page.tsx`

**Interfaces:**

- The spec's drawing: the number of rounds (native radios), one "After round n" group per cut, the ranking as `ChoiceCards` (from 2 rounds), a venue per round. One round: what the tab shows today plus the "Pool rounds" line. A team Tournament: no line.
- A part that cannot change any more stays shown, closed, with its reason (`pool_round_drawn`, `ranking_card_settled`), from `GET pool-rounds`.
- One Save: the format, then the venues. The race named: two organisers save the format; the last one wins, and the database refuses a round that exists (Task 1).

- [ ] **Step 1: Write the failing tests**: one, two and three rounds drawn; the cards' sentences; the closed parts; the body sent; a refusal shown in words; the wizard saves format, venues, step, in this order, and stops at the first failure.
- [ ] **Step 2: Run** → FAIL, implement, `npx vitest run` on the two folders and the i18n sweep → PASS.
- [ ] **Step 3: Commit** `feat(web-admin): the organiser sets the pool rounds, who goes on and the ranking`

### Task 16: The Pools page, round by round

**Files:**

- Create: `EV/pools/_rounds/RoundSwitch.tsx`, `RoundPanel.tsx` (prepare, choices, draw), `RoundNotices.tsx` (no longer agrees, repeated bouts, bouts with no time, the tie), `TiePick.tsx` (one group of boxes per tie), `ReserveButton.tsx`, `usePoolRounds.ts`, and their tests
- Modify: `EV/pools/page.tsx`, `pool-seats.ts`, `RegenerateConfirms.tsx`, `_tabs/MatchesTab.tsx`, `_tabs/RefereesTab.tsx`

**Interfaces:**

- The round is in the address: `?round=2`. The hash stays the tab's. With one round there is no switch, and the page is the one of today.
- Round 2, as the spec draws it: prepared Pools with their piste and time, "to be decided ×6" (`common.toBeDecided`, new, EN and FR, used by every screen below); "Draw round 2" closed with its reason (the bouts left, the tie). A new draw over fought bouts goes through `RegenerateConfirms`, whose words say that their cards and forfeits go too: a Fighter out only by one of them is back in.
- After the draw: the unassigned list says "did not go on"; "Replace" on a seat names the reserve before the click.
- The race named: the page reads `pool-rounds` again on the realtime event of the round before, and a draw refused `round_already_drawn` reads the page again and says who drew.

- [ ] **Step 1: Write the failing tests** for each state, each refusal, and the one-round page unchanged (no switch, the same requests but for the shape of `GET pools`).
- [ ] **Step 2: Run** → FAIL, implement. **Step 3: Look** at it on the isolated stack in EN and FR.
- [ ] **Step 4: Commit** `feat(web-admin): the Pools page prepares and draws each pool round`

### Task 17: The cut line in the standings

**Files:**

- Create: `API/pool-standings/cut-line.ts` and its test
- Modify: `packages/types/src/pool-standings.ts`, `pool-standings.service.ts`, `EV/pools/_tabs/StandingsTab.tsx`, `PUB/StandingsView.tsx`, `PUB/StandingsTable.tsx`

**Interfaces:**

- The standings answer gains `cut: { lastRank: number | null; poolPlaces: { whole: number; shared: number | null } | null; final: boolean } | null`: null with one round, for the last round, and when everyone goes on.
- Drawn under the row of `lastRank` in Overall; in each Pool under place `whole`, and place `shared` marked "some of these go on". With "not final" until the round is over. Not drawn while the reader sorted the table another way.
- The round is chosen with the same switch (`SegmentedTabs`), and the CSV's name says it.

- [ ] **Step 1: Write the failing tests**: Done when 16, each card × each way; an out Fighter above the line moves it down one; a sorted table shows none.
- [ ] **Step 2: Run** → FAIL, implement, look at it in EN and FR. **Step 3: Commit** `feat(standings): a line shows who goes on, while the round is fought`

### Task 18: The other admin screens

**Files:**

- Modify: `EV/print/{build-print-data,pool-sheet,usePrintPackData,print-types}.ts`, `EV/print/page.tsx`, `EV/schedule/{grid.tsx:927,UnscheduledPanel.tsx,schedule-types.ts:91}`, `EV/referees/_components/PoolSlotCard.tsx`, `EV/pools/_tabs/_components/PoolTimelineGrid.tsx`

- Lists of Pools are under "Round 1" and "Round 2" titles from two rounds on. The print pack gets a choice of rounds. The unscheduled list sorts by round, then by the Pool's NUMBER: today "Pool 10" comes before "Pool 2".
- A bout with no name says "to be decided" (today: a blank cell).

- [ ] **Step 1: Write the failing tests**, one per screen, and the sort with 12 Pools (red on the old code). **Step 2: Run** → FAIL, implement, look at each in EN and FR.
- [ ] **Step 3: Commit** `feat(web-admin): the print, schedule and referee screens show the pool rounds`

### Task 19: The public pages

**Files:**

- Modify: `PUB/{page.tsx,tournament-data.ts:248,PoolsCompositionView.tsx,PoolMatchesView.tsx,self-pool-highlight.ts:52}`, `apps/web-public/app/me/events/[eventSlug]/t/[tournamentSlug]/page.tsx`, `apps/web-public/src/lib/referee-tree.ts:57`, `API/me/me-events.service.ts:1062`, `API/people-context/people-context.service.ts:570`

- Round titles in the Pools and bouts lists. The number of entrants counts each Fighter once (today's sum over the Pools would say 64 for 40). "YOU" marks her Pool of the shown round. Her card names her Pool of the last drawn round she is in.
- A prepared Pool is public, "to be decided" (spec, call 13).

- [ ] **Step 1: Write the failing tests**, one per line above. **Step 2: Run** → FAIL, implement, look at it in EN and FR.
- [ ] **Step 3: Commit** `feat(web-public): a Tournament's pool rounds, each under its title`

### Task 20: The pad's Pool list

**Files:**

- Modify: `apps/web-staff/app/lices/[liceId]/_components/{PoolsDisclosure,PoolMatchList}.tsx`, `apps/web-staff/src/components/lice-pool-focus.ts`, `tournament-context-types.ts`

- The piste's own Pools first, as today, then the others, each group under its round's title from two rounds on. "To be decided" for a side with no name. The scoring screen does not change.

- [ ] **Step 1: Write the failing tests**; **Step 2: Run** → FAIL, implement; **Step 3:** the pad's offline specs on the stack (Task 22).
- [ ] **Step 4: Commit** `feat(web-staff): the Pool list names the pool round`

### Task 21: The assistant and the connector

**Files:**

- Modify: `API/mcp/tools/{draft-tools,tournament-standings}.ts`, `API/organizer-ai-assistant/{readable-draft.ts:181,319,organizer-ai-assistant.service.ts:642}`, `API/organizer-chat/organizer-chat.tools.service.ts:74, 157`, `API/tournament-query/tournament-query.tools.service.ts:718, 812`

- `draft_pools` and `generate_pools` make round 1, and say so when the format has more. `tournament_standings` takes `round` and answers with it. The lists of phases and Pools name the round. The Pool completion counts leave a prepared round out. No tool prepares or draws a round.

- [ ] **Step 1: Write the failing tests**, the tools' descriptions included; **Step 2: Run** → FAIL, implement; **Step 3: Commit** `feat(mcp): the tools say which pool round they speak of`

### Task 22: The whole Tournament, simulated and in a browser

**Files:**

- Create: `apps/api/src/modules/phases/pool-rounds/pool-rounds-simulation.harness.ts` and `pool-rounds-simulation.test.ts`; `tests/e2e/67-pool-rounds.spec.ts`, `tests/e2e/_pool-rounds.ts`; modify `tests/e2e/README.md`

- [ ] **Step 1: The simulation** (Done when 3 and 12), pure, with the real ranking, cut, draw and final ranking: 40 Fighters, 24 go on, a bracket of 8; every card × way to choose × way to draw, and three rounds (40 → 24 → 12); fixed results from a seeded generator. Asserts: nobody in two Pools of a round; all 24 fight; the final places hold each of the 40 once; the places of the League, the careers and the final ranking are one list; no repeated bout that one neighbour swap would part.
- [ ] **Step 2: Spec 67** (`E2E_POOL_ROUNDS=1`) on the isolated stack: 12 Fighters, 8 go on, 2 Pools, then a bracket of 4. Marie sets two rounds in the settings, makes round 1, prepares round 2, places it (two pistes, the same start) and puts a referee on it; the last bout of round 1 fills no bracket; she draws; pistes, times and referee stay; a result of round 1 is corrected: the notice shows, nobody moves; a Fighter leaves: the reserve takes her bouts; round 2 ends and fills the bracket; both final ranking pages show the same places. Then one bout of round 2 scored on the pad with no network (Done when 8).
- [ ] **Step 3: Run** the specs round 2 could break, each alone, `--retries=0`: 06, 08, 40, the pad drill, 04, 05, 07, 12, 15, 20, 21, 22, 23, 26, 34, 35, 49, 51, 63, 64, 65, 66, then 67.
- [ ] **Step 4: Commit** `test(e2e): two pool rounds, from the settings to the final ranking`

### Task 23: Documents

**Files:**

- Create: `docs/decisions/ADR-023-a-pool-round-is-a-phase.md` (the two rejected ways, the average, the one ranking owner, the named races)
- Modify: `docs/HIERARCHY.md` (**Pool round**; a Tournament may have several Pool phases), `docs/ARCHITECTURE.md` (§5 the columns, §11quater.1 prepare and draw, §11sexies the last round, §7 the ranking over rounds, §24 a bar per round), `DESIGN.md` only if a pattern is new (the cut line), the organiser guide EN and FR with its pictures, `docs/design/known-deviations.md` if a deviation was met

- [ ] **Step 1: Write them**, then `pnpm quality:docs-drift` and `pnpm docs:mermaid`. **Step 2: Commit** `docs: a Tournament has up to three pool rounds (ADR-023)`

## Closing

1. One independent review of the whole (`code-architecture-reviewer`), with this plan's Review Focus. Fixes test-first, one commit each.
2. The stack specs of Task 22 again on the final code; the changed screens looked at in EN and FR.
3. `full-chain.sh` once; `git fetch`; push; CI and CodeQL green.
4. This plan is deleted. The spec stays in `specs/` until part 3 (levels) ships; its "Status" line says part 2 is built.

## What the plan does not do

- Levels (part 3). `pools` has no level column yet.
- Pool rounds for team Tournaments; a number of referees per round (decision 15).
- A draw that starts by itself (spec, call 6).
- The final places of a Tournament whose format was never set keep their rule: one round.
