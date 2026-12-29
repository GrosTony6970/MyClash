# Wessex League Rulesets Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship three built-in Wessex League scoring rulesets, a per-Tournament switch that compares Pools of different sizes, and the new name of Points Cap.

**Architecture:** One pure engine in `packages/rulesets/src/wessex` makes the three rulesets from data. The hit difference is a new count beside TF_v1's, never a change to it. The switch divides the leading number by the bouts finished in one place, the API's Pool standings, after the ruleset's own score and before the ranking. What a ruleset offers (`hasPerBout`, `hasPoolDraws`) is metadata, carried to the screens in `ruleset_grammar`.

**Tech Stack:** TypeScript, Zod, NestJS, Next.js, PostgreSQL migrations, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-29-wessex-rulesets-design.md`

## In plain words

1. **Counting hits.** Today MyClash counts how often a fighter was hit, but only the points of the hits they landed. We add a plain count of both, and show it in the table.
2. **The three rulesets.** We add them to the list every club picks from, with their own ranking.
3. **No draws in "wins only".** The two settings that make a draw in a pool disappear for that ruleset, and the server refuses them too.
4. **The switch.** When it is on, a fighter with four bouts and one with five are compared per bout. TF_v1 does not have the switch.
5. **The new name.** "Points Cap" reads "Wins only" everywhere, and the guide explains all of it in English and French.

Nothing changes for a Tournament that exists today, except the name of Points Cap.

## Global Constraints

- TF_v1 does not change: `packages/rulesets/test/tf_v1.fal2026.test.ts` and `apps/api/src/modules/pool-standings/fal2026-table.golden.test.ts` pass untouched.
- The scoring pad (`apps/web-staff`) gets no edit.
- Codes: `Wessex_League`, `Wessex_League_Doubles`, `Wessex_League_Wins`. Names: `Wessex League`, `Wessex League (doubles penalty)`, `Wessex League (wins only)`. Version `1.0.0`, `EDITION_2026_10`.
- `Generic_PointsCap` stays the code of the ruleset now named `Wins only`.
- The switch's key is `comparePerBout`, at the top of `tournaments.ruleset_config`. Absent means off. The fingerprint of every existing Tournament stays the same.
- The switch's label: "Compare pools of different sizes" / "Comparer des poules de tailles différentes".
- Every user-facing string goes to i18n, `en` and `fr`. No screen tests a ruleset code for the switch or for the refused draws.
- Start targets and afterblow of the three: `DEFAULT_TARGETS` and `TF_V1_AFTERBLOW`.
- One task = one commit. Write the commit message to a file, stage explicit paths, no heredoc. Between commits run `bash .claude/skills/myclash-gates/gates-select.sh`; run the full `myclash-gates` chain once, before the push at the end.
- Rebuild a changed package before testing a consumer: `pnpm --filter @myclash/rules build`, then `@myclash/types`, then `@myclash/rulesets`.
- Every test that guards a rule is seen red once, with the rule removed: prove the removal landed (`git diff`), check the number of tests collected did not drop, then `git restore`.
- `docs/code-quality-complexity-baseline.json` is keyed by line: an edit of `events.service.ts` moves its entries. Re-point them as the `myclash-gates` skill says, in the same commit.

## Review Focus

1. A fighter with no finished bout, switch on: the first number is 0, never NaN, and they rank last (Task 5).
2. A voided double, and doubles of two bouts added together: neither costs a point (Task 2).
3. A bout won by forfeit: it counts as a finished bout and a win, and adds no hit (Tasks 2 and 5).
4. A Tournament with the switch on that moves to TF_v1: the switch does not follow, and one stored by hand is ignored (Task 6).
5. Several Pool rounds: the order over the rounds reads the per-bout number too, not the total (Task 5).

---

### Task 1: The hit counts and their columns

**Files:**

- Create: `packages/rules/src/results/hit-count.ts`, `packages/rules/src/results/hit-count.test.ts`
- Modify: `packages/rules/src/results/index.ts` (export), `apps/api/src/modules/pool-standings/compute-rows.ts:135-186`, `packages/types/src/word-keys.ts` (`STAT_WORD`), `apps/web-admin/src/components/standings/columnHelp.ts`, `packages/i18n/src/messages/{en,fr}/{common,organizer,admin}.ts`
- Test: `apps/api/src/modules/pool-standings/compute-rows.test.ts`

**Interfaces:**

- Produces: `countHits(entrantId: string, match: Pick<Match, 'redSideId'>, exchanges: Exchange[], unit: ScoringUnit): { hitsFor: number; hitsAgainst: number }`
- Produces: standings column keys `hitsFor`, `hitsAgainst`, `hitDiff`, filled by `computeStandingsRows` when a ruleset declares them.

- [ ] **Step 1: Write the failing tests** in `hit-count.test.ts`, one `it` per line (red is `'r'`, blue `'b'`):
  - a clean hit by red worth 2: red `{ hitsFor: 1, hitsAgainst: 0 }`, blue `{ hitsFor: 0, hitsAgainst: 1 }`
  - an afterblow with red striking first, points: the same two answers
  - the same afterblow with unit `'venues'`: `{ 0, 0 }` for both
  - a double, a `no_exchange`, a voided clean hit, a clean hit with `firstStrikerColor: null`: `{ 0, 0 }` for both

- [ ] **Step 2: Run them.** `pnpm --filter @myclash/rules exec vitest run src/results/hit-count.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `countHits`** and export it from `results/index.ts`, never from the root barrel (it ships to every app). Docblock: why it is not `computeAggregates`'s `timesHit` (TF_v1 counts the first striker as hit in an afterblow; here the fighter struck first is).
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Write the failing table test** in `compute-rows.test.ts`: with columns `hitsFor`, `hitsAgainst`, `hitDiff` and one bout of three red clean hits worth 2 and one blue afterblow exchange struck first by blue, red's stats hold `hitsFor: 3, hitsAgainst: 1, hitDiff: 2` and blue's `1, 3, -2`. A second test: a ruleset that declares none of the three has none of the keys in `stats`.
- [ ] **Step 6: Implement in `computeStandingsRows`:** add up `countHits` beside `computeAggregates`, and assign the three keys only when `in stats`, as `hitsGiven` is.
- [ ] **Step 7: Add the words.** `STAT_WORD` entries `common.standings.hitsFor|hitsAgainst|hitDiff`; `STANDINGS_COLUMN_HELP` entries `organizer.pools.standings.help.hitsFor|hitsAgainst|hitDiff`; `admin.rulesets.rankingKey_hitDiff`.

