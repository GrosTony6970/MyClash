/**
 * A team Tournament's swap rule (docs/HIERARCHY.md, Swap rule): the one refusal of a rule the rest
 * of the format cannot play, and the rule in force. Types and pure functions, on a subpath: it ships
 * to no page through the package root. The API asks the refusal after a settings merge (a team
 * Tournament only) and on every club ruleset's save; the screens before they send. The pad and
 * slice 4's TV ask `swapDue`, which takes the rule from `ruleInForce`, never `matchFormat.teamSwap`
 * raw (slice 3 plan, calls 3, 4 and 8). Three values come from `@myclash/rules`, each with its §7.3
 * row because the server calls it on the same input: survivor's refusal, asked here, and
 * `survivorInForce` and `pointsTaken`, re-exported for the pad's survivor tally (call 18). "Is a
 * swap due" is arithmetic over numbers the caller holds (call 4).
 */
import {
  survivorRefusal,
  type LevelStep,
  type MatchFormatConfig,
  type SurvivorFormat,
  type SurvivorRefusal,
} from '@myclash/rules/pad';
import type { BoutTeam } from './lineups';

/** Survivor's tally on the pad: the scorer's own test and count (call 18). */
export { pointsTaken, survivorInForce } from '@myclash/rules/pad';

export type TeamSwapRule = NonNullable<MatchFormatConfig['teamSwap']>;

/**
 * The keys of a format the checks read. A stored format may be partial: no unit is points, no
 * best-of is 1, no direction counts up.
 */
export type SwapFormat = SurvivorFormat;

/** Why a format's swap rule cannot be played. */
export interface SwapRuleRefusal {
  /** A points rule on a bout scored in venues (ruling 1288), or survivor's (rulings 1231, 1286). */
  code: 'swap_points_with_venues' | SurvivorRefusal['code'];
}

/**
 * Why `format`'s swap rule cannot be played with the rest of it; null when it can, or has none.
 * Survivor's check runs first: survivor counts points, so ruling 1288's would answer its venues
 * case, and the screen could never say why survivor cannot be chosen.
 */
export function swapRuleRefusal(format: SwapFormat): SwapRuleRefusal | null {
  const survivor = survivorRefusal(format);
  if (survivor) return survivor;
  if (format.teamSwap?.count === 'points' && format.scoringUnit === 'venues') {
    return { code: 'swap_points_with_venues' };
  }
  return null;
}

/** The rule a bout plays: `format`'s own, or null when it holds none or one the refusal names. */
export function ruleInForce(format: SwapFormat): TeamSwapRule | null {
  return format.teamSwap && !swapRuleRefusal(format) ? format.teamSwap : null;
}

/** Where a bout's clock stands, as the caller reads it. */
export interface SwapClock {
  /** The active time of the open round. */
  elapsedMs: number;
  /** The phase's time limit; null when the phase has none. */
  limitMs: number | null;
  /** The open round, from 1. */
  round: number;
  /** The level steps the round has taken (the clock's `levelResolutionSteps`). */
  levelSteps: number;
  /**
   * The step the chain applied last, whatever the board says now:
   * `pendingLevelStep(format, phase, label, levelSteps - 1)`; null before any step (call 11).
   */
  appliedStep: LevelStep | null;
}

/** The numbers "is a swap due" reads. One set for the bout: the counts are the same for both sides. */
export interface SwapCounters extends SwapClock {
  /** The Exchanges of the open round, "no exchange" included, cards not (rulings 1228, 1258). */
  exchanges: number;
  /** The points the board shows (call 10): the higher score, or the higher points earned. */
  points: number;
}

/** The period a swap is counted in (call 11). */
export interface SwapPeriod {
  /** `r<round>` for an exchange or point rule; `r<round>:s<step>` for a time rule. */
  key: string;
  /** The time of the period; null in sudden death, where a time rule says nothing. */
  periodMs: number | null;
  /** The period's limit; null with no time limit, or in sudden death. */
  periodLimitMs: number | null;
}

