/**
 * scoring-config.ts — Tournament scoring configuration types
 *
 * Shared between API, scoring app, and admin app.
 */

import type {
  AfterblowMode,
  LevelStep,
  MatchFormatConfig,
  ScoringDirection,
  ScoringUnit,
  TimerMode,
} from '@myclash/rules/pad';

// Afterblow netting moved to @myclash/rules, the zero-dependency core both
// this package and @myclash/rulesets can reach. Re-exported so no caller of
// @myclash/types changed. See packages/rules/src/afterblow.ts for why the two
// former copies existed and what removed the reason.
// MatchFormatConfig had TWO owners: this hand-written interface and
// `z.infer<typeof MatchFormatConfigSchema>` in @myclash/rulesets. They were
// structurally identical and nothing checked that they stayed so; each consumer
// picked whichever package it could already import. The shape now lives in
// @myclash/rules and the schema asserts against it at compile time.
export type {
  AfterblowMode,
  LevelStep,
  MatchFormatConfig,
  ScoringDirection,
  ScoringUnit,
  TimerMode,
};

export const TOURNAMENT_SIDE_COLORS = [
  'white',
  'black',
  'grey',
  'yellow',
  'red',
  'blue',
  'green',
  'brown',
  'pink',
  'orange',
  'purple',
] as const;

export type TournamentSideColor = (typeof TOURNAMENT_SIDE_COLORS)[number];

/**
 * The default match format — the ONE copy, and the fallback clients use when a
 * tournament carries no config.
 *
 * There were two: this literal, and `MatchFormatConfigSchema.parse({})` in
 * `@myclash/rulesets`. They had drifted — this copy said pointCap 5 / 180s /
 * softClock 0 / maxDoubleHits null while the schema said 10 / 90s / 5 / 4 — so
 * the scoring pad's fallback disagreed with what the engine seeds into every
 * tournament, and nothing noticed because no package could see both.
 *
 * The literal is the owner and the schema now imports it, because this is the
 * side the pad must reach: `@myclash/types` has no zod on its import path and
 * `@myclash/rulesets` does. The schema's defaults still have to PRODUCE these
 * values, and `packages/rulesets/src/match-format.test.ts` is where that is
 * asserted — parse an empty config, compare against this.
 */
export const DEFAULT_MATCH_FORMAT_CONFIG: MatchFormatConfig = {
  pointCap: 10,
  scoringDirection: 'normal',
  timerMode: 'countdown',
  timeLimitsSeconds: {
    pool: 90,
    bracket: 90,
    finals: 90,
  },
  softClockLimitSeconds: 5,
  maxDoubleHits: 4,
  maxDoubleHitOutcome: 'double_loss_zero_scores',
  bestOf: { pool: 1, bracket: 1, finals: 1 },
  // A drawn pool bout is a real result and the standings have a D column for
  // it. A drawn elimination bout cannot advance, so bracket and finals take a
  // minute of extra time and then sudden death. `swiss` is absent on purpose —
  // it inherits `pool`, the same way its clock does.
  levelAtTime: {
    pool: [{ kind: 'draw' }],
    bracket: [{ kind: 'extra_time', seconds: 60 }, { kind: 'sudden_death' }],
    finals: [{ kind: 'extra_time', seconds: 60 }, { kind: 'sudden_death' }],
  },
  // Points, as every format was before venues. The other two are read only in
  // venues mode; `swiss` is absent, inheriting `pool` as above.
  scoringUnit: 'points',
  venuesPerRound: { pool: 5, bracket: 5, finals: 5 },
  stopWhenDecided: true,
};