| Key           | en             | fr                    | Help, en                                                                                                |
| ------------- | -------------- | --------------------- | ------------------------------------------------------------------------------------------------------- |
| `hitsFor`     | Hits for       | Touches pour          | How many times the fighter hit first. Each hit counts once, whatever its target. Doubles do not count.  |
| `hitsAgainst` | Hits against   | Touches contre        | How many times the opponent hit first. Each hit counts once, whatever its target. Doubles do not count. |
| `hitDiff`     | Hit difference | Différence de touches | Hits for minus hits against.                                                                            |

- [ ] **Step 8: Run** `pnpm --filter @myclash/i18n test`, the API test above and `gates-select.sh`. Expected: PASS.
- [ ] **Step 9: Commit** `feat(standings): count the hits for and against, each once`.

---

### Task 2: The engine of the three rulesets

**Files:**

- Create: `packages/rulesets/src/wessex/index.ts`, `packages/rulesets/src/wessex/config.ts`, `packages/rulesets/src/wessex/wessex.test.ts`
- Modify: `packages/rulesets/src/built-ins.ts`, `packages/rulesets/src/index.ts`, `packages/rulesets/src/types.ts` (`RulesetMetadata`), `packages/rulesets/test/registered-editions.test.ts`, `packages/types/src/effective-rules.ts`, `apps/api/src/modules/events/tournament-config.ts:118-129`, `apps/api/src/modules/events/ruleset-row-projection.ts:36-43`
- Test: `apps/api/src/modules/events/create-tournament-seed.test.ts`, `apps/web-admin/src/components/standings/standings-column-words.test.ts:31-41`

The API's routing is in this task because `ruleset-row-projection.test.ts:9` asks for the defaults of every registered built-in: registered without them, the commit is red.

**Interfaces:**

- Consumes: column keys of Task 1.
- Produces, in `@myclash/types/effective-rules`: `WESSEX_RULESET_CODES = ['Wessex_League', 'Wessex_League_Doubles', 'Wessex_League_Wins'] as const` and `isWessexRuleset(code: string | null | undefined): boolean`.
- Produces, in `@myclash/rulesets`: `Wessex_League`, `Wessex_League_Doubles`, `Wessex_League_Wins` (each a `Ruleset`); `WessexConfigSchema` (`{ matchFormat, comparePerBout?: boolean }`, `matchFormat` parsed as `TFv1ConfigSchema` parses it); `wessexDefaultConfig(code: string): WessexConfig`.
- Produces, on `RulesetMetadata`: `hasPoolDraws?: boolean` (only `false` refuses draws) and `hasPerBout?: boolean` (only `false` withholds the switch).