/** One side of the bout: its colour (who goes first) and its team (whose answers). */
export interface SwapCorner {
  color: 'red' | 'blue';
  teamId: string;
}

/** The highest swap answered, by answer key (`swapDue`'s `key`). A key not held is 0. */
export type SwapAnswers = Readonly<Record<string, number>>;

/** A swap due: the answer key a writer stores, and the swap it answers. */
export interface SwapDue {
  key: string;
  k: number;
}

/**
 * The period of a bout's clock (call 11). A round is a period for every count (ruling 1233). For
 * a time rule a step of extra time is one too: the step puts the clock back to
 * `max(0, limit − seconds)` (`extraTimeAdjustmentMs`, never under zero), so the period runs from
 * there to the limit. With no time limit a step moves no clock and opens no period.
 */
export function swapPeriod(input: SwapClock & { count: TeamSwapRule['count'] }): SwapPeriod {
  const { count, elapsedMs, limitMs, round, levelSteps, appliedStep } = input;
  const sudden = appliedStep?.kind === 'sudden_death';
  const extra = appliedStep?.kind === 'extra_time' && limitMs !== null ? appliedStep : null;
  const startMs = extra && limitMs !== null ? Math.max(0, limitMs - extra.seconds * 1000) : 0;
  return {
    key: count === 'seconds' ? `r${round}:s${extra || sudden ? levelSteps : 0}` : `r${round}`,
    periodMs: sudden ? null : elapsedMs - startMs,
    periodLimitMs: sudden || limitMs === null ? null : limitMs - startMs,
  };
}

/**
 * Is a swap due for `corner`: THE one owner (call 4). The light, the beep and the question at
 * Resume all ask here, with the bout's format, never a rule: the rule is `ruleInForce`'s. The
 * answer is the highest swap passed that is this side's and not yet answered, so two thresholds
 * passed with no halt ask once (ruling 1230, call 14). Together: every k. One team at a time: red
 * odd, blue even (decision 4). Each team on its own answers null until its cue (slice 3b, S6), as
 * does a `who` or a `count` this pad does not know: a pad's copy of a bout's rules is spread.
 */
export function swapDue(
  format: SwapFormat,
  corner: SwapCorner,
  counters: SwapCounters,
  answers: SwapAnswers,
): SwapDue | null {
  const rule = ruleInForce(format);
  if (rule === null) return null;
  const period = swapPeriod({ ...counters, count: rule.count });
  const passed = swapsPassed(rule, counters, period);
  const own = corner.color === 'red' ? 1 : 0;
  const k =
    rule.who === 'together'
      ? passed
      : rule.who === 'alternating'
        ? passed - (passed % 2 === own ? 0 : 1)
        : 0;
  const key = `${corner.teamId}:${period.key}`;
  return k > 0 && k > (answers[key] ?? 0) ? { key, k } : null;
}

/** The highest swap the counters have passed (call 9): `k × every`, a time one under the limit. */
function swapsPassed(rule: TeamSwapRule, counters: SwapCounters, period: SwapPeriod): number {
  if (!(rule.every > 0)) return 0;
  if (rule.count === 'exchanges') return Math.floor(counters.exchanges / rule.every);
  if (rule.count === 'points') return Math.floor(counters.points / rule.every);
  if (rule.count !== 'seconds' || period.periodMs === null) return 0;
  const everyMs = rule.every * 1000;
  const k = Math.floor(period.periodMs / everyMs);
  const limit = period.periodLimitMs;
  return limit === null || k * everyMs < limit ? k : Math.ceil(limit / everyMs) - 1;
}

/**
 * Has `team` anyone to swap to (call 15)? One Slot and no Reserve: nobody. A roster that could not
 * be read gets the cue: a cue is harmless. No team: nothing to swap.
 */
export function canSwap(team: BoutTeam | 'unknown' | null): boolean {
  if (team === null) return false;
  if (team === 'unknown') return true;
  return team.size > 1 || team.members.some((member) => member.position === null);
}