export interface TournamentDisplayConfig {
  sideColors: {
    red: TournamentSideColor;
    blue: TournamentSideColor;
  };
  /**
   * Ruleset-entry `ref_number`s pinned (in admin) as quick-pick penalty chips
   * on the scoreboard. Keyed by ref_number so pins survive ruleset-version
   * bumps; the scoreboard skips any ref that no longer exists. Text, as the
   * column is (migration 0071): refs like `8` and `R7a` exist.
   */
  quickPenalties?: string[];
  /**
   * The protest limit, per Fighter per Match, and the penalty the pad offers
   * past it, by the entry's `ref_number` (text: refs like `R7a` exist). Absent
   * on a Tournament saved before the limit existed. Read through
   * `protestRulesOf`, never directly.
   */
  protests?: TournamentProtestRules;
}

export interface TournamentProtestRules {
  /** A whole number of protests, 0 or more; null: no limit. */
  limit: number | null;
  /** The penalty offered past the limit; null: none, the pad counts and warns only. */
  offerPenaltyRef: string | null;
}

/**
 * A Tournament's protest rules: the ONE reader of `display.protests`, for the
 * pad, the TV scoreboard and the settings. A Tournament saved before the limit
 * existed has none, and reads as no limit and no offer.
 */
export function protestRulesOf(
  display: TournamentDisplayConfig | null | undefined,
): TournamentProtestRules {
  return {
    limit: display?.protests?.limit ?? null,
    offerPenaltyRef: display?.protests?.offerPenaltyRef ?? null,
  };
}

/**
 * The ONE order of a penalty list, for the pad and the settings: by group, then by ref as a
 * person reads it (`"2"` before `"10"`; a ref is TEXT, `"R7a"` exists).
 */
export function comparePenaltyEntries(
  a: { group_number: number; ref_number: string },
  b: { group_number: number; ref_number: string },
): number {
  return (
    a.group_number - b.group_number ||
    a.ref_number.localeCompare(b.ref_number, undefined, { numeric: true })
  );
}

export interface CleanButton {
  /** Display label, e.g. "+2" */
  label: string;
  /** Points awarded to the striker */
  value: number;
  /** Whether this button is shown in the scoring UI */
  visible: boolean;
}

export interface AfterblowButton {
  /** Display label, e.g. "2-1" */
  label: string;
  /** Points awarded to the first striker (attacker) */
  attackerPts: number;
  /**
   * Points awarded to the defender in 'full' mode. In 'deductive' mode the
   * defender always gets 0 and this value is instead deducted from the
   * attacker (see {@link computeAfterblowDeltas}).
   */
  defenderPts: number;
  /** Whether this button is shown in the scoring UI */
  visible: boolean;
}

export interface ScoringButtonConfig {
  clean: CleanButton[];
  afterblow: AfterblowButton[];
}

export interface TournamentScoringConfig {
  /** How afterblow points are applied */
  afterblowMode: AfterblowMode;
  /** Configurable score entry buttons */
  buttons: ScoringButtonConfig;
  /** Non-ruleset display configuration used by scoring/public screens */
  display: TournamentDisplayConfig;
}

export interface TournamentLockConfig {
  autoLockEnabled: boolean;
  autoLockDelayMinutes: number;
  autoLockCompletedPools: boolean;
  autoLockCompletedBrackets: boolean;
}

export const DEFAULT_TOURNAMENT_LOCK_CONFIG: TournamentLockConfig = {
  autoLockEnabled: true,
  autoLockDelayMinutes: 15,
  autoLockCompletedPools: true,
  autoLockCompletedBrackets: true,
};

/**
 * How a stored scoring config scores an afterblow: `deductive` only when it says so, else `full` —
 * the scorer's rule, for a missing key, a NULL column and an unknown value alike (operator ruling
 * 47, 2026-10-20). The ONE owner: the scorer, the API's normalizer, the fingerprint and the
 * standings read it.
 */
export function afterblowModeInForce(scoringConfig: unknown): 'full' | 'deductive' {
  const mode =
    scoringConfig && typeof scoringConfig === 'object'
      ? (scoringConfig as { afterblowMode?: unknown }).afterblowMode
      : undefined;
  return mode === 'deductive' ? 'deductive' : 'full';
}

