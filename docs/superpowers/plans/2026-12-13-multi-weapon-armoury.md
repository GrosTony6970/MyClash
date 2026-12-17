# Multi-weapon team Tournament (the armoury) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A team Tournament can play Lyon AMHE's multi-weapon format: a stock of weapons, an Armoury
call that rolls initiative and weapons per Fighter before a set of bouts, the weapon shown per bout,
and teams drawn from ticked people.

**Architecture:** The Match itself runs on today's settings and is only proved (slice 1). The stock
is one new column on `tournaments`. A call is three new tables and one database function that writes
every roll under a lock on the call's row; the API picks the dice faces with `crypto.randomInt` and
hands them to that function, so the function is deterministic and testable. The weapon of a bout
rides the reads that carry the weapon per seat today (`summaryTeams`, the TV payload) and reaches
the screens through one new reader beside `seatWeaponOf`.

**Tech Stack:** Postgres (Supabase) migrations, NestJS API (`apps/api`), Next.js admin
(`apps/web-admin`), scoring PWA (`apps/web-staff`), public site (`apps/web-public`), shared
`@myclash/types` and `@myclash/ui`, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-13-multi-weapon-tournament-design.md` (decisions D1-D22,
calls 1-17). Read it first; this plan argues from it.

## In plain words

1. **Slice 1, the bout plays.** Nothing new for the organiser. We write the proof that a team bout
   with hit points, 30-second turns and a 3-minute limit ends the way the club's rules say. If the
   proof fails, the scoring engine has a fault and we fix that fault.
2. **Slice 2, the stock.** On the Team rules tab the organiser switches the Armoury on and lists her
   weapons with a count each. She can type a weapon MyClash does not know.
3. **Slice 3, the call in one click.** A new Armoury page. She ticks the bouts that go to the armoury
   together and presses "Roll for everyone" twice: once for the queue, once for the weapons. Each
   Fighter's weapon then shows on the scorekeeper's tablet, the hall TV and the public bout page.
   Three buttons per Fighter repair a result: roll again, exchange, set by hand.
4. **Slice 4, the Fighters roll.** The same page gets a full-screen view where each Fighter taps
   "Roll" and watches a dice, and a mode where the organiser types what real dice said.
5. **Slice 5, team draw.** On the Teams page she ticks people, sorts them by rating or by hand, and
   MyClash makes the teams.
6. **Slice 6, a second series of Pools for teams.** Not planned here. The wizard's pool rounds are on
   `main`; slice 6 gets its own design after slice 5.

```text
 slice 1 ──┐                                              each box = one push to main
           ├─> slice 3 ──> slice 4
 slice 2 ──┘
 slice 5      (independent, any time after slice 1)
 slice 6      (its own design, after slice 5)
```

## Global Constraints

- Hard rule 1: no score is stored or computed here. A Match weapon is a label (ruling 1317).
- Hard rule 3: the offline specs stay green after every task that touches `apps/web-staff`:
  `tests/e2e/06-offline-sync.spec.ts`, `08-offline-custom-ruleset.spec.ts`, `40-offline-bout.spec.ts`,
  `tests/a11y/pad-offline-drill.spec.ts`.
- Hard rule 4: every new table enables RLS in its own migration. Only `match_weapons` gets a read
  rule. No web role writes. Functions: `security invoker`, `set search_path = public, pg_catalog`,
  execute revoked from `public, anon, authenticated`, granted to `service_role`.
- Hard rule 5: the stock is names and counts. No formula, no face table.
- Hard rule 6: every sentence on screen is an i18n key in `en` and `fr`. Organiser strings go under
  `organizer.armoury.*` and `organizer.teams.draw.*` in `packages/i18n/src/messages/{en,fr}/organizer.ts`.
- Limits (spec call 12): at most 20 weapon types, count 1 to 99, name 1 to 60 characters.
- Initiative dice: 20 faces. Weapon dice: one face per weapon type of the Armoury (D7).
- A Tournament with no Armoury sends the same bytes as today on the tablet's bout summary, the TV
  payload and the public bout read, and makes no added read (spec anti-goal, spec lines 72-73). Tests
  pin the base's select strings, table counts and the TV `tournament` object's keys as literals, and
  assert `.rpc()` is not called. (The staff `GET tournaments/:id` reads `select('*')`,
  `events.service.ts:3279`, and gains `"armoury": null`: the Team rules tab needs that key.)
- Migration numbers: take max+1 on `main` at build time (the max is `0323` on 2026-12-17; expect 0324
  or later). This plan names them `NNNN_a` to `NNNN_c`.
- Database behaviour is proved on a real Postgres by the **probes**, not by `packages/db/test`
  (those tests read the migration text only, `packages/db/test/match-lineups.test.ts:1-13`). Write
  and race cases go in `scripts/lib/<name>-probe.mjs` / `<name>-race.mjs`, registered in
  `scripts/db-cascade-probe.mjs` (seed: `packages/db/fixtures/cascade-probe-seed.sql`; race helper
  `race` of `scripts/lib/team-kind-race.mjs`); anon reads and web writes go in
  `scripts/lib/rls-probe-tables.mjs` (`VERDICTS`, `API_ONLY_WRITES`; seed
  `packages/db/fixtures/rls-probe-seed.sql`). A `packages/db/test/<name>.test.ts` pins the migration
  text (RLS on, the rules, no web grant). Run: `pnpm db:migrations:replay`, `pnpm db:review`,
  `pnpm db:rls-probe`, `CASCADE_PROBE_DISPOSABLE=1 DATABASE_URL=… pnpm db:cascade-probe`.
- Every script and commit message is a file (Write tool), then `node file.mjs` / `git commit -F file`.
  Stage explicit paths. One concern per commit.
- Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`. Before each push: the full
  `myclash-gates` chain once.
- A test that guards behaviour is seen red first (remove the line, run, `git restore`).
- CI does not run `tests/e2e`. Each e2e spec here runs on the operator's isolated local e2e stack
  (local tooling of the team track; its path is in the track's session memory note). Re-point it to
  `.claude/worktrees/multi-weapon` in all four places: `WT=` in `run-spec.sh` and `dc.sh`, both
  paths of `playwright.tt.config.ts` (the base config import and `WT`), and `down.sh`. A spec
  without `E2E_TEAM_TOURNAMENT=1` skips with exit 0, so read the counts; every new spec carries
  that skip guard (`61-team-seat-weapons.spec.ts:36, 99`).
- E2E spec numbers: 66-69 are taken on `main`. This plan uses **70, 71, 72**. Each spec task also
  edits `tests/e2e/README.md`: the range line (`01`…`72`, gated by `scripts/check-docs-drift.mjs`),
  one env-flag row and one Status row.
- New words go into `docs/HIERARCHY.md` in the task that first shows them; `docs/ARCHITECTURE.md`
  gets the data and module paragraph in each slice's last task.

## Points the plan settled

Points 1-3 were found while planning; the spec was corrected for points 1 and 2 the same day, and
the operator was told of all three. Points 4-9 come from the plan review of 2026-12-17.

1. **The database function owns "what a face gives".** The rack must be read under the call's lock.
   TypeScript keeps the rack for display (`rackOf`) and the queue order (`queueOf`). The acceptance
   line "for every rack and every face" is a database test (Task 3.2).
2. **The stock is a column of the Tournament, so the public API can read it** with the Tournament's
   row, as it reads the team rules and the weapon per seat. No public page shows it. A closed table
   would cost one more read on every bout summary for no gain: a stock names no person. The queue
   and the roll history stay closed.
3. **The server does not enforce the queue's order on a single roll.** A press names its Fighter;
   the page offers the Fighters in queue order, and "Roll for everyone" follows it. The organiser
   can let a Fighter roll out of turn (a bonus card), and no refusal can strand a call.
4. **A tie is a prefix** (points 4-9: the plan review, 2026-12-17). Two seats are tied when one's initiative list is a prefix of the other's
   (equal included): A `[14, 9]` and D `[14]` are still tied, and D rolls next. Only the shortest
   lists of a tied group roll (`nextTieRollers`). Whole-list equality would let "Fighter by Fighter"
   end a tie after one Fighter's re-roll and order the pair by `order`, not by dice (spec D6).
5. **Roll again puts the Fighter's weapon back first** (the operator, 2026-12-17). For a `weapon`
   roll the rack is the stock less the live weapons of the call's **other** seats: her own weapon is
   on the rack while she rolls, so she may roll her own type again.
6. **The Armoury switch shows from slice 2** (the operator, 2026-12-17), before the Armoury page.
7. **Switching the Armoury off after a call is allowed** (the operator, 2026-12-17): the screens stop
   reading Match weapons, the rows stay, and switching on shows them again.
8. **The guide page moves from slice 1 (spec call 17) to Task 4.3**: a page on the format alone
   would describe eight settings and no armoury.
9. **Slice 6 gets its own design after slice 5** (the operator, 2026-12-17). Pool rounds are on
   `main`.
10. **An initiative can be fixed** (D22, the operator, 2026-12-17). A fix is a new roll row that
    names the roll it corrects (`initiative_fix`, `fixes_seq`); the history keeps both, and the
    queue reads the latest fix. The database kind ships in slice 3 (one definition of
    `armoury_roll`), the "Fix" button in Task 4.2.

## Review Focus

1. **A weapon type removed from the stock while a Fighter holds it.** The call page still shows her
   weapon; the rack lists only the stock's types; nothing throws. Test in Task 3.1 (`rackOf` ignores
   a held name that left the stock) and Task 3.7.
2. **A team with no names, or an empty Slot.** The queue reads "Lyon A, number 3" and the roll
   works. Tests in Task 3.3 (view) and Task 3.7 (row text).
3. **Colours swapped after the call.** The weapons follow the team, not the colour. Test in Task 3.4.
4. **A tablet that kept the bout before the call, or holds a damaged copy.** No weapon line, no
   throw; a later read with "no weapons" clears kept ones. Tests in Task 3.5.
5. **The page reloaded in the middle of "Fighter by Fighter".** It comes back on the first Fighter
   of the queue with no weapon. Test in Task 4.1.

---

## Slice 0: the track's bookkeeping

### Task 0: The rulings

**Files:**

- Modify: `docs/notes/quick-wins-2026-10-08.md` (the register)
- Modify: `docs/superpowers/specs/2026-12-13-multi-weapon-tournament-design.md`

- [ ] **Step 1:** The register gives the team track 1101-1399 only (rulings 1123, 1201, 1301,
      `docs/notes/quick-wins-2026-10-08.md:4332-4342`); 1400 is already used in code
      (`events.public-team-bracket.test.ts:128`). First add the row **1401**: "Rulings 1401 to 1499
      belong to the team Tournaments track too", in the form of 1301. Then run a copy of the
      team track's free-rulings script (local tooling) whose `refs` are
      `['origin/main', 'feat/team-tournaments', 'feat/multi-weapon']` (the original names
      `origin/feat/team-tournaments`, which no longer exists, and crashes), and take its next free
      number only if it is in 1402-1499. Take 22 numbers, one per decision D1-D22, in order
      (expected 1402-1423). Add one register row per decision, in the spec's words.
- [ ] **Step 2:** In the spec, write the ruling number beside each D-number in "What the operator
      decided".
- [ ] **Step 3:** Commit: `docs(multi-weapon): rulings <first>-<last>`.

---

## Slice 1: the Match plays

### Task 1.1: The eight settings together, in the engine's tests

**Files:**

- Create: `packages/types/src/team-swap.multi-weapon.test.ts`
- Create: `packages/rules/src/multi-weapon-format.test.ts`

**Interfaces:**

- Consumes: `swapRuleRefusal`, `ruleInForce`, `swapDue`, `swapCountdown` (`@myclash/types/team-swap`);
  `isPointCapReached`, `pointCapWinnerColor`, `applyScoringDirection`, `leadingColor`,
  `pendingLevelStep` (`packages/rules/src/match-format.ts`).
- Produces: the constant below, re-declared in the e2e helper of Task 1.2.

```ts
const LYON = {
  pointCap: 20,
  scoringDirection: 'reverse_zero_loses',
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  teamSwap: { who: 'together', count: 'seconds', every: 30 },
} as const;
```

