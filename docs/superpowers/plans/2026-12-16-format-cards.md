# S3 — the format cards — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Tournament's format (its start, pool rounds and ending) is stored once, picked on six
cards with a drawing (or Custom), pre-fills the Pools and Bracket screens, hides what the Tournament
does not use, and refuses a phase it does not have.

**Architecture:** `tournaments.format_json` (0313) grows `start`, `ending`, `poolSize`,
`bracketSize`. One pure module on `@myclash/types/tournament-format` owns the cards and "which phase
types a format runs"; the API asks it before every phase write, and migration 0322 grows the two 0313
triggers as the race backstop, pinned to the module by a probe over every card. The screens read the
same module (`formatUses`) to hide and pre-fill.

**Tech Stack:** TypeScript, NestJS + Zod (API), Postgres 17 triggers, Next.js + React (web-admin),
vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-16-format-cards-design.md` (rulings 2, 3, 5, 16, 19, 63,
64; the spec's "My calls" 1-6).

## Global Constraints

- One commit per task, one concern; message to a file, `git commit -F`; subject ≤ 100 chars, no capital first.
- Every new i18n key in EN and FR, written literally (the sweep reads literals only); rebuild `@myclash/i18n` after a message edit.
- Theme tokens only, never raw colours; the drawing and the cards stay in web-admin, never the `@myclash/ui` root barrel.
- A file ≤ 399 lines (`wc -l`), a function ≤ 50 lines: split, never baseline.
- Migration `0322` (read `origin/main` for a higher number first); replay on Postgres 17 (`db-probes.sh`), read each trigger and CHECK back.
- Each new test seen red on the old code or by a deliberate break (falsify scripts), bytes restored.
- Between commits: `TURBO_CONCURRENCY=2 bash .claude/skills/myclash-gates/gates-select.sh`; READ the whole summary.
- French words: « format », « carte », « Personnalisé », « poules », « système suisse » (Swiss), « tableau » (bracket), « élimination simple », « élimination double », « tableau seul ».
- Hard rule 3: the offline specs 06, 08, 40 and the pad drill stay green (run on the stack at the end).

## Review Focus

1. A Tournament made by a script, MCP or the assistant (no format) then asked for Swiss or double
   elimination: refused with `phase_not_in_format`, in words, on the page and in the assistant's
   reply — Task 4 tests the null format on each door; Task 6 tests the assistant's bracket draft
   with `double_elim` on a default format.
2. Two organisers: one picks "Pools only" while the other presses "Generate bracket" — the database
   refuses the later of the two (Task 2's probe inserts the phase after the format change, and the
   format change after the phase).
3. A Tournament switched to team (`tournament-kind.ts:125` clears the format): the null format is
   "Pools, then single elimination", which a team may run — Task 1 tests `teamFormatIssue(DEFAULT_FORMAT) === null`.
4. An archive made before S3 (format without `start`/`ending`) with a double elimination restores
   — Task 5.
5. "Two pool rounds" changed to "Pools only" once round 2 is prepared: refused by the existing
   `format_below_rounds`, said on the card as closed — Task 8 tests the closed card's reason.

---

### Task 1: The format model and its cards (`@myclash/types`)

**Files:**

- Modify: `packages/types/src/tournament-format.ts` (the interface, `ONE_ROUND` → `DEFAULT_FORMAT`, `tournamentFormatOf`, `formatIssues`)
- Create: `packages/types/src/format-cards.ts` (cards, `cardOf`, `phaseTypesOf`, `formatUses`, `teamFormatIssue`), re-exported from the `tournament-format` subpath
- Create: `packages/types/fixtures/format-cards.json` (each card's id, format and phase types; read by Task 2's probe; beside its owner so `types#test`'s turbo inputs see it)
- Test: `packages/types/src/tournament-format.test.ts`, `packages/types/src/format-cards.test.ts`
- Modify (rename sweep): every `ONE_ROUND` user (`git grep -l ONE_ROUND -- apps packages`: 10 files)

**Interfaces — Produces:**

```ts
export type FormatStart = 'pools' | 'swiss' | 'pools-swiss' | 'none';
export type FormatEnding = 'none' | 'single_elim' | 'double_elim';
export interface TournamentFormat {
  start: FormatStart;
  poolRounds: PoolRound;
  cuts: RoundCut[];
  ranking: RankingCard;
  ending: FormatEnding;
  poolSize: number | null;
  bracketSize: number | null;
}
export const DEFAULT_FORMAT: TournamentFormat; // pools, 1 round, no cuts, last-round, single_elim, null, null
export type FormatCardId =
  | 'pools-single'
  | 'pools-double'
  | 'pools-only'
  | 'swiss-single'
  | 'bracket-only'
  | 'two-rounds-single';
export interface FormatCard {
  id: FormatCardId;
  start: FormatStart;
  poolRounds: PoolRound;
  ending: FormatEnding;
}
export const FORMAT_CARDS: readonly FormatCard[]; // in the spec's order 1-6
export const TEAM_CARDS: readonly FormatCardId[]; // ['pools-single', 'pools-only', 'bracket-only']
export function cardOf(format: TournamentFormat): FormatCardId | 'custom';
export function withCard(format: TournamentFormat, id: FormatCardId): TournamentFormat; // start, rounds (cuts via withRounds' rule), ending; keeps ranking, sizes
export type PhaseKind = 'pool' | 'swiss' | 'single_elim' | 'double_elim';
export function phaseTypesOf(format: TournamentFormat): PhaseKind[];
export interface FormatUses {
  pools: boolean;
  swiss: boolean;
  bracket: boolean;
  doubleElim: boolean;
}
export function formatUses(format: TournamentFormat): FormatUses;
export type FormatRule =
  | 'tiers_need_upper'
  | 'lower_seats_fill_next'
  | 'round_three_too_many'
  | 'format_empty'
  | 'rounds_need_pools'
  | 'team_format';
export function formatIssues(format: TournamentFormat): FormatIssue[]; // was (cuts); never 'team_format'
export function teamFormatIssue(format: TournamentFormat): FormatIssue | null; // rule 'team_format', path ['start'] or ['ending'] or ['poolRounds']
```