/** Default config — the fallback for a Tournament that holds none. */
export const DEFAULT_SCORING_CONFIG: TournamentScoringConfig = {
  // Full, as a missing afterblow mode scores (`afterblowModeInForce`). A ruleset that nets the
  // retaliation (TF_v1: deductive) SEEDS it into every Tournament it starts; this is only what
  // a Tournament with no scoring config at all plays.
  afterblowMode: 'full',
  buttons: {
    clean: [
      { label: '+2', value: 2, visible: true },
      { label: '+1', value: 1, visible: true },
    ],
    afterblow: [
      { label: '2-1', attackerPts: 2, defenderPts: 1, visible: true },
      { label: '1-1', attackerPts: 1, defenderPts: 1, visible: true },
    ],
  },
  display: {
    sideColors: {
      red: 'red',
      blue: 'blue',
    },
  },
};

/**
 * A stored `buttons` object as the buttons that score: each list as stored when it is a list, else
 * the default list. The ONE owner of that rule, for the API's normalizer and the rules diff
 * (`buttonValuesOf`, `@myclash/rulesets`), which must read a stored config as the pad scores it.
 */
export function scoringButtonsOf(buttons: unknown): ScoringButtonConfig {
  const stored = buttons && typeof buttons === 'object' ? (buttons as Record<string, unknown>) : {};
  return {
    clean: Array.isArray(stored['clean'])
      ? (stored['clean'] as CleanButton[])
      : DEFAULT_SCORING_CONFIG.buttons.clean,
    afterblow: Array.isArray(stored['afterblow'])
      ? (stored['afterblow'] as AfterblowButton[])
      : DEFAULT_SCORING_CONFIG.buttons.afterblow,
  };
}

export { computeAfterblowDeltas } from '@myclash/rules/pad';

/**
 * The point-cap winner and the scoring-direction transform, from the one place
 * they are implemented.
 *
 * `pointCapWinnerSide(red, blue, config)` used to live here and was byte-identical
 * to `pointCapWinnerColor` in `@myclash/rules` behind a different parameter
 * shape — two numbers rather than the score object every caller already holds.
 * A comment was the only thing pairing them.
 */
export { applyScoringDirection, pointCapWinnerColor, survivorInForce } from '@myclash/rules/pad';

/**
 * The remedy a level bout is waiting on. Re-exported here rather than imported
 * from `@myclash/rules` by the pad directly: `apps/web-staff` has no dependency
 * on that package and giving a workspace its first one is a Docker-image change,
 * not a code change. This is the door every other rules value already uses.
 */
export { pendingLevelStep } from '@myclash/rules/pad';

/** The doubles limit a bout is fought under: none outside a pool and a Swiss round. */
export { getEffectiveMaxDoubles } from '@myclash/rules/pad';

/** Does reaching the doubles limit wipe the board? */
export { maxDoubleHitZeroesScores } from '@myclash/rules/pad';

/**
 * The server's pricer of one exchange, points or venues, and the venues a round is fought over:
 * the pad prices a queued hit and closes a venues round as the server will.
 */
export { exchangeDeltas, getEffectiveVenuesPerRound } from '@myclash/rules/pad';

/** The end of a round by itself, and the end of a best-of series: the pad runs a bout offline. */
export { bestOfPlan, closedByTheOfficial, roundOutcome, seriesResult } from '@myclash/rules/pad';
export type { SeriesResult } from '@myclash/rules/pad';

/** How far under zero each side went in a bout that counts down: the pad's unsent hits count. */
export { belowZero } from '@myclash/rules/pad';
export type { CapScore } from '@myclash/rules/pad';

/** The end decision the pad asks the server's deciders with, as the server does. */
export { EDITION_2026_10, isDecisionEdition } from '@myclash/rules/pad';
export type { DecisionEdition } from '@myclash/rules/pad';

// ── Deriving the scoring buttons from a ruleset's grammar ────────────────────