- [ ] **Step 1: Write the tests.** In `packages/types`, spread `DEFAULT_MATCH_FORMAT_CONFIG`
      (`packages/types/src/scoring-config.ts:66-92`) with `LYON`, and build the counters as
      `team-swap.due.test.ts:27-39` does (`limitMs: 180_000`, `survivor: null`). In `packages/rules`
      (no dependency on `@myclash/types`, `packages/rules/package.json:33`) copy the factory of
      `level-at-time.test.ts:26-46` (pool `[draw]`, bracket and finals `[extra_time 60,
sudden_death]`, the defaults' values). Do **not** copy `countdown-zero.test.ts`'s factory: its
      bracket is `[sudden_death]` and would give a false red below.

  `team-swap.multi-weapon.test.ts`:
  - `swapRuleRefusal(format)` is `null`; `ruleInForce(format)` equals `LYON.teamSwap`.
  - With `elapsedMs` 29_999, `swapDue` is `null` for both corners; at 30_000 it matches
    `{ k: 1 }` for both corners (`toMatchObject`: it returns `{ key, k }`; same `k`, keys differ by
    team id).
  - At 150_000 `k` is 5; at 179_999 `k` is 5: no sixth swap before the limit.
  - `swapCountdown` at 10_000 is `{ kind: 'seconds', msLeft: 20_000 }`; at 155_000 with no answers
    it is `{ kind: 'now' }` (`team-swap.ts:276`); at 155_000 with the answer to `k` 5 held it is
    `null` (the next swap would fall at the limit, `team-swap.ts:284-294`).

  `multi-weapon-format.test.ts`:
  - 19 points earned by red, 0 by blue: `applyScoringDirection` gives red 20, blue 1;
    `isPointCapReached` is false.
  - 20 earned by red: blue shows 0, `isPointCapReached` is true, `pointCapWinnerColor(…, EDITION_2026_10)`
    is `'red'` (its third argument, the edition, is required, `match-format.ts:687-691`).
  - An afterblow in full that brings both boards to 0 or below: score it with
    `computeMatchFormatScore(match, exchanges, config, 'full')`, which carries `redBelowZero` /
    `blueBelowZero` (`applyScoringDirection` clamps at 0 and would pin nothing), and assert what
    `pointCapWinnerColor` answers under `EDITION_2026_10`, as `countdown-zero.test.ts:74-75,
159-161`. Name the answer in the test title: this test pins it for the format, it does not
    change it.
  - At time, boards red 12, blue 9: `leadingColor` is `'red'`.
  - At time, level boards: `pendingLevelStep(config, 'pool', label, 0)` is a `draw` step;
    `pendingLevelStep(config, 'single_elim', label, 0)` is `{ kind: 'extra_time', seconds: 60 }`.

- [ ] **Step 2:** Run `pnpm --filter @myclash/types test -- team-swap.multi-weapon` and
      `pnpm --filter @myclash/rules test -- multi-weapon-format`. Expected: PASS (the settings exist).
      **If a case is red, stop and report to the operator**: the engine disagrees with the club's
      rule, and the fix needs a ruling. Do not edit the TF_v1 golden fixture.
- [ ] **Step 3:** Prove each test can go red: flip one expected value per `describe`, run, restore.
- [ ] **Step 4:** Commit: `test(rules): the multi-weapon team format on today's settings`.

### Task 1.2: The bout played end to end (spec 70)

**Files:**

- Create: `tests/e2e/_multi-weapon.ts`
- Create: `tests/e2e/70-team-multi-weapon-format.spec.ts`
- Modify: `tests/e2e/README.md` (range line, env row, Status row)

**Interfaces:**

- Consumes: `createTeamPoolTournament`, `aScheduledTeamBout`, `readTeamPoolBouts` (`tests/e2e/_team.ts`);
  `hit` (`_pad.ts:130`), `readMatch` (`_pad.ts:149`, for `end_reason`: `TeamPoolBout` has none);
  `storedSwap`, `swapWindow`, `startWithAnna`, `halt` (`_swap.ts`);
  `anOwnEvent` (spec 56's pattern, with an `afterAll` clean-up on a NEW request context).
- Produces: `aLyonBout(api, eventId, key, overrides?): Promise<{ tournament; bout }>` — a team
  Tournament of 3-Fighter teams whose `PATCH tournaments/:id` body is
  `{ rulesetConfig: { matchFormat: { ...LYON, ...overrides } }, scoringConfig: { afterblowMode: 'full' } }`.

- [ ] **Step 1: Write the spec**, four tests, each on its own bout. No test waits 180 seconds: the
      two time-up ends run on a 3-second limit, and the 180 is checked as the stored setting.
  1. **"a team at zero has lost"**: `aLyonBout` with `pointCap: 6`. Read the Tournament back:
     `timeLimitsSeconds.pool` is 180 and `storedSwap` equals `LYON.teamSwap`. Start on the tablet,
     send hits through `hit` until blue shows 0. The bout is `completed`, the winner is the red team
     (read `winner_team_id` from `readTeamPoolBouts`), and the tablet shows the result overlay.
     One of the hits is a hit with an afterblow: both boards go down by the full values.
  2. **"at time, more points left wins"**: `overrides = { timeLimitsSeconds: { pool: 3, bracket: 3, finals: 3 } }`
     (`LYON.teamSwap` stays: the three ends are played under the eight settings, spec line 454).
     Start, one hit for red, wait for the clock to reach the limit, press End. `completed`, winner
     red, `end_reason` `time_limit` (read with `readMatch`). `hit` stamps `clockTimeMs` from a
     run-wide sequence (`_pad.ts:124, 142`): if the server refuses or clips a hit stamped past a
     3-second limit, stamp this one inside the limit and say so in the commit.
  3. **"at time, level in a Pool is a draw"**: same overrides, no hit, End at time. `completed`, no
     winner.
  4. **"the swap cue comes at 30 seconds"** (`test.setTimeout(60_000)`): full `LYON`, start with
     named teams and answer both sides' pickers, Resume, let 30 s pass, `halt`, press Resume (the
     pad lights the cue at a halt and asks at Resume, `swap-cue.ts:288-289`; spec 53's flow,
     `53-team-swap.spec.ts:126-128`), `swapWindow` visible, `swap-confirm`, and each team's
     on-piste line shows its number-2 member's name (`53-team-swap.spec.ts:143`).
- [ ] **Step 2:** Run on the isolated stack: `run-spec.sh 70-team-multi-weapon-format --retries=0`.
      Expected: 4 passed, 0 skipped. A failure here is a finding: report it before fixing (spec call
      17: "fixes what the spec finds").
- [ ] **Step 3:** Break proof: in test 1 expect the blue team as winner, see it red, restore.
- [ ] **Step 4:** Commit: `test(e2e): spec 70, the multi-weapon team format plays to its three ends`.
- [ ] **Step 5:** Full gate chain, then `git push origin HEAD:main`.

---

## Slice 2: the stock

### Task 2.1: The stock's shape and limits (`@myclash/types/armoury`)

**Files:**

- Create: `packages/types/src/armoury.ts`, `packages/types/src/armoury.test.ts`
- Modify: `packages/types/package.json` (exports: `"./armoury"`, as `"./seat-weapons"` at lines 193-196)

**Interfaces — Produces:**

```ts
export const ARMOURY_TYPES_MAX = 20;
export const ARMOURY_COUNT_MAX = 99;
export const ARMOURY_NAME_MAX = 60;
export interface ArmouryWeapon {
  name: string;
  count: number;
}
/** Total reader of `tournaments.armoury`: null = no Armoury; never throws. */
export function armouryOf(raw: unknown): ArmouryWeapon[] | null;
/** Trimmed, inner spaces collapsed, lower case: the key two names are compared by. The database
 *  compares with the same rule: `lower(regexp_replace(btrim(x), '\s+', ' ', 'g'))`. */
export function armouryKey(name: string): string;
export type ArmouryRefusalCode =
  | 'armoury_empty'
  | 'armoury_too_many_types'
  | 'armoury_name'
  | 'armoury_count'
  | 'armoury_duplicate';
/** The first fault of a list a screen or the API is about to save; null when it fits. */
export function armouryRefusal(
  list: readonly ArmouryWeapon[],
): { code: ArmouryRefusalCode; index: number } | null;
```

No zod, no import: the module ships to pages. Not re-exported from `src/index.ts`.

- [ ] **Step 1: Tests.**
  - `armouryOf(null)`, `armouryOf('x')`, `armouryOf({})` are `null`; `armouryOf([])` is `[]`.
  - `armouryOf([{ name: ' Rapier ', count: 2 }, { name: '', count: 1 }, { name: 'Sabre', count: 0 }, 7])`
    is `[{ name: 'Rapier', count: 2 }]` (an entry that is no name with a whole count of 1-99 is dropped).
  - `armouryKey('  Sidesword  +   Rotella ')` is `'sidesword + rotella'`.
  - `armouryRefusal([])` is `{ code: 'armoury_empty', index: 0 }` (on with no weapon is refused:
    `null` is "off"; an empty stock would make a die of 0 faces).
  - `armouryRefusal` of 21 entries: `{ code: 'armoury_too_many_types', index: 20 }`; a 61-character
    name: `armoury_name`; count 0, 100 and 1.5: `armoury_count`; `'Rapier'` then `'rapier '`:
    `{ code: 'armoury_duplicate', index: 1 }`; a fitting list: `null`.
- [ ] **Step 2:** Run red (`module not found`), implement, run green:
      `pnpm --filter @myclash/types test -- armoury`.
- [ ] **Step 3:** `pnpm --filter @myclash/types build`. Expected: OK. (`check-root-barrel.mjs`
      guards three named modules only; `armoury` stays off the root barrel because nothing
      re-exports it, and it imports nothing.)
- [ ] **Step 4:** Commit: `feat(types): the Armoury's stock, its reader and its limits`.

### Task 2.2: The column

**Files:**

- Create: `packages/db/migrations/NNNN_a_armoury_stock.sql`
- Create: `packages/db/test/armoury-stock.test.ts` (a migration-text test, pattern:
  `packages/db/test/team-rules.test.ts`)
- Modify: `apps/api/src/modules/exports/archive.migration-coverage.fixtures.ts` (`JSON_COLUMNS_WITHOUT_IDS`
  gains `tournaments.armoury`, beside `tournaments.team_rules` at line 41)

- [ ] **Step 1: Write the migration**, in the form of `0307_seat_weapons.sql` (header: story, WHAT
      CHANGES, WHO CHECKS, WHO READS, WHAT DOES NOT CHANGE, THE RACE; `do $$` proof; `notify pgrst`):
  - `alter table public.tournaments add column if not exists armoury jsonb;` (null = no Armoury).
  - `tournaments_armoury_shape`: `armoury is null or case when jsonb_typeof(armoury) = 'array' then jsonb_array_length(armoury) between 1 and 20 else false end`
    (the `case` fixes the order: `jsonb_array_length` raises on an object, and SQL does not promise
    to evaluate `and` left to right). The names and counts are the API's (`armouryRefusal`); a
    CHECK reads no catalog.
  - `tournaments_one_weapon_source`: `armoury is null or cardinality(array_remove(seat_weapons, null)) = 0`
    (`seat_weapons` is `text[] not null`, 0307:38). The API refuses first (Task 2.3); this closes
    the race of two tabs saving at once (the API reads the row, then writes in a separate update,
    `events.service.ts:3357, 3430-3433`), which the header's THE RACE names. The API maps its 23514
    to 400 `armoury_with_seat_weapons`.
  - `comment on column`.
  - The proof: the column's type and nullability; the constraint's deparsed text; the stored
    predicate takes `null` and a 20-entry list, and refuses `'[]'`, `'{}'` and a 21-entry list;
    the second takes an Armoury with `'{}'` or `'{NULL}'` seat labels and refuses one with `'{Rapier}'`.
- [ ] **Step 2: The text test** (`armoury-stock.test.ts`): the `add column` line, the constraint
      line, and no new policy or grant naming `tournaments`. The anon read rides `tournaments_select`
      (0203, point 2 above) and is held by `db:rls-probe` check 1, which reads every column of every
      relation anon may read; checks 5 and 20 hold that no web role writes `tournaments`. A live
      round-trip goes in the local stack's db checks, not in CI.
- [ ] **Step 3:** `pnpm db:migrations:replay` (STATUS=0), `pnpm db:review`, `pnpm db:rls-probe`,
      `pnpm --filter @myclash/db test -- armoury-stock`,
      `pnpm --filter @myclash/api test -- archive.migration-coverage`. Expected: all green.
- [ ] **Step 4:** Commit: `feat(db): tournaments.armoury, a stock of weapons per team Tournament`.

### Task 2.3: The save

**Files:**

- Create: `apps/api/src/modules/events/armoury-stock.ts`, `armoury-stock.test.ts`,
  `events.armoury-save.test.ts`
- Modify: `apps/api/src/modules/events/dto/events.dto.ts` (`updateTournamentSchema`, line 442; put
  `armoury` beside `seatWeapons`, lines 505-508)
- Modify: `apps/api/src/modules/events/tournament-kind.ts` (+ its doc block, lines 23-28), `tournament-kind.test.ts`
- Modify: `apps/api/src/modules/events/events.service.ts` (`updateTournament`, from line 3337;
  `assertFitsKind` at 3361, the `seatWeaponsColumnOf` merge at 3430-3433)
- Modify: `packages/api-client/src/generated/schema.ts` (regenerate; `scripts/check-openapi-drift.mjs` names the command)

**Interfaces — Produces:**

```ts
// dto: null clears the Armoury (the repo's null-to-clear form)
armoury: z.array(
  z
    .object({ name: z.string().trim().min(1).max(60), count: z.number().int().min(1).max(99) })
    .strict(),
)
  .min(1)
  .max(20)
  .nullable()
  .optional();

// armoury-stock.ts
/** The `armoury` column a save writes: {} when the body has none. */
export async function armouryColumnOf(
  db: CatalogWeaponClient,
  body: { armoury?: readonly ArmouryWeapon[] | null },
): Promise<Record<string, unknown>>;
/** 400 `armoury_with_seat_weapons` when the Tournament would hold an Armoury and a weapon per seat. */
export function assertOneWeaponSource(
  stored: Record<string, unknown>, // the stored row (`currentJson`, events.service.ts:3357)
  body: { armoury?: readonly ArmouryWeapon[] | null; seatWeapons?: readonly (string | null)[] },
): void;
```

- `armouryColumnOf`: `undefined` → `{}`; `null` → `{ armoury: null }`; a list → `armouryRefusal`
  first (400 `{ code, index }`), then ONE `catalogWeaponNames` read for all names; a name the
  catalog knows is stored in the catalog's spelling, any other is stored as typed (call 11); inner
  spaces are collapsed **before** the `catalogWeaponNames` read (it compares trimmed lower case only,
  so "long sword" would miss "Long sword"). The zod limits refuse an empty list, a 21st type, a bad name or count before the
  handler, so of `armouryRefusal`'s codes only `armoury_duplicate` reaches the server: the other
  codes are the screen's (Task 2.4). No second duplicate check after the respelling: the catalog
  matches on trim + lower case (`weapon-catalog.util.ts:80-81`), so two names it maps to one
  spelling already share an `armouryKey` and were refused before the read.
- `assertOneWeaponSource`: the value in force of each is the body's when the body has the key, else
  the stored one (`armouryOf(stored['armoury'])`, `seatWeaponsOf(stored['seat_weapons'])`). Both
  non-empty → refuse.
- `tournament-kind.ts`: `KindFields` (lines 62-75) gains `armoury?: readonly unknown[] | null`; on
  an individual Tournament a non-null `armoury` is refused (the `else if` chain, lines 97-105)
  `refused('armoury', 'An individual Tournament has no Armoury.')`; the switch to individual adds
  `armoury: null` to the cleared columns (`kindColumnsOfSave`'s `else`, lines 145-153; it now takes a
  third argument, `storedFormat`, 0313).
- `updateTournament`: `assertOneWeaponSource(currentJson, dto)` after `assertFitsKind`;
  `Object.assign(updates, await armouryColumnOf(this.supabase.service, dto))` beside the
  `seatWeaponsColumnOf` merge.

- [ ] **Step 1: Tests** (`armoury-stock.test.ts`, `tournament-kind.test.ts`):
  - body without `armoury`: `{}` and `from` not called.
  - `[{ name: 'longsword', count: 4 }, { name: 'Sidesword + rotella', count: 2 }]` with a catalog
    holding `Longsword`: `{ armoury: [{ name: 'Longsword', count: 4 }, { name: 'Sidesword + rotella', count: 2 }] }`,
    and `from('weapon_catalog')` called once.
  - `'long sword'` and `'Longsword'` where the catalog maps neither to the other: kept as two;
    `'longsword'` and `'LONGSWORD'`: 400 `armoury_duplicate`, index 1.
  - stored `seat_weapons: ['Rapier']`, body `{ armoury: [...] }`: 400 `armoury_with_seat_weapons`;
    the same body with `seatWeapons: []`: passes. Stored armoury, body `{ seatWeapons: ['Rapier'] }`: 400.
  - individual Tournament with `armoury: [...]`: 400 `entrant_kind_field`, field `armoury`; with
    `armoury: null`: passes. Switch team → individual: the columns hold `armoury: null`.
  - `events.armoury-save.test.ts` (the wiring: without it, deleting the two calls in
    `updateTournament` leaves every test above green): a body armoury sends the respelled list in
    the `update(...)` payload; stored `seat_weapons` plus a body armoury → 400 and `update` is not
    called. Seen red with each call removed.
- [ ] **Step 2:** Run red, implement, run green:
      `pnpm --filter @myclash/api test -- armoury-stock tournament-kind armoury-save`.
- [ ] **Step 3:** Regenerate the OpenAPI schema; `node scripts/check-openapi-drift.mjs` is green.
- [ ] **Step 4:** Commit: `feat(api): a team Tournament saves its Armoury`.

### Task 2.4: The block on the Team rules tab

**Files (under `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/[tournamentId]/settings/_components/`):**

- Create: `ArmouryBlock.tsx`, `ArmouryBlock.test.tsx`, `armoury-form.ts`, `armoury-form.test.ts`
- Modify: `TeamRulesTab.tsx` (render under `SeatWeaponsBlock`, line 200; the file has 353 lines
  and the complexity gate stops at 400, so the Armoury's state, read and save live in
  `armoury-form.ts` and the tab gains the render line and props only), `seat-weapons-form.ts`
  (`saveBodyOf`, line 75), `SeatWeaponsBlock.tsx` (a `disabled` prop and its sentence; it takes
  only `{ read, issue }` today, lines 11, 23), `team-rules-form.ts` (`teamRulesRefusal`, line 183:
  one branch per server `armoury_*` code, else they fall to the team-rule `bounds` sentence),
  `TeamRulesTab.test.tsx`, `TeamRulesTab.seat-weapons.test.tsx`
- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/teams/team-form.ts` (the `TeamTournament`
  interface, lines 12-26, gains `armoury`; `teamTournamentOf`, from line 220, adds
  `armoury: armouryOf(row['armoury'])` beside its `seatWeapons` line 232)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.armoury.stock.*`, with
  `typesOne`/`types` and `weaponsOne`/`weapons` keys: `t()` has no plurals, see the `…One` keys at
  `en/organizer.ts:1367, 1922`)