- [ ] **Step 1: Write the failing tests** in `wessex.test.ts`. Build bouts as `ScoredMatch` literals.
  - Anna (3 wins, 1 draw, 2 doubles in one bout): `scorePoolFighters` answers 10, 9 and 3 for the three rulesets.
  - Doubles ruleset: 3 doubles in one bout cost 1; 1 double in each of 3 bouts costs 0; 2 doubles of which one is voided cost 0; a fighter who loses one bout with 4 doubles scores -2.
  - `endReason: 'max_doubles'` with no winner: 0 for both, in all three.
  - A bout won by forfeit on the lower score is a win for its `winnerSideId`.
  - A bout level 0-0 with no winner: 1 each in the first, 0 each in wins only.
  - An entrant with no bout scores 0.
  - `rankingChain`: `score desc, hitDiff desc, doubles asc` for the first two; `score desc, diff desc, doubles asc` for wins only.
  - Column keys: `score, W, L, D, F, hitsFor, hitsAgainst, hitDiff, doubles`; wins only `score, W, L, D, F, ptsScored, ptsConceded, diff, doubles`. The score column has no `decimals`.
  - `computeMatchScore` equals TF_v1's on a bout with a clean 2, a deductive 2-1 afterblow and a double.
  - `wessexDefaultConfig('Wessex_League_Wins').matchFormat.levelAtTime.pool` is `[{ kind: 'sudden_death' }]`; for the two others the whole match format equals `DEFAULT_MATCH_FORMAT_CONFIG`.
  - `metadata`: `hasPoolDraws` is `false` on wins only and not on the others; targets, afterblow and `hasMaxDoubles: true` are TF_v1's.

- [ ] **Step 2: Run them.** `pnpm --filter @myclash/rulesets exec vitest run src/wessex`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** one factory `wessex(rules: { code; displayName; win: number; draw: number; everySecondDoubleCosts: boolean; netPoints: boolean; hasPoolDraws: boolean }): Ruleset`. Results come from `boutOutcomes`. The bout's score and end are `computeMatchFormatScore` and `endOnPointCapOrMaxDoubles` over `formatInForce(matchFormat)`, as `createFormulaRuleset` calls them. `metadata.scoreFormula`: `score = 3 × wins + draws`, `score = 3 × wins + draws − 1 per second double of a bout`, `score = wins`.
- [ ] **Step 4: Register and declare.** Add the three to `BUILT_IN_RULESETS`; set `hasPerBout: false` in TF_v1's metadata; add three rows to `registered-editions.test.ts` whose answers are `TF_SINCE`.
- [ ] **Step 5: Run** the whole package: `pnpm --filter @myclash/rulesets test`. Expected: PASS, FAL 2026 included.
- [ ] **Step 6: Write the failing API tests** in `create-tournament-seed.test.ts`:
  - `it.each(WESSEX_RULESET_CODES)`: a create on the code stores `ruleset_config` equal to `wessexDefaultConfig(code)`, version `1.0.0`, and the buttons and `afterblowMode: 'deductive'` a TF_v1 create stores.
  - A create with `rulesetConfig.matchFormat.pointCap: 7` stores 7 and no `winBonus` key.
- [ ] **Step 7: Run them** (rebuild `@myclash/types` and `@myclash/rulesets` first). Expected: FAIL, `ruleset_config` is `{}` or holds TF_v1's keys.
- [ ] **Step 8: Implement.** `validateTournamentRulesetConfig` parses the three codes with `WessexConfigSchema`; `RULESET_DEFAULTS` gets `<code>:1` and `<code>:1.0.0` for each. Run again. Expected: PASS.
- [ ] **Step 9: Make the word test cover every built-in.** `standings-column-words.test.ts` lists `TF_v1` and `Generic_PointsCap` by hand: read `BUILT_IN_RULESETS` instead. See it red once with `hitDiff` out of `STAT_WORD`. `ranking-key-label.test.ts` reads `BUILT_IN_RULESETS` already.
- [ ] **Step 10: Run** `gates-select.sh`. Expected: PASS.
- [ ] **Step 11: Commit** `feat(rulesets): the three Wessex League rulesets`.

