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

**Spec:** `docs/superpowers/specs/2026-12-13-multi-weapon-tournament-design.md` (decisions D1-D18,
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
6. **Slice 6, a second series of Pools for teams.** Not planned here. It waits for the wizard track.

```text
 slice 1 ──┐                                              each box = one push to main
           ├─> slice 3 ──> slice 4
 slice 2 ──┘
 slice 5      (independent, any time after slice 1)
 slice 6      (waits: wizard part 2 on main, then its own design)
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
- A Tournament with no Armoury sends the same bytes as today and makes no added read (anti-goal).
  Tests pin the base's select strings and table counts as literals, and assert `.rpc()` is not called.
- Migration numbers: take max+1 on `main` at build time (0310 is on `feat/wizard-s2`; expect 0311 or
  later). This plan names them `NNNN_a` to `NNNN_d`.
- Every script and commit message is a file (Write tool), then `node file.mjs` / `git commit -F file`.
  Stage explicit paths. One concern per commit.
- Between commits: `bash .claude/skills/myclash-gates/gates-select.sh`. Before each push: the full
  `myclash-gates` chain once.
- A test that guards behaviour is seen red first (remove the line, run, `git restore`).
- CI does not run `tests/e2e`. Each e2e spec here runs on the isolated local stack
  (`C:/Users/Tony/.claude/plans/team-tournaments-tools/e2e-stack/`; re-point `WT=` in `run-spec.sh`
  and `dc.sh` to `.claude/worktrees/multi-weapon`; a spec without `E2E_TEAM_TOURNAMENT=1` skips with
  exit 0, so read the counts).
- New words go into `docs/HIERARCHY.md` in the task that first shows them; `docs/ARCHITECTURE.md`
  gets the data and module paragraph in each slice's last task.

## Three points the plan settled

All three were found while planning. The spec was corrected for points 1 and 2 the same day, and
the operator was told of all three.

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

- [ ] **Step 1:** Run the free-rulings script (`C:/Users/Tony/.claude/plans/team-tournaments-tools/free-rulings3.mjs`)
      right before taking numbers. Take 18 numbers in the team block (1401-1499), one per decision
      D1-D18, in order. Add one register row per decision, in the spec's words.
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

- [ ] **Step 1: Write the tests.** Build the full config from the package's own default config
      spread with `LYON` (copy the factory an existing test in the same folder uses).

  `team-swap.multi-weapon.test.ts`:
  - `swapRuleRefusal(format)` is `null`; `ruleInForce(format)` equals `LYON.teamSwap`.
  - With `elapsedMs` 29_999, `swapDue` is `null` for both corners; at 30_000 it is `{ k: 1 }` for
    both corners (same `k`, keys differ by team id).
  - At 150_000 `k` is 5; at 179_999 `k` is 5: no sixth swap before the limit.
  - `swapCountdown` at 10_000 is `{ kind: 'seconds', msLeft: 20_000 }`; at 155_000 it is `null`
    (the next swap would fall at the limit).

  `multi-weapon-format.test.ts`:
  - 19 points earned by red, 0 by blue: `applyScoringDirection` gives red 20, blue 1;
    `isPointCapReached` is false.
  - 20 earned by red: blue shows 0, `isPointCapReached` is true, `pointCapWinnerColor` is `'red'`.
  - An afterblow in full that brings both boards to 0 or below: assert what `pointCapWinnerColor`
    answers under the current edition and name it in the test title (read
    `packages/rules/src/countdown-zero.test.ts` "both at zero" for the edition's rule; this test
    pins it for the format, it does not change it).
  - At time, boards red 12, blue 9: `leadingColor` is `'red'`.
  - At time, level boards: `pendingLevelStep(config, 'pool', label, 0)` is a `draw` step;
    `pendingLevelStep(config, 'single_elim', label, 0)` is `{ kind: 'extra_time', seconds: 60 }`.

- [ ] **Step 2:** Run `pnpm --filter @myclash/types test -- team-swap.multi-weapon` and
      `pnpm --filter @myclash/rules test -- multi-weapon-format`. Expected: PASS (the settings exist).
      **If a case is red, stop and report to the operator**: the engine disagrees with the club's
      rule, and the fix needs a ruling. Do not edit the TF_v1 golden fixture.
- [ ] **Step 3:** Prove each test can go red: flip one expected value per `describe`, run, restore.
- [ ] **Step 4:** Commit: `test(rules): the multi-weapon team format on today's settings`.

### Task 1.2: The bout played end to end (spec 66)

**Files:**

- Create: `tests/e2e/_multi-weapon.ts`
- Create: `tests/e2e/66-team-multi-weapon-format.spec.ts`

**Interfaces:**

- Consumes: `createTeamPoolTournament`, `aScheduledTeamBout`, `readTeamPoolBouts` (`tests/e2e/_team.ts`);
  `hit` (`_pad.ts:123`); `storedSwap`, `swapWindow`, `startWithAnna`, `halt` (`_swap.ts`);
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
  2. **"at time, more points left wins"**: `overrides = { timeLimitsSeconds: { pool: 3, bracket: 3, finals: 3 } , teamSwap: null }`.
     Start, one hit for red, wait for the clock to reach the limit, press End. `completed`, winner
     red, `end_reason` `time_limit`.
  3. **"at time, level in a Pool is a draw"**: same overrides, no hit, End at time. `completed`, no
     winner.
  4. **"the swap cue comes at 30 seconds"** (`test.setTimeout(60_000)`): full `LYON`, start with
     named teams, wait for the "Swap due" window (`swapWindow`), confirm, and the tablet's on-piste
     line shows number 2 for both teams.
- [ ] **Step 2:** Run on the isolated stack: `run-spec.sh 66-team-multi-weapon-format --retries=0`.
      Expected: 4 passed, 0 skipped. A failure here is a finding: report it before fixing (spec call
      17: "fixes what the spec finds").
- [ ] **Step 3:** Break proof: in test 1 expect the blue team as winner, see it red, restore.
- [ ] **Step 4:** Commit: `test(e2e): spec 66, the multi-weapon team format plays to its three ends`.
- [ ] **Step 5:** Full gate chain, then `git push origin HEAD:main`.

---

## Slice 2: the stock

### Task 2.1: The stock's shape and limits (`@myclash/types/armoury`)

**Files:**

- Create: `packages/types/src/armoury.ts`, `packages/types/src/armoury.test.ts`
- Modify: `packages/types/package.json` (exports: `"./armoury"`, as `"./seat-weapons"` at lines 185-188)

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
/** Trimmed, inner spaces collapsed, lower case: the key two names are compared by. */
export function armouryKey(name: string): string;
export type ArmouryRefusalCode =
  'armoury_too_many_types' | 'armoury_name' | 'armoury_count' | 'armoury_duplicate';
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
  - `armouryRefusal` of 21 entries: `{ code: 'armoury_too_many_types', index: 20 }`; a 61-character
    name: `armoury_name`; count 0, 100 and 1.5: `armoury_count`; `'Rapier'` then `'rapier '`:
    `{ code: 'armoury_duplicate', index: 1 }`; a fitting list: `null`.
- [ ] **Step 2:** Run red (`module not found`), implement, run green:
      `pnpm --filter @myclash/types test -- armoury`.
- [ ] **Step 3:** `pnpm --filter @myclash/types build` (runs `check-root-barrel.mjs`). Expected: OK.
- [ ] **Step 4:** Commit: `feat(types): the Armoury's stock, its reader and its limits`.

### Task 2.2: The column

**Files:**

- Create: `packages/db/migrations/NNNN_a_armoury_stock.sql`
- Create: `packages/db/test/armoury-stock.test.ts` (pattern: `packages/db/test/team-rules.test.ts`)
- Modify: `apps/api/src/modules/exports/archive.migration-coverage.fixtures.ts` (`JSON_COLUMNS_WITHOUT_IDS`
  gains `tournaments.armoury`, beside `tournaments.team_rules` at line 41)

- [ ] **Step 1: Write the migration**, in the form of `0307_seat_weapons.sql` (header: story, WHAT
      CHANGES, WHO CHECKS, WHO READS, WHAT DOES NOT CHANGE, THE RACE; `do $$` proof; `notify pgrst`):
  - `alter table public.tournaments add column if not exists armoury jsonb;` (null = no Armoury).
  - `tournaments_armoury_shape`: `armoury is null or (jsonb_typeof(armoury) = 'array' and jsonb_array_length(armoury) <= 20)`.
    The names and counts are the API's (`armouryRefusal`); a CHECK reads no catalog.
  - `comment on column`.
  - The proof: the column's type and nullability; the constraint's deparsed text; the stored
    predicate takes `null`, `'[]'` and a 20-entry list, and refuses `'{}'` and a 21-entry list.
- [ ] **Step 2: DB test** on the replayed schema: a 21-entry list is refused with
      `tournaments_armoury_shape`; a 2-entry list round-trips; `anon` reads `armoury` of a published
      Tournament and of no draft one (it rides `tournaments_select`, on purpose: point 2 above); no
      web role can write the column.
- [ ] **Step 3:** `pnpm db:migrations:replay` (STATUS=0), `pnpm db:review`,
      `pnpm --filter @myclash/api test -- archive.migration-coverage`. Expected: all green.
- [ ] **Step 4:** Commit: `feat(db): tournaments.armoury, a stock of weapons per team Tournament`.

### Task 2.3: The save

**Files:**

- Create: `apps/api/src/modules/events/armoury-stock.ts`, `armoury-stock.test.ts`
- Modify: `apps/api/src/modules/events/dto/events.dto.ts` (`updateTournamentSchema`, near line 482)
- Modify: `apps/api/src/modules/events/tournament-kind.ts` (+ its doc block), `tournament-kind.test.ts`
- Modify: `apps/api/src/modules/events/events.service.ts` (`updateTournament`, lines 3389-3453)
- Modify: `packages/api-client/src/generated/schema.ts` (regenerate; `scripts/check-openapi-drift.mjs` names the command)

**Interfaces — Produces:**

```ts
// dto: null clears the Armoury (the repo's null-to-clear form)
armoury: z.array(
  z
    .object({ name: z.string().trim().min(1).max(60), count: z.number().int().min(1).max(99) })
    .strict(),
)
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
  stored: { armoury: unknown; seat_weapons: unknown },
  body: { armoury?: readonly ArmouryWeapon[] | null; seatWeapons?: readonly (string | null)[] },
): void;
```

- `armouryColumnOf`: `undefined` → `{}`; `null` → `{ armoury: null }`; a list → `armouryRefusal`
  first (400 `{ code, index }`), then ONE `catalogWeaponNames` read for all names; a name the
  catalog knows is stored in the catalog's spelling, any other is stored as typed (call 11); the
  duplicate check runs again after the respelling.
- `assertOneWeaponSource`: the value in force of each is the body's when the body has the key, else
  the stored one (`armouryOf`, `seatWeaponsOf`). Both non-empty → refuse.
- `tournament-kind.ts`: `KindFields` gains `armoury?: readonly unknown[] | null`; on an individual
  Tournament a non-null `armoury` is refused `refused('armoury', 'An individual Tournament has no Armoury.')`;
  the switch to individual adds `armoury: null` to the cleared columns (line 117-127).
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
- [ ] **Step 2:** Run red, implement, run green: `pnpm --filter @myclash/api test -- armoury-stock tournament-kind`.
- [ ] **Step 3:** Regenerate the OpenAPI schema; `node scripts/check-openapi-drift.mjs` is green.
- [ ] **Step 4:** Commit: `feat(api): a team Tournament saves its Armoury`.

### Task 2.4: The block on the Team rules tab

**Files (under `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/[tournamentId]/settings/_components/`):**

- Create: `ArmouryBlock.tsx`, `ArmouryBlock.test.tsx`, `armoury-form.ts`, `armoury-form.test.ts`
- Modify: `TeamRulesTab.tsx` (render under `SeatWeaponsBlock`, line 200), `seat-weapons-form.ts`
  (`saveBodyOf`, line 75), `TeamRulesTab.test.tsx`
- Modify: `apps/web-admin/app/org/[slug]/events/[eventId]/teams/team-form.ts` (`teamTournamentOf`, line 232: add `armoury: armouryOf(data['armoury'])`)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.armoury.stock.*`)
- Modify: `docs/HIERARCHY.md` (the row **Armoury**, with the FR word « Armurerie »)

**Interfaces — Produces:** `TabValues` gains `armoury: ArmouryWeapon[] | null`; `saveBodyOf` sends
`armoury` only when it moved; `armouryIssueOf(list, t): string | null` words an `armouryRefusal`.

- The block: a switch (off = `null`), rows of a text field with the `useWeaponOptions()` names as
  suggestions (a `<datalist>`; any text is taken) and a count field, "Add a weapon", a remove
  button per row, and the line "N types, M weapons". The switch is disabled, with one sentence,
  while a weapon per seat is set; the weapon per seat block is disabled, with one sentence, while
  the Armoury is on. Read `docs/design/known-deviations.md` before copying `SeatWeaponsBlock`.
- [ ] **Step 1: Tests** (render helper `openEventPage` from `archived-page.fixtures.tsx`):
      the switch on with two rows sends `PATCH` with `{ armoury: [{ name: 'Longsword', count: 4 }, { name: 'Sidesword + rotella', count: 2 }] }`
      and no `seatWeapons` key; the switch off sends `{ armoury: null }`; a duplicate shows the FR
      sentence under FR and sends nothing; with a stored weapon per seat the switch is disabled; an
      untouched tab sends no `armoury` key.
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
 *  are all equal so far, and seats with no roll, keep `order`. Seats with no roll come last. */
export function queueOf<S extends QueueSeat>(seats: readonly S[]): S[];
/** The seats with at least one roll whose whole list of rolls equals another seat's. */
export function tiedSeats<S extends QueueSeat>(seats: readonly S[]): S[];
export const seatKey: (matchId: string, teamId: string, number: number) => string; // `${matchId}:${teamId}:${number}`

// seat-weapons.ts
export interface MatchWeapons {
  red: SeatWeapons;
  blue: SeatWeapons;
}
/** Total reader: null unless an object whose `red` or `blue` holds a label. */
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
    is `[{name:'Longsword',left:4},{name:'Rapier',left:-1}]` (Review Focus 1). Names compare by `armouryKey`.
  - `rackIsEmpty` of that rack is false; of `[{name:'Rapier',left:0},{name:'Sabre',left:-1}]` true.
  - Seats A `[14,11]` order 1, B `[14,6]` order 2, C `[19]` order 3, D `[14,11]` order 4, E `[]`
    order 0: `queueOf` gives C, A, D, B, E; `tiedSeats` gives A, D. A seat `[14]` beside `[14,11]`
    is not in `tiedSeats`' answer with it (its list differs) and sorts by `order` against it.
  - Property: for 200 random seat sets, `queueOf` returns a permutation, and for any two seats whose
    lists differ at a first index both hold, the higher value at that index comes first.
  - `matchWeaponsOf('x')`, `({})`, `({ red: [], blue: [null] })` are `null`;
    `({ red: ['Rapier'], blue: 7 })` is `{ red: ['Rapier'], blue: [] }`.
  - `sideWeaponsOf({ seatWeapons: ['Sabre'] }, 'red')` is `['Sabre']`;
    `sideWeaponsOf({ matchWeapons: { red: [null, 'Rapier'], blue: [] }, seatWeapons: ['Sabre'] }, 'blue')`
    is `[]` (a bout with Match weapons never falls back per side); a damaged `matchWeapons` falls
    back to the seat list.
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter @myclash/types test -- armoury seat-weapons`.
- [ ] **Step 3:** Commit: `feat(types): the rack, the armoury queue and the weapon list of a bout's side`.

### Task 3.2: Calls, rolls, Match weapons (the database)

**Files:**

- Create: `packages/db/migrations/NNNN_b_armoury_calls.sql`
- Create: `packages/db/test/armoury-calls.test.ts` (pattern: `packages/db/test/match-lineups.test.ts`, two connections for the race)
- Modify: `apps/api/src/modules/exports/archive.tables.ts` (+ its tests), `scripts/lib/rls-probe-tables.mjs`

**Interfaces — Produces (the contract the API calls):**

Tables, all RLS on:

| Table                  | Columns                                                                                                                                                                                                                                                                                                 | Read rule                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| `armoury_calls`        | `id`, `tournament_id` → tournaments cascade, `started_at`, `closed_at` null, `started_by uuid`                                                                                                                                                                                                          | none (closed)                               |
| `armoury_call_matches` | `call_id` → armoury_calls cascade, `match_id` → matches cascade, `replaced boolean default false`, pk (`call_id`, `match_id`); unique (`match_id`) where not `replaced`                                                                                                                                 | none                                        |
| `armoury_rolls`        | `id`, `call_id`, `seq int` (1.. within the call), `client_uuid uuid`, `match_id`, `team_id`, `number int 1..10`, `kind` in (`initiative`,`weapon`,`set`,`exchange`), `face int` null, `faces int` null, `weapon text` null, `typed boolean`, `by_user_id uuid`, `created_at`; unique (`call_id`, `seq`) | none                                        |
| `match_weapons`        | `id`, `match_id` → matches cascade, `team_id` → teams cascade, `number int 1..10`, `weapon text` not empty, `roll_id` → armoury_rolls, `voided boolean default false`, `voided_reason` in (`replaced`,`refill`,`new_call`), `created_at`; unique (`match_id`,`team_id`,`number`) where not `voided`     | `match_orders_select`'s text, table renamed |

`match_weapons` is not added to the realtime publication.

Functions (refusals are `raise exception using errcode = '23514', message = '<code>: …'`, as
`replace_team_members` does):

```sql
armoury_start_call(p_tournament_id uuid, p_match_ids uuid[], p_replace boolean, p_by_user_id uuid) returns uuid
armoury_roll(p_call_id uuid, p_client_uuid uuid, p_seen int, p_kind text, p_seats jsonb, p_by_user_id uuid)
  returns setof public.armoury_rolls
```

`armoury_start_call`, in order: locks the `tournaments` row `for share`; `armoury_off` when
`armoury` is null; locks the Matches `for share` ordered by id; `armoury_match_elsewhere` (a Match
of another Tournament); `armoury_side_unknown` (a null team column); `armoury_match_started` (status
not `scheduled`); `armoury_team_twice` (one team in two of the Matches); `armoury_match_has_weapons`
when a Match has a live link and `p_replace` is false. With `p_replace`: the old link becomes
`replaced` and the Match's live `match_weapons` are voided `new_call`. Inserts the call and links.

`armoury_roll`, in order: locks the call `for update`; a row of the call with `p_client_uuid`
exists → returns the rows of that `client_uuid`, writes nothing; `armoury_call_moved` when `p_seen`
differs from the count of the call's rolls; `armoury_off`; per seat `armoury_match_left_call` (no
live link) and `armoury_seat_above_size` (number above the team's `size`). `p_seats` is an ordered
list `[{ matchId, teamId, number, faces?: int[], face?: int, weapon?: text }]`. Then by `p_kind`:

- `initiative`: one row per seat. Rolled: `face = faces[1]`, `faces = 20`, `typed = false`. Typed:
  `face` given (1..20, else `armoury_face`), `typed = true`.
- `weapon`: for each seat, in order. The rack is the stock less the live `match_weapons` of the
  call's live Matches, names compared trimmed and lower-cased. No type with stock left → no row for
  this seat. Else walk `faces` (each 1..type count, else `armoury_face`): a face whose type has none
  left → a row with `weapon` null; the first face whose type has some → a row with that weapon, the
  seat's live `match_weapons` row voided `replaced`, a new one inserted; stop. `faces` used up with
  no weapon → `armoury_faces_spent` (the whole call rolls back).
- `set`: exactly one seat, `weapon` must be a stock name (`armoury_weapon_unknown`), stored in the
  stock's spelling, `typed = true`; void and insert as above. No rack refusal (call 6).
- `exchange`: exactly two seats, each with a live weapon (`armoury_exchange_needs_two`); both
  voided `replaced`, each gets the other's, two rows.

The refill trigger: copy the newest definition of `public.matches_refill_voids_lineups()` (grep
`create or replace function public.matches_refill_voids_lineups` in `packages/db/migrations`; 0301
or later) and add: void the Match's live `match_weapons` with `refill`, and set `replaced` on its
live `armoury_call_matches` row.

- [ ] **Step 1: DB tests**, each a named case:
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
  7. _Roll again_: a second `weapon` roll for S1 voids its first row `replaced`; one live row.
  8. `armoury_start_call`: each refusal by its code, in the order above (set the columns so the
     named check is the first to fire); a second call with the same Match → `armoury_match_has_weapons`;
     with `p_replace` the old weapons are voided `new_call` and the old link is `replaced`.
  9. _Refill_: an update of `red_team_id` to another team voids both teams' `match_weapons`
     (`refill`), marks the link `replaced`, and still voids line-ups and Orders as before. A colour
     swap and a first fill void nothing.
  10. _RLS_: `anon` reads `match_weapons` of a published Tournament's Match and of no draft one
      (falsify the policy with `using (true or exists …)`, not with a status edit); `anon` and
      `authenticated` read nothing of the three other tables and cannot execute either function.
- [ ] **Step 2:** Write the migration (header as 0301's; a `do $$` proof of the policy text, the
      grants and the unique indexes). Register the four tables in `archive.tables.ts` in insert
      order (calls, links, rolls, weapons) with their FK remaps; add them to `rls-probe-tables.mjs`.
- [ ] **Step 3:** `pnpm db:migrations:replay`, `pnpm db:review`, `pnpm --filter @myclash/db test -- armoury-calls`,
      `pnpm --filter @myclash/api test -- archive`. Expected: green. Break proof for cases 2, 4, 9.
- [ ] **Step 4:** Commit: `feat(db): armoury calls, their rolls and the weapon of a bout`.

### Task 3.3: The Armoury routes

**Files:**

- Create under `apps/api/src/modules/armoury/`: `armoury.module.ts`, `armoury.controller.ts`,
  `armoury.service.ts`, `armoury-dice.ts`, `armoury-view.ts`, `armoury-refusals.ts`,
  `dto/armoury.dto.ts`, and tests `armoury.service.test.ts`, `armoury-view.test.ts`,
  `armoury.refusals.test.ts`, `armoury-dice.test.ts`
- Modify: `apps/api/src/app.module.ts`; `packages/types/src/armoury.ts` (wire types);
  `packages/i18n/src/messages/{en,fr}/…` (the refusal sentences, where `team_composition`'s lives);
  `packages/api-client/src/generated/schema.ts`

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
  initiative: number[];
  weapon: string | null;
}
export interface CallRoll {
  seq: number;
  matchId: string;
  teamId: string;
  number: number;
  kind: 'initiative' | 'weapon' | 'set' | 'exchange';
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
  calls: { id: string; startedAt: string; closedAt: string | null; matchIds: string[] }[];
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
`{ kind: 'initiative', seats: 'all' | SeatRef[] }`, `{ kind: 'weapon', seats: 'all' | SeatRef[] }`,
`{ kind: 'typed-initiative', seat: SeatRef, face: 1..20 }`, `{ kind: 'set', seat: SeatRef, weapon: string }`,
`{ kind: 'exchange', seats: [SeatRef, SeatRef] }`; `SeatRef = { matchId, teamId, number }`.

- `armoury-dice.ts`: `facesOf(count: number, faces: number): number[]` — `count` values from
  `randomInt(1, faces + 1)` (`node:crypto`). The only place a face is picked. `WEAPON_FACES_PER_SEAT = 200`.
- Service, the rolls route:
  - every call of the service first checks the call's `tournament_id` equals the route's (else 404).
  - `initiative` with `'all'`: the seats with no initiative → one `armoury_roll`; then, at most 100
    times while `tiedSeats(view.seats)` is not empty, one more `armoury_roll` for those seats, each
    with a new `clientUuid` (`randomUUID()`) and the fresh `seen`. The body's `clientUuid` is the
    first call's. With a `SeatRef[]`: exactly those seats, one call.
  - `weapon` with `'all'`: the seats with no weapon, in `queueOf` order, one `armoury_roll`, each
    seat with `facesOf(200, stock.length)`. `armoury_faces_spent` → one retry with new faces, then a
    503 through `OperationalException`'s marker ("roll again").
  - a refusal of the function maps by its `code:` prefix to a `ConflictException({ reason, message })`
    (`armoury-refusals.ts`, a `[code, factory]` table as `orders.service.ts:249-271`); anything else
    → `databaseFailed('the call of armoury_roll', error)`. `armoury_call_moved` is a 409 the page
    answers by reading again.
  - each start and each `set`/`exchange` writes `insertAuditLog` (best effort), actions
    `armoury.call.start`, `armoury.weapon.set`, `armoury.weapon.exchange`, `entityType: 'tournament'`.
- `armoury-view.ts`: `callViewOf(call, links, rolls, weapons, rosters, stock): ArmouryCallView`,
  pure. Rosters come from `teamRostersOf` (`teams/team-roster-read.ts`); a seat exists for every
  number 1..`size` of both teams of every non-replaced link.
- The module imports only leaf modules (model: `teams.module.ts`); add it to `AppModule`.

- [ ] **Step 1: Tests.**
  - `callViewOf`: a team of size 3 with one named member gives 3 seats, two with `memberName: null`
    (Review Focus 2); a replaced link gives no seat; `seen` is the roll count; a seat's `initiative`
    is its initiative faces in `seq` order; its `weapon` is the live row's.
  - `facesOf(500, 5)`: 500 values, each 1..5, every face present.
  - The service against the Supabase mock: `'all'` initiative calls `rpc('armoury_roll', …)` with
    `p_kind: 'initiative'` and 18 seats, then again with only the tied seats (assert the `.rpc()`
    arguments themselves: the mock ignores them); `'all'` weapon sends the seats in queue order and
    200 faces each within 1..stock length; a call of another Tournament is a 404 and `rpc` is not called.
  - Each refusal code → its `reason` and status (table-driven, one row per code of Task 3.2).
  - `route-authz.test.ts` stays green with no ledger line; `module-graph.test.ts` and
    `app.module.boot.test.ts` green.
- [ ] **Step 2:** Run red, implement, green: `pnpm --filter @myclash/api test` (the whole API suite:
      a new throw can redden another module's fixture).
- [ ] **Step 3:** Regenerate OpenAPI; i18n test directly.
- [ ] **Step 4:** Commit: `feat(api): the Armoury call, one roll per press`.

### Task 3.4: The bout's weapons on the reads that exist

**Files:**

- Create: `apps/api/src/modules/armoury/match-weapons-read.ts`, `match-weapons-read.test.ts`
- Modify: `apps/api/src/modules/matches/summary-teams.ts` (line 110), `match-summaries.ts` (line 41, 300-310),
  `apps/api/src/modules/staff/staff.service.ts` (1531, 1891, 2005),
  `apps/api/src/modules/orders/orders-columns.schema.test.ts`
- Create: `apps/api/src/modules/matches/match-summaries.match-weapons.test.ts`,
  `apps/api/src/modules/staff/staff.service.match-weapons.test.ts`
- Modify: `packages/ui/src/types/match-events.ts` (`DisplayMatch`: `matchWeapons?: MatchWeapons`)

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
- `match_weapons` is read **only for bouts whose Tournament's `armoury` is not null**, in parallel
  with the rosters and the Orders in `summaryTeams`. The summary and the TV payload gain
  `...matchWeaponsField(weaponsBySide(rows, sides))`. The select is `'match_id, team_id, number, weapon'`
  with `.eq('voided', false)`. A failed read gives no field and a logged warning (display only,
  as the Orders' `'unknown'`; never a 500 on the tablet's summary).
- [ ] **Step 1: Tests.**
  - No Armoury: `selectsFor(db.from, 'tournaments')` equals the new literal; the table counts equal
    the base's literal from `match-summaries.seat-weapons.test.ts` (`match_weapons` absent);
    `'matchWeapons' in summary` is false; `rpc` not called. The same for the TV payload against
    `staff.service.seat-weapons.test.ts`'s counts.
  - With an Armoury and rows `(teamA, 2, 'Rapier')`, `(teamB, 1, 'Sabre')`, red = teamA:
    `matchWeapons` is `{ red: [null, 'Rapier'], blue: ['Sabre'] }`; `selectsFor(db.from, 'match_weapons')`
    equals `['match_id, team_id, number, weapon']`.
  - **Colours swapped** (red = teamB): `{ red: ['Sabre'], blue: [null, 'Rapier'] }` (Review Focus 3).
  - An Armoury and no row: no field. A failed `match_weapons` read: no field, the summary still answers.
  - `getMatchSummary` (the public bout read) carries the field.
- [ ] **Step 2:** Run red, implement, green. Remove `armoury` from the select: the "with an Armoury"
      test must go red; restore.
- [ ] **Step 3:** Commit: `feat(api): a bout's summary and its TV payload carry the bout's weapons`.

### Task 3.5: The tablet

**Files:**

- Modify: `apps/web-staff/src/components/MatchView.tsx` (`MatchInfo`, line 97: `matchWeapons?: MatchWeapons | null`),
  `apps/web-staff/src/lib/bout-read.ts` (`BoutSummary` 89-117, `teamPartOf` 210-221, `withHeldMembers` 272-283),
  `apps/web-staff/src/lib/fighter-picker.ts` (`weaponsOf`, 248-252, and its spread at 281),
  `apps/web-staff/src/hooks/blind-steps.ts` (line 66)
- Create: `apps/web-staff/src/lib/match-weapons.pad.test.ts`, `apps/web-staff/src/offline/kept-bout.match-weapons.test.ts`

- `teamPartOf`: `matchWeapons: summary ? matchWeaponsOf(summary.matchWeapons) : undefined`
  (`null` = the server said none; `undefined` = no summary). `withHeldMembers`: keep the held value
  only when the next one is `undefined`.
- `weaponsOf(match, color)` gives each side its list through `sideWeaponsOf`; the per-number reads
  (`weaponMarkOf`, `entryMarkOf`) stay as they are. No Dexie bump: the field rides the kept body.
- [ ] **Step 1: Tests.**
  - "Who starts?" and the blind Order dialog show `Rapier` beside number 2 of red when
    `matchWeapons.red` is `[null, 'Rapier']`, and nothing beside blue's number 2; with no
    `matchWeapons` they show the seat label as today (the 7c tests stay unedited and green).
  - A kept copy with `matchWeapons: 'x'`, `7`, `{ red: [{}] }`: no label, no throw (Review Focus 4).
  - A kept bout with weapons, then an answer whose summary has none: the kept weapons are cleared;
    then an answer with no summary: the list held is kept.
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
- Modify: `packages/i18n/src/messages/{en,fr}/…` (the public namespace the bout page uses: `matchWeapons.title`, `matchWeapons.number`)

- TV: `seatWeaponOf(sideWeaponsOf(match, color), on.position)`. Same test id (`tv-seat-weapon`).
- Public: `<MatchWeaponsLines summary t />` renders nothing unless `matchWeaponsOf(summary.matchWeapons)`
  holds a label. Else, per side, one row per number with a label: "1 · Anna Martin · Rapier" when
  the side's `BoutTeam` names the member at that position, else "Number 1 · Rapier". It is read at
  page load and on the page's existing summary reads; no new channel.
- [ ] **Step 1: Tests.** TV: red on piste at position 2 with `matchWeapons.red = [null,'Rapier']`
      and `seatWeapons = ['Sabre','Sabre']` shows `Rapier`; with no `matchWeapons`, `Sabre`; position
      `'unknown'`, nothing. Public: no field → empty markup; a named member → her name; a team
      answered `'unknown'` → "Number 2"; FR renders the FR words.
- [ ] **Step 2:** Run red, implement, green. `pnpm --filter @myclash/ui build` (the scan-subpath
      guard) and the web-public bundle budget gate: green, the added bytes noted in the commit body.
- [ ] **Step 3:** Commit: `feat(tv,public): the weapon each Fighter holds in this bout`.

### Task 3.7: The Armoury page

**Files (EV = `apps/web-admin/app/org/[slug]/events/[eventId]`):**

- Create: `EV/armoury/page.tsx`, `EV/armoury/useArmoury.ts`, `EV/armoury/proposed-bouts.ts` (+ test),
  `EV/armoury/_components/CallPicker.tsx`, `CallBoard.tsx`, `SeatActions.tsx`, and their tests
- Modify: `apps/web-admin/src/components/event-nav-groups.ts` (an entry after Teams, lines 77-84:
  `href: 'armoury'`, `labelKey: 'organizer.shell.nav.armoury'`, `inWorkshops: false`,
  `minRole: 'read_only'`, `teamsOnly: true`, an icon from the existing union)
- Modify: `packages/i18n/src/messages/{en,fr}/organizer.ts` (`organizer.armoury.*`, `organizer.shell.nav.armoury`)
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
  where: 'pool' | 'bracket';
  ticked: boolean;
}
/** Every scheduled bout with two known teams; ticked = the first such bout of each Pool, in the read's order. */
export function pickerBoutsOf(
  pools: PoolsWithMatches,
  bracket: BracketRead,
  inLiveCall: ReadonlySet<string>,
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
  moved" once. It keeps the `latestRead` counter of `useTeams.ts:74`. The call is read again when
  the tab becomes visible (`visibilitychange`).
- `CallPicker`: the list of `pickerBoutsOf`, the count line "3 bouts, 18 Fighters, 13 weapons on the
  rack", the warning "18 Fighters, 13 weapons: 5 will have none" when Fighters exceed the stock, and
  "Start the call". A bout shows its `code` (`roundCode`), never the stored label. A bout already in
  a live call is listed with "has weapons" and starting with it opens a `ConfirmDialog` that sends
  `replace: true`.
- `CallBoard`: a `DataTable` in `queueOf` order: place, Fighter (`memberName` or "number N"), team,
  the initiative faces joined by " · again ", the weapon faces of her last weapon press ("Rapier:
  none left · again: Sidesword"), her weapon; a "tied" `Pill` on `tiedSeats`; the rack line from
  `rackOf(stock, weapons held)`, a negative count in the danger tone. Buttons: "Roll for everyone"
  (initiative while a seat has none or a tie stands, then weapons), "Done". Per row with a weapon,
  `SeatActions`: "Roll again", "Exchange" (pick the other Fighter in a `Modal`), "Set by hand" (a
  select of the stock). Every control sits in a `<fieldset disabled>` when `isReadOnly` or after a 403. Read `docs/design/known-deviations.md` before copying `MatchesTab.tsx`.
- [ ] **Step 1: Tests.**
  - `pickerBoutsOf`: 3 Pools → 3 ticked (each Pool's first scheduled bout with both teams); a Pool
    whose bout 1 is `completed` ticks its bout 2; a bracket bout with an empty seat is absent; with
    both seats, present and unticked.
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

### Task 3.8: The call on the stack (spec 67) and the slice's close

**Files:**

- Create: `tests/e2e/_armoury.ts`, `tests/e2e/67-team-armoury.spec.ts`
- Modify: `docs/ARCHITECTURE.md`

- [ ] **Step 1: Spec 67**, on an Event of its own, 2 Pools of 2 teams of 3, stock Longsword 2,
      Rapier 2, Sabre 1 (5 weapons, 12 Fighters):
  1. The picker ticks bout 1 of each Pool and warns "12 Fighters, 5 weapons: 7 will have none".
  2. "Roll for everyone" twice: every row has an initiative, no "tied" mark is left, exactly 5 rows
     hold a weapon, they are the first 5 of the queue, and the rack reads 0 everywhere.
  3. The tablet's "Who starts?" for one of the bouts shows the weapon of a seat that holds one; the
     public bout page shows the same weapon; `GET /matches/:id/display` carries it.
  4. "Set by hand" gives a 6th Fighter a Rapier: kept, and the rack shows Rapier −1 in the danger tone.
  5. "Exchange" between two Fighters swaps the two weapons on the board and on the public page.
  6. Real-database check: a second browser context presses "Roll again" with a stale `seen`
     (send the request directly) and gets 409 `armoury_call_moved`.
- [ ] **Step 2:** Run on the stack, `--retries=0`; then specs 61 (weapon per seat), 57 (blind
      line-up) and 56 (TV lines): unchanged and green. Break proofs: remove the `armoury` gate of
      Task 3.4 (step 3 red), remove the refill trigger's new lines (Task 3.2 case 9 red).
- [ ] **Step 3:** `docs/ARCHITECTURE.md`: the four tables, the two functions, the module, the one
      reader, the races of the spec. Commit `docs(armoury): the call`.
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
  | { step: 'initiative'; seat: CallSeat } // the first seat, in `order`, with no roll or tied
  | { step: 'weapon'; seat: CallSeat } // the first seat of `queueOf` with no weapon, while the rack holds one
  | { step: 'done' };
export function turnOf(view: ArmouryCallView): Turn;
```

- `FighterRoll`: a `Modal` at full size: the Fighter's name (or "Lyon A · number 3"), her team, one
  large "Roll" button, "Next", "Back to the list". "Roll" sends one `SeatRef`; the faces shown are
  the rolls of the answer whose `seq` is above the `seen` sent, in order, about one second each.
- `Dice`: props `{ faces: number; value: number | null; label?: string }`. It shows changing numbers
  then stops on `value`. Under `prefers-reduced-motion` the value appears at once. `aria-live="polite"`
  announces the final face and the weapon. The footer is keyed by seat and focus moves to "Roll" on
  each new Fighter (a reused button node once submitted the next step in this repo).
- [ ] **Step 1: Tests.** `turnOf`: no initiative yet → the first seat by `order`; A and D tied →
      A; all untied and one weapon given → the second of the queue; rack empty → `done`; **a view
      read after a reload in mid-call** gives the same turn as before the reload (Review Focus 5).
      `FighterRoll`: after "Roll", the dice ends on the face of the saved roll (the test feeds the
      answer, then reads the screen); a "none left" roll shows the type's name and "none left" before
      the next face; reduced motion: no timer is set.
- [ ] **Step 2:** Run red, implement, green. Axe on the open modal (the admin browser suite).
- [ ] **Step 3:** Commit: `feat(web-admin): each Fighter rolls her own dice at the armoury`.

### Task 4.2: Typed dice

**Files:**

- Create: `EV/armoury/_components/TypedDice.tsx` (+ test)
- Modify: `EV/armoury/_components/CallBoard.tsx`, i18n

- "Type the dice" turns the initiative cell into a number field (1-20) and the weapon cell into a
  select of the stock. A typed initiative sends `typed-initiative`; a typed weapon sends `set`.
  The initiative may stay empty (call 8). Under a weapon that brings its rack line below zero the
  row says "more rapiers than the rack holds" (call 6). Typed and rolled rows mix in one call.
- [ ] **Step 1: Tests.** 21 and 0 are refused in the field with the worded sentence and send
      nothing; a typed 14 sends `{ kind: 'typed-initiative', seat, face: 14 }`; a third Rapier on a
      stock of 2 is sent, kept, and the row shows the warning; a seat with a typed weapon and no
      initiative sorts last in the queue.
- [ ] **Step 2:** Run red, implement, green.
- [ ] **Step 3:** Commit: `feat(web-admin): the organiser types what the real dice said`.

### Task 4.3: Spec 67, part 2, the guide page, the slice's close

**Files:**

- Modify: `tests/e2e/67-team-armoury.spec.ts`
- Create: `apps/web-marketing/src/content/guide/en/multi-weapon-tournament.md` and its `fr` twin
  (frontmatter and index entry as the nearest existing page; text only, no screenshot)

- [ ] **Step 1:** Spec 67 gains: "Fighter by Fighter" for two Fighters (the dice's final face equals
      the row's face on the list); a page reload in between comes back on the next Fighter; a typed
      weapon over the rack shows the warning.
- [ ] **Step 2:** The guide page, in plain words: the eight settings of the format with the values
      of spec D1-D3, the stock, a call, the three corrections for bonus cards, what the tablet and
      the public page show. If the guide's own tests require a screenshot for a new page, stop and
      report: the guide track owns that harness.
- [ ] **Step 3:** Stack run, `code-architecture-reviewer`, full gate chain, push.

---

## Slice 5: Team draw

### Task 5.1: The deal

**Files:** Create `packages/types/src/team-draw.ts`, `team-draw.test.ts`; modify `packages/types/package.json` (`"./team-draw"`).

```ts
/** `order` dealt in a snake into floor(n / size) teams; the last n mod size ids are left over.
 *  Member i of row r (0-based) of a team holds Slot number r + 1. */
export function dealTeams(
  order: readonly string[],
  size: number,
): { teams: string[][]; leftOver: string[] };
```

- [ ] **Step 1: Tests.** `dealTeams(['a','b','c','d','e','f','g'], 3)`:
      `teams` is `[['a','d','e'], ['b','c','f']]`, `leftOver` is `['g']` (a straight deal would give
      `['a','c','e']`: the fixture tells the two apart). 18 ids, size 3: 6 teams, each id once, no
      left-over. 2 ids, size 3: no team, both left over. Size 0 or below: no team, all left over.
- [ ] **Step 2:** Red, implement, green. Commit: `feat(types): the snake that deals people into teams`.

### Task 5.2: All teams or none (the database)

**Files:** Create `packages/db/migrations/NNNN_c_draw_teams.sql`, `packages/db/test/draw-teams.test.ts`.

```sql
draw_teams(p_tournament_id uuid, p_teams jsonb) returns setof uuid
-- p_teams: [{ name, slug, seed, size, members: [{ person_id, position }], ratings: [{ person_id, weapon, rating }] }]
```

In order: locks the `tournaments` row `for update` (two draws, or a draw and a "New team", count
the cap one after the other); `team_draw_not_team` unless `entrant_kind = 'team'`; `team_draw_drawn`
when a `pool_members` row of the Tournament holds a team or a `bracket_slots` row holds one (the
test of `assertNotDrawn`, `teams/composition/refresh.ts:58`); `team_draw_full` when the teams in
(`out_status is null`) plus the new ones exceed the Tournament's cap (the columns `teamsUnderCap`
reads, `team-cap.ts:21`); then per team: insert the `teams` row and
`perform public.replace_team_members(id, size, members, ratings, '[]')`. Any refusal of the roster
writer (`team_member_elsewhere`, `team_member_gone`, …) leaves it as raised: the whole draw rolls
back. Returns the new ids in input order.

- [ ] **Step 1: DB tests.** Two teams of 3 are written with their Slots, the history rows a roster
      save writes (0298) and, with ratings sent, the `team_member_ratings` rows (0304); a Person
      already in a team of the Tournament in the SECOND team → `team_member_elsewhere` and **no team
      at all** is left; a drawn Tournament → `team_draw_drawn`; the cap → `team_draw_full`; two
      connections drawing at once under a cap of one more team: one commits, one is refused; grants
      as the Global Constraints say.
- [ ] **Step 2:** Replay, `db:review`, tests green; break proof on the rollback case (commit the
      first team in a savepoint in a scratch copy: red).
- [ ] **Step 3:** Commit: `feat(db): draw_teams writes every drawn team or none`.

### Task 5.3: The draw's routes

**Files:**

- Create: `apps/api/src/modules/teams/team-draw.service.ts`, `team-draw.candidates.ts`, tests beside
- Modify: `apps/api/src/modules/teams/teams.controller.ts`, `teams.module.ts`, `dto/teams.dto.ts`,
  `team-refusals.ts`, `composition/members-check.ts` (extract, below), `packages/types/src/team-view.ts`, OpenAPI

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
  never `bestEffort`'s silent "nobody rated"). Order: rating high to low, then the unrated by family
  name, given name, id.
- Draw: `size` = the Tournament's `team_default_size` (none → 400 `team_size_required`);
  `assertCreateSizeFits(team_rules, size)`; `mode: 'random'` shuffles `personIds` with
  `mulberry32(randomInt(2 ** 31))` (Fisher-Yates, as `orderTeams`); `dealTeams`; no team → 400
  `team_draw_too_few`; names "Team N" continuing after the highest existing "Team N", slugs by
  `pickTeamSlug` against `teamsUnderCap`'s `slugs`, seed = the team's rank in the deal; under a
  rating rule with a weapon, each member's rating via `freshRatingsOf` goes in the team's `ratings`
  (what a roster save freezes); **the 409 of `acceptsOf` is not asked** (D15). One retry on
  `teams_tournament_slug_key`. Refusals map by `teamMembersRefusal`'s convention; new reasons
  `team_draw_drawn`, `team_draw_full`, `team_draw_too_few`, worded EN and FR. One `insertAuditLog`
  (`team.draw`, the count and the mode).
- [ ] **Step 1: Tests.** Candidates: sorted as said with a 3-person fixture (1640, none, 1580);
      a failed snapshot read → `ratingsRead: false`, name order, status 200; a person in a team is
      absent. Draw: `rpc('draw_teams', …)` receives 6 teams whose members follow `dealTeams` of the
      order sent (assert the argument); `random` with a pinned shuffle seed sends a different,
      fixed order; a Tournament with a Club rule that Team 2 breaks still calls `rpc` (no 409), and
      the following `GET teams` marks it through `composition.verdict`; 2 ids at size 3 → 400
      `team_draw_too_few`, `rpc` not called; `ratingsOf`'s own tests stay green unedited after the
      extraction. Route authz and module graph green.
- [ ] **Step 2:** Red, implement, green (whole API suite). OpenAPI, i18n.
- [ ] **Step 3:** Commit: `feat(api): draw teams from ticked people, at random or in the order shown`.

### Task 5.4: The dialog, spec 68, the slice's close

**Files:**

- Create: `EV/teams/_components/TeamDrawDialog.tsx`, `EV/teams/team-draw-form.ts`, tests beside;
  `tests/e2e/68-team-draw.spec.ts`
- Modify: `EV/teams/_components/TeamsPanel.tsx` (`TeamsToolbar`, lines 188-204: "Draw teams" beside
  "New team", hidden when `readOnly`), `EV/teams/useTeams.ts`, i18n (`organizer.teams.draw.*`),
  `docs/HIERARCHY.md` (**Team draw**), `docs/ARCHITECTURE.md`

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
- [ ] **Step 2: Spec 68** on the stack: 7 Persons, size 3 → 2 teams, 1 left over and named; the
      first of the order is number 1 of "Team 1", the second number 1 of "Team 2", the third number 2
      of "Team 2" (the snake); a Club rule broken by a drawn team shows the mark on the Teams page
      and "Accept as it is" clears it; "Draw teams" after "Generate Pools" is refused with the
      worded sentence. Then spec 59 (team rules) and 50 (members and rule 8): green.
- [ ] **Step 3:** Docs, `code-architecture-reviewer`, full gate chain, push.

---

## Slice 6: Pool rounds for teams — not planned

Waits for the wizard track's part 2 (`docs/superpowers/specs/2026-12-13-pool-rounds-design.md` on
`feat/wizard-s2`, decision 18 "individual Tournaments only") to be on `main`. It then gets its own
short design and plan: what it changes is whatever part 2 built. Until then the format runs as Pools
then a single elimination bracket.

## Before any task starts

Run the `myclash-plan-review` skill on this plan (cold passes until one yields no BLOCKER and no
MAJOR). The citations here come from one read of `origin/main` at `932b00976`; a pass re-checks
them against the tip of that day.