- Modify: `docs/HIERARCHY.md` (the row **Armoury**, with the FR word « Armurerie »)

**Interfaces — Produces:** `TabValues` gains `armoury: ArmouryWeapon[] | null`; `saveBodyOf` sends
`armoury` only when it moved; `teamRules` is sent when the rules moved, or when neither the seats
nor the Armoury moved (today `rulesMoved || !seatsMoved`, `seat-weapons-form.ts:83`), so an
Armoury-only save sends `{ armoury }` alone; `armouryIssueOf(list, t): string | null` words every
`ArmouryRefusalCode`.

- The block: a switch (off = `null`), rows of a text field with the `useWeaponOptions()` names as
  suggestions (a `<datalist>`; any text is taken) and a count field, "Add a weapon", a remove
  button per row, and the line "N types, M weapons". Switching on with no row opens one empty row;
  saving it empty shows the `armoury_empty` sentence. The switch is disabled, with one sentence,
  while a weapon per seat is set; the weapon per seat block is disabled, with one sentence, while
  the Armoury is on. Switching the Armoury off is always allowed (point 7). It shows from slice 2
  (point 6). Read `docs/design/known-deviations.md` before copying `SeatWeaponsBlock`.
- [ ] **Step 1: Tests** (render helper `openEventPage` from `archived-page.fixtures.tsx`):
      the switch on with two rows sends `PATCH` whose body `toEqual`s
      `{ armoury: [{ name: 'Longsword', count: 4 }, { name: 'Sidesword + rotella', count: 2 }] }`
      (no `seatWeapons`, no `teamRules`); the switch off sends `{ armoury: null }`; an untouched tab
      sends no `armoury` key; with a stored weapon per seat the switch is disabled; with the Armoury
      on (stored or switched) the weapon per seat pickers are disabled, the sentence shows, and the
      PATCH sends no `seatWeapons`. `armouryIssueOf`: a table test over every `ArmouryRefusalCode`,
      EN and FR. A server 400 `armoury_duplicate` and `armoury_with_seat_weapons` show their own
      sentence, not the `bounds` one.
- [ ] **Step 2:** Run red, implement, run green: `pnpm --filter web-admin test -- Armoury armoury-form TeamRulesTab`.
- [ ] **Step 3:** `pnpm --filter @myclash/i18n test` (run it directly: turbo caches it).
- [ ] **Step 4:** Commit: `feat(web-admin): the Armoury's stock on the Team rules tab`.
- [ ] **Step 5:** `docs/ARCHITECTURE.md`: one paragraph on `tournaments.armoury` beside the
      weapon per seat. Commit `docs(armoury): the stock`. Full gate chain, push.

---

## Slice 3: the call, one click

### Task 3.1: The rack, the queue and the bout's weapon reader

**Files:**

- Modify: `packages/types/src/armoury.ts`, `armoury.test.ts`
- Modify: `packages/types/src/seat-weapons.ts`, `seat-weapons.test.ts`

**Interfaces — Produces:**

```ts
// armoury.ts
export const INITIATIVE_FACES = 20;
export interface RackLine {
  name: string;
  left: number;
} // left may be negative
/** The stock less the weapons held, in stock order. A held name that is no stock name is ignored. */
export function rackOf(stock: readonly ArmouryWeapon[], held: readonly string[]): RackLine[];
export const rackIsEmpty: (rack: readonly RackLine[]) => boolean; // no line with left > 0
export interface QueueSeat {
  key: string;
  order: number;
  initiative: readonly number[];
}
/** Highest first roll first; equal first rolls by the second roll, and so on. Seats whose rolls
 *  are all equal so far (one list a prefix of the other) keep `order`. Seats with no roll come
 *  last, in `order`. */
export function queueOf<S extends QueueSeat>(seats: readonly S[]): S[];
/** The seats with at least one roll whose list is a prefix of another seat's list, or has that
 *  seat's list as a prefix (equal included): the tie stands until the lists differ (point 4). */
export function tiedSeats<S extends QueueSeat>(seats: readonly S[]): S[];
/** In each tied group, the seats with the shortest list: the ones who roll next. */
export function nextTieRollers<S extends QueueSeat>(seats: readonly S[]): S[];
export const seatKey: (matchId: string, teamId: string, number: number) => string; // `${matchId}:${teamId}:${number}`

// seat-weapons.ts
export interface MatchWeapons {
  red: SeatWeapons;
  blue: SeatWeapons;
}
/** Total reader: null unless an object whose `red` or `blue` holds a label (`'unknown'` is null). */
export function matchWeaponsOf(raw: unknown): MatchWeapons | null;
export function matchWeaponsField(weapons: MatchWeapons | null): { matchWeapons?: MatchWeapons };
/** THE list a side's labels are read from: the bout's own when it holds any, else the seat list. */
export function sideWeaponsOf(
  source: { matchWeapons?: unknown; seatWeapons?: unknown },
  color: 'red' | 'blue',
): SeatWeapons;
```