---

### Task 3: The rulesets in the database, the pickers and the platform editor

**Files:**

- Create: `packages/db/migrations/0372_wessex_rulesets.sql` (take the next free number at write time), `packages/db/test/wessex-rulesets.test.ts`
- Modify: `apps/api/src/modules/admin/custom-rulesets/custom-rulesets.service.ts:608-617`, `apps/api/src/modules/admin/custom-rulesets/match-format-defaults.ts:74-86`, `apps/web-admin/src/components/rulesets/{ruleset-kind,coded-ruleset-body,ruleset-form-initial}.ts`
- Test: `apps/api/src/modules/rulesets/selectable-rulesets.service.test.ts`, `apps/api/src/modules/admin/custom-rulesets/custom-rulesets.points-cap.test.ts`, `apps/web-admin/src/components/rulesets/{coded-ruleset-body,ruleset-form-initial}.test.ts`

**Interfaces:**

- Consumes: `isWessexRuleset`, `WESSEX_RULESET_CODES` (Task 2).
- Produces: `validateBuiltInFormatTfConfig(tfConfig: Record<string, unknown>): Record<string, unknown>`, the renamed `validatePointsCapTfConfig`; `RulesetEditorKind` gains `'wessex'`.

- [ ] **Step 1: Write the failing API tests.**
  - `builtIns()` lists `Generic_PointsCap, TF_v1, Wessex_League, Wessex_League_Doubles, Wessex_League_Wins`.
  - The platform PATCH of a Wessex row with `tfConfig: { matchFormat: { pointCap: 7 } }` is stored; with `{ winBonus: 5 }` it is a 400.