The two maps keyed by `FormatRule` gain the three rules: `RULE_MESSAGES` (`events/tournament-format.ts:49`,
English) in Task 3 and `RULE_KEYS` (`useTournamentFormat.ts:26`, EN/FR keys) in Task 8.

`withRounds` moves from web-admin `_shared/format-words.ts` into this module if `withCard` needs it
(one owner); `format-words.ts` re-imports it.

- [ ] **Step 1: Write the failing tests**

`format-cards.test.ts`:

- `phaseTypesOf` per card: pools-single `['pool','single_elim']`, pools-double `['pool','double_elim']`, pools-only `['pool']`, swiss-single `['swiss','single_elim']`, bracket-only `['single_elim']`, two-rounds-single `['pool','single_elim']`; Custom `pools-swiss` + `double_elim` → `['pool','swiss','double_elim']`.
- `cardOf(withCard(DEFAULT_FORMAT, id)) === id` for every card; `cardOf({...DEFAULT_FORMAT, start: 'pools-swiss'}) === 'custom'`; three rounds + single → `'custom'`; `cardOf(DEFAULT_FORMAT) === 'pools-single'`.
- `withCard(f, 'pools-only')` keeps `ranking`, `poolSize`, `bracketSize`; `withCard(twoRounds, 'pools-single')` has `poolRounds: 1, cuts: []`.
- `formatUses`: swiss-single → `{pools:false, swiss:true, bracket:true, doubleElim:false}`.
- `teamFormatIssue`: null for each `TEAM_CARDS` card and `DEFAULT_FORMAT`; `team_format` for pools-double, swiss-single, two-rounds-single.
- The fixture: `JSON.parse(readFileSync(<package>/fixtures/format-cards.json))` equals `FORMAT_CARDS.map(c => ({ id: c.id, format: withCard(DEFAULT_FORMAT, c.id), phaseTypes: phaseTypesOf(withCard(DEFAULT_FORMAT, c.id)) }))`.

`tournament-format.test.ts` (added):

- `tournamentFormatOf(null)` equals `DEFAULT_FORMAT`; an S2 shape `{poolRounds: 2, cuts: [..], ranking}` reads `start: 'pools', ending: 'single_elim', poolSize: null, bracketSize: null`.
- A stored `start: 'triple'` throws.
- `formatIssues`: `{start:'none', ending:'none'}` → `format_empty` at `['ending']`; `{start:'swiss', poolRounds:2}` → `rounds_need_pools` at `['poolRounds']`; the three S2 rules still found.

- [ ] **Step 2: Run** `pnpm --filter @myclash/types test` — FAIL (module missing).
- [ ] **Step 3: Implement** the interface and functions above; write the fixture JSON from the cards (by hand, the test pins it).
- [ ] **Step 4: Rename sweep** `ONE_ROUND` → `DEFAULT_FORMAT` in its 10 files; fix test fixtures that build a `TournamentFormat` literal (`ranking-after.fixtures.ts` and others typecheck will name) with `...DEFAULT_FORMAT`.
- [ ] **Step 5: Run** `pnpm --filter @myclash/types build && pnpm --filter @myclash/types test`, then `gates-select.sh` — all 0.
- [ ] **Step 6: Commit** `feat(types): a format holds its start and its ending, and six cards name the common ones`

### Task 2: The database backstop (migration 0322) and its probe

**Files:**

