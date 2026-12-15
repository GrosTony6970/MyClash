# Levels of a pool round (S2 part 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** After a pool round, the Fighters who do not go on can fight in Lower Pools, for their places or for a way back up, while the others fight in Upper Pools.

**Architecture:** A level is part of a round's cut in the stored format (`RoundCut.tiers`), and a Pool stores its level (`pools.tier`, migration 0320). One pure rule in `@myclash/rules/results`, `stepField`, reads who goes where after a round: into the next round's Upper and Lower Pools, or into the bracket. The draw, the Pools page, the cut line, the reserve and the bracket all call it, so they cannot disagree. The ranking over the rounds (`rankAcrossRounds`) counts the level as part of the stage, so Upper is above Lower outside the bracket.

**Tech Stack:** TypeScript, NestJS, Supabase/Postgres 17 (plpgsql), Zod, Next.js (web-admin, web-public, web-staff), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`, section "Levels (S2b)", and the decisions 10, 26, 27, 29, 55-59 of the wizard plan
(`C:\Users\Tony\.claude\plans\please-review-this-plan-dreamy-goblet-of-0f50a895-95dd-40ed-90f9-acc994b1dddb.md`). Part 2's architecture: `docs/decisions/ADR-023-a-pool-round-is-a-phase.md`, `docs/ARCHITECTURE.md` §5.2, §11quater.1.

**Naming.** The screens say "Levels", "Upper", "Lower". The code says **tier** (`PoolTier`, `pools.tier`, `RoundCut.tiers`):
"level" already means "tied with the row above" in this code (`levelWithAbove`, `levelInOrder`) and names the referee levels
(`docs/HIERARCHY.md:212`). Task 17 writes the clash down.

## In plain words

Marie has 40 Fighters in round 1. She turns on the levels after round 1: 16 go Upper, 16 go Lower, 8 go home. When round 1
ends, she draws round 2: 16 names go into the Upper Pools, 16 into the Lower Pools. Each level is drawn on its own, balanced
or by strength. The Pools page, the standings, the public pages, the piste screen and the messages say "Upper" or "Lower"
beside a Pool's name.

What the Lower Pools are for, Marie picks once, with the levels:

- **Places only.** The next step (round 3, or the bracket) takes Upper Fighters only.
- **Seats.** A number of seats of the next step go to the best Lower Fighters. In the bracket they take the last seeds.
- **One common table.** The next step reads one table of both levels, as if they were one round.

Outside the bracket, an Upper Fighter is always placed above a Lower Fighter, and a Lower Fighter above one who went home,
whatever the ranking card (decisions 27, 57).

With three rounds, the step after round 2 may have its own levels (decision 58). The way back of round 2's levels decides who
reaches round 3; the way back of round 3's levels decides who reaches the bracket.

A Fighter who leaves an Upper Pool after the draw is replaced by the best Lower Fighter in line, if none of her Lower bouts
started; the best Fighter who went home takes her Lower seat. Both seats change in one click (decision 59).

## Calls made here, not asked (say so if one is wrong)

1. **"Like stage first" (decision 57) is read as a stage.** With levels in the format, "score first" orders by stage, as
   "stage first" does: the round reached, then the level, then the score. So of two Fighters who went home, the one who
   reached round 2 is above the one cut after round 1. Without levels, "score first" is unchanged.
2. **The Lower level is chosen the same way as the Upper level** (`by`: overall or by Pool place), over those left after
   the Upper level. In a round with levels, the Upper Fighters left come before the Lower Fighters left, except with one
   common table.
3. **Ties are decided line by line.** A tie at the Upper line waits for Marie's pick (decision 45). Only then is the next
   line read, and a tie there asks for a second pick. Each pick names its line, so one Fighter can be in both ties. A corrected result that moves a tie to another line makes the stored picks no longer fit: the round then disagrees (call 5 of the spec), as intended.
4. **Seats that one level cannot fill go to the other.** 2 Lower seats and 1 Lower Fighter still in: the spare seat goes to
   the next Upper Fighter. Fewer Upper Fighters than their seats: the spare seats go to the next Lower Fighters.
5. **The way back is fixed with the levels.** It closes when the round after the levels is drawn, as the rest of the cut
   does today (`format_round_drawn`). "Seats" needs a number after it: a next cut where everyone goes on is refused.
6. **Move-up.** The best Lower Fighter in line whose Lower bouts have not started, and who is not out, moves up; the best
   Fighter who went home takes her Lower seat. Nobody went home: no move-up, "nobody left", as today (Eva is never pulled
   out of her Pool with nobody in her seat). Every Lower Fighter started, someone went home: the one who went home takes the
   Upper seat, today's rule.
7. **A bracket seat whose holder is out at the fill** is given as today (rulings 1364, 1365): to the next in the bracket's
   order, which is the Upper seats, the Lower seats, then the Upper Fighters left, then the Lower Fighters left. So a Lower
   seat holder who is out is replaced by an Upper Fighter. With one common table the Fighters left follow the common order. Named, not changed.
8. **Prepared Pools take their level by position:** the first Pools of a round are Upper, the rest Lower, and the numbers go
   on (decision 30). A Pool added by hand to a round with levels is refused (409 `round_has_tiers`): Marie prepares the
   round again with another number of Pools.
9. **The bracket's "By Pool place" fill with "seats" is refused** (409 `pool_place_with_lower_seats`; the fill then says to
   seed overall). Placing two Pool sets in one bracket would need a new placement helper; overall seeding puts the Lower
   seats last, as the spec asks. "Places only" and "one common table" seed by Pool place as today.
10. **Inside the bracket**, two Fighters out in the same round are ordered by their Pool ranking (`final-ranking.ts`,
    `byPoolOrder`), which with levels puts Upper first. So a Lower Fighter who came back up and an Upper one, both out in
    the quarter-final, are placed Upper first.
11. **The standings draw a line only where it is one line in the table shown.** With one common table, the table of a
    round with levels is shown in that common order. A Lower level chosen "by Pool place" over the Fighters left has
    different places in each Pool: it gets no line; the Pools page lists who goes where. The last round has no bracket line,
    as today.

## Global Constraints

- Hard rules 1, 3, 4, 6, 8, 9, 10 of `CLAUDE.md`. Every user-facing string in EN and FR; French words: « niveau
  supérieur », « niveau inférieur », « tour de poules », « poule », « piste », « à définir », « règlement ».
- Individual Tournaments only (decision 18). Two levels at most: Upper and Lower (spec, "Not in this slice").
- A format with no tiers on a cut behaves as part 2: the FAL 2026 golden test, part 2's simulation and spec 67 pass
  untouched; part 2's ranking tests pass unedited (`AcrossRow.tier` is absent, not null, on a round without levels).
- Migrations start at `0320`. `0319` (decision 56 (4), the writer's own-ids check) is committed before this plan starts:
  every redefinition of `write_pool_round` starts from **0319's** body. Read `origin/main` before taking a number.
- Every write of Pool bouts goes through `BoutWritesService` (`apps/api/src/modules/bout-writes/bout-writes.service.ts`,
  guard `bout-writes.guard.test.ts`).
- Reads that the code acts on are paged (`readEveryRowById` needs an `id` column; `readEveryRowOfListOrFault`).
- No new function over 50 lines, no new file over 400 lines: split, never baseline.
- Decision 56 (2), one cut-line row component, is built before Task 11.

## Review Focus

1. **Levels turned on after round 2 was prepared, before its draw.** The prepared round has no Lower Pools. Expected: the
   draw refuses with words (`round_tiers_not_prepared`) when the Lower field holds 2 or more, drops nobody, and the Pools
   page offers "Prepare again". Test in Task 7.
2. **Withdrawals leave the Lower level with 0 or 1 Fighter.** Expected: no Pool of one; the lone Fighter is recorded as
   drawn into no Pool (`DrawRecord.tiers`), so the round still agrees; with 0, the round is drawn with Upper Pools only.
   Test in Task 7 and Task 8.
3. **Ties at both lines** (Upper/Lower, and Lower/home). Expected: the first 409 shows the Upper line's tie; after its pick,
   the second 409 shows the Lower line's tie with the first pick kept; a pick for a line that has no tie is
   `tie_pick_stale`. Test in Task 3 and Task 7.
4. **More Lower seats than Lower Fighters, or seats ≥ the bracket's seat count.** Expected: the spare seats go to the next
   Upper Fighters (call 4); a seat count that leaves the Upper level no seat is refused at the fill (409
   `lower_seats_fill_bracket`, words on the bracket page). Test in Task 3 and Task 10.
5. **A Fighter moved from Upper to Lower by a corrected round 1 result after the draw.** Expected: the Pools page says the
   round no longer agrees, and names her with her level; nobody moves by itself (spec call 5). A move-up does NOT make the
   round disagree. Test in Task 8.

---

## File Structure

| File                                                                                                                                           | Responsibility                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `packages/rules/src/pool-rounds.ts`                                                                                                            | Words: `PoolTier`, `WayBack`, `RoundTiers`, `RoundCut.tiers`.                      |
| `packages/types/src/tournament-format.ts`                                                                                                      | `tournamentFormatOf` reads `tiers` (missing = null); `PoolRoundState` gains tiers. |
| `apps/api/src/modules/events/tournament-format.ts`                                                                                             | Zod of a save, the tier rules, `sameCut` compares tiers.                           |
| `packages/rules/src/results/who-goes-on.ts`                                                                                                    | `GoOn.provisional`.                                                                |
| `packages/rules/src/results/step-field.ts` (new)                                                                                               | `stepField`: who goes where after a round. Pure.                                   |
| `packages/rules/src/results/pool-rounds-ranking.ts`                                                                                            | `rankAcrossRounds` counts the tier in the stage.                                   |
| `packages/db/migrations/0320_pool_tiers.sql` (new)                                                                                             | `pools.tier`; `prepare_pool_round` and `write_pool_round` write it.                |
| `packages/db/migrations/0321_move_up_pool_seat.sql` (new)                                                                                      | `move_up_pool_seat`: two seats in one write.                                       |
| `apps/api/src/modules/pool-standings/pool-tiers.ts` (new)                                                                                      | `tiersOfRounds`: the paged read of each seat's tier.                               |
| `apps/api/src/modules/pool-standings/pool-rounds.service.ts`                                                                                   | `RankingAfter` carries tiers and the common order.                                 |
| `apps/api/src/modules/phases/pool-rounds/round-cut.ts`, `round-field.ts`                                                                       | `roundCut` returns a `StepField`; `plannedTiers`.                                  |
| `apps/api/src/modules/phases/pool-rounds/{prepare-round,draw-round,reserve}.service.ts`, `plan-round-writes.ts`                                | Prepare, draw, move-up.                                                            |
| `apps/api/src/modules/phases/last-round-seeding.ts`, `entrant-reads.ts`, `phases.service.ts`                                                   | The bracket.                                                                       |
| `apps/api/src/modules/pool-standings/cut-line.ts`, `packages/types/src/pool-standings.ts`                                                      | Several lines.                                                                     |
| web-admin `tournaments/_shared/FormatFields.tsx`, `format-words.ts`; `pools/_rounds/*`                                                         | The screens Marie uses.                                                            |
| `apps/web-admin/src/lib/pool-round-label.ts`, web-public `pool-sections.ts`, `components/me/schedule-model.ts`, web-staff `lice-pool-focus.ts` | "Upper"/"Lower" beside a name.                                                     |

---

### Task 1: The tiers in the format

**Files:**

- Modify: `packages/rules/src/pool-rounds.ts`, `packages/types/src/tournament-format.ts`, `apps/api/src/modules/events/tournament-format.ts` (schema, `superRefine`, `sameCut`), `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/_shared/format-words.ts` (`OPEN_CUT` gains `tiers: null`)
- Test: `packages/types/src/tournament-format.test.ts`, `apps/api/src/modules/events/tournament-format.test.ts`

**Interfaces:**

- Produces (in `@myclash/rules/pad`, re-exported by `@myclash/types/tournament-format`):
  ```ts
  export type PoolTier = 'upper' | 'lower';
  export type WayBack = { way: 'places' } | { way: 'common' } | { way: 'seats'; seats: number };
  export interface RoundTiers {
    lower: number | null;
    back: WayBack;
  }
  export interface RoundCut {
    goOn: number | null;
    by: GoOnBy;
    tiers: RoundTiers | null;
  }
  ```
  `goOn` is the Upper level's number when `tiers` is set. `lower: null` = everyone else still in.
- `tournamentFormatOf(stored)` returns every cut with `tiers` (a stored cut without the key reads `tiers: null`); a `tiers`
  that is no `RoundTiers` throws, as a bad cut does today.

- [ ] **Step 1: Write the failing tests.** Types: `it('reads a part 2 cut without tiers as tiers null')`; `it('reads stored tiers')`; `it('throws on seats 0 or a way it does not know')`. API schema: accepts `{ goOn: 16, by: 'overall', tiers: { lower: 16, back: { way: 'seats', seats: 2 } } }`; a cut with `tiers` omitted parses to `tiers: null` (`.nullable().default(null)`); refuses, each with its path: tiers with `goOn: null` (`cuts.0.goOn`); `lower: 1` (`cuts.0.tiers.lower`); `seats: 0`; round 3's `goOn` above round 2's Upper with `places` (`cuts.1.goOn`); round 3's `goOn` above Upper + Lower with `seats` or `common` and `lower` a number; `seats` ≥ the next cut's `goOn`, or `seats` with the next cut's `goOn` null (`cuts.0.tiers.back.seats`). `formatColumnOfSave`: `it('a save that changes only the tiers writes format_json')`; `it('a tiers change after the next round is drawn is 409 format_round_drawn')`.
- [ ] **Step 2: Run** `pnpm --filter @myclash/types test tournament-format` and `pnpm --filter @myclash/api test events/tournament-format`. Expected: FAIL.
- [ ] **Step 3: Implement.** `sameCut` compares `tiers` deeply (`JSON.stringify` of both, keys in a fixed order, or a field-by-field compare). The old rule "round 3 ≤ round 2" becomes "round 3 ≤ the Fighters of round 2": `goOn` (places), `goOn + lower` (other ways, `lower` a number), no bound (`lower` null). `TournamentFormatSchemaIsTheContract` stays green. The format is part of the PATCH tournaments body: `pnpm --filter @myclash/api-client generate`, `quality:openapi-drift` green.
- [ ] **Step 4: Run** the two test files, then `pnpm --filter @myclash/rules build && pnpm --filter @myclash/types build`, then the API and web-admin typecheck. Every `RoundCut` literal in the repo now needs `tiers` (the compile lists them, including `scripts/lib/pool-round*-probe.mjs`'s `THREE`, which is plain JSON and stays valid: `tiers` missing reads null).
- [ ] **Step 5: Commit** `feat(format): a pool round's cut can hold levels`.

### Task 2: The ranking counts the tier

**Files:**

- Modify: `packages/rules/src/results/pool-rounds-ranking.ts`
- Test: `packages/rules/src/results/pool-rounds-ranking.tiers.test.ts` (new)

**Interfaces:**

- `RoundTable` gains `tierOf?: ReadonlyMap<string, PoolTier>` (a round with levels: each Fighter's tier).
- `AcrossRow` gains `tier?: PoolTier` (her last round's tier; the key is absent when that round has none).
- `rankAcrossRounds(tables, card, chain, options?: { tiers?: boolean })`: `tiers` defaults to true; false ignores every
  `tierOf` (the common table's order, Tasks 3 and 5).

- [ ] **Step 1: Write the failing tests** (round 1 of 6; round 2 with Upper {A, B} and Lower {C, D}; E, F went home):
      `it('last round: Upper above Lower above those who went home')` — C's score above A's: order A/B, C/D, E/F.
      `it('stage first: the same groups')`. `it('score first with tiers is stage first (decision 57)')` — C's average above A's, E's above C's: still A, B, C, D, E, F.
      `it('tiers: false orders the round as one table')` — C above A.
      `it('a Lower Fighter who reached round 3 is above an Upper Fighter cut after round 2')`.
      `it('the tier is her last round's')`. `it('no tier key on a round without levels')`.
- [ ] **Step 2: Run** `pnpm --filter @myclash/rules test pool-rounds-ranking`. Expected: the new tests FAIL; `pool-rounds-ranking.test.ts` PASSES unedited.
- [ ] **Step 3: Implement.** The stage step compares the round reached, then the tier (upper 2, lower 1, none 0); with a tier anywhere in `tables` (and `tiers !== false`), `score-first` takes `stepsOf('stage-first', …)`. `levelWithAbove` keeps coming from `counts`, which includes the stage.
- [ ] **Step 4: Run** the rules tests and typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(rules): the ranking over pool rounds counts the level`.

### Task 3: `stepField`, who goes where after a round

**Files:**

- Modify: `packages/rules/src/results/who-goes-on.ts` (`GoOn.provisional`)
- Create: `packages/rules/src/results/step-field.ts`, exported from `packages/rules/src/results/index.ts`
- Test: `packages/rules/src/results/step-field.test.ts`, `who-goes-on.test.ts` (one case for `provisional`)

**Interfaces:**

- `GoOn` gains `provisional: string[]`: who would go on before any pick (ties settled by the order, which ends with the
  alphabet), in ranking order. Every existing field unchanged.
- Produces:
  ```ts
  export interface StepInput {
    /** The WHOLE ranking after the round (tiers counted); Fighters not in the round are in `out`. */
    order: ReadonlyArray<GoOnOrderRow & { tier?: PoolTier }>;
    /** The same rows as one table (`tiers: false`); read only with `back.way === 'common'`. */
    commonOrder: readonly GoOnOrderRow[];
    byPool: ReadonlyArray<{ poolId: string; tier: PoolTier | null; rows: readonly PoolPlaceRow[] }>;
    /** The way back of the levels the round was drawn with; null: the round has no levels. */
    back: WayBack | null;
    /** The next step: its Upper level (or the bracket's seats), how, and its Lower level (absent: none). */
    next: { goOn: number | null; by: GoOnBy; lower?: number | null };
    out: ReadonlySet<string>;
    /** One pick per part, in part order; a part without a tie takes `[]`. */
    picks?: ReadonlyArray<readonly string[]>;
    /** The bracket: never wait; a tie takes `provisional`. */
    wait?: boolean;
  }
  export interface StepPart {
    into: PoolTier;
    from: PoolTier | 'all';
    goOn: GoOn;
  }
  export interface StepField {
    /** Into the next round (its Upper level when it has one), or the bracket; in order. */
    upper: string[];
    /** Into the next round's Lower level; [] without one. */
    lower: string[];
    /** The first tie still waiting, with its part's index; null when none waits. */
    waiting: (RoundTie & { into: PoolTier; part: number }) | null;
    /** The parts read so far, for the cut lines (Task 11). */
    parts: StepPart[];
  }
  export function stepField(input: StepInput): StepField;
  ```
- The parts, in order; each is one `whoGoesOn` over the whole `order`, with every row outside its set added to `out`
  (so "by Pool place" closes the places up), and its `byPool` limited to its Pools:
  1. `back` null: `upper` ← all, `next.goOn`.
  2. `places`: `upper` ← Upper rows, `next.goOn`.
  3. `seats` S: `upper` ← Upper rows, `next.goOn − min(S, Lower in)`; then `upper` ← Lower rows, the rest of `next.goOn`
     that the Upper part did not fill (call 4: either side's spare seats go to the other).
  4. `common`: `upper` ← all, `next.goOn`, with `commonOrder` and every Pool.
  5. `next.lower` present: `lower` ← the rows no earlier part took: with `back` null or `common`, all at once (`commonOrder`
     for `common`); else the Upper rows left first, then the Lower rows left for the rest. `null` = all of them.
- Line by line (call 3): a part whose `whoGoesOn` returns a tie with no pick for that part stops the read: `waiting` is
  that tie, `upper` and `lower` are `[]`, later parts are not read. With `wait: false`, each part takes its
  `provisional` and never waits. A part's pick goes to `whoGoesOn` as its `pick` (so `PickDoesNotFit` keeps its meaning);
  a non-empty pick for a part with no tie also throws `PickDoesNotFit`.

- [ ] **Step 1: Write the failing tests.** Fixture: 14 rows: 12 in the round ranked 1-12 (Upper {1..6} in U1, U2; Lower {7..12} in L1, L2), and 2 cut after round 1 ranked between them under score first (to prove the whole order is read).
      `it('no levels in the round: as whoGoesOn')` — equal to `whoGoesOn` on part 2's fixture, ties included.
      `it('rows cut earlier stay in the order: no phantom tie')` — the 2 earlier rows sit between two level Fighters.
      `it('places: only Upper Fighters go on, even when the next step wants more')` — `goOn: 8` → `upper` = 1..6.
      `it('seats 2: the 4 best Upper, then the 2 best Lower')` — `goOn: 6` → `[1,2,3,4,7,8]`.
      `it('seats 2 with 1 Lower still in: the spare seat goes to the next Upper')` — out {8..12} → `[1,2,3,4,5,7]`.
      `it('seats 2 with 3 Upper still in: the spare seats go to Lower')`.
      `it('common: the best of one table')` — `commonOrder` puts 7 first.
      `it('next Lower null: everyone not taken, Upper left first')` — places, `goOn 4`, `lower: null` → `[5,6,7,…,12]`.
      `it('next Lower 3 by Pool place: places close up over the Fighters taken')`.
      `it('a tie at the Upper line waits; the Lower line is not read')`; `it('with its pick, the Lower line's tie waits')`; `it('both picks: drawn, a Fighter in both ties placed by her two picks')`; `it('a pick for a part with no tie throws PickDoesNotFit')`.
      `it('wait false: every tie takes the provisional order')`.
- [ ] **Step 2: Run** `pnpm --filter @myclash/rules test step-field who-goes-on`. Expected: FAIL.
- [ ] **Step 3: Implement.** Helpers so no function passes 50 lines: `partsOf(input)`, `runPart`, `leftAfter`.
- [ ] **Step 4: Run** the rules tests, typecheck, and `pnpm --filter @myclash/rules build` (the API reads `dist`). Expected: PASS. `GoOn.provisional` is a new key: the `toEqual` on whole `GoOn` objects in `who-goes-on.test.ts` and `round-cut.test.ts` gain it (an edit on purpose, said in the commit).
- [ ] **Step 5: Commit** `feat(rules): who goes where after a pool round with levels`.

### Task 4: A Pool stores its tier (migration 0320)

**Files:**

- Create: `packages/db/migrations/0320_pool_tiers.sql`, `scripts/lib/pool-tiers-probe.mjs` (imported by `scripts/db-cascade-probe.mjs`, `EXPECTED_CHECKS` from 444 up by its checks)
- Modify: `apps/api/src/modules/phases/pool-rounds/plan-round-writes.ts` (`RoundTarget.tier`, `RoundWrites.pools[].tier`, `planTierWrites`), `pool-round-writes.ts` (`preparePoolRound`'s Pools carry `tier`; `roundPoolsOf` reads `tier`), `prepare-round.service.ts` (~l.70) and `draw-round.service.ts` (~l.264): their targets take `tier: null` until Task 7, `scripts/side-readers-ledger.json` (the migration's line)
- Test: `plan-round-writes.test.ts`, `pool-round-writes.test.ts`, the probe

**Interfaces:**

- `pools.tier text null check (tier in ('upper', 'lower'))`. Null: a round without levels, every round 1.
- `prepare_pool_round` (0315) inserts `tier = pool_row ->> 'tier'`; `write_pool_round` (**0319's body**) writes
  `tier = w ->> 'tier'` on insert and update. Nothing else changes, grants and `notify pgrst` included.
- `RoundTarget { size; entrantIds; tier: PoolTier | null }`; `planRoundWrites` copies it to each write.
- `planTierWrites(now: RoundPool[] /* with tier */, targets: RoundTarget[], firstNumber): RoundWrites` (same file): each
  tier is planned against ITS OWN prepared Pools (`planRoundWrites` once per tier, Lower numbered on after Upper), the two
  plans joined (`plannedPools`/`plannedBouts` of the whole round, `removePools` and `pools` concatenated). So an Upper
  level drawn into fewer Pools drops an Upper Pool, never turns one into a Lower Pool. A round without tiers calls
  `planRoundWrites` as today. `RoundPool` gains `tier`. In a round with tiers, a Pool with no tier (prepared before the levels were turned on) counts as Upper, so it is in `plannedPools` and never answers `stale` forever.

- [ ] **Step 1: Write the failing tests.** `plan-round-writes.test.ts`: `it('writes each Pool's tier')`; `planTierWrites`: `it('prepared U5 U6 L7 L8, Upper into 1 Pool: U6 goes, L7 and L8 keep their bouts and become Pools 6 and 7')`, `it('a round without tiers plans as planRoundWrites')`. `pool-round-writes.test.ts`: the RPC payloads carry `tier` (assert the arguments, not only the call). Probe: a round prepared with two Upper and one Lower Pool reads back those tiers; `write_pool_round` moving a Pool from Upper to Lower; a write with `tier: 'middle'` refused by the check.
- [ ] **Step 2: Run** the unit tests (FAIL) and `db-probes.sh` on the old schema (the new probe FAILS).
- [ ] **Step 3: Implement** the migration (header in the house style: story, what changes, the race named — none new, the round lock covers it — what does not change) by copying 0319's and 0315's bodies with a script that checks its anchors, and the TypeScript.
- [ ] **Step 4: Verify.** Replay on Postgres 17, `db-probes.sh` all green, read both functions back (`\sf`) and see the `tier` lines; `db-break.mjs` with four breaks (tier not written: prepare insert, write insert, write update; the check dropped): each turns the probe red.
- [ ] **Step 5: Commit** `feat(db): a Pool stores its level (migration 0320)`.

### Task 5: The ranking after a round carries the tiers

**Files:**

- Create: `apps/api/src/modules/pool-standings/pool-tiers.ts`
- Modify: `apps/api/src/modules/pool-standings/pool-rounds.service.ts`, `pool-standings.service.ts` (the by-pool answer's Pool gains `tier`, from the same Pool read), `packages/types/src/pool-standings.ts`
- Test: `pool-tiers.test.ts`, `pool-rounds.service.test.ts`

**Interfaces:**

- `tiersOfRounds(db, phaseIds: string[]): Promise<Map<string /* phaseId */, Map<string /* entrantId */, PoolTier>>>` —
  one paged read (`readEveryRowById`) of `pool_members`: select `'id, registration_id, pools!inner(tier, phase_id)'`,
  `.in('pools.phase_id', phaseIds)`, `.not('pools.tier', 'is', null)`, ordered by `id`.
- `RankingAfter` gains `commonRows: Array<AcrossRow<PoolStandingsRow>>` (`tiers: false`); each `byPool` Pool `tier`.
  `tablesUpTo` sets each table's `tierOf`. `overallTable` of a round with levels orders by `commonRows` when its way back
  is `common`, else by `rows` (call 11).

- [ ] **Step 1: Write the failing tests.** `pool-tiers.test.ts`: the select string, the three filters and the order asserted; 1200 seats over two pages come back whole (`maxRows: 1000` double). `pool-rounds.service.test.ts`: `it('ranks Upper above Lower after a round with levels')`, `it('commonRows ignores the tier')`, `it('byPool carries each Pool's tier')`, `it('a format without tiers sends the same reads as before')` (the request list of an existing case, unchanged).
- [ ] **Step 2: Run** `pnpm --filter @myclash/api test pool-tiers pool-rounds.service`. Expected: FAIL.
- [ ] **Step 3: Implement.** Skip the read when no cut has tiers. Run `node scripts/check-side-readers.mjs`: `pool-tiers.ts` reads `pool_members.registration_id` and may need a ledger line.
- [ ] **Step 4: Run** the API tests of `pool-standings/` and `phases/`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(standings): the ranking after a pool round knows each Fighter's level`.

### Task 6: `roundCut` reads the step, and the planned Fighters per tier

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/round-cut.ts`, `round-field.ts`, `round-states.ts`, `pool-rounds-simulation.harness.ts` (its `roundCut` call), `packages/types/src/tournament-format.ts` (`PoolRoundState`, `PoolRoundTie`)
- Test: `round-cut.test.ts`, `round-field.test.ts`, `round-states.test.ts`, `round-states.cut.test.ts`

**Interfaces:**

- `roundCut(after, format, round, out, picks?): StepField` — `order` = `after.rows` (whole), `out` = `out` ∪ Fighters not
  in round `round − 1`; `back` = `format.cuts[round − 3]?.tiers?.back ?? null`; `next` from `format.cuts[round − 2]`
  (`lower` only when that cut has tiers). `tieWords` names the waiting tie, its `into` and `part`.
- `plannedTiers(format, stillIn, round): { upper: number; lower: number }` (`lower` 0 without levels) replaces
  `plannedFighters`; it follows the same ways as `stepField` (places: the next Upper from the Upper alone).
- `PoolRoundTie` gains `into: PoolTier` and `part: number`; `PoolRoundState.ties` holds the one waiting tie (or none);
  `PoolRoundState` gains `tiers: { upper: number; lower: number } | null`; `PoolLine.tier: PoolTier | null`.

- [ ] **Step 1: Write the failing tests.** `round-field.test.ts`: 40 still in, tiers 16/16 → `{ 16, 16 }`; `lower: null` → `{ 16, 24 }`; three rounds, tiers 16/16 seats 2 then `goOn 8` → round 3 `{ 8, 0 }`. `round-cut.test.ts`: a round with levels gives `upper` and `lower`; a part 2 format gives `upper` equal to the old `entrantIds` (the old cases kept, reading `.upper`). `round-states.test.ts`: the waiting tie carries `into`; `tiers` is filled.
- [ ] **Step 2: Run** the four tests. Expected: FAIL.
- [ ] **Step 3: Implement**, and move every reader of `roundCut(...).entrantIds` to `.upper` (`grep -rn "roundCut(" apps/api/src`: draw, cut line, round states, the simulation harness).
- [ ] **Step 4: Run** `pnpm --filter @myclash/api test phases pool-standings` and typecheck. Expected: PASS.
- [ ] **Step 5: Commit** `feat(phases): who goes on after a pool round reads the levels`.

### Task 7: Prepare and draw each tier

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/pool-rounds.dto.ts`, `prepare-round.service.ts`, `draw-round.service.ts`, `apps/api/src/modules/phases/phases.service.ts` (`insertEmptyPool`'s caller: refuse in a round with tiers)
- Test: `prepare-round.service.test.ts`, `draw-round.service.test.ts`, the Add Pool test of `phases.service`

**Interfaces:**

- `prepareRoundSchema` and `drawRoundSchema` gain `lower: { poolCount?: number; targetSize?: number }` (optional, same
  bounds, one of the two); the top-level pair is the Upper level's. `lower` on a round without levels: 400
  `round_has_no_tiers`. `drawRoundSchema`'s `tiePick` becomes `tiePicks: z.array(z.array(z.uuid()).max(500)).max(4)`;
  in the same commit the client sends `tiePicks` (`RoundPanel.tsx` ~l.82, `round-actions.ts`), so no draw meets a 400
  between Tasks 7 and 13; `pnpm --filter @myclash/api-client generate` and `quality:openapi-drift` green.
- The draw plans with `planTierWrites` (Task 4). `archive.tables.ts`'s `phases.json` gains
  `config_json.draw.tiePicks[].[]`, `config_json.draw.tiers.upper[]`, `config_json.draw.tiers.lower[]` (the old
  `config_json.draw.tiePick[]` STAYS beside them, for an archive downloaded before), each mapped to `registrations`, with a round-trip case in `archive-pool-rounds.test.ts`.
- Prepare: Upper sizes from `plannedTiers(…).upper`, Lower from `.lower`; targets Upper first, then Lower, each with its
  tier. An Upper level of one Pool is allowed (decision 29).
- Draw: `field` returns the `StepField`; a `waiting` tie is 409 `tie_at_cut` with `ties: [that tie]`; `drawRound` runs once
  per tier (its own sizes, the shared `met`, the same `how`, clubs apart) into the prepared Pools of that tier; "no Pool of
  one" per tier; a tier with 0 Fighters fills no Pool (its prepared Pools go). `DrawRecord` gains
  `tiers: { upper: string[]; lower: string[] }` (the field as chosen, a lone Lower Fighter included) and stores `tiePicks`.
- Refusals (409): `round_tiers_not_prepared` (the Lower field holds 2 or more and the round has no Lower Pool, or the format
  has no tiers and the round has Lower Pools); `round_has_tiers` (Add Pool on a round with tiers).

- [ ] **Step 1: Write the failing tests.** Prepare: `it('prepares 2 Upper and 2 Lower Pools, numbered on')` (round 1 has Pools 1-4 → 5, 6 Upper, 7, 8 Lower; the RPC arguments asserted). `it('refuses lower on a round without levels')`. Draw: `it('draws each tier into its own Pools')`; `it('a prepared round without Lower Pools: 409 round_tiers_not_prepared, nothing written')`; `it('1 Lower Fighter left: no Pool of one, she is in DrawRecord.tiers')`; `it('0 Lower Fighters: Upper Pools only, the Lower Pools go')`; `it('the Upper tie, then the Lower tie, then the draw')` (the second 409's body holds the Lower tie, computed with the first pick); `it('Upper drawn into fewer Pools than prepared: the Lower Pools keep their pistes, times and referees')`. Add Pool: `it('refuses a Pool by hand in a round with levels')`, and its words where Add Pool's errors show (EN/FR, a test there: `round_has_tiers` is thrown in `phases.service.ts`, which `round-actions.refusals.test.ts` does not scan).
- [ ] **Step 2: Run** `pnpm --filter @myclash/api test prepare-round draw-round phases.service`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep `drawInto` under 50 lines: a `drawTier(pools, entrants, ask)` helper per tier; `drawInto` joins the two targets lists.
- [ ] **Step 4: Run** the `phases/` and `bout-writes/` API tests (`bout-writes.guard.test.ts` included). Expected: PASS.
- [ ] **Step 5: Commit** `feat(phases): prepare and draw the Upper and Lower Pools of a round`.

### Task 8: The round agrees per tier

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/round-agreement.ts`, `round-states.ts`, `packages/types/src/tournament-format.ts` (`PoolRoundAgreement`), web-admin `pools/_rounds/RoundNotices.tsx`; i18n `organizer.pools.rounds.disagree.tier.{upper,lower}`
- Test: `round-agreement.test.ts`, `RoundNotices` test

**Interfaces:**

- The agreement compares the field `stepField` gives now with `DrawRecord.tiers` stored at the draw, never the seats (a
  move-up changes seats, not the draw). `shouldBeIn` and `shouldNotBeIn` become `Array<{ entrantId: string; tier:
PoolTier | null }>`: a Fighter in the wrong tier is in both.

- [ ] **Step 1: Write the failing tests** `it('a Fighter now Lower, drawn Upper, makes the round disagree')`, `it('same names, same tiers: agrees')`, `it('a move-up after the draw: still agrees')`, `it('a lone Lower Fighter drawn into no Pool: agrees')`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** API and web-admin tests of `pools/_rounds`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(phases): a drawn round that no longer agrees names the level`.

### Task 9: Move-up (decision 59, migration 0321)

**Files:**

- Create: `packages/db/migrations/0321_move_up_pool_seat.sql`, `scripts/lib/pool-move-up-probe.mjs` (in `db-cascade-probe.mjs`)
- Modify: `apps/api/src/modules/phases/pool-rounds/reserve.service.ts`, `pool-rounds.dto.ts` (`replaceSeatSchema` gains `upId`), `apps/api/src/modules/bout-writes/bout-writes.service.ts` (`replaceSeat` follows the whole phase: `phaseScope`), `bout-writes.controller.ts` (~l.192), `pools/_rounds/ReserveButton.tsx`, `round-actions.ts`, `packages/db/test/replace-pool-seat.test.ts` (or a sibling for the new function), `scripts/lib/pool-round-draw-probe.mjs` (`CALLS` gains `move_up_pool_seat`), the side-readers ledger
- Test: `reserve.service.test.ts`, `bout-writes.service` test, the probe, `ReserveButton` test

**Interfaces:**

- `move_up_pool_seat(p_phase uuid, p_out uuid, p_up uuid, p_in uuid, p_match_rules uuid) returns text`: takes the
  Tournament's round lock (`pg_advisory_xact_lock`, as 0318) BEFORE its block; a seat of `p_out` missing answers `gone`
  (`up_gone` for `p_up`), as `replace_pool_seat` would; then checks `p_out`'s seat is in an Upper Pool and `p_up`'s in a
  Lower Pool of `p_phase` (else `not_tiers`); then in one `begin … exception when sqlstate 'MU001'`
  block: `replace_pool_seat(p_phase, p_up, p_in, …)`, then `replace_pool_seat(p_phase, p_out, p_up, …)`; an answer not
  `done` raises `MU001` with the answer, the handler returns it (the first step's answers as the literals `up_gone`,
  `up_taken`, `up_round_over`, `up_started`, `up_forfeit_recorded`). Only `MU001` is caught: `P0002` and others pass.
  SECURITY INVOKER, search_path pinned, execute for `service_role` only, `notify pgrst`.
- `ReserveAnswer` gains `moveUp: { entrantId: string; name: string; poolName: string } | null` (call 6).
- `POST …/replace` body: `{ reserveId, upId? }`; with `upId`, `move_up_pool_seat`.

- [ ] **Step 1: Write the failing tests.** Probe: move-up writes both seats; Eva's Lower bout started → `up_started`, both seats as before; `p_up` in an Upper Pool → `not_tiers`; two move-ups at once, the second reads `gone`; the web roles may not run it (42501). Service: `it('an Upper seat offers the best Lower Fighter not out whose bouts have not started')`, `it('nobody went home: nobody_left')`, `it('every Lower Fighter started: the one who went home takes the Upper seat')`, `it('a Lower seat: the best who went home')`. Bout writes: `it('a move-up follows those out in the whole round')` (an out opponent in the Lower Pool forfeits the new bout). Button: the sentence names both moves (EN/FR).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** Audit `pool.seat_moved_up` with `{ out, up, in }`; the notice (`tellRoundDrawnLater`) tells both who moved. Each `up_*` code is written as a literal in `REFUSALS` (`round-actions.refusals.test.ts` scans literals). The DTO change: `api-client` generated again, `quality:openapi-drift` green.
- [ ] **Step 4: Verify** replay + `db-probes.sh`, `\sf move_up_pool_seat`; breaks: the exception block removed (a failed second step leaves the first written: red); the tier check removed (red).
- [ ] **Step 5: Commit** `feat(phases): an Upper seat goes to the best Lower Fighter, her seat to the next (migration 0321)`.

### Task 10: The bracket after a round with levels

**Files:**

- Modify: `apps/api/src/modules/phases/last-round-seeding.ts`, `phases.service.ts` (the fill, ~l.1505), `entrant-reads.ts` (`countBracketEntrants`, `entrantsAfterRounds`), `pool-rounds-simulation.harness.ts` (its `lastRoundSeeds` call); web-admin bracket page refusal words for `lower_seats_fill_bracket` and `pool_place_with_lower_seats` (EN/FR)
- Test: `last-round-seeding.test.ts`, `phases.bracket-entrants.test.ts`, the fill's test

**Interfaces:**

- `lastRoundSeeds(after, seatCount): RankedEntrant[]` — from `stepField` with `next = { goOn: seatCount, by: 'overall' }`,
  the last round's `back`, `out` = the Fighters NOT in the last round (as `lastRound === after.round` filters today, spec
  call 2; a withdrawn Fighter of the last round stays in, left to `seatRankingInTiers`), and `wait: false` (the fill never
  waits, as today): the parts' Fighters in order, then the tail: the Upper left, then the Lower left (places: no Lower;
  common: the tail in `commonOrder`).
- By Pool place: `places` → `seatByPoolPlace` over the Upper Pools; `common` → every Pool, `overallRank` from
  `commonRows`; `seats` → 409 `pool_place_with_lower_seats` (call 9).
- `countBracketEntrants`: places → the last round's Upper Fighters; other ways → every Fighter of it. Before it is drawn
  (`entrantsAfterRounds`): `plannedTiers(format, stillIn, last)`'s `upper` (places) or `upper + lower`.
- 409 `lower_seats_fill_bracket` when `seats ≥ seatCount`.

- [ ] **Step 1: Write the failing tests.** Score first, a Fighter cut after round 1 ranked above every last-round Fighter: she takes no seat. 24 in the last round, Upper 16 / Lower 8, bracket of 8: places → seeds 1-8 all Upper; seats 2 → seeds 7, 8 the 2 best Lower; common → the best 8 of one table; a tie at a part's line: seeds still given, in order; by Pool place with seats → 409; count: places 16, seats 24, before the draw the same from the format; `seats: 8` with 8 seats → 409.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `phases.bracket-*.test.ts`, `out-entrants*.test.ts`, the simulation. Expected: PASS, part 2's untouched.
- [ ] **Step 5: Commit** `feat(phases): the bracket reads the levels' way back`.

### Task 11: The cut lines

**Files:**

- Modify: `apps/api/src/modules/pool-standings/cut-line.ts`, `packages/types/src/pool-standings.ts`, `packages/ui/src/utils/standings-cut.ts`, the one cut-line row (decision 56 (2)), admin `StandingsTab.tsx`, public `StandingsView`/`StandingsTable`; i18n `common.standingsCut.*`
- Test: `cut-line.test.ts`, `standings-cut.test.ts`, the row's test

**Interfaces:**

- `StandingsCut` becomes `{ round; final; lines: Array<{ into: PoolTier | 'next'; lastRank: number | null; poolPlaces: { whole: number; shared: number | null } | null }> }`.
  `lastRank` is the rank, in the table the screen shows (`overallTable`: the round's Fighters ranked 1..n, by `rows`, or
  by `commonRows` with `common`), of the part's last Fighter taken; a part whose Fighters are not the top of one block of
  that table gets `lastRank: null`. (Part 2's score-first line had the same gap: `cut-line.ts:32` sends a rank of the
  whole ranking; this mapping fixes it for both.) `poolPlaces` only for a part that
  reads whole Pools with nobody taken before it (call 11). `into: 'next'` when the next round has no tiers.
- `cutLine` reads `stepField` with `wait: false` (a line at a tie sits at its provisional place, as part 2's `lastRank`
  does today), and reads a round whose cut exists even with `goOn` null when a later part leaves someone out; the last
  round: none.
- `cutMarks(rows, cut)` returns one mark per line; the row's words by `into`: "Upper Pools of round N", "Lower Pools of
  round N", "Goes on to round N".

- [ ] **Step 1: Write the failing tests.** Round 1 with tiers 16/16 (overall): two lines, ranks 16 and 32. Round 2 with seats 2: one line in the Upper block, one in the Lower block, each at its shown rank. Common: one line in the common order. A Lower part by Pool place over Fighters left: no Pool line. A part 2 cut: one line, the same numbers as before.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** API, ui (`pnpm --filter @myclash/ui build` first) and web-public/web-admin standings tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(standings): the cut lines of a round with levels`.

### Task 12: The format screen

**Files:**

- Modify: `tournaments/_shared/FormatFields.tsx`, `format-words.ts`, `useTournamentFormat.ts`; i18n `organizer.tournaments.poolRounds.tiers.*` (EN, FR)
- Test: `format-words.test.ts`, `FormatFields` test

**Interfaces:**

- `withTiers(format, after, tiers: RoundTiers | null): TournamentFormat`.
- Per cut: a "Levels" switch; when on, "Upper" (the `goOn` field relabelled), "Lower" (empty = everyone else), and three
  cards for the way back, each with a description (places only; seats, with a number; one common table). Closed with the
  cut (`cutClosed`).

- [ ] **Step 1: Write the failing tests.** `withTiers` keeps the other cut; switching off sets `tiers: null`; the body the form sends parses with the API's `tournamentFormatSchema`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement**, tokens only.
- [ ] **Step 4: Run** web-admin tests, typecheck, lint, the i18n tests (`packages/i18n` alone). Expected: PASS.
- [ ] **Step 5: Commit** `feat(format): the format screen sets the levels`.

### Task 13: The Pools page with levels

**Files:**

- Modify: `pools/_rounds/RoundPanel.tsx`, `PreparedPools.tsx`, `TiePick.tsx` (keeps earlier picks, one per part), `round-actions.ts` (refusal codes `round_has_no_tiers`, `round_tiers_not_prepared`, `round_has_tiers`, `not_tiers`, the `up_*` literals), `useRoundWrites.ts`; i18n `organizer.pools.rounds.*`
- Test: `round-actions.refusals.test.ts` (red until each code has words), `PreparedPools`/`TiePick` tests

- [ ] **Step 1: Write the failing tests.** Prepare sends `lower`; prepared Pools listed in two groups, "Upper" and "Lower"; a tie names its line ("Between Upper and Lower", "Between Lower and home"). The second tie's data source is the 409 body (`round-states` reads no pick, so `PoolRoundState.ties` holds the first line's tie only): the page keeps the picks in its state, reads `ties` from a `tie_at_cut` 409 (`ApiFailure.details.ties`, `packages/api-client/src/request.ts:64`) and shows that tie with the earlier picks kept; the next draw sends them all in `tiePicks`. Test: a draw answered 409 with a part-1 tie shows the TiePick for it, and the next request carries `[[part-0 pick], [part-1 pick]]`. A reload forgets the picks: Marie picks again (named).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** web-admin tests and lint. Expected: PASS.
- [ ] **Step 5: Commit** `feat(pools): the Pools page prepares and draws each level`.

### Task 14: "Upper" and "Lower" beside a Pool's name

**Files:**

- Modify: the API reads that send `poolRound` (`grep -rln "poolRound" apps/api/src --include=*.ts`, today: schedule grid and `schedule-grid-match.ts`, assignment board, `block-commitments.ts`, programme, venues, public schedule, fight spans, MCP standings, `phases/last-round-pool.ts`) send `poolTier` from the same select; `apps/web-admin/src/lib/pool-round-label.ts` (`poolWithRound(name, round, t, tier?)`), web-public `pool-sections.ts` and `components/me/schedule-model.ts`, web-staff `lice-pool-focus.ts`, `notice-texts/pool-round-texts.ts`; i18n `organizer.pools.rounds.poolInRoundTier` (EN `'{pool} · Round {round} · {tier}'`, FR `'{pool} · Tour {round} · {tier}'`), `common.poolTier.{upper,lower}` (EN "Upper"/"Lower", FR « Niveau supérieur »/« Niveau inférieur »)
- Test: each read's select string asserted; `pool-round-label.test.ts`; `pool-sections.test.ts`; `schedule-model.test.ts`; `lice-pool-rounds.test.ts`; `pool-round-texts` test

- [ ] **Step 1: Write the failing tests.** `poolWithRound('Pool 7', 2, t, 'lower')` → "Pool 7 · Round 2 · Lower" (FR "Pool 7 · Tour 2 · Niveau inférieur": the Pool's name is stored data); no tier changes nothing; each read's select string contains `tier`.
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement.** One label owner per app.
- [ ] **Step 4: Run** `gates-select.sh`, then the four offline specs on the stack (`06`, `08`, `40`, `tests/a11y/pad-offline-drill.spec.ts`: web-staff changed). Expected: green.
- [ ] **Step 5: Commit** `feat(pools): every screen says Upper or Lower beside a Pool's name`.

### Task 15: MCP

**Files:**

- Modify: `apps/api/src/modules/mcp/tools/draft-tools.ts` (`draft_pools`), `tournament-standings.ts`
- Test: `draft-pools.test.ts`, `tournament-standings` test

- [ ] **Step 1-5:** `draft_pools`'s note names the levels when a cut has tiers; `tournament_standings` sends `tier` per row. Tests first, then the code, then commit `feat(mcp): the assistant reads the levels`.

### Task 16: A whole Tournament with levels, simulated and on the stack

**Files:**

- Modify: `apps/api/src/modules/phases/pool-rounds/pool-rounds-simulation.harness.ts`, `pool-rounds-simulation.test.ts`, `.github/workflows/e2e-prod.yml` (~l.114: `E2E_POOL_TIERS: '1'` beside `E2E_POOL_ROUNDS`)
- Create: `tests/e2e/68-pool-tiers.spec.ts` (`E2E_POOL_TIERS=1`, its own `club` Event put back to `test`, as spec 67)

- [ ] **Step 1: Write the simulation cases.** 40 Fighters; two rounds with tiers 16/16 for each way back (places, seats 2, common), three rounds with tiers at both steps; fixed results. Checks: nobody in two Pools of a round; no Upper Fighter in a Lower Pool; every Fighter who went on fights; places hold each Fighter once; Upper above Lower above home outside the bracket; the bracket's seats per way back. At most 4 seeds per case (lesson of `f20f233de`).
- [ ] **Step 2: Run** with `stepField` broken (`seats` given to Upper): Expected: FAIL; restore with `git restore`.
- [ ] **Step 3: Write spec 68**: Marie turns on levels, prepares 2+2 Pools, finishes round 1, draws round 2, sees "Upper"/"Lower" on the Pools page and the public page, finishes round 2, fills the bracket with seats 2 (overall).
- [ ] **Step 4: Run** on the isolated stack (`C:\Users\Tony\.claude\plans\wizard-tools\e2e-stack\`: `build.sh`, `up.sh`, `run-one.sh 68 …`), with 67, 06, 08, 40 and the pad drill. Expected: PASS.
- [ ] **Step 5: Commit** `test(phases): a whole Tournament with levels, simulated and in the browser`.

### Task 17: Docs

**Files:**

- Modify: `docs/decisions/ADR-023-a-pool-round-is-a-phase.md` (amended: tiers live in the cut and on the Pool), `docs/HIERARCHY.md` ("Level (of a Pool)", code name `tier`, beside the referee levels), `docs/ARCHITECTURE.md` §5.2, §11quater.1, `DESIGN.md` ("The cut line": several lines), the organiser guide EN/FR (a levels paragraph and a screenshot, `tests/guide/_pool-rounds.ts`)
- Move: the spec to `docs/superpowers/archive/specs/`; delete this plan.

- [ ] **Step 1:** Write the docs; run `pnpm quality:docs-drift` and the mermaid gate directly. Expected: green.
- [ ] **Step 2: Commit** `docs: a pool round can have levels`.

### Closing

One independent review (`code-architecture-reviewer`), its fixes, the EN/FR look on the isolated stack before it (the walk
`C:\Users\Tony\.claude\plans\wizard-tools\e2e-stack\walk\pool-rounds-walk.spec.ts`, with the levels), `full-chain.sh` once,
`git fetch`, rebase on `origin/main`, `git push origin HEAD:main`, CI, memory note, handoff.
