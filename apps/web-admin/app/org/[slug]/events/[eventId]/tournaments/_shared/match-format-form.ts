/**
 * The match format form, the part of Match rules both screens share: read from the rules in force the API
 * answers (`effectiveRules`), never from a default of its own (operator rulings 43, 46). It held
 * cap 5 / 180 s / soft clock 60 / 3 doubles while the engine played 10 / 90 / 5 / 4, and a Save
 * wrote them. The same projection reads `start` for the badge and Reset (ruling 51).
 */

import type { RulesStart } from '@myclash/types';
import type { TeamSwapRule } from '@myclash/types/team-swap';
import type { TeamDuels } from '@/lib/duel-seats';
import type { LevelAtTimeChains } from './LevelAtTimeEditor';

export interface WizardMatchFormat {
  pointCap: number;
  timerMode: 'countdown' | 'countup';
  timeLimitsSeconds: { pool: number | null; bracket: number | null; finals: number | null };
  softClockLimitSeconds: number;
  maxDoubleHits: number | null;
  /** What reaching the ceiling DOES. Only the first value is a loss for both. */
  maxDoubleHitOutcome: 'double_loss_zero_scores' | 'draw_zero_scores' | 'result_stands';
  afterblowMode: 'full' | 'deductive';
  scoringDirection: 'normal' | 'reverse_zero_loses';
  /** What a bout counts: target points, or the venues (exchanges) won. */
  scoringUnit: 'points' | 'venues';
  /** Won venues that end a round, per phase (venues mode). */
  venuesPerRound: { pool: number; bracket: number; finals: number };
  /** Venues mode: end the round once the lead cannot be caught. */
  stopWhenDecided: boolean;
  /** Best-of-N rounds per phase; 1 = single round. Odd values only (1/3/5/7). */
  bestOf: { pool: number; bracket: number; finals: number };
  /** What the referee plays when the clock runs out and nobody leads. */
  levelAtTime: LevelAtTimeChains;
  /** Rank the Pools per bout fought: a rule of the Tournament, not of its match format. */
  comparePerBout: boolean;
  /**
   * A team Tournament's swap rule; null for none (slice 3a, call 6). The settings save sends null
   * to remove it, and a rule chosen from none whole (`patchOf`: null is no object to diff).
   */
  teamSwap: TeamSwapRule | null;
  /** A team Tournament's series of duels; null for none, and null sent removes it (slice 6). */
  teamDuels: TeamDuels | null;
}

/**
 * The doubles-ceiling outcomes, offered in both admin surfaces.
 *
 * KEYS, not strings, for the reason `BEST_OF_OPTIONS` spells out beside its own
 * list: resolved at module init they would bind to the EN-only module-level `t`
 * and the selector would read English whatever the organiser chose. The caller
 * maps them through its own hook-provided `t`.
 */
export const MAX_DOUBLE_HIT_OUTCOME_OPTIONS = [
  {
    value: 'double_loss_zero_scores',
    labelKey: 'organizer.tournaments.settings.maxDoubleHitDoubleLoss',
  },
  { value: 'draw_zero_scores', labelKey: 'organizer.tournaments.settings.maxDoubleHitDraw' },
  { value: 'result_stands', labelKey: 'organizer.tournaments.settings.maxDoubleHitResultStands' },
] as const;

/**
 * The form of `rules`: the three phases the screens show, picked by name, so a key they do not
 * show (a Swiss value) is never part of the form, nor of the PATCH.
 */
export function matchFormatForm(rules: RulesStart): WizardMatchFormat {
  const mf = rules.matchFormat;
  return {
    pointCap: mf.pointCap,
    timerMode: mf.timerMode,
    timeLimitsSeconds: {
      pool: mf.timeLimitsSeconds.pool,
      bracket: mf.timeLimitsSeconds.bracket,
      finals: mf.timeLimitsSeconds.finals,
    },
    softClockLimitSeconds: mf.softClockLimitSeconds,
    maxDoubleHits: mf.maxDoubleHits,
    maxDoubleHitOutcome: mf.maxDoubleHitOutcome,
    afterblowMode: rules.scoring.afterblowMode,
    scoringDirection: mf.scoringDirection,
    scoringUnit: mf.scoringUnit,
    venuesPerRound: {
      pool: mf.venuesPerRound.pool,
      bracket: mf.venuesPerRound.bracket,
      finals: mf.venuesPerRound.finals,
    },
    stopWhenDecided: mf.stopWhenDecided,
    bestOf: { pool: mf.bestOf.pool, bracket: mf.bestOf.bracket, finals: mf.bestOf.finals },
    levelAtTime: {
      pool: mf.levelAtTime.pool,
      bracket: mf.levelAtTime.bracket,
      finals: mf.levelAtTime.finals,
    },
    comparePerBout: rules.comparePerBout,
    teamSwap: mf.teamSwap ?? null,
    teamDuels: mf.teamDuels ?? null,
  };
}

/** The PATCH body of the whole form; `patchOf` keeps only what changed. */
export function matchFormatBody(form: WizardMatchFormat): Record<string, unknown> {
  const { afterblowMode, comparePerBout, ...matchFormat } = form;
  return { rulesetConfig: { matchFormat, comparePerBout }, scoringConfig: { afterblowMode } };
}