- Create: `packages/db/migrations/0322_format_phases.sql`
- Create: `scripts/lib/format-cards-probe.mjs`; Modify: `scripts/db-cascade-probe.mjs` (import it)
- Modify: `apps/api/src/common/entrant-kind-refusal.ts:25-74, 121-129` (two prefixes in `REFUSALS`)
- Modify (the existing probes that seed Swiss or double elimination on a null format, or name a renamed CHECK — they run in CI's Database replay job): `scripts/lib/swiss-probe-kit.mjs:21` (the seed Tournament gets the `swiss-single` format before `seedSwiss`; used by rls-probe check 17 and `swiss-status-probe`), `scripts/lib/team-kind-phase-probe.mjs:51,95,100` (its individual Tournament gets a `pools-swiss` + `double_elim` format so the cases keep what they test), `scripts/lib/pool-rounds-probe.mjs:87-88` (Swiss setup on a format with Swiss), `:95` (expected refusal: read which fires first now, the BEFORE trigger before the CHECK, and keep the case testing `phases_round_known` by giving the row a type its format holds), `:99-100` (`tournaments_team_one_pool_round` → `tournaments_team_format`). The seeds get a format; no case changes what it expects to be refused, except by the rename.
- Test: `apps/api/src/common/entrant-kind-refusal.test.ts`

**Interfaces — Consumes:** the fixture of Task 1. **Produces:** SQL `public.format_phase_types(jsonb) returns text[]` (immutable, invoker, pinned search_path, execute to service_role only); trigger refusals prefixed `phase_not_in_format:` and `format_drops_phase:`; API `entrantKindRefusal` maps them, as every `REFUSALS` entry, to `409 { reason: 'phase_not_in_format' | 'format_drops_phase', message }` — the one wire shape Task 4's gate and Task 3's save use too (`reason`, read by web-admin's `conflictReason`, `named-refusal.ts:22-31`). The trigger cannot name the phase; the door adds `phase` beside `reason`.

The new check in `phase_fits_entrant_kind()` is **appended after** 0313's team check: `team-kind-race.mjs:204-210` expects `phase_fits_entrant_kind:` first, and a team Tournament's refusal stays the kind's own.

`format_phase_types`: null → `{pool,single_elim}`; `start` absent → pools; `ending` absent → single_elim
(the older-shape reading of Task 1); `pools` → pool, `swiss` → swiss, `pools-swiss` → pool and swiss,
`none` → nothing; then the ending's type unless `none`.

- [ ] **Step 1: Write the probe** `format-cards-probe.mjs`: for each fixture card, a Tournament with that `format_json` accepts each of `phaseTypes` and refuses every other type with `phase_not_in_format`; then with a `single_elim` phase present, an update to the `pools-only` format is refused `format_drops_phase`, and with none present it passes. Team: a CHECK refuses `ending: 'double_elim'` and `start: 'swiss'` on a team Tournament. Shape: a CHECK refuses `start: 'triple'`.
- [ ] **Step 2: Run** `bash C:/Users/Tony/.claude/plans/wizard-tools/db-probes.sh <out>` — the new probe FAILS (no function).
- [ ] **Step 3: Write 0322**: `format_phase_types`; `phase_fits_entrant_kind()` keeps 0313's three checks and adds `new.type <> all(format_phase_types(v_format))` → `phase_not_in_format`; `format_fits_phases()` adds "a phase exists whose type is not in `format_phase_types(new.format_json)`" → `format_drops_phase`; replace `tournaments_format_shape` (adds `start`/`ending` value checks, absent allowed, and `rounds_need_pools`: `poolRounds` above 1 only with `start` absent or `pools`, so Task 4's prepare gate is defence for a race, not for a value the database takes) and `tournaments_team_one_pool_round` → `tournaments_team_format` (also no `swiss`/`pools-swiss` start, no `double_elim` ending); end with a catalog `do $$` proof as 0313 does.
- [ ] **Step 4: Run** `db-probes.sh` — replay green, every existing probe green with its seed's format (rls, team-kind, team-kind-race, pool-rounds, pool-tiers, swiss-status), cascade count grows (record it), the probe green; read `pg_get_functiondef` and `pg_get_constraintdef` back.
- [ ] **Step 5: Test** the two prefixes in `entrant-kind-refusal.test.ts` (each maps to its code), red first; implement the mapping.
- [ ] **Step 6: Break** each new trigger line by `db-break.mjs` (the `<> all` → `= all`; the drop check `and false`, and the OTHER way) and see the probe red. `gates-select.sh`. Commit `feat(db): a phase must be in its Tournament's format, and a format keeps the phases that exist`.

### Task 3: The API saves, creates and reads the format

**Files:**

- Modify: `apps/api/src/modules/events/tournament-format.ts:56-74` (schema), `:110-145` (`formatColumnOfSave`)
- Modify: `apps/api/src/modules/events/dto/events.dto.ts:385-428` (`createTournamentSchema.format` optional), `events.service.ts:3169-3245` (insert `format_json` when sent)
- Modify: `events.service.ts` `getTournamentById` — the answer gains `phase_types: PhaseKind[]` (snake case, as its other keys, `events.service.ts:3349-3357`: the types of the phases that exist) and `bracket: { id: string; started: boolean } | null` (ruling 66: `started` = a bout of the bracket phase whose status is neither `scheduled` nor `voided`, the same test as `populateBracket`'s, `phases.service.ts:1194-1199`)
- Modify: `apps/api/src/modules/events/tournament-kind.ts:84-86` (`assertFitsKind` asks `teamFormatIssue` — the ONE owner of the team rule, for create (`events.service.ts:3177`) and update alike, so a team create with a double-elimination card is a 400, never the CHECK's 5xx) and `:125` (a switch to team clears the format only when `teamFormatIssue(format)` is not null: pools-only and bracket-only stay); fix the comment at `apps/api/src/modules/events/duels-rule.ts:60` ("a change of kind … never the format"), which `:125` contradicts
- Test: `apps/api/src/modules/events/tournament-format.test.ts` (or the existing save test file), `events.create-tournament.test.ts`, `tournament-kind.test.ts`

**Interfaces — Consumes:** Task 1. **Produces:** 409 `{ reason: 'format_drops_phase', phase, phaseId, started, message }` (`started` only for a bracket type); 400 `team_format` through `assertFitsKind`'s existing `refused('format', …)`; `GET /tournaments/:id` answer `phase_types` and `bracket`. The save never deletes a phase itself (ruling 66 is the screen's two calls, Task 8).

- [ ] **Step 1: Failing tests**: the schema accepts the six cards' formats and refuses `format_empty`, `rounds_need_pools` (path asserted); `formatColumnOfSave` with a stored pools-single and a `single_elim` phase refuses a sent pools-only with 409 `reason: 'format_drops_phase'` (assert the phases `.select` string reads `type`); a save that changes `poolSize` alone writes `format_json` (today's early return at `tournament-format.ts:119-120` would drop it), and `bracketSize` alone likewise; a team Tournament's create AND save of pools-double → 400 on `format`; a switch to team keeps a stored pools-only and clears a pools-double; create with `format` stores `format_json` (assert the insert payload), create without stores none; `getTournamentById` answer has `phase_types`, and `bracket.started` true for a bracket with a `running` bout, false with only `scheduled`/`voided` ones, null with no bracket (assert both select strings); the `format_drops_phase` 409 for a dropped `single_elim` carries its `phaseId` and `started`.
- [ ] **Step 2: Run** `pnpm --filter @myclash/api test -- tournament-format events.create tournament-kind` — FAIL.
- [ ] **Step 3: Implement**: schema fields `start`, `ending` (enums), `poolSize` (int 3..12 nullable), `bracketSize` (int 2..256 nullable); superRefine calls `formatIssues(format)`; `RULE_MESSAGES` gains the three rules; `TournamentFormatSchemaIsTheContract` stays; `formatColumnOfSave` returns `{}` only when the sent format equals the stored one field by field (all seven fields), keeps its two 409s, and when `start` or `ending` changed reads the Tournament's phase types once and refuses a dropped one.
- [ ] **Step 4: Run** tests — PASS; `gates-select.sh` (openapi-drift will run: regenerate as its log says). Commit `feat(events): the format saves its start and ending, and a Tournament is created with one`.

### Task 4: Every phase door asks the format first

**Files:**

- Create: `apps/api/src/modules/phases/format-gate.ts` — `phaseNotInFormat(format: TournamentFormat, type: PhaseKind): ConflictException | null` (pure: `{ reason: 'phase_not_in_format', phase, message }`). No read of its own: each door already reads its Tournament, and that read gains `format_json`:
  `admitBracketGeneration` (generateBracket), `generateRoundOne`'s Tournament read (`phases.service.ts:374`), `assertIndividualTournament` (`swiss.service.ts:329`), `addEmptyPool` (:3480 already reads the format), prepare through `formatOfTournament` (`pool-phases.ts:104`, the one owner of that read)
- Modify: `phases.service.ts` `generatePools` (:337), `addEmptyPool` (:3454), `generateBracket` (:627; the type defaults to `format.ending`, a sent type that differs is refused `phase_not_in_format`); `pool-rounds/prepare-round.service.ts:31`; `swiss/swiss.service.ts:51`
- Modify (the test sweep this costs, budgeted here): the exact-sequence mocks of the five doors — `phases.service.test.ts`, `swiss.service.generate.test.ts`, `swiss.service.regenerate.test.ts`, `prepare-round.service.test.ts`, `team-tournament-refusals.test.ts`, `organizer-ai-assistant.team-bracket.test.ts` and the rest `git grep -l "generateSwiss\|generateBracket\|generatePools\|prepareRound" -- 'apps/api/**/*.test.ts'` names (≈24): their Tournament rows gain the `format_json` their case needs (a double-elimination case gets pools-double), and select-string assertions gain `format_json`; no case changes what it expects
- Test: `apps/api/src/modules/phases/format-gate.test.ts` and one test per door

**Order inside each door:** the kind's refusal first (it stays reachable: a team call for double elimination or Swiss still gets `team_tournament_not_supported`, as `team-tournament-refusals.test.ts:55-78,200-209` expects), then the format gate, then anything that writes or deletes: `clearExistingPhase` (`swiss.service.ts:58`) and `replaceBracket` (`phases.service.ts:719-725`) come after the gate.

- [ ] **Step 1: Failing tests**: each of the five doors, on a stored format without its type (and on a NULL format for Swiss and double elimination: Review Focus 1), rejects 409 `reason: 'phase_not_in_format'` with no `phases` insert, no `phases` delete and no `replaceBracket`/`clearExistingPhase` call (a forced regenerate case for Swiss and the bracket); a team Tournament asking double elimination still gets the kind's refusal; `generateBracket` with no `phaseType` on a pools-double format inserts `double_elim`.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** the gate and its five calls; then the mock sweep.
- [ ] **Step 4: Run** — PASS; break the gate (return null) and see all five red, collected count unchanged. `gates-select.sh`. Commit `feat(phases): a phase the format does not have is refused before it is written`.

### Task 5: An older archive restores with its own start and ending

**Files:**

- Create: `apps/api/src/modules/exports/format-of-phases.ts` — `formatOfPhases(stored: unknown, phaseTypes: string[]): TournamentFormat | null`: null when every phase fits `phaseTypesOf(tournamentFormatOf(stored))` (the stored value, or its absence, is restored as it was); else `tournamentFormatOf(stored)` widened only as far as the phases need: `ending: 'double_elim'` when a double phase exists, `swiss` added to `start` (`pools` → `pools-swiss`, `none` → `swiss`) when a Swiss phase exists. Never narrowed: an archive taken mid-pools (a pool phase only) keeps "Pools, then single elimination", so its bracket can still be made.
- Modify: `exports/archive.service.ts` restore (`restoreArchiveCopy` :233, the `tournaments` rows before their insert at :814; the column is written only when `formatOfPhases` answers a format)
- Test: `apps/api/src/modules/exports/archive-format.test.ts`; `archive-pool-rounds.test.ts:26-35` stays green unchanged (a restore with no format writes none)

- [ ] **Step 1: Failing test**: an archive Tournament with `format_json` NULL, and one with the key missing, each with a pool and a `double_elim` phase, restores with `{ ...DEFAULT_FORMAT, ending: 'double_elim' }`; with a pool and a `swiss` phase, `start: 'pools-swiss'`; with only a pool phase, the column is not written; an S2 shape `{poolRounds:2,…}` with pool phases is not written; a stored S3 format is restored unchanged.
- [ ] **Step 2-4**: FAIL, implement, PASS; `archive.migration-coverage.test.ts` stays green (no new column). Commit `fix(exports): an archive made before the format cards restores its own phases`.

### Task 6: MCP and the assistant create a Tournament with a card

**Files:** `apps/api/src/modules/mcp/tools/draft-tools.ts:64-92, 312-330`, and its text "`single_elim` is the default" (`:360`); `organizer-ai-assistant.service.ts:631-642, 809`, and `:819`; `readable-draft.ts:318`; `organizer-chat/organizer-chat.tools.ts:89`; their tests. The three texts say: the bracket's type is the format's ending.

- [ ] **Step 1: Failing tests**: `draft_tournament` with `format: 'swiss-single'` saves a draft whose apply calls `createTournament` with `withCard(DEFAULT_FORMAT, 'swiss-single')`; `'custom'` or an unknown id is refused by the tool's schema; the chat tool's schema lists the six ids; a bracket draft with `phaseType: 'double_elim'` on a default-format Tournament surfaces `phase_not_in_format` as the assistant's refusal text (Review Focus 1).
- [ ] **Step 2-4**: FAIL, implement (an optional `format: z.enum(FORMAT_CARD_IDS)`), PASS. `gates-select.sh`. Commit `feat(mcp): the assistant and MCP pick a format card when they create a Tournament`.

### Task 7: The drawing (`FormatDiagram`) and DESIGN.md's diagram rule

**Files:**

- Create: `apps/web-admin/src/components/format-diagram/FormatDiagram.tsx` (`{ format: TournamentFormat }` → inline SVG), `pieces.tsx` (pool grid, levels grid, Swiss rows, single tree with dashed bronze, double tree with lower branch, arrow), `diagram-label.ts` (`diagramLabel(format, t): string`)
- Modify: `DESIGN.md` (:455 and :518 gain "a diagram that explains a choice is information, not ornament"), `/admin/design-system` page (one entry showing the six cards' drawings)
- Test: `FormatDiagram.test.tsx`, `diagram-label.test.ts`

- [ ] **Step 1: Failing tests**: per card, the SVG holds the pieces in order (`data-piece` attributes: pools-single → `pools`, `arrow`, `single`; two-rounds-single → `pools`, `arrow`, `pools`, `arrow`, `single`; a round with levels → `levels`); single always has `data-piece="bronze"`; no raw colour in the markup (no `#` or `rgb(` in any `fill`/`stroke`); `role="img"` with `aria-label` = `diagramLabel` in EN and FR ("Pools, then single elimination" / « Poules, puis élimination simple »).
- [ ] **Step 2-4**: FAIL, implement (theme tokens through `currentColor` and `var(--…)` classes), PASS; `pnpm design:lint && pnpm quality:design-drift`. Commit `feat(web-admin): a drawing of a Tournament's format, and DESIGN.md says a diagram is information`.

### Task 8: The cards on the Format step and the Format tab

**Files:**

- Modify: `tournaments/_shared/FormatFields.tsx` (cards first, then `CustomFields` when Custom, then S2's fields when `formatUses(f).pools`, then `SizeFields`); split into `FormatCards.tsx`, `CustomFields.tsx`, `SizeFields.tsx` to keep each file under 399 lines
- Modify: `tournaments/_shared/useTournamentFormat.ts` (`readFormat` also reads `phaseTypes` from the Tournament answer; `closed` gains `cardClosedWhy: Partial<Record<FormatCardId | 'custom-start' | 'custom-ending', string>>`; the team shows `TEAM_CARDS`, no Custom; `teamFormatIssue` and `formatIssues` said before the save)
- Modify: `tournaments/_shared/format-words.ts` (`closedParts` reads `phaseTypes` and `bracket`)
- Modify — the creation wizard (operator, 2026-12-16: "update the wizard for tournament creation"):
  `tournaments/new/_wizard/Step2Format.tsx` shows the same `FormatFields` (cards first) and its
  `PhaseVenuePicks` rows by `formatUses` of the picked card (Task 10's rule, here too); Next saves the
  format, then the venues, then the step, as today; a team Tournament (kind picked on step 1) opens on
  its three cards; "Resume setup" reopens step 2 on the saved card (`cardOf` of the stored format);
  `rounds` passed to the venue rows is the format's (1 unless Pools). Tests:
  `tournaments/new/page.steps.test.tsx` (a card picked and Next: the PATCH body carries its start and
  ending, then the venues; a team on step 1 sees three cards; the venue rows of "Swiss, then single
  elimination" are Swiss and Bracket only), `Step2Format` in EN and FR.
- Create: `tournaments/_shared/useBracketSwap.ts` — ruling 66: a save whose ending drops a bracket that has not started asks first (the `Modal` primitive: "Delete the bracket and change to …?", EN/FR), then `DELETE /api/v1/phases/:bracketId` (no discard count: the door still refuses a SCORED bout, `assertForceRegenerationAllowed`, `phases.service.ts:2654-2676`), then the format save. A started bracket keeps the cards with another ending closed, with the reason. The races, named: a bout scored between the read and the delete → the delete's 409 is said and the format stays unsaved; a bracket made again by another organiser between the delete and the save → the save's `format_drops_phase` is said; a bout started but not scored in the dialog's seconds is deleted with the bracket (the window is the confirm; accepted).
- i18n: `organizer.tournaments.format.card.<id>.title|text`, `organizer.tournaments.format.custom.*`, `organizer.tournaments.format.closed.*`, `organizer.tournaments.format.rule.formatEmpty|roundsNeedPools|teamFormat`, `organizer.tournaments.format.poolSize|bracketSize` — EN and FR
- Test: `FormatFields.test.tsx`, `format-words.test.ts`, settings `page.format.test.tsx`, wizard `page.steps.test.tsx`

- [ ] **Step 1: Failing tests**: six cards with their drawing and a seventh "Custom"; a team Tournament shows three and no Custom; picking "Swiss, then single elimination" hides the rounds line and the cuts and saves `start: 'swiss'`; Custom shows start (4 options) and ending (3); a Tournament with a STARTED `single_elim` bracket shows the cards of another ending closed with the reason (EN/FR); with a bracket not started they are open, and saving "Pools, then double elimination" asks, then calls DELETE on the bracket, then saves (assert the order of the two calls), Cancel calls neither, a refused DELETE leaves the format unsaved with the refusal said; a Pool phase that exists closes the cards whose start has no Pools (the start stays locked: ruling 19); a Tournament with round 2 prepared shows "Pools, then single elimination" closed (Review Focus 5); the FR page shows « Personnalisé ».
- [ ] **Step 2-4**: FAIL, implement, PASS. Look at the step and the tab on the isolated stack in EN and FR. `gates-select.sh`. Commit `feat(tournaments): Marie picks a format on a card, or builds her own`.

### Task 9: The Pools, Bracket and Swiss pages follow the format

**Files:**

- Modify: `pools/page.tsx:182-184` (the size starts from `poolSize`: a pick kept per Tournament, `{ tournamentId, size } | null`, shown = this Tournament's pick ?? `format.poolSize` ?? 8; no effect); `bracket/page.tsx:276-295, 1265-1275` (no type picker: the format's ending shown in words; the size starts from `bracketSize` the same way); `bracket/bracket-kind.ts:16-34` (`PHASE_TYPES` removed; `offeredStrategies(kind, format)` adds `by-swiss-rank` when `formatUses(format).swiss`); the Swiss page's generate
- Create: `apps/web-admin/src/lib/phase-not-in-format.ts` — the words of `phase_not_in_format` per phase, with the Format tab's link (EN/FR); the reason is read through `conflictReason` (`named-refusal.ts:22-31`), and `format_drops_phase` joins `named-refusal.ts`'s `conflict` keys for the Format tab
- Note (ruling 66): the bracket page's refusal for a type its format lacks points to the Format tab, where changing the ending of a bracket not started deletes it after a confirm (Task 8).
- Test: each page's test for the pre-fill, the refusal words, the strategy list; `bracket/bracket-kind.test.ts` (its `offeredPhaseTypes` cases go with the function, `offeredStrategies(kind, format)` gains the Swiss case); the bracket page's read of a stored bracket's type (`page.tsx:536`) goes with the picker

- [ ] **Step 1: Failing tests**: Pools page with `poolSize: 6` opens on 6, another Tournament on its own; the bracket page of a pools-double Tournament sends `phaseType: 'double_elim'` and shows no select; a swiss-single bracket offers "Seed from Swiss"; a 409 `phase_not_in_format` on each page, in both shapes it arrives in (the door's `{ reason, phase }` and the trigger's `{ reason }` with no phase: the page then names its own phase), reads "This Tournament's format has no … phase. Add it to the format first." with a link to `…/tournaments/<id>/settings#format`, in FR too.
- [ ] **Step 2-4**: FAIL, implement, PASS; stack look EN/FR. Commit `feat(phases): the Pools, Bracket and Swiss pages start from the format`.

### Task 10: Hide what the format does not use

**Files:**

- Modify: `tournaments/_shared/PhaseGrid.tsx:15-37` (columns from `uses`: pool when `pools || swiss`, bracket and finals when `bracket`), `MatchRulesFields.tsx:96` (passes `uses`), `PhaseVenuePicks.tsx:57-75` (rows from `uses`), their surfaces (Step 3, Match rules tab, Step 2) read `formatUses` through `useTournamentFormat`
- Modify: the Tournament picker's `choices` on `pools/page.tsx:149-151`, `swiss/page.tsx`, `bracket/page.tsx` (only Tournaments whose format uses the phase)
- Modify: `apps/web-admin/src/components/event-nav-groups.ts` (entries Pools, Swiss, Bracket gain `phase: 'pools' | 'swiss' | 'bracket'`; `applyFormatUses(groups, uses: EventPhaseUses | undefined)`, undefined shows all), `OrganizerAdminShell.tsx:192-197`; API `events.service.ts:541-628` (the Event list reads `format_json` with `entrant_kind` — now paged with `readEveryRowOfListOrFault`, since the menu ACTS on it and `PGRST_DB_MAX_ROWS` is 1000, `infra/docker-compose.prod.yml:614` — and answers `phaseUses: { pools, swiss, bracket } | null`: null for an Event with no Tournament, which shows every entry; else an OR over its Tournaments' `formatUses`)
- Modify: the Format step and the Format tab call the shell's `refetchEvents` after a format save that succeeded (as `Step1Tournament` and `TournamentTab` do), so the menu follows a new card without a reload
- Test: `PhaseGrid.test.tsx`, `PhaseVenuePicks.test.tsx`, `event-nav-groups.test.ts`, the events list test (assert the select string reads `format_json`, and a 1001st Tournament's format still counts), each page's picker test, the Format step's and tab's test (a save calls `refetchEvents` once; a refused save does not)

- [ ] **Step 1: Failing tests**: a bracket-only Tournament's grid has no pool column, a pools-only one no bracket or finals column; a swiss-single venue list has Swiss and Bracket rows only; an Event of one pools-only Tournament hides Swiss and Bracket in the menu, `phaseUses: null` and an unknown `phaseUses` hide nothing; the Swiss page's picker leaves out a pools-single Tournament; a hidden column's stored value is kept by a save (assert the saved body still carries it unchanged); picking swiss-single and saving refetches the Event list.
- [ ] **Step 2-4**: FAIL, implement, PASS; stack look. Commit `feat(web-admin): a screen shows only the phases the format uses`.

### Task 11: The browser: helpers send their format, and one spec per card

**Files:** the root `createBracketTournament` (`tests/e2e/_bracket.ts:161`) takes a REQUIRED `format` card or Custom value, so no caller that makes Swiss or double elimination can forget it (root `tests/` has no typecheck: grep every caller, `git grep -n "createBracketTournament(" tests`); `tests/e2e/_swiss.ts:339` (`buildSwissTournament`: `swiss-single`), `_tournament.ts:59` and `_pad.ts:39` (double elimination: `pools-double` when the helper generates Pools first, else Custom `none` + `double_elim` — read each helper's calls before choosing), specs 09, 13, 22 (`pools-swiss` + single), 23 (`23-swiss-seeding.spec.ts:49-63`: `pools-swiss` + single, so test F still meets its 400 "pool phase"; it runs in `e2e-prod.yml:102`), 62 (the team refusal is the kind's own, Task 4's order: unchanged), 65, 66 (`66-referee-names-arrive.spec.ts:291-299`: Swiss), and `tests/guide/screenshots.spec.ts:371-380` (Swiss); Create `tests/e2e/69-format-cards.spec.ts` (`E2E_FORMAT_CARDS=1`, a `club` Event put back to `test`, as 67): each card picked in the wizard, its phases generated, one phase outside the format refused in words.

- [ ] **Step 1**: Build the stack (`e2e-stack/build.sh`, `up.sh`); run 69 — FAIL before Tasks 1-10's code is in the images, PASS after.
- [ ] **Step 2**: Run the changed specs (09, 10, 11, 12, 13, 15, 17, 22-25, 29, 31, 39, 42, 43, 45, 57, 62, 65, 66: every user of the changed helpers), then 06, 08, 40 and the pad drill (hard rule 3). Add 69 to `e2e-prod.yml` as 67/68 are. Commit `test(e2e): the helpers send their format, and each card runs end to end`.

### Task 12: The docs

**Files:** `docs/ARCHITECTURE.md` §5.2 (the format's fields), §11sexies (the phase doors' gate), the migration list; a new `docs/decisions/ADR-024-the-format-owns-the-phases.md` (a decision of its own: the stored format says which phase types may exist, the doors and two triggers keep them in step, a card is never stored; ADR-023 gains one line pointing to it); `docs/HIERARCHY.md` ("Format (of a Tournament)": start, pool rounds, ending; a card is a name for a common one); the organiser guide EN/FR (`apps/web-marketing/src/content/guide/{en,fr}/…`) with a picture `04d-format-cards.png` taken by `tests/guide/`; move the spec to `docs/superpowers/archive/specs/` with its Status; delete this plan.

- [ ] **Step 1**: write, `pnpm quality:docs-drift && pnpm docs:mermaid`, commit `docs: a Tournament's format is picked on a card`.

---

**After Task 12:** one independent review (`code-architecture-reviewer`) of `origin/main..HEAD`, its fixes,
the stack specs again, `full-chain.sh` once, `git fetch`, rebase, `git push origin HEAD:main`, CI, memory
note, handoff.

## Review record (`myclash-plan-review`, 2026-12-16)

**Pass 1** (mine, plus one cold `plan-reviewer` pass): 1 BLOCKER, 9 MAJOR, 6 MINOR, 5 NIT — all folded in.

| axis          | severity | issue                                                                                                                                                                                          | fix (folded in)                                                                    |
| ------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| prerequisites | BLOCKER  | Existing probes seed Swiss / double elimination on a null format (`swiss-probe-kit.mjs:21`, `team-kind-phase-probe.mjs:51,95,100`, `pool-rounds-probe.mjs:87-100`); CI's replay job runs them. | Task 2 gives those seeds a format; the new check is appended after the team check. |
| data          | MAJOR    | `formatColumnOfSave` returns `{}` unless cuts, card or rounds changed (`tournament-format.ts:119-120`): a size-only save is dropped.                                                           | Task 3 compares all seven fields; tests for each size alone.                       |
| assumptions   | MAJOR    | Two wire shapes for one refusal (`{code}` vs `entrantKindRefusal`'s `{reason}`, `named-refusal.ts:22-31`).                                                                                     | One key, `reason`, for the door and the trigger (Tasks 2-4, 9).                    |
| blast radius  | MAJOR    | The gate before the kind refusal would make the team refusal unreachable (`team-tournament-refusals.test.ts:55-78`).                                                                           | Kind first, then the format (Task 4's order).                                      |
| data          | MAJOR    | Swiss's `clearExistingPhase` (`swiss.service.ts:58`) and `replaceBracket` (`phases.service.ts:719-725`) delete before a late gate.                                                             | Gate before any write or delete; tests assert no delete.                           |
| blast radius  | MAJOR    | ~24 API test files mock the five doors' reads exactly.                                                                                                                                         | Gate reads through each door's existing Tournament read; sweep budgeted in Task 4. |
| data          | MAJOR    | Task 5 narrowed an archive taken mid-pools to "Pools only"; no test for a null format (`archive-pool-rounds.test.ts:26-35`).                                                                   | Widen only; keep the stored value when the phases fit; null and missing-key tests. |
| security/data | MAJOR    | Team rule in two owners; a team create with a double card reached the CHECK as a 5xx (`tournament-kind.ts:84-86`, `events.service.ts:3177`).                                                   | `assertFitsKind` asks `teamFormatIssue` on create and save.                        |
| verification  | MAJOR    | Task 11 missed specs 23, 66 and the guide (`23-swiss-seeding.spec.ts:49-63`, in `e2e-prod.yml:102`).                                                                                           | Required `format` at `createBracketTournament`; list completed.                    |
| verification  | MAJOR    | The menu would not follow a new card until a reload (the Event list refetches only on `refetchEvents`).                                                                                        | Task 10: a format save refetches; tested.                                          |
| blast radius  | MINOR    | `listOrgEvents` reads Tournaments unpaged (`events.service.ts:543-545`; `PGRST_DB_MAX_ROWS` 1000).                                                                                             | Paged with `readEveryRowOfListOrFault`.                                            |
| prerequisites | MINOR    | `FormatRule` lacked `team_format`; `RULE_MESSAGES`/`RULE_KEYS` need the new rules.                                                                                                             | Union and both maps extended.                                                      |
| assumptions   | MINOR    | MCP/assistant texts say `single_elim` is the default (`draft-tools.ts:360`, `organizer-ai-assistant.service.ts:819`, `readable-draft.ts:318`).                                                 | Reworded in Task 6.                                                                |
| verification  | MINOR    | Fixture in `packages/db` read by a `types` test: turbo would cache a stale green.                                                                                                              | Fixture in `packages/types/fixtures/`.                                             |
| data          | MINOR    | A switch to team cleared even a team card (`tournament-kind.ts:125`).                                                                                                                          | Clears only when `teamFormatIssue` is not null.                                    |
| verification  | MINOR    | The prepare gate could fire only on a value written straight to the database.                                                                                                                  | `rounds_need_pools` in the shape CHECK.                                            |
| —             | NIT      | Spec/plan wording (hidden values, fixture name, `team_format` owner, `phase_types` case, the wrong comment at `duels-rule.ts:60`).                                                             | Spec and plan aligned; the comment fixed in Task 3.                                |
| security      | clean    | No new table; two trigger functions stay invoker, pinned search path, closed to the web roles.                                                                                                 |                                                                                    |

**Pass 2** (the amended plan): 0 BLOCKER, 0 MAJOR. One MINOR folded (`bracket-kind.test.ts` and the bracket
page's stored-type read in Task 9). `sameFormat` already compares the whole object (`format-words.ts:65`): not
a finding.

```text
CONVERGED with open questions — 2 passes, 0 MINOR/NIT remaining
```

Open question for the operator: once a bracket exists, single → double takes three steps (delete the bracket,
change the format, generate again), where today one forced regenerate does it (decision 19's consequence).

**Ruled 2026-12-16 (66):** allowed before any bracket bout starts — the Format tab asks, deletes the empty
bracket, then saves (Tasks 3 and 8 amended: the Tournament answer's `bracket.started`, `useBracketSwap`).
**Pass 3** (the amendment only): 0 BLOCKER, 0 MAJOR; its races named in Task 8 (a scored bout refuses the
delete; another organiser's new bracket refuses the save; an unscored bout started inside the confirm is
deleted, accepted). Ruled 65: "go, build this session", native.

```text
CONVERGED — 3 passes, 0 MINOR/NIT remaining
```