- [ ] **Step 2: Run them.** Expected: the PATCH with `winBonus` FAILS (it is stored). The list passes since Task 2: it stays as a guard.
- [ ] **Step 3: Implement.** The platform PATCH uses the renamed validator for Points Cap and the three. Its message becomes "This built-in keeps only a match format, not: …".
- [ ] **Step 4: Run them.** Expected: PASS.
- [ ] **Step 5: Write the migration**, idempotent, and its test (read `allSql()` as `presentation-step.test.ts` does; assert the three codes, `is_system`, and the rename's `where`).

```sql
INSERT INTO public.custom_rulesets
  (code, version, name, description, status, score_formula, constants, tiebreakers, is_default, is_system,
   targets, has_afterblow, afterblow_mode, afterblow_valuation, afterblow_fixed_value)
VALUES
  ('Wessex_League', '1.0.0', 'Wessex League',
   '3 points a win, 1 a draw. Then the hit difference, then the fewest doubles.', …),
  ('Wessex_League_Doubles', '1.0.0', 'Wessex League (doubles penalty)',
   'As Wessex League, less 1 point for every second double in a bout.', …),
  ('Wessex_League_Wins', '1.0.0', 'Wessex League (wins only)',
   '1 point a win, no draws. Then the points for minus against, then the fewest doubles.', …)
ON CONFLICT (code) DO NOTHING;
UPDATE public.custom_rulesets
   SET name = 'Wins only',
       description = 'Ranks by wins, then the difference of points, then the points scored.'
 WHERE code = 'Generic_PointsCap' AND is_system AND name = 'Generic points cap';
```

Every `…` is `'published', '{}'::jsonb, '{}'::jsonb, '[]'::jsonb, FALSE, TRUE, '[{"name":"Deep","value":2},{"name":"Shallow","value":1}]'::jsonb, TRUE, 'deductive', 'fixed', 1`. Compare the target names with `DEFAULT_TARGETS` first.

- [ ] **Step 6: Run** `pnpm db:migrations:replay` and `pnpm --filter @myclash/db test`. Expected: PASS, twice in a row for the replay.
- [ ] **Step 7: The editor kind.** Failing tests first: `rulesetEditorKind('Wessex_League')` is `'wessex'`; its `EDITOR_SECTIONS` are `formula, dials, targets, afterblow: false` and `maxDoubles, venues: true`; `rulesetUpdateBody('wessex', …)` equals the `'pointsCap'` body; `rulesetFormInitial` reads its match format from `tf_config`, and its targets and afterblow from the row. Then implement.
- [ ] **Step 8: Run** `gates-select.sh`. Expected: PASS.
- [ ] **Step 9: Commit** `feat(rulesets): the catalogue rows and the platform editor of the Wessex League rulesets`.

---

### Task 4: No draw in the pools of "wins only"

**Files:**

- Create: `apps/api/src/modules/events/ruleset-offers.ts`, `apps/api/src/modules/events/ruleset-offers.test.ts`
- Modify: `packages/types/src/level-chains.ts`, `apps/api/src/modules/events/{level-rule.ts,ruleset-defaults.ts,ruleset-row-projection.ts,events.service.ts,ruleset-move-config.ts}`, `apps/api/src/modules/admin/custom-rulesets/match-format-defaults.ts`, `apps/web-admin/src/lib/rules-change-refusal.ts`, `…/tournaments/_shared/{LevelAtTimeEditor,MatchRulesFields}.tsx`, `packages/i18n/src/messages/{en,fr}/organizer.ts`
- Test: `packages/types/src/level-chains.test.ts`, `…/_shared/{LevelAtTimeEditor,MatchRulesFields}.test.tsx`

**Interfaces:**

- Produces, in `level-chains.ts`: `type LevelDrawFault = 'level_bracket_draw' | 'level_pool_draw'`; `levelChainFault(steps, noDraw: LevelDrawFault | null)` (the second argument replaces `mayDraw: boolean`); `levelChainsFault(chains, poolDraws = true)`.
- Produces: `ResolvedRulesetGrammar` gains `hasPoolDraws: boolean` and `hasPerBout: boolean`.
- Produces: `assertRulesetOffers(grammar: Pick<ResolvedRulesetGrammar, 'hasPoolDraws' | 'hasPerBout'>, settings: Record<string, unknown>): void`, a 400 `{ code, message }`. Codes in this task: `level_pool_draw`, `doubles_pool_draw`. Task 6 adds `per_bout_not_offered`.

- [ ] **Step 1: Write the failing tests** of `levelChainsFault`: with `poolDraws` false, `pool: [draw]` and `swiss: [extra_time, draw]` answer `level_pool_draw`; `pool: [extra_time, sudden_death]` answers null; a bracket draw still answers `level_bracket_draw`.
- [ ] **Step 2: Write the failing tests** of `assertRulesetOffers` with `hasPoolDraws: false`: refuses a Pool draw step, a Swiss draw step, `maxDoubleHitOutcome` `draw_zero_scores` and `result_stands`; accepts `wessexDefaultConfig('Wessex_League_Wins')`; with `hasPoolDraws: true` accepts them all.
- [ ] **Step 3: Run both.** Expected: FAIL.
- [ ] **Step 4: Implement**, reading the settings through `parseMatchFormatConfig`. Call `assertRulesetOffers` at three doors, on the merged settings: the create (when `dto.rulesetConfig` is sent), the settings save beside `settingsOfSave` (grammar from `resolveRulesetGrammar` at the stored pair), and `nextOfMove`. The platform editor's validator asks it too for `Wessex_League_Wins`, over `wessexDefaultConfig` with the sent format on top. `fromMetadata` reads both flags as `!== false`; `FALLBACK_GRAMMAR` and `grammarFromRow` answer `true` for both; the `base_code` branch of `resolveRulesetGrammar` answers `hasPerBout: false`. Two tests compare the whole grammar and gain both keys: `create-tournament-seed.test.ts:357` and `fork-ruleset.test.ts:368`.
- [ ] **Step 5: Test the doors**, one refused PATCH each: a create, a settings save and an audited re-pin on `Wessex_League_Wins` with a Pool draw answer 400 `level_pool_draw` and write nothing.
- [ ] **Step 6: Write the failing screen tests** in `MatchRulesFields.test.tsx`: with `ruleset_grammar.hasPoolDraws: false` the Pool's step list has no "Draw" option and the doubles result list has one option, "double loss"; a stored draw stays listed, shows its fault and holds the save (`matchRulesHeld` is true); with `true`, all options show.
- [ ] **Step 7: Implement.** `grammarOf` reads `hasPoolDraws !== false`; `LevelAtTimeEditor` takes `poolDraws: boolean`; `levelChainsAreValid(chains, poolDraws)`. `matchRulesHeld` also holds a refused stored doubles result. Add the words of the two faults to `rules-change-refusal.ts`:
  - `levelNoDrawInPool`: "This ruleset has no draws. End with sudden death." / "Ce règlement n'a pas de match nul. Terminez par une mort subite."
  - `doublesNoDraw`: "This ruleset has no draws. Reaching the doubles limit is a loss for both." / "Ce règlement n'a pas de match nul. La limite de doubles est une défaite pour les deux."
- [ ] **Step 8: Run** `gates-select.sh`. Expected: PASS.
- [ ] **Step 9: Commit** `feat(rulesets): refuse the settings that draw a pool bout where a ruleset has no draws`.

---

### Task 5: The number per bout in the Pool standings

**Files:**

- Create: `apps/api/src/modules/pool-standings/per-bout.ts`, `apps/api/src/modules/pool-standings/per-bout.test.ts`
- Modify: `apps/api/src/modules/pool-standings/{compute-rows,pool-standings.service,pool-rounds.service}.ts`, `packages/types/src/word-keys.ts`, `apps/web-admin/src/components/standings/columnHelp.ts`, i18n `common` and `organizer`
- Test: `apps/api/src/modules/pool-standings/pool-standings.service.test.ts`, the pool-rounds service's test

**Interfaces:**

- Produces: `poolRanking(ruleset: Ruleset, config: unknown): { columns: StandingsColumn[]; rankingChain: RankingRule[]; perBout: boolean }`. `perBout` is `config.comparePerBout === true && ruleset.metadata?.hasPerBout !== false`. Off: the ruleset's own columns and chain, the same objects.
- Produces: `ComputeRowsInput.perBout?: boolean` (absent is off: Swiss passes nothing).

- [ ] **Step 1: Write the failing tests** of `poolRanking`:
  - on, leading key `score`: the chain is unchanged and the score column gets `decimals: SCORE_DECIMALS`
  - on, `Generic_PointsCap`: a first column `{ key: 'winsPerBout', label: 'Wins per bout', type: 'number', sortDesc: true, decimals: SCORE_DECIMALS }` and the chain `winsPerBout desc, diff desc, ptsScored desc` (`W` leaves the chain: as a total it would part two level fighters by the size of their Pool)
  - TF_v1 with `comparePerBout: true`: `perBout` is false and nothing changes

- [ ] **Step 2: Write the failing table tests** through `getPoolStandings(…, 'overall', 1)`, a Pool of 6 and a Pool of 5, Anna 5 wins of 5 and Ben 4 of 4, on `Wessex_League`, `Generic_PointsCap` and a club formula `victories × 3`:
  - off: Anna is above Ben on the first key
  - on: both show 3 (1 for `winsPerBout`), and `decidingTiebreak.key` between them is the second key of the chain
  - on, a member with no finished bout shows 0 and ranks last
  - on, a forfeit win counts in the bouts
  - a Swiss table of the same Tournament, switch on, still shows the plain total (`swiss-standings.service.ts` passes no `perBout`)
- [ ] **Step 3: Write the failing test** of the pool rounds: with the switch on, the chain `pool-rounds.service.ts` hands to `rankAcrossRounds` is `poolRanking`'s, on `Generic_PointsCap`.
- [ ] **Step 4: Run them.** Expected: FAIL.
- [ ] **Step 5: Implement.** In `computeStandingsRows`, bouts are `W + L + D`; with `perBout` the raw score is divided BEFORE `roundScore`, and `winsPerBout` is `roundScore(W / bouts)`; zero bouts give 0. `getPoolStandings` uses `poolRanking` for the columns, both `applyRanking` calls and the answer; with `perBout`, its `ruleset.scoreFormula` reads `(<formula>) / bouts`. `pool-rounds.service.ts` (`tablesUpTo`) reads the Tournament's `ruleset_config` itself, with its own `.select('ruleset_config')`, and answers `poolRanking(ruleset, config).rankingChain`; its test asserts that select string, and a failed read throws `databaseFailed`. The public answer of `getPoolStandings` gets no new field.
- [ ] **Step 6: Add the words** of `winsPerBout`: "Wins per bout" / "Victoires par combat"; help "Wins divided by the bouts finished, so pools of different sizes compare fairly." / its French.
- [ ] **Step 7: Run** the module's tests, both golden tests and `gates-select.sh`. Expected: PASS.
- [ ] **Step 8: Commit** `feat(standings): rank pools of different sizes per bout`.

---

### Task 6: The switch, stored, locked and shown

**Files:**

- Modify: `packages/rulesets/src/tf_v1/config.ts`, `packages/rulesets/src/generic_points_cap/index.ts` (both schemas: `comparePerBout: z.boolean().optional()`), `packages/rulesets/src/content-hash.ts`, `apps/api/src/modules/ruleset-hash/ruleset-hash.service.ts:186-213`, `apps/api/src/modules/events/dto/events.dto.ts:369-383`, `apps/api/src/modules/events/{ruleset-offers,match-config}.ts`, `apps/api/src/modules/admin/custom-rulesets/custom-rulesets.service.ts` (`validateTfConfigPatch`), `packages/types/src/{rules-change,effective-rules}.ts`, `…/_shared/{match-format-form.ts,MatchRulesFields.tsx}`, `apps/web-admin/src/lib/rules-change-refusal.ts`, i18n `organizer` and `rules-change`, `packages/api-client/src/generated/schema.ts` (generated)
- Test: `packages/rulesets/test/content-hash.test.ts`, `apps/api/src/modules/ruleset-hash/ruleset-hash.service.test.ts`, `apps/api/src/modules/events/{settings-save,ruleset-version-move,settings-lock}.test.ts`, `packages/types/src/rules-change.test.ts`, `…/_shared/MatchRulesFields.test.tsx`

**Interfaces:**

- Consumes: `hasPerBout` in the grammar (Task 4), `comparePerBout` as Task 5 reads it.
- Produces: `RulesStart.comparePerBout: boolean`; `WizardMatchFormat.comparePerBout: boolean`; `ScoringBehaviourInput` (both kinds) gains `comparePerBout?: boolean`; the path `'comparePerBout'` in `SCORING_CHANGE_PATHS`.

- [ ] **Step 1: Write the failing fingerprint tests.** The canonical of a coded and of a formula Tournament with the switch absent, and with it `false`, has no `comparePerBout` key and `toEqual`s today's object written out in the test; with `true` it holds `comparePerBout: true`. In `ruleset-hash.service.test.ts`: the hash of a club formula Tournament moves when the stored switch turns true, and the hash of a TF_v1 Tournament does not (`scoringCanonicalOf` passes `config.comparePerBout === true && grammar.hasPerBout`).
- [ ] **Step 2: Write the failing save tests.**
  - `settingsOfSave` keeps `comparePerBout: true` for `Wessex_League`, `Generic_PointsCap` and a club formula code.
  - A PATCH with `comparePerBout: true` on TF_v1, and on a "Customise" fork of it, answers 400 `per_bout_not_offered` and writes nothing; `false` is accepted.
  - A move from `Wessex_League` with the switch on to TF_v1 stores no `comparePerBout`.
  - The platform PATCH of TF_v1 with `tfConfig: { comparePerBout: true }` stores no such key: `validateTfConfigPatch` keeps every key `TFv1ConfigSchema` knows, so it must drop this one by name.
  - A PATCH of it once a bout has started, without the audit, answers `rules_change_needs_audit`.
- [ ] **Step 3: Write the failing words test:** the change `undefined → true` of `comparePerBout` reads "Compare pools of different sizes: no → yes" and `true → undefined` "yes → no". An absent value of this path is "no" in `emptyValueKey`.
- [ ] **Step 4: Run them.** Expected: FAIL.
- [ ] **Step 5: Implement.** `rulesOf` answers `comparePerBout: settings.comparePerBout === true`. `assertRulesetOffers` refuses `true` when `hasPerBout` is false, message "This ruleset already compares pools of different sizes: its score is divided by the hits received." and its words in `rules-change-refusal.ts`, en and fr.
- [ ] **Step 6: Write the failing screen tests** in `MatchRulesFields.test.tsx`: the switch shows with `ruleset_grammar.hasPerBout: true`, and is absent with `false`; ticking it makes `matchFormatBody` hold `rulesetConfig.comparePerBout: true` beside `matchFormat`; an untouched form sends nothing.
- [ ] **Step 7: Implement the switch** as a `CheckField` at the end of `ScoringSection`, so the wizard and the settings tab both have it. Help, en: "Shows and ranks the first number per bout, so a fighter with 4 bouts and one with 5 compare fairly. Pools only. Leave it off if your ruleset's formula already divides by the hits." fr: "Affiche et classe le premier nombre par combat, pour comparer justement un combattant qui a 4 combats et un autre qui en a 5. Poules seulement. Laissez-le désactivé si la formule de votre règlement divise déjà par les touches."
- [ ] **Step 8: Regenerate the client:** `pnpm openapi:emit`, then `pnpm openapi:client`, then `pnpm quality:openapi-drift`. Expected: no drift.
- [ ] **Step 9: Run** `gates-select.sh`. Expected: PASS.
- [ ] **Step 10: Commit** `feat(tournaments): a switch to compare pools of different sizes`.

---

### Task 7: "Wins only", the guide and the closing

**Files:**

- Modify: `packages/rulesets/src/generic_points_cap/index.ts:246` (`displayName: 'Wins only'`), `apps/web-marketing/src/content/guide/{en,fr}/{rulesets,formats,add-tournament,pools,create-scoring-ruleset}.md`, `packages/i18n/src/guide-labels.emphasis.ts:71,180`, `docs/ARCHITECTURE.md` (§7.2, §7bis.3, new §7bis.7), `apps/web-admin/app/org/[slug]/events/[eventId]/tournaments/[tournamentId]/settings/page.fixtures.ts:134`
- Move: the spec to `docs/superpowers/archive/specs/`. Delete: this plan.

- [ ] **Step 1: Write the failing test** in `packages/rulesets/src/generic_points_cap/index.test.ts`: `Generic_PointsCap.code` is `'Generic_PointsCap'` and both versions' `displayName` is `'Wins only'`.
- [ ] **Step 2: Rename**, run it. Expected: PASS.
- [ ] **Step 3: The guide, en and fr.** Every label in bold is the screen's own word: `packages/i18n/src/guide-labels.test.ts` checks it. Update the emphasis lists.

| Page                        | What it says                                                                                                                                                                                                                                        |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `rulesets.md`               | Points Cap becomes "Wins only". One line for each Wessex ruleset, with Anna's example. What **Hits for**, **Hits against** and **Hit difference** count, and how they differ from **Hits received** (an afterblow counts for the one who hit first) |
| `formats.md`, "Pools"       | The same rename. The home of **Compare pools of different sizes**: what it does, the example of Anna and Ben with it off and on, the column **Wins per bout** with "Wins only", pools only, off at the start, and why TF_v1 has none                |
| `add-tournament.md`, step 3 | One bullet: where the switch is, which rulesets have it, a link to `formats.md`. It locks with the other rules once a bout has started                                                                                                              |
| `pools.md`, **Standings**   | One sentence: with the switch on, the first number is per bout                                                                                                                                                                                      |
| `create-scoring-ruleset.md` | "The two rulesets MyClash ships" becomes "The rulesets MyClash ships". When to use the switch with your own formula: yes for a total, no when it divides by the hits, with one example of each                                                      |

- [ ] **Step 4: Check the name is gone:** `git grep -n "Points Cap" -- apps packages ':!*.test.*' ':!packages/db/migrations'` shows code comments only. Correct those that name the ruleset's label.
- [ ] **Step 5: `docs/ARCHITECTURE.md`.**
  - §7.2: the five built-ins, their score and ranking chain, and the shared Wessex engine. Correct "Implementing the contract in `<code>.ts`" if the text no longer fits.
  - New §7bis.7 "Pools of different sizes": `ruleset_config.comparePerBout` (boolean, absent is off); who offers it (`hasPerBout`); where the division happens (`poolRanking`, `computeStandingsRows`) and that Swiss does not read it; the column `winsPerBout`; that the API refuses it on TF_v1 (`per_bout_not_offered`); that it is in the fingerprint and in `SCORING_CHANGE_PATHS`.
  - The same section: `hasPoolDraws`, its two refusals, and the three draws that stay possible.
  - The columns `hitsFor`, `hitsAgainst`, `hitDiff`, and why they are not `hitsReceived`.
  - §7bis.3: the switch in the list of what a Tournament's effective rules hold, if that section lists them.
- [ ] **Step 6: See it work** with the `run` skill on the local stack: create a Tournament on each of the three in the wizard, turn the switch on, and read the overall table with two Pools of different sizes. Report what was seen.
- [ ] **Step 7: Run the full `myclash-gates` chain** and the four offline tests of hard rule 3. Expected: all green.
- [ ] **Step 8: Commit** `feat(rulesets): Points Cap is named "Wins only"`, then the spec's move and this plan's deletion as `docs(rulesets): archive the Wessex League design`. `git fetch`, then push.

## Owed after this plan

- The guide's picture of the Rulesets page still shows "Points Cap", and the one of the Match rules step does not show the switch. New pictures need the operator's yes.
- Project 2: the club formula form (approach C), with its own design.