- [ ] **Step 1: Tests.**
  - `rackOf([{name:'Longsword',count:4},{name:'Rapier',count:2}], ['Rapier','Rapier','Rapier','Sabre'])`
    is `[{name:'Longsword',left:4},{name:'Rapier',left:-1}]` (Review Focus 1). Names compare by
    `armouryKey`: `' rapier '` and `'Rapier'` are one type. (The board passes every held weapon;
    the server's roll leaves out the roller's own, point 5.)
  - `rackIsEmpty` of that rack is false; of `[{name:'Rapier',left:0},{name:'Sabre',left:-1}]` true.
  - Seats A `[14,11]` order 1, B `[14,6]` order 2, C `[19]` order 3, D `[14,11]` order 4, E `[]`
    order 0: `queueOf` gives C, A, D, B, E; `tiedSeats` gives A, D; `nextTieRollers` gives A, D.
  - **Fighter by Fighter mid-tie:** A `[14,9]` order 1, D `[14]` order 2: `tiedSeats` gives A, D;
    `nextTieRollers` gives D (A's list is longer). With D `[14,12]` next: no tie, D before A.
  - Property: for 200 random seat sets, `queueOf` returns a permutation; for any two seats whose
    lists differ at a first index both hold, the higher value at that index comes first; any two
    seats that each hold at least one roll, where one list is a prefix of the other, are both in
    `tiedSeats`; a seat with no roll never is.
  - `matchWeaponsOf('x')`, `({})`, `({ red: [], blue: [null] })` are `null`;
    `({ red: ['Rapier'], blue: 7 })` is `{ red: ['Rapier'], blue: [] }`.
  - `sideWeaponsOf({ seatWeapons: ['Sabre'] }, 'red')` is `['Sabre']`;
    `sideWeaponsOf({ matchWeapons: { red: [null, 'Rapier'], blue: [] }, seatWeapons: ['Sabre'] }, 'blue')`
    is `[]` (a bout with Match weapons never falls back per side); a damaged `matchWeapons` and
    `'unknown'` fall back to the seat list. (An Armoury Tournament has no seat list, call 3, so a
    fall-back there shows nothing, never a wrong label.)
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter @myclash/types test -- armoury seat-weapons`,
      then `pnpm --filter @myclash/types build` (the API, web-staff and ui read its `dist`).
- [ ] **Step 3:** Commit: `feat(types): the rack, the armoury queue and the weapon list of a bout's side`.

### Task 3.2: Calls, rolls, Match weapons (the database)

**Files:**

- Create: `packages/db/migrations/NNNN_b_armoury_calls.sql`
- Create: `packages/db/test/armoury-calls.test.ts` (migration text, pattern
  `packages/db/test/match-lineups.test.ts`: RLS on, one read rule on `match_weapons`, none on the
  three others, no web write, the keys and their delete rules)
- Create: `scripts/lib/armoury-calls-probe.mjs` (cases 1-4, 6-9, 11-13) and
  `scripts/lib/armoury-calls-race.mjs` (cases 5, 14-16; two `postgres()` connections through `race`
  of `scripts/lib/team-kind-race.mjs`)
- Modify: `scripts/db-cascade-probe.mjs` (register both), `packages/db/fixtures/cascade-probe-seed.sql`,
  `scripts/lib/rls-probe-tables.mjs` (`VERDICTS`, `API_ONLY_WRITES`; case 10),
  `packages/db/fixtures/rls-probe-seed.sql`
- Modify (the archive registry): `apps/api/src/modules/exports/archive.tables.ts` (+ the literal of
  `archive.tables.test.ts:196-207` if the tables take `include: 'scoring'`, as the bout's tables
  do), `archive.table-spec.ts` (new `IdMapName`s `armouryCalls`, `armouryRolls` for the `call_id` and
  `roll_id` remaps, lines 28-55; `armoury_rolls` takes `clientUuid: 'pair'`, lines 225-231: the rows
  of one press share one `client_uuid`), `archive.migration-coverage.fixtures.ts`
  (`armoury_rolls.by_user_id` and `armoury_calls.started_by_user_id` in `FK_COLUMNS_NOT_REMAPPED`,
  lines 66-98; the `_user_id` form is the repo's, e.g. `events.created_by_user_id` at line 70, and
  it is what both coverage guards match: `archive.migration-coverage.test.ts:232`,
  `subject-export.coverage.test.ts:61`), `apps/api/src/modules/privacy/subject-export.tables.ts` (a
  bucket for both actor columns, as `match_orders` has at 187-191)

**Interfaces — Produces (the contract the API calls):**

Tables, all RLS on:

| Table                  | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Read rule                                   |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `armoury_calls`        | `id`, `tournament_id` → tournaments cascade, `started_at`, `closed_at` null, `started_by_user_id uuid`                                                                                                                                                                                                                                                                                                                                                                  | none (closed)                               |
| `armoury_call_matches` | `call_id` → armoury_calls cascade, `match_id` → matches cascade, `replaced boolean default false`, pk (`call_id`, `match_id`); unique (`match_id`) where not `replaced`                                                                                                                                                                                                                                                                                                 | none                                        |
| `armoury_rolls`        | `id`, `call_id` → armoury_calls cascade, `seq int` (1.. within the call), `client_uuid uuid`, `match_id` → matches cascade, `team_id` → teams cascade, `number int 1..10`, `kind` in (`initiative`,`initiative_fix`,`weapon`,`set`,`exchange`), `fixes_seq int` null (check: `(kind = 'initiative_fix') = (fixes_seq is not null)`), `face int` null, `faces int` null, `weapon text` null, `typed boolean`, `by_user_id uuid`, `created_at`; unique (`call_id`, `seq`) | none                                        |
| `match_weapons`        | `id`, `match_id` → matches cascade, `team_id` → teams cascade, `number int 1..10`, `weapon text` not empty, `roll_id` → armoury_rolls cascade, `voided boolean default false`, `voided_reason` in (`replaced`,`refill`,`new_call`), `created_at`; unique (`match_id`,`team_id`,`number`) where not `voided`                                                                                                                                                             | `match_orders_select`'s text, table renamed |

Every key is written out with its delete rule. A NO ACTION key whose child and parent both die by
cascade from one Tournament is the 0237 trap (`scripts/lib/cascade-delete-probe.mjs:30-58`,
`noKeyTrippableByOrder`), and it would refuse every delete of bouts that hold rolls (a Pool
rewrite, a Pool or phase delete, `phases.service.ts:3229, 3436, 3498`; `bracket-downstream.ts:216`).
`DEFERRED_KEYS` stays as it is.

`seq` is `coalesce(max(seq), 0) + 1` within the call, under the call's lock. `seen` is the count of
the call's rolls, **compared only, never used to make a `seq`**: a deleted bout takes its rolls with
it, the count drops, and the next press reads again and sends the new count.

`match_weapons` is not added to the realtime publication.

Functions (refusals are `raise exception using errcode = '23514', message = '<code>: …'`, as
`replace_team_members` does):

```sql
armoury_start_call(p_tournament_id uuid, p_match_ids uuid[], p_replace boolean, p_by_user_id uuid) returns uuid
armoury_roll(p_call_id uuid, p_client_uuid uuid, p_seen int, p_kind text, p_seats jsonb,
  p_types int, p_by_user_id uuid) returns setof public.armoury_rolls
```

**Locks.** A roll: its call (update) → the seats' Matches (share, by id) → their teams (share, by
id). A start: the Tournament (share) → the Matches (share, by id) → with `p_replace` the old calls
(update, by id). A re-fill: the Match (no key update) → its rows. A roll and a start meet on Matches
in share mode only, so no cycle forms between them. Locking the bout `for share` is what makes the
re-fill trigger see every weapon: its void runs with the statement snapshot and cannot see a row
inserted by a transaction that commits while it waits (0300's THE RACE,
`0300_refill_voids_lineups.sql:38-46`; 0301's THE RACES, `0301_match_orders.sql:74-88`, and
`record_match_orders`, which locks the bout `for share` at 201-213 and the teams at 265).