/**
 * How an afterblow is worth points.
 *
 *  - `fixed`    — the retaliation is always worth the same, whatever it landed
 *                 on. FFAMHE's convention: its published results carry `1-1`
 *                 and `2-1` columns and no `2-2`, and every afterblow stat
 *                 bucket in the database keys on `first_strike_value`, never on
 *                 `afterblow_value`.
 *  - `weighted` — the retaliation is worth the target it hit, so the grid is
 *                 the full attacker x defender product.
 *
 * `RulesetMetadata.afterblowValuation` in @myclash/rulesets is this type — it
 * used to be a second hand-written copy of the union, on the claim that neither
 * package may import the other. That was never true in this direction:
 * @myclash/rulesets already depends on @myclash/types, and only the reverse
 * edge is forbidden. A drift guard in the API asserted the two copies stayed
 * identical; the import makes them one, so the guard is gone.
 */
export type AfterblowValuation = 'fixed' | 'weighted';

/** What a ruleset declares about what an exchange can be and what it is worth. */
export interface ScoringGrammar {
  targets: ReadonlyArray<{ name: string; value: number }>;
  hasAfterblow: boolean;
  afterblowValuation: AfterblowValuation;
  /** The retaliation's worth under `fixed` valuation. Ignored when weighted. */
  afterblowFixedValue: number;
}

/**
 * Derive a tournament's scoring buttons from its ruleset's grammar.
 *
 * This is what stops the pad being a hardcoded pair. The button values were
 * `+2 / +1` and `2-1 / 1-1` constants in DEFAULT_SCORING_CONFIG, which happened
 * to agree with TF_v1's targets by coincidence rather than by derivation — so a
 * federation with different targets got FFAMHE's buttons.
 *
 * Author order is preserved rather than sorted: the operator controls the order
 * of their own targets, and the pad should show what they arranged.
 *
 * Note the afterblow list is returned EMPTY (not omitted) for a ruleset without
 * afterblow. An empty array survives `ensureButtonArray`, whereas a missing key
 * gets DEFAULT_SCORING_CONFIG's `2-1 / 1-1` pair injected on the next PATCH —
 * handing afterblow buttons to a ruleset that has no afterblow.
 */
export function buildScoringButtons(grammar: ScoringGrammar): ScoringButtonConfig {
  const clean: CleanButton[] = grammar.targets.map((target) => ({
    label: `+${target.value}`,
    value: target.value,
    visible: true,
  }));

  if (!grammar.hasAfterblow) return { clean, afterblow: [] };

  const afterblow: AfterblowButton[] = [];
  for (const attacker of grammar.targets) {
    const defenderValues =
      grammar.afterblowValuation === 'weighted'
        ? grammar.targets.map((t) => t.value)
        : [grammar.afterblowFixedValue];
    for (const defenderPts of defenderValues) {
      afterblow.push({
        label: `${attacker.value}-${defenderPts}`,
        attackerPts: attacker.value,
        defenderPts,
        visible: true,
      });
    }
  }
  return { clean, afterblow };
}

/**
 * The buttons a bout scores with: its stored buttons, as its scoring unit puts them in force.
 *
 * A venues bout scores a touch, not a target, so it shows one `+1` per side, and, where the
 * pad shows an afterblow button at all (one stored button is visible), one `1-1` (it is still
 * recorded, and wins no venue). Derived at read, never written: the stored buttons stay as
 * `buildScoringButtons` seeded them, so switching the unit back and forth needs no write. The
 * server prices a venues clean hit as 1 whatever value arrives, so a pad holding stale buttons
 * cannot inflate a score.
 *
 * Points mode gives the stored buttons themselves, the same object.
 */
export function buttonsInForce(
  buttons: ScoringButtonConfig,
  unit: ScoringUnit,
): ScoringButtonConfig {
  if (unit !== 'venues') return buttons;
  return {
    clean: [{ label: '+1', value: 1, visible: true }],
    afterblow: buttons.afterblow.some((button) => button.visible)
      ? [{ label: '1-1', attackerPts: 1, defenderPts: 1, visible: true }]
      : [],
  };
}