`armoury_start_call`, in order: locks the `tournaments` row `for share`; `armoury_off` when
`armoury` is null; locks the Matches `for share` ordered by id; `armoury_match_elsewhere` (a Match
of another Tournament); `armoury_side_unknown` (a null team column); `armoury_match_started`
(0301's definition, `started_at is not null or status <> 'scheduled'`, `0301_match_orders.sql:66`);
`armoury_team_twice` (one team in two of the Matches); `armoury_match_has_weapons` when a Match has
a live link and `p_replace` is false. With `p_replace`: locks the old calls of those Matches
`for update` ordered by id, then the old link becomes `replaced` and the Match's live
`match_weapons` are voided `new_call`. Inserts the call and links. Two starts at once for one Match
both pass the checks; the second hits the links' unique index (23505), which the API maps to
`armoury_match_has_weapons` (409, read again).

`armoury_roll`, in order: locks the call `for update`; a row of the call with `p_client_uuid`
exists → returns the rows of that `client_uuid`, writes nothing; `armoury_call_moved` when `p_seen`
differs from the count of the call's rolls, or when `p_types` differs from the stock's number of
types now (the API made the faces from the stock it read; a stock edit in between would bias the
die); `armoury_off`; locks the seats' Matches `for share` and their teams `for share`, by id; per
seat `armoury_match_left_call` (no live link), `armoury_seat_not_in_match` (the team is neither
`red_team_id` nor `blue_team_id` of the Match, read under the lock) and `armoury_seat_above_size`
(number above the team's `size`). `p_seats` is an ordered list
`[{ matchId, teamId, number, faces?: int[], face?: int, weapon?: text, fixesSeq?: int }]`. Names compare by
`lower(regexp_replace(btrim(x), '\s+', ' ', 'g'))`, which is `armouryKey`. Then by `p_kind`:

- `initiative`: one row per seat. Rolled: `face = faces[1]`, `faces = 20`, `typed = false`. Typed:
  `face` given (1..20, else `armoury_face`), `typed = true`.
- `initiative_fix` (D22, a typo in a typed or rolled initiative): exactly one seat, `face` 1..20
  (else `armoury_face`), `fixesSeq` names an `initiative` row of that same seat in this call (else
  `armoury_fix_unknown_roll`). One row: `face`, `faces = 20`, `typed = true`, `fixes_seq`. Nothing is
  deleted: the fixed roll stays in the history, and the view reads the latest fix in its place.
  Weapons already given stay: the queue reorders, and a weapon is moved by the three corrections.
- `weapon`: for each seat, in order. The rack is the stock less the live `match_weapons` of the
  call's live Matches **other than this seat's own** (point 5: her weapon goes back first). No type
  with stock left → no row for this seat. Else walk `faces` (each 1..type count, else
  `armoury_face`, i.e. each 1..`p_types`): a face whose type has none left → a row with `weapon` null; the first face whose
  type has some → a row with that weapon, the seat's live `match_weapons` row voided `replaced`, a
  new one inserted; stop. `faces` used up with no weapon → `armoury_faces_spent` (the whole call
  rolls back).
- `set`: exactly one seat, `weapon` must be a stock name (`armoury_weapon_unknown`), stored in the
  stock's spelling, `typed = true`; void and insert as above. No rack refusal (call 6).
- `exchange`: exactly two seats, each with a live weapon (`armoury_exchange_needs_two`); each new
  `match_weapons` row's `roll_id` is the roll row of its own seat, so a deleted bout takes only its
  own weapons; both
  voided `replaced`, each gets the other's, two rows.

The refill trigger: copy the newest definition of `public.matches_refill_voids_lineups()` (0301's,
`0301_match_orders.sql:380-411`; no migration up to 0323 changed it; grep again at build time) and
add: void the Match's live `match_weapons` with `refill`, and set `replaced` on its live
`armoury_call_matches` row.

- [ ] **Step 1: The probe cases** (cases 1-4, 6-9, 11-13, 17 in `armoury-calls-probe.mjs`; 5, 14-16 in
      `armoury-calls-race.mjs`; 10 in the rls-probe), each a named case:
  1. _The face rule, exhaustive_: for every stock of 1 to 3 types with counts 0 to 2 held, and every
     face, `weapon` with `faces: [f]` gives a weapon of the face's type when that type has stock
     left; raises `armoury_faces_spent` and writes nothing when it has none but another type has;
     and writes no row when the whole rack is empty. (Build the cases in a loop in the test.)
  2. Stock Longsword 1, Rapier 1; seats S1, S2, S3 with faces `[2]`, `[2, 1]`, `[1]`: S1 Rapier; S2 a
     null row then Longsword; S3 no row at all (empty rack). `match_weapons` holds two live rows.
  3. _Repeat_: the same `p_client_uuid` again returns the same rows; the roll count is unchanged.
  4. _Stale_: `p_seen` one behind → `armoury_call_moved`.
  5. _Two presses_ on two connections at the same `p_seen` for the last weapon: one commits, the
     other gets `armoury_call_moved`; one live row.
  6. `set` with `'rapier'` stores `'Rapier'`; with a third Rapier on a stock of 2 it is kept.
     `exchange` swaps two live weapons; with one seat empty → `armoury_exchange_needs_two`.
  7. _Roll again_: a second `weapon` roll for S1 voids its first row `replaced`; one live row. With
     Longsword 1 and Rapier 1 both held, S1 (Rapier) rolls again with faces `[2]`: she gets Rapier
     again (her own weapon went back first); with faces `[1]`: a null row (Longsword none left),
     then the next face.
  8. `armoury_start_call`: each refusal by its code, in the order above (set the columns so the
     named check is the first to fire); a second call with the same Match → `armoury_match_has_weapons`;
     with `p_replace` the old weapons are voided `new_call` and the old link is `replaced`.
  9. _Refill_: an update of `red_team_id` to another team voids both teams' `match_weapons`
     (`refill`), marks the link `replaced`, and still voids line-ups and Orders as before. A colour
     swap and a first fill void nothing.
  10. _RLS_: `anon` reads `match_weapons` of a published Tournament's Match and of no draft one
      (falsify the policy with `using (true or exists …)`, not with a status edit); `anon` and
      `authenticated` read nothing of the three other tables and cannot execute either function.
  11. _A bout of the call is deleted_ (as a Pool rewrite does): the delete succeeds, its rolls and
      weapons go with it, and the next press with the fresh `seen` writes (no `seq` clash).
  12. _Seat checks_: a `SeatRef` whose team is not a side of its Match → `armoury_seat_not_in_match`;
      `p_types` one off the stock → `armoury_call_moved`.
  13. _Names_: a stock `'Side  sword'` and a held `'side sword'` count as one type (the
      `regexp_replace` rule equals `armouryKey`).
  14. _Re-fill then roll_, on two connections: after both commit, the bout holds no live weapon of
      a team that left it.
  15. _Roll then re-fill_: the same, in the other order.
  16. _Replace and roll_: `armoury_start_call(p_replace)` and a roll of the old call at once: after
      both, the bout has no live weapon from the old call.
  17. _Fix the initiative_ (in `armoury-calls-probe.mjs`): S1 typed 14, then `initiative_fix` with
      `fixesSeq` of that row and face 17: one more row, `fixes_seq` set, the first row unchanged;
      `fixesSeq` of another seat's roll, of a `weapon` row or of no row → `armoury_fix_unknown_roll`;
      face 21 → `armoury_face`.
- [ ] **Step 2:** Write the migration (header as 0301's: story, WHAT CHANGES, THE KEYS, THE WRITE,
      THE RACES, WHAT DOES NOT CHANGE, Security posture; a `do $$` proof of the policy text, the
      grants, the unique indexes and each key's delete rule). Register the four tables in
      `archive.tables.ts` in insert order (calls, links, rolls, weapons) with their FK remaps.
- [ ] **Step 3:** `pnpm db:migrations:replay`, `pnpm db:review`, `pnpm db:rls-probe`,
      `CASCADE_PROBE_DISPOSABLE=1 DATABASE_URL=… pnpm db:cascade-probe`,
      `pnpm --filter @myclash/db test -- armoury-calls`, `pnpm --filter @myclash/api test -- archive subject-export`.
      Expected: green. Break proof for cases 2, 4, 9 and 14 (cut the line, see the probe red, and
      check the seeded break really changed the SQL before trusting the red).
- [ ] **Step 4:** Commit: `feat(db): armoury calls, their rolls and the weapon of a bout`.

### Task 3.3: The Armoury routes

**Files:**

- Create under `apps/api/src/modules/armoury/`: `armoury.module.ts`, `armoury.controller.ts`,
  `armoury.service.ts`, `armoury-dice.ts`, `armoury-view.ts`, `armoury-refusals.ts`,
  `dto/armoury.dto.ts`, and tests `armoury.service.test.ts`, `armoury-view.test.ts`,
  `armoury.refusals.test.ts`, `armoury-dice.test.ts`
- Modify: `apps/api/src/app.module.ts`; `packages/types/src/armoury.ts` (wire types);
  `packages/api-client/src/generated/schema.ts`. No i18n key here: the refusal sentences land in
  Task 3.7 beside their reader (the i18n reverse sweep, `packages/i18n/src/t-key-references.test.ts:71-109,
238-248`, fails on a key no scanned root names, and `apps/api` is not a root).

**Interfaces — Produces:**

```ts
// @myclash/types/armoury (types only)
export interface CallSeat {
  key: string; // seatKey(matchId, teamId, number): a CallSeat is a QueueSeat
  matchId: string;
  teamId: string;
  teamName: string;
  number: number;
  memberName: string | null; // null: an empty Slot or a team with no names
  order: number; // Match order of the call, red team first, then number
  initiative: number[]; // her `initiative` faces in seq order, each read through its latest fix
  weapon: string | null;
}
export interface CallRoll {
  seq: number;
  matchId: string;
  teamId: string;
  number: number;
  kind: 'initiative' | 'initiative_fix' | 'weapon' | 'set' | 'exchange';
  fixesSeq: number | null; // the initiative roll an `initiative_fix` corrects
  face: number | null;
  faces: number | null;
  weapon: string | null;
  typed: boolean;
}
export interface ArmouryCallView {
  id: string;
  startedAt: string;
  closedAt: string | null;
  seen: number; // the count of rolls: the next press sends it back
  bouts: { matchId: string; redTeamId: string; blueTeamId: string; replaced: boolean }[];
  seats: CallSeat[];
  rolls: CallRoll[];
  stock: ArmouryWeapon[];
}
export interface ArmouryView {
  stock: ArmouryWeapon[] | null;
  calls: { id: string; startedAt: string; closedAt: string | null; matchIds: string[] }[]; // matchIds: live (not replaced) links only
  teams: { id: string; name: string; size: number }[]; // the Tournament's teams, for the picker
}
```

Routes (class `@ApiTags('armoury') @ApiBearerAuth() @Controller()`, as `teams.controller.ts`):

| Route                                                        | Access                                                  | Answer            |
| ------------------------------------------------------------ | ------------------------------------------------------- | ----------------- |
| `GET tournaments/:tournamentId/armoury`                      | `assertTournamentMember`                                | `ArmouryView`     |
| `GET tournaments/:tournamentId/armoury/calls/:callId`        | `assertTournamentMember`                                | `ArmouryCallView` |
| `POST tournaments/:tournamentId/armoury/calls`               | `@BlockOnCompletedEvent()`, `assertCanManageTournament` | 201 `{ callId }`  |
| `POST tournaments/:tournamentId/armoury/calls/:callId/rolls` | same                                                    | `ArmouryCallView` |
| `POST tournaments/:tournamentId/armoury/calls/:callId/close` | same                                                    | `ArmouryCallView` |

Bodies (zod, strict): start `{ matchIds: uuid[] (1..60), replace?: boolean }`; rolls
`{ clientUuid: uuid, seen: int >= 0, action }` with `action` one of
`{ kind: 'initiative', seats: 'all' | SeatRef[] }`, `{ kind: 'weapon', seats: 'all' | [SeatRef] }`
(exactly one SeatRef: a many-seat press could save rows for some seats, then answer 409 for one),
`{ kind: 'typed-initiative', seat: SeatRef, face: 1..20 }`,
`{ kind: 'fix-initiative', seat: SeatRef, seq: int, face: 1..20 }` (→ `p_kind: 'initiative_fix'`),
`{ kind: 'set', seat: SeatRef, weapon: string }`,
`{ kind: 'exchange', seats: [SeatRef, SeatRef] }`; `SeatRef = { matchId, teamId, number }`.

- `armoury-dice.ts`: `facesOf(count: number, faces: number): number[]` — `count` values from
  `randomInt(1, faces + 1)` (`node:crypto`). The only place a face is picked. `faces` is at least 1
  (the stock is never empty: `armoury_empty`, Task 2.1). `WEAPON_FACES_PER_SEAT = 200`. Every
  `armoury_roll` sends `p_types` = the stock's length the faces were made from.
- Service, the rolls route:
  - every call of the service first checks the call's `tournament_id` equals the route's (else 404).
  - `initiative` with `'all'`: the seats with no initiative → one `armoury_roll`; then, at most 100
    times while `nextTieRollers(view.seats)` is not empty, one more `armoury_roll` for those seats,
    each with a new `clientUuid` (`randomUUID()`) and the fresh `seen`. The body's `clientUuid` is
    the first call's. With a `SeatRef[]`: exactly those seats, one call.
  - `weapon` with `'all'`: the seats with no weapon, in `queueOf` order, one `armoury_roll`, each
    seat with `facesOf(200, stock.length)`. `armoury_faces_spent` → one retry with new faces, then a
    503 `OperationalUnavailableException` (`common/operational-exception.ts:20`; "roll again").
  - `weapon` with a `SeatRef[]` whose answer holds no row for a seat (the rack is empty even with
    her own weapon back) → 409 `armoury_rack_empty`, so the press leaves a trace. With `'all'` an
    empty rack stays silent (call 7).
  - a refusal of the function maps by its `code:` prefix to a `ConflictException({ reason, message })`
    (`armoury-refusals.ts`, a `[code, prefix, factory]` table as `orders.service.ts:249-280`); a
    23505 on the links' unique index → `armoury_match_has_weapons`; a 40P01 (a deadlock with a
    bracket write that re-fills bouts in another order) → 409 `armoury_call_moved`; anything else
    → `databaseFailed('the call of armoury_roll', error)`. `armoury_call_moved` is a 409 the page
    answers by reading again.
  - each start and each `set`/`exchange` writes `insertAuditLog` (best effort), actions
    `tournament.armoury.call_start`, `tournament.armoury.weapon_set`,
    `tournament.armoury.weapon_exchange`, and each fix `tournament.armoury.initiative_fix` (the repo's form, `teams/composition/accept-audit.ts:36`),
    `entityType: 'tournament'`.
- `armoury-view.ts`: `callViewOf(call, links, rolls, weapons, rosters, stock): ArmouryCallView`,
  pure. Rosters come from `teamRostersOf` (`teams/team-roster-read.ts:100`); a seat exists for every
  number 1..`size` of both teams of every non-replaced link.
- The module imports `[SupabaseModule, OrganizationsModule]` (the authz deps), in the form of
  `orders/orders.module.ts:12` (`teams.module.ts` is no leaf: it imports five modules); add it to
  `AppModule`.

- [ ] **Step 1: Tests.**
  - `callViewOf`: a team of size 3 with one named member gives 3 seats, two with `memberName: null`
    (Review Focus 2); a replaced link gives no seat; `seen` is the roll count; a seat's `initiative`
    is its initiative faces in `seq` order; with two fixes of her first roll (14 → 17 → 16) it reads
    `[16, …]`, the later fix wins; its `weapon` is the live row's.
  - The service maps `{ kind: 'fix-initiative', seat, seq: 4, face: 17 }` to `rpc('armoury_roll', …)`
    with `p_kind: 'initiative_fix'` and one seat `{ …, face: 17, fixesSeq: 4 }` (asserted).
  - `facesOf(500, 5)`: 500 values, each 1..5, every face present.
  - The service against the Supabase mock: `'all'` initiative calls `rpc('armoury_roll', …)` with
    `p_kind: 'initiative'` and 18 seats, then again with only `nextTieRollers` (assert the `.rpc()`
    arguments themselves: the mock ignores them); `'all'` weapon sends the seats in queue order,
    200 faces each within 1..stock length and `p_types` the stock length; a `SeatRef[]` weapon press
    answered with no row → 409 `armoury_rack_empty`; a call of another Tournament is a 404 and `rpc`
    is not called.
  - Each refusal code → its `reason` and status (table-driven, one row per code of Task 3.2, plus
    23505 and 40P01).
  - `route-authz.test.ts` stays green with no ledger line; `module-graph.test.ts` and
    `app.module.boot.test.ts` green.
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter @myclash/api test` (the whole API suite:
      a new throw can redden another module's fixture).
- [ ] **Step 3:** Regenerate OpenAPI; `pnpm --filter @myclash/types build` (the wire types).
- [ ] **Step 4:** Commit: `feat(api): the Armoury call, one roll per press`.

### Task 3.4: The bout's weapons on the reads that exist

**Files:**

- Create: `apps/api/src/modules/armoury/match-weapons-read.ts`, `match-weapons-read.test.ts`
- Modify: `apps/api/src/modules/matches/summary-teams.ts` (`SummaryBout`, lines 37-41, gains
  `armoury: boolean`; `summaryTeams`, line 110, returns `matchWeapons`),
  `match-summaries.ts` (`SUMMARY_TOURNAMENT_SELECT`, lines 40-41; `SummaryBout` built at 380-384),
  `apps/api/src/modules/matches/on-piste-read.ts` (`teamsOf`, lines 84-97: `armoury` from
  `bout.phases.tournaments.armoury`; `BoutOnPiste` extends `SummaryTeams`, so the TV payload gets
  the field through the spread at `staff.service.ts:1575`, and `mapDisplayMatch` adds nothing),
  `apps/api/src/modules/staff/staff.service.ts` (the tournaments embed, line 1531, and its type,
  1891; `mapDisplayMatch` sends the whole embed as `tournament`, line 2003, so it drops `armoury`
  from that object: the TV payload's `tournament` keeps today's keys),
  `apps/api/src/modules/orders/orders-columns.schema.test.ts`
- Modify (the select literals that go red when `armoury` joins): `match-summaries.seat-weapons.test.ts:65`,
  `match-summaries.orders.test.ts:197`, `match-summaries.test.ts:224`,
  `staff.service.seat-weapons.test.ts:54`, `staff.service.team-sides.test.ts:114`
- Create: `apps/api/src/modules/matches/match-summaries.match-weapons.test.ts`,
  `apps/api/src/modules/staff/staff.service.match-weapons.test.ts`
- Modify: `packages/ui/src/types/match-events.ts` (`DisplayMatch`, line 260: `matchWeapons?: MatchWeapons | 'unknown'`)

**Interfaces — Produces:**

```ts
/** The live weapons of each bout, by team: one read for all the ids; an empty map for no id. */
export async function matchWeaponsByBout(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, { teamId: string; number: number; weapon: string }[]>>;
/** A bout's rows as the wire's pair, by the team on each colour NOW. */
export function weaponsBySide(
  rows: readonly { teamId: string; number: number; weapon: string }[],
  sides: { redTeamId: string | null; blueTeamId: string | null },
): MatchWeapons | null;
```

- `SUMMARY_TOURNAMENT_SELECT` becomes `'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury'`;
  the TV's tournaments embed gains `armoury`.
- `match_weapons` is read **only for bouts whose `SummaryBout.armoury` is true** (the Tournament's
  `armoury` is not null: point 7, an Armoury switched off hides its weapons), in parallel with the
  rosters and the Orders in `summaryTeams`. The select is `'match_id, team_id, number, weapon'` with
  `.eq('voided', false)`. The field is `...matchWeaponsField(weaponsBySide(rows, sides))`: absent
  when the bout has no live weapon. A failed read sends `matchWeapons: 'unknown'` (for an Armoury
  Tournament only) and logs a warning, as the Orders do (`summary-teams.ts:15-20, 126-129`): the
  tablet then keeps what it holds. Never a 500 on the tablet's summary.
- [ ] **Step 1: Tests.**
  - No Armoury: `selectsFor(db.from, 'tournaments')` equals the new literal; the table counts equal
    the base's literal from `match-summaries.seat-weapons.test.ts:86-98` (`match_weapons` absent);
    `'matchWeapons' in summary` is false; `rpc` not called. The same for the TV payload against
    `staff.service.seat-weapons.test.ts:78`'s counts (`before7c`, asserted at 84-85), and `Object.keys(payload.tournament)` equals
    the base's literal key list (with and without an Armoury: `armoury` never rides it).
  - With an Armoury and rows `(teamA, 2, 'Rapier')`, `(teamB, 1, 'Sabre')`, red = teamA:
    `matchWeapons` is `{ red: [null, 'Rapier'], blue: ['Sabre'] }`; `selectsFor(db.from, 'match_weapons')`
    equals `['match_id, team_id, number, weapon']`; and `selectsFor(db.from, 'tournaments')` equals
    the new literal (summary) and the TV's `matches` select equals its new literal (the simulated
    tables return the seeded row whatever the select names, `supabase-chain.ts:201-207`: only the
    literal can go red).
  - **Colours swapped** (red = teamB): `{ red: ['Sabre'], blue: [null, 'Rapier'] }` (Review Focus 3).
  - An Armoury and no row: no field. A failed `match_weapons` read: `matchWeapons` is `'unknown'`,
    the summary still answers.
  - `getMatchSummary` (the public bout read, `matches.service.ts:177-184`, `withTeams: true`)
    carries the field; so does the bout list of a piste (`staff/lice-bouts.ts:66`, `withTeams: true`):
    one more read for Armoury bouts only.
- [ ] **Step 2:** Run red, implement, green. Break proof: remove `armoury` from the select; the
      select-literal assertion of the "with an Armoury" test must go red; restore.
- [ ] **Step 3:** Commit: `feat(api): a bout's summary and its TV payload carry the bout's weapons`.

### Task 3.5: The tablet

**Files:**

- Modify: `apps/web-staff/src/components/MatchView.tsx` (`MatchInfo`, line 97: `matchWeapons?: MatchWeapons | null`),
  `apps/web-staff/src/lib/bout-read.ts` (`BoutSummary` 89-117, `teamPartOf` 210-221, `withHeldMembers` 272-283),
  `apps/web-staff/src/lib/fighter-picker.ts` (`weaponsOf`, 248-252, and its spread at 281),
  `apps/web-staff/src/hooks/blind-steps.ts` (line 66)
- Create: `apps/web-staff/src/lib/match-weapons.pad.test.ts`, `apps/web-staff/src/offline/kept-bout.match-weapons.test.ts`

- `teamPartOf`: `matchWeapons: summary === undefined || summary.matchWeapons === 'unknown' ? undefined : matchWeaponsOf(summary.matchWeapons)`
  (`null` = the server said none; `undefined` = no summary, or the server could not read them).
  `withHeldMembers`: keep the held value only when the next one is `undefined`.
- `weaponsOf(match, color)` gives each side its list through `sideWeaponsOf`; the per-number reads
  (`weaponMarkOf`, `entryMarkOf`, in `apps/web-staff/src/lib/entry-mark.ts:22, 27`) stay as they
  are. No Dexie bump: the field rides the kept body (`kept-bout.ts:33-39`).
- [ ] **Step 1: Tests.**
  - "Who starts?" and the blind Order dialog show `Rapier` beside number 2 of red when
    `matchWeapons.red` is `[null, 'Rapier']`, and nothing beside blue's number 2; with no
    `matchWeapons` they show the seat label as today (the 7c tests stay unedited and green).
  - A kept copy with no `seatWeapons` and `matchWeapons: 'x'`, `7`, `{ red: [{}] }`: no label, no
    throw (Review Focus 4; with a seat list the fall-back would show the seat label).
  - A kept bout with weapons, then an answer whose summary has none: the kept weapons are cleared;
    then an answer with no summary: the list held is kept; then a summary whose `matchWeapons` is
    `'unknown'`: the list held is kept.
  - A copy kept before this slice (no field): reads as today.
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter web-staff test`.
- [ ] **Step 3:** The offline specs 06, 08, 40 and the offline drill on the stack. Expected: green.
- [ ] **Step 4:** Commit: `feat(pad): the bout's own weapon beside each number`.

### Task 3.6: The hall TV and the public bout page

**Files:**

- Modify: `packages/ui/src/team-show/lines.tsx` (`seatWeaponOnTv`, 129-133); create `lines.match-weapon.test.tsx`
- Modify: `apps/web-public/app/e/[eventSlug]/match/[matchId]/match-row.ts` (`MatchSummary`, 73-114:
  `matchWeapons?`, `redTeam?`, `blueTeam?` typed from `@myclash/types/lineups` and `/seat-weapons`),
  `match-live-view.tsx`
- Create: `apps/web-public/app/e/[eventSlug]/match/[matchId]/match-weapons.tsx`, `match-weapons.test.tsx`
- Modify: `packages/i18n/src/messages/{en,fr}/publicApp.ts` (`publicApp.team.matchWeapons.title`,
  `publicApp.team.matchWeapons.number`; the bout page uses `publicApp.team.duels.*`,
  `duel-list.tsx:39-41`; the public surface ships `scoring` and `publicApp`,
  `packages/i18n/src/surfaces/public.ts:9-33`)

- TV: `seatWeaponOf(sideWeaponsOf(match, color), on.position)`. Same test id (`tv-seat-weapon`).
- Public: `<MatchWeaponsLines summary t />` renders nothing unless `matchWeaponsOf(summary.matchWeapons)`
  holds a label. Else, per side, one row per number with a label: "1 · Anna Martin · Rapier" when
  the side's `BoutTeam` names the member at that position, else "Number 1 · Rapier". It is read at
  page load and on the page's existing summary reads (a reconnect only,
  `match-live-view.tsx:251-258, 277-295`); no new channel. `'unknown'` renders nothing.
- [ ] **Step 1: Tests.** TV: red on piste at position 2 with `matchWeapons.red = [null,'Rapier']`
      and `seatWeapons = ['Sabre','Sabre']` shows `Rapier`; with no `matchWeapons`, `Sabre`; position
      `'unknown'`, nothing. Public: no field → empty markup; a named member → her name; a team
      answered `'unknown'` → "Number 2"; FR renders the FR words.
- [ ] **Step 2:** Run red, implement, green. `pnpm --filter @myclash/ui build` (the scan-subpath
      guard) and `pnpm perf:bundle` (the web-public budget): green, the added bytes noted in the
      commit body.
- [ ] **Step 3:** Commit: `feat(tv,public): the weapon each Fighter holds in this bout`.

### Task 3.7: The Armoury page

**Files (EV = `apps/web-admin/app/org/[slug]/events/[eventId]`):**

- Create: `EV/armoury/page.tsx`, `EV/armoury/useArmoury.ts`, `EV/armoury/proposed-bouts.ts` (+ test),
  `EV/armoury/armoury-refusal.ts` (+ test; the reason → key map, modelled on
  `EV/teams/team-refusal.ts:19-29`), `EV/armoury/_components/CallPicker.tsx`, `CallBoard.tsx`,
  `SeatActions.tsx`, and their tests
- Modify: `apps/web-admin/src/components/event-nav-groups.ts` (an entry after Teams, lines 81-90:
  `href: 'armoury'`, `labelKey: 'organizer.shell.nav.armoury'`, `inWorkshops: false`,
  `minRole: 'read_only'`, `teamsOnly: true`, an icon from the existing union; reword the
  `teamsOnly` comment, lines 36-39, "Absent on every entry but Teams"), and
  `event-nav-groups.test.ts` (the route list, lines 61-90, gains `'armoury'` and its title says 28;
  the People lists, 187 and 192; the hidden list, 195, becomes `['teams', 'armoury']`)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.armoury.*`,
  `organizer.armoury.refusal.*` for every reason of Tasks 3.2-3.3, `organizer.shell.nav.armoury`)
- Modify: `docs/HIERARCHY.md` (rows **Rack**, **Armoury call**, **Initiative**, **Weapon roll**, **Match weapon**)

**Interfaces:**

- Consumes: the routes of Task 3.3; `GET tournaments/:id/pools-with-matches` and `GET tournaments/:id/bracket`
  (existing) for the bouts and their codes; `queueOf`, `tiedSeats`, `rackOf`, `seatKey`.
- Produces:

```ts
// proposed-bouts.ts
export interface PickerBout {
  matchId: string;
  code: string;
  red: string;
  blue: string;
  fighters: number; // red team size + blue team size
  where: 'pool' | 'bracket';
  ticked: boolean;
}
/** The fields of the two reads this needs (no exported type exists: the Pool read's element type
 *  is private to MatchesTab.tsx:101, the API types `matches` as unknown[]). */
type PoolRead = {
  poolId: string;
  matches: {
    id: string;
    status: string;
    red_team_id: string | null;
    blue_team_id: string | null;
    roundCode: string;
  }[];
};
/** Every scheduled bout with two known teams; ticked = the first such bout of each Pool, in the
 *  read's order, that is not in `inLiveCall`. */
export function pickerBoutsOf(
  pools: readonly PoolRead[],
  bracket: { slots: TournamentBracketSlotWire[] } | null, // the read can answer null
  inLiveCall: ReadonlySet<string>,
  teams: ReadonlyMap<string, { name: string; size: number }>, // from ArmouryView.teams: neither read carries a name or a size
): PickerBout[];
// useArmoury.ts
export function useArmoury(tournamentId: string): {
  view;
  call;
  start(matchIds, replace?);
  roll(action);
  close();
  refused;
};
```

- The page follows `EV/teams/page.tsx`: client component, `useEventStatus`, `useTeamTournaments`,
  `useTournamentChoice`, `apiRequest`, `PageAlert` with `failureMessage`. A Tournament with no
  Armoury shows an `EmptyState` with a link to its Team rules tab.
- `roll(action)` sends `{ clientUuid: crypto.randomUUID(), seen: call.seen, action }`, replaces the
  call by the answer, and on a 409 `armoury_call_moved` reads the call again and says "the call has
  moved" once. After a network failure or a 5xx it keeps the pending `{ clientUuid, seen, action }`,
  and "Try again" resends it unchanged: that is the client of the `client_uuid` replay (`apiRequest`
  retries only after a 401, `packages/api-client/src/request.ts:261-262`). It keeps the `latestRead`
  counter of `useTeams.ts:80`. The call is read again when the tab becomes visible
  (`visibilitychange`). Every refusal reason shows its `organizer.armoury.refusal.*` sentence
  through `armoury-refusal.ts`.
- The Pools read returns Pools of every pool round (`phases.service.ts:3640-3643`); a team
  Tournament has one round only (`tournaments_team_format`, `0322_format_phases.sql:179-183`), so
  "the first bout of each Pool" holds.
- `CallPicker`: the list of `pickerBoutsOf`, the count line "3 bouts, 18 Fighters, 13 weapons on the
  rack", the warning "18 Fighters, 13 weapons: 5 will have none" when Fighters exceed the stock, and
  "Start the call". A bout shows its `code` (`roundCode`), never the stored label. A bout already in
  a live call is listed with "has weapons" and starting with it opens a `ConfirmDialog` that sends
  `replace: true`.
- `CallBoard`: a `DataTable` in `queueOf` order: place, Fighter (`memberName` or "number N"), team,
  the initiative faces joined by " · again ", the weapon faces of her last weapon press ("Rapier:
  none left · again: Sidesword"), her weapon; a "tied" `Pill` on `tiedSeats` (point 4); the rack line from
  `rackOf(stock, weapons held)`, a negative count in the danger tone. Buttons: "Roll for everyone"
  (initiative while a seat has none or a tie stands, then weapons), "Done". Per row with a weapon,
  `SeatActions`: "Roll again", "Exchange" (pick the other Fighter in a `Modal`), "Set by hand" (a
  select of the stock). Every control sits in a `<fieldset disabled>` when `isReadOnly` or after a 403. Read `docs/design/known-deviations.md` before copying `MatchesTab.tsx`.
- [ ] **Step 1: Tests.**
  - `pickerBoutsOf`: 3 Pools → 3 ticked (each Pool's first scheduled bout with both teams); a Pool
    whose bout 1 is `completed` ticks its bout 2; a Pool whose bout 1 is in a live call ticks its
    bout 2 and lists bout 1 unticked; a bracket bout with an empty seat is absent; with both seats,
    present and unticked; a `null` bracket read gives the Pools' bouts only; `fighters` is 6 for
    two teams of 3.
  - `CallPicker`: the count line "3 bouts, 18 Fighters, 13 weapons on the rack" and, with 13
    weapons for 18 Fighters, the warning "5 will have none", EN and FR.
  - `useArmoury`: after a 503, "Try again" resends the same `clientUuid` and `seen`.
  - `armoury-refusal.ts`: a table test, every reason → its sentence, EN and FR.
  - `CallBoard`: the row of an unnamed seat reads "Lyon A · number 3" (Review Focus 2); a seat whose
    weapon is no stock name still shows it, and the rack lists only stock types (Review Focus 1);
    "Roll for everyone" sends `{ kind: 'initiative', seats: 'all' }` with `seen` of the view, then
    `{ kind: 'weapon', seats: 'all' }` once no tie stands; a 409 `armoury_call_moved` triggers one
    `GET` and shows the sentence; read-only: no enabled button.
  - `SeatActions`: each button's body (`weapon` with one `SeatRef`, `exchange` with two, `set` with
    the name).
  - The nav entry is absent for an Event with no team Tournament (`applyTeamTournaments`).
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter web-admin test -- armoury`; i18n test directly.
- [ ] **Step 3:** Commit: `feat(web-admin): the Armoury page, a call rolled in one click`.

### Task 3.8: The call on the stack (spec 71) and the slice's close

**Files:**

- Create: `tests/e2e/_armoury.ts`, `tests/e2e/71-team-armoury.spec.ts`
- Modify: `tests/e2e/README.md` (range line, env row, Status row), `docs/ARCHITECTURE.md`

- [ ] **Step 1: Spec 71**, on an Event of its own, 2 Pools of 2 teams of 3, stock Longsword 2,
      Rapier 2, Sabre 1 (5 weapons, 12 Fighters):
  1. The picker ticks bout 1 of each Pool and warns "12 Fighters, 5 weapons: 7 will have none".
  2. "Roll for everyone" twice: every row has an initiative, no "tied" mark is left, exactly 5 rows
     hold a weapon, they are the first 5 of the queue, and the rack reads 0 everywhere.
  3. The tablet's "Who starts?" for one of the bouts shows the weapon of a seat that holds one; the
     public bout page, loaded after the roll, shows the same weapon; `GET /matches/:id/display`
     carries it.
  4. "Set by hand" gives a 6th Fighter a Rapier: kept, and the rack shows Rapier −1 in the danger tone.
  5. "Exchange" between two Fighters swaps the two weapons on the board and, after a reload (the
     page reads the summary again only on a reconnect), on the public page.
  6. Real-database check: a second browser context presses "Roll again" with a stale `seen`
     (send the request directly) and gets 409 `armoury_call_moved`.
- [ ] **Step 2:** Run on the stack, `--retries=0`; then specs 61 (weapon per seat), 57 (blind
      line-up) and 56 (TV lines): unchanged and green. Break proofs: remove `armoury` from
      `SUMMARY_TOURNAMENT_SELECT` and from the TV's tournaments embed (step 3 red), remove the
      refill trigger's new lines (Task 3.2 case 9 red).
- [ ] **Step 3:** `docs/ARCHITECTURE.md`: the four tables, the two functions and their lock order,
      the module, the one reader, the races of the spec. Commit `docs(armoury): the call`.
- [ ] **Step 4:** `code-architecture-reviewer` on the slice's diff; fix; full gate chain; push.

---

## Slice 4: Fighter by Fighter, and typed dice

### Task 4.1: The full-screen roll

**Files:**

- Create: `EV/armoury/_components/FighterRoll.tsx`, `Dice.tsx`, `fighter-turn.ts`, and their tests
- Modify: `EV/armoury/_components/CallBoard.tsx` (the "Fighter by Fighter" button)

**Interfaces — Produces:**

```ts
// fighter-turn.ts
export type Turn =
  | { step: 'initiative'; seat: CallSeat } // the first seat, in `order`, with no roll, else the first of `nextTieRollers`
  | { step: 'weapon'; seat: CallSeat } // the first seat of `queueOf` with no weapon, while the rack holds one
  | { step: 'done' };
export function turnOf(view: ArmouryCallView): Turn;
```

- `FighterRoll`: a `Modal` at `size="xl"` (the largest `ModalSize`, `Modal.tsx:24-31`; no new size),
  with the screen made full by the existing `useFullscreen` (DESIGN.md:485): the Fighter's name (or
  "Lyon A · number 3"), her team, one
  large "Roll" button, "Next", "Back to the list". "Roll" sends one `SeatRef`; the faces shown are
  the rolls of the answer whose `seq` is above the highest `seq` of the view the press was sent
  from, in order, about one second each (not above `seen`: a deleted bout takes its rolls, so the
  count can fall below the highest `seq`).
- `Dice`: props `{ faces: number; value: number | null; label?: string }`. It shows changing numbers
  then stops on `value`. Under reduced motion the value appears at once: `Dice` reads
  `window.matchMedia('(prefers-reduced-motion: reduce)')` (no JS reader exists in web-admin or
  `packages/ui` today, only CSS guards; jsdom has no `matchMedia`, so the tests stub it). `aria-live="polite"`
  announces the final face and the weapon. The footer is keyed by seat and focus moves to "Roll" on
  each new Fighter (a reused button node once submitted the next step in this repo).
- [ ] **Step 1: Tests.** `turnOf`: no initiative yet → the first seat by `order`; A and D tied →
      A; then A `[14,9]` and D `[14]` → D (point 4); all untied and one weapon given → the second
      of the queue; rack empty → `done`; **a view
      read after a reload in mid-call** gives the same turn as before the reload (Review Focus 5).
      `FighterRoll`: after "Roll", the dice ends on the face of the saved roll (the test feeds the
      answer, then reads the screen); a "none left" roll shows the type's name and "none left" before
      the next face; reduced motion: no timer is set.
- [ ] **Step 2:** Run red, implement, green. Axe on the open modal: a new
      `tests/a11y/admin-armoury-roll.spec.ts` on the model of `tests/a11y/admin-wizard.spec.ts`
      (stubbed routes).
- [ ] **Step 3:** Commit: `feat(web-admin): each Fighter rolls her own dice at the armoury`.

### Task 4.2: Typed dice, and fixing an initiative

**Files:**

- Create: `EV/armoury/_components/TypedDice.tsx`, `EV/armoury/_components/FixInitiative.tsx` (+ tests)
- Modify: `EV/armoury/_components/CallBoard.tsx`, `SeatActions.tsx`, i18n
  (`organizer.armoury.fix.*`, EN and FR)

- "Type the dice" turns the initiative cell into a number field (1-20) and the weapon cell into a
  select of the stock. A typed initiative sends `typed-initiative`; a typed weapon sends `set`.
  The initiative may stay empty (call 8). Under a weapon that brings its rack line below zero the
  row says "more rapiers than the rack holds" (call 6). Typed and rolled rows mix in one call.
- **Fix the initiative** (D22): every row with at least one initiative face gets "Fix" in
  `SeatActions`. It opens a `Modal` listing her initiative faces in order ("1st roll 14", "again
  11"), each with a number field (1-20). Saving one changed face sends
  `{ kind: 'fix-initiative', seat, seq, face }` with that face's `seq`. The board then re-sorts the
  queue. When the Fighter already holds a weapon, the dialog says in one sentence that her weapon
  stays and the three corrections move it. Read-only: no "Fix".
- [ ] **Step 1: Tests.** 21 and 0 are refused in the field with the worded sentence and send
      nothing; a typed 14 sends `{ kind: 'typed-initiative', seat, face: 14 }`; a third Rapier on a
      stock of 2 is sent, kept, and the row shows the warning; a seat with a typed weapon and no
      initiative sorts last in the queue. Fix: changing her first face from 14 to 17 sends
      `{ kind: 'fix-initiative', seat, seq: <that roll's seq>, face: 17 }` and nothing for the
      unchanged faces; 21 is refused in the field; a seat holding a weapon shows the sentence, EN
      and FR; a row with no initiative has no "Fix".
- [ ] **Step 2:** Run red, implement, green.
- [ ] **Step 3:** Commit: `feat(web-admin): the organiser types what the real dice said, and fixes a typo`.

### Task 4.3: Spec 71, part 2, the guide page, the slice's close

**Files:**

- Modify: `tests/e2e/71-team-armoury.spec.ts`
- Create: `apps/web-marketing/src/content/guide/en/multi-weapon-tournament.md` and its `fr` twin
  (frontmatter as the nearest page, `section: around`, `order: 31`: `order` is a whole number,
  `content.config.ts:24-27`, and today's pages run -1 to 30 with no gap, so the end of the list is
  the only place that renumbers nothing; EN and FR must match, `guide.test.mjs:34-52`; there is no
  index entry: the contents list is built from `order`; text only, no screenshot)

- [ ] **Step 1:** Spec 71 gains: "Fighter by Fighter" for two Fighters (the dice's final face equals
      the row's face on the list); a page reload in between comes back on the next Fighter; a typed
      weapon over the rack shows the warning; a weapon "Roll again" for a Rapier holder after
      step 4's third Rapier shows the `armoury_rack_empty` sentence and she keeps her Rapier, and
      the same press for a Longsword holder gives her a Longsword (D19: her own weapon is back on
      the rack while she rolls).
- [ ] **Step 2:** The guide page, in plain words: the eight settings of the format with the values
      of spec D1-D3, the stock, a call, the three corrections for bonus cards, what the tablet and
      the public page show. (The guide's tests need no screenshot for a new page.)
- [ ] **Step 3:** Stack run, `code-architecture-reviewer`, full gate chain, push.

---

## Slice 5: Team draw

### Task 5.1: The deal

**Files:** Create `apps/api/src/modules/teams/team-draw-deal.ts`, `team-draw-deal.test.ts`; modify
`apps/api/src/modules/phases/team-pool-draw.ts` (extract the Fisher-Yates of `orderTeams`, lines
121-131, as `shuffledWith<T>(items, seed)`; `orderTeams` calls it).

One owner per behaviour: the snake is `snakeSeed` (`@myclash/rules/scheduling`,
`snake-seeding.ts:60`), which keeps the order it is handed when every entrant carries a seed and no
rating (as `teamPoolMap` does, `team-pool-draw.ts:143-151`); the shuffle is `orderTeams`'. The deal
is server-only: the admin's preview needs counts only (`previewOf`, Task 5.4).

```ts
/** `order` dealt in a snake into floor(n / size) teams: `snakeSeed` over the first
 *  floor(n / size) · size ids, seed = index + 1; the last n mod size ids are left over.
 *  The member at place r (0-based) of a team holds Slot number r + 1. */
export function dealTeams(
  order: readonly string[],
  size: number,
): { teams: string[][]; leftOver: string[] };
```

- [ ] **Step 1: Tests.** `dealTeams(['a','b','c','d','e','f','g'], 3)`:
      `teams` is `[['a','d','e'], ['b','c','f']]`, `leftOver` is `['g']` (a straight deal would give
      `['a','c','e']`: the fixture tells the two apart). 18 ids, size 3: 6 teams, each id once, no
      left-over. 2 ids, size 3: no team, both left over. Size 0 or below: no team, all left over
      (`snakeSeed` is not called: it throws on a count of 0). `orderTeams`' own tests stay green
      unedited after the extraction.
- [ ] **Step 2:** Red, implement, green. Commit: `feat(teams): the snake that deals people into teams`.

### Task 5.2: All teams or none (the database)

**Files:** Create `packages/db/migrations/NNNN_c_draw_teams.sql`, `packages/db/test/draw-teams.test.ts`
(migration text: grants, `security invoker`, pinned `search_path`), `scripts/lib/draw-teams-probe.mjs`
and `scripts/lib/draw-teams-race.mjs` (registered in `scripts/db-cascade-probe.mjs`, seeded in
`cascade-probe-seed.sql`).

```sql
draw_teams(p_tournament_id uuid, p_teams jsonb) returns setof uuid
-- p_teams: [{ name, slug, seed, size, members: [{ person_id, position }], ratings: [{ person_id, weapon, rating }] }]
```

In order: locks the `tournaments` row `for update` (two draws count the cap one after the other; a
draw against "New team" stays the accepted count-then-write race of `team-cap.ts:39-42`, since
"New team" takes no lock); `team_draw_not_team` unless `entrant_kind = 'team'`; `team_draw_drawn`
when a `pool_members` row of the Tournament holds a team or a `bracket_slots` row holds one (the
test of `assertNotDrawn`, `teams/composition/refresh.ts:58`); `team_draw_full` when the teams in
(`out_status is null`) plus the new ones exceed the Tournament's cap (the columns `teamsUnderCap`
reads, `team-cap.ts:21`); then per team: insert the `teams` row and
`perform public.replace_team_members(id, size, members, ratings, '[]')`. Any refusal of the roster
writer (`team_member_elsewhere`, `team_member_gone`, …) leaves it as raised: the whole draw rolls
back. Returns the new ids in input order.

- [ ] **Step 1: The probe cases.** Two teams of 3 are written with their live Slot rows
      (`retired_at` null, in `person_id` order; 0298 writes history only by retiring a live row,
      and a new team has none) and, with ratings sent, the `team_member_ratings` rows (0304); a Person
      already in a team of the Tournament in the SECOND team → `team_member_elsewhere` and **no team
      at all** is left; a drawn Tournament → `team_draw_drawn`; the cap → `team_draw_full`; two
      connections drawing at once under a cap of one more team: one commits, one is refused; grants
      as the Global Constraints say.
- [ ] **Step 2:** Replay, `db:review`, `db:cascade-probe`, the text test green; break proof on the
      rollback case (commit the first team in a savepoint in a scratch copy: red).
- [ ] **Step 3:** Commit: `feat(db): draw_teams writes every drawn team or none`.

### Task 5.3: The draw's routes

**Files:**

- Create: `apps/api/src/modules/teams/team-draw.service.ts`, `team-draw.candidates.ts`, tests beside
- Modify: `apps/api/src/modules/teams/teams.controller.ts`, `teams.module.ts`, `dto/teams.dto.ts`,
  `team-refusals.ts`, `composition/members-check.ts` (extract, below; `PersonRow` is in
  `composition/members-reads.ts:31`), `packages/types/src/team-view.ts`, OpenAPI

**Interfaces — Produces:**

```ts
// team-view.ts
export interface DrawCandidate { personId: string; name: string; clubLabel: string | null; rating: number | null }
export interface DrawCandidates { size: number; weapon: string | null; ratingsRead: boolean; people: DrawCandidate[] }
// routes
GET  tournaments/:tournamentId/teams/draw-candidates?weapon=<name>   // assertTournamentMember → DrawCandidates
POST tournaments/:tournamentId/teams/draw   { personIds: uuid[] (1..200, no repeat), mode: 'order' | 'random' }
     // @BlockOnCompletedEvent, assertCanManageTournament → 201 { teamIds: string[]; leftOver: string[] }
// members-check.ts: the snapshot read, taken out of the private `ratingsOf` so both callers share it
export async function freshRatingsOf(
  deps: MembersCheckDeps, weapon: string, persons: readonly PersonRow[], toRate: readonly string[],
): Promise<{ byPerson: Map<string, number | null>; notRead: boolean }>;
```

- Candidates: the Persons of the Event not in a team of this Tournament. `weapon` = the query's,
  else the Tournament's, resolved by `catalogWeaponName`; none → `weapon: null`, `ratingsRead: false`.
  Ratings through `freshRatingsOf` (strict: `notRead` → `ratingsRead: false`, every rating null;
  never the silent "nobody rated" of `HemaRatingsService`'s `bestEffort` option,
  `hema-ratings.service.ts:387-393`). Order: rating high to low, then the unrated by family name,
  given name, id.
- Draw: `size` = the Tournament's `team_default_size` (none → 400 `team_size_required`);
  `assertCreateSizeFits(team_rules, size)`; `mode: 'random'` shuffles `personIds` with
  `shuffledWith(personIds, randomInt(2 ** 31))` (Task 5.1; `mulberry32` from
  `@myclash/rules/scheduling`); `dealTeams`; no team → 400 `team_draw_too_few`; names "Team N"
  continuing after the highest existing "Team N" (read case-insensitively:
  `teams_tournament_name_key` is unique on `lower(name)`, `0281_team_tables.sql:88`), slugs by
  `pickTeamSlug` against `teamsUnderCap`'s `slugs`, seed = the team's rank in the deal; under a
  rating rule with a weapon, each member's rating via `freshRatingsOf` goes in the team's `ratings`
  (what a roster save freezes); **the 409 of `acceptsOf` is not asked** (D15). The names and slugs
  are picked before `draw_teams` takes its lock, so two draws at once collide on the name key
  first (`teamWriteRefusal` maps it to 409 `team_name_taken`, `team-refusals.ts:16, 61-66`): one
  retry on either `teams_tournament_name_key` or `teams_tournament_slug_key`, with the names and
  slugs read again. Refusals map by `teamMembersRefusal`'s convention; new reasons
  `team_draw_drawn`, `team_draw_full`, `team_draw_too_few` (their sentences land in Task 5.4 beside
  their reader: the i18n reverse sweep scans no `apps/api` root). One `insertAuditLog`
  (`team.draw`, the count and the mode).
- [ ] **Step 1: Tests.** Candidates: sorted as said with a 3-person fixture (1640, none, 1580);
      a failed snapshot read → `ratingsRead: false`, name order, status 200; a person in a team is
      absent. Draw: `rpc('draw_teams', …)` receives 6 teams whose members follow `dealTeams` of the
      order sent (assert the argument); `random` with a pinned shuffle seed sends a different,
      fixed order; a Tournament with a Club rule that Team 2 breaks still calls `rpc` (no 409), and
      the following `GET teams` marks it through `composition.verdict`; 2 ids at size 3 → 400
      `team_draw_too_few`, `rpc` not called; a first `rpc` refused on the name key is retried once
      with names read again (assert the second call's argument); `ratingsOf`'s own tests stay
      green unedited after the extraction. Route authz and module graph green.
- [ ] **Step 2:** Red, implement, green (whole API suite). OpenAPI, i18n.
- [ ] **Step 3:** Commit: `feat(api): draw teams from ticked people, at random or in the order shown`.

### Task 5.4: The dialog, spec 72, the slice's close

**Files:**

- Create: `EV/teams/_components/TeamDrawDialog.tsx`, `EV/teams/team-draw-form.ts`, tests beside;
  `tests/e2e/72-team-draw.spec.ts`
- Modify: `EV/teams/_components/TeamsPanel.tsx` (`TeamsToolbar`, lines 188-216: "Draw teams" beside
  "New team", 202-204, hidden when `readOnly`), `EV/teams/useTeams.ts`, `EV/teams/team-refusal.ts`
  (+ test: `team_draw_drawn`, `team_draw_full`, `team_draw_too_few` → `organizer.teams.refusal.*`,
  EN and FR; the map is `TEAM_REFUSALS`, lines 17-30), i18n (`organizer.teams.draw.*`),
  `docs/HIERARCHY.md` (**Team draw**), `docs/ARCHITECTURE.md`, `tests/e2e/README.md` (range line,
  env row, Status row)

```ts
// team-draw-form.ts
export interface DrawForm {
  order: string[];
  ticked: ReadonlySet<string>;
  mode: 'order' | 'random';
}
export function moved(order: readonly string[], from: number, to: number): string[];
export function sentIds(form: DrawForm): string[]; // the ticked ids, in `order`
export function previewOf(form: DrawForm, size: number): { teams: number; leftOver: number };
```

- The dialog (a `Modal`): the candidates list with a tick, the club, the rating; "Sort by rating
  in" with `useWeaponOptions()`; "At random" / "By order"; each row can be dragged (native
  `draggable`, as `WaitingListPanel.tsx:259-262`) and has "Move up" / "Move down" buttons for the
  keyboard; the line "18 ticked → 6 teams of 3" and, when people are left, "2 people stay out: the
  last of the order"; with `ratingsRead: false`, the sentence "The ratings could not be read: the
  list is in name order." Picking another weapon reads the candidates again and resets the order
  after a confirm when the organiser had moved someone. "Draw" is disabled under one team.
  After the draw the list reloads (`list.reload()`), and the marks of faulty teams are those of
  `breaking-teams.ts`.
- [ ] **Step 1: Tests.** `moved(['a','b','c'], 2, 0)` is `['c','a','b']`; `sentIds` skips the
      unticked and keeps the order; `previewOf` 20 ticked at size 3: `{ teams: 6, leftOver: 2 }`;
      the dialog sends `{ personIds, mode: 'order' }` in the dragged order; `ratingsRead: false`
      shows the sentence in FR under FR; 2 ticked: "Draw" disabled.
- [ ] **Step 2: Spec 72** on the stack: 7 Persons, size 3 → 2 teams, 1 left over and named; the
      first of the order is number 1 of "Team 1", the second number 1 of "Team 2", the third number 2
      of "Team 2" (the snake); a Club rule broken by a drawn team shows the mark on the Teams page
      and "Accept as it is" clears it; "Draw teams" after "Generate Pools" is refused with the
      worded sentence. Then spec 59 (team rules) and 50 (members and rule 8): green.
- [ ] **Step 3:** Docs, `code-architecture-reviewer`, full gate chain, push.

---

## Slice 6: Pool rounds for teams — not planned

The wizard track's part 2 is on `main` (migrations 0313-0322; its spec is archived at
`docs/superpowers/archive/specs/2026-12-13-pool-rounds-design.md`). Its decision 18, "individual
Tournaments only", is enforced by `tournaments_team_format` (`0322_format_phases.sql:179-183`: one
pool round, no Swiss start, no double elimination). Slice 6 gets its own short design after slice 5
(the operator, 2026-12-17): what it changes is what part 2 built. Until then the format runs as
Pools then a single elimination bracket.

## Before any task starts

The plan review ran on 2026-12-17 (`myclash-plan-review`, the branch rebased on `main`
`86154dd87`); the citations were re-checked against that tip. Before each slice, re-check the line
numbers of the files it modifies against the tip of that day: other sessions commit to `main`
daily.

Open questions the review left to the build (none blocks a task):

- A team whose size is lowered after a call keeps the weapon of its old last number on the rack,
  with no seat on the board.
- A Pool rewrite or a bracket write that deletes or updates several bouts in no set order could
  deadlock with a roll. The roll answers 409 (Task 3.3). Checked in Task 3.8, by reading the code
  (the race was not provoked): the Pool rewrite is one function (`write_pool_round`), so the one
  cancelled is rolled back whole; `databaseFailed` takes a 40P01 for no refusal and answers a
  500, logged as an error. The organiser sees a failed save and saves again. Told to the operator.
- The guide page's section (`around`, Task 4.3) holds before-and-after pages today; the operator may
  prefer another place.
- The `'all'` weapon press sends up to 200 faces per seat: about 11 KB for 18 Fighters, and about
  1 MB at the 60-bout cap. Checked on the stack in Task 3.8: a body of 1,219 KB (2,400 seats of
  200 faces) reached `armoury_roll` through the edge and PostgREST, the way the API's client
  goes. No file of `infra/` sets a body limit on that path.
