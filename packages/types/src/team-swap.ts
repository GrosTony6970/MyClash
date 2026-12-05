/**
 * A team Tournament's swap rule (docs/HIERARCHY.md, Swap rule): the one refusal of a rule the rest
 * of the format cannot play, and the rule in force. Types and pure functions, on a subpath: it ships
 * to no page through the package root. The API asks the refusal after a settings merge (a team
 * Tournament only) and on every club ruleset's save; the screens before they send. The pad and
 * slice 4's TV ask `swapDue`, which takes the rule from `ruleInForce`, never `matchFormat.teamSwap`
 * raw (slice 3 plan, calls 3, 4 and 8); the TV's `swapCountdown` reads the same rule forward
 * (slice 4, call 25). Six values come from `@myclash/rules`, each with its §7.3 row because the
 * server calls it on the same input: survivor's refusal and `teamIsOut`, asked here,
 * `effectiveTimeLimitSeconds` and `pendingLevelStep`, asked by `swapClockOf`, and `survivorInForce`
 * and `pointsTaken`, re-exported for the pad's survivor tally (call 18). "Is a swap due" is
 * arithmetic over numbers the caller holds (call 4); the counters the pad and the TV both read are
 * built here (`swapPoints`, `swapClockOf`, `usedUpNumbers`; slice 4, call 26).
 */
import {
  effectiveTimeLimitSeconds,
  pendingLevelStep,
  survivorRefusal,
  teamIsOut,
  type LevelStep,
  type MatchFormatConfig,
  type PhaseType,
  type SurvivorFormat,
  type SurvivorRefusal,
  type SurvivorSide,
} from '@myclash/rules/pad';
import type { BoutTeamAnswer } from './lineups';

/**
 * Survivor on the pad: the scorer's own test, count and "out" (call 18), for the tally, the End and
 * the cue.
 */
export { pointsTaken, survivorInForce, teamIsOut } from '@myclash/rules/pad';

export type TeamSwapRule = NonNullable<MatchFormatConfig['teamSwap']>;

/**
 * The keys of a format the checks read. A stored format may be partial: no unit is points, no
 * best-of is 1, no direction counts up.
 */
export type SwapFormat = SurvivorFormat;

/** Why a format's swap rule cannot be played. */
export interface SwapRuleRefusal {
  /** Any rule beside duels (slice 6, call 20), points on venues (1288), survivor's (1231, 1286). */
  code: 'swap_points_with_venues' | 'swap_with_duels' | SurvivorRefusal['code'];
}

/**
 * Why `format`'s swap rule cannot be played with the rest of it; null when it can, or has none.
 * The duels check runs first, then survivor's: survivor counts points, so ruling 1288's would
 * answer its venues case, and the screen could never say why survivor cannot be chosen.
 */
export function swapRuleRefusal(format: SwapFormat): SwapRuleRefusal | null {
  if (format.teamDuels && format.teamSwap) return { code: 'swap_with_duels' };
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

/**
 * The numbers "is a swap due" reads. A rule that swaps together or one team at a time reads one set
 * for the bout: its counts are the same for both sides. Survivor reads each side's own (`survivor`).
 */
export interface SwapCounters extends SwapClock {
  /** The Exchanges of the open round, "no exchange" included, cards not (rulings 1228, 1258). */
  exchanges: number;
  /** The points the board shows (call 10): the higher score, or the higher points earned. */
  points: number;
  /**
   * Each side under survivor (call 22); null when the bout is not fought under it. Required: a
   * caller with nothing to say says null out loud (an optional input is a silent opt-out).
   */
  survivor: { red: SurvivorCue; blue: SurvivorCue } | null;
}

/** One team side under survivor, as its cue reads it (call 22; ruling 1295). */
export interface SurvivorCue {
  /** The points the side took, by Slot number and with none; `size` null when it is not known. */
  taken: SurvivorSide<number | null>;
  /** The Slot number on the piste; null when nobody is known on it (ruling 1188). */
  onPiste: number | null;
  /** The team has a named member: its cue is per number. Else it is on the total. */
  named: boolean;
}

/**
 * A board's number as a points rule reads it: itself on a board that counts up; on one that counts
 * down from the cap, the points the other side earned, `cap − score`. Its own inverse: it turns a
 * count of earned points back into the number such a board shows (the TV's "swap at 10").
 */
export const pointsRead = (
  score: number,
  format: Pick<MatchFormatConfig, 'scoringDirection' | 'pointCap'>,
): number => (format.scoringDirection === 'reverse_zero_loses' ? format.pointCap - score : score);

/** The points a points rule counts (call 10; ruling 1284): the board as shown, cards included. */
export function swapPoints(
  board: { redScore: number; blueScore: number },
  format: Pick<MatchFormatConfig, 'scoringDirection' | 'pointCap'>,
): number {
  return Math.max(pointsRead(board.redScore, format), pointsRead(board.blueScore, format));
}

/** What `swapClockOf` reads of a bout: its format, where it is fought, and its clock's steps. */
export interface SwapClockArgs {
  matchFormat: MatchFormatConfig;
  phaseType: PhaseType | null | undefined;
  matchNumberLabel: string | null | undefined;
  /** The open round, from 1. */
  round: number;
  /** The clock's `levelResolutionSteps`: the steps of the level chain the round has taken. */
  levelSteps: number;
}

/**
 * Where a bout's clock stands, all but the time. The step applied is the chain's, whatever the
 * board (call 11): `pendingLevelStep(…, levelSteps − 1)`. Never the pad's `levelApplied`, which is
 * null once a hit breaks the level: a hit in extra time is the ordinary case, and the period must
 * stay extra time after it.
 */
export function swapClockOf(args: SwapClockArgs): Omit<SwapClock, 'elapsedMs'> {
  const { matchFormat, round, levelSteps } = args;
  const phase = args.phaseType ?? undefined;
  const label = args.matchNumberLabel;
  const limit = effectiveTimeLimitSeconds(matchFormat, phase, label);
  const appliedStep =
    levelSteps > 0 ? pendingLevelStep(matchFormat, phase, label, levelSteps - 1) : null;
  return { limitMs: limit === null ? null : limit * 1000, round, levelSteps, appliedStep };
}

/** The Slot numbers survivor has used up on each side (call 22): the proposal skips them. */
export type UsedUp = Readonly<Record<SwapCorner['color'], readonly number[]>>;

/**
 * The Slot numbers survivor has used up on each side (call 22): taken N or more, N the `every` of
 * the rule in force. Null when none is, or when the bout is not fought under survivor.
 */
export function usedUpNumbers(
  format: SwapFormat,
  survivor: SwapCounters['survivor'],
): UsedUp | null {
  const every = ruleInForce(format)?.every;
  if (!survivor || every === undefined) return null;
  const of = ({ taken }: SurvivorCue) =>
    Object.entries(taken.byNumber).flatMap(([n, points]) => (points >= every ? [Number(n)] : []));
  const usedUp = { red: of(survivor.red), blue: of(survivor.blue) };
  return usedUp.red.length + usedUp.blue.length > 0 ? usedUp : null;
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
 * odd, blue even (decision 4). Each team on its own: survivor's cue (`survivorDue`). A `who` or a
 * `count` this pad does not know answers null: a pad's copy of a bout's rules is spread.
 */
export function swapDue(
  format: SwapFormat,
  corner: SwapCorner,
  counters: SwapCounters,
  answers: SwapAnswers,
): SwapDue | null {
  const rule = ruleInForce(format);
  if (rule === null) return null;
  if (rule.who === 'own') return survivorDue(rule.every, corner, counters.survivor, answers);
  const period = swapPeriod({ ...counters, count: rule.count });
  const passed = swapsPassed(rule, counters, period);
  const own = corner.color === 'red' ? 1 : 0;
  const k =
    rule.who === 'together'
      ? passed
      : rule.who === 'alternating'
        ? passed - (passed % 2 === own ? 0 : 1)
        : 0;
  const key = answerKey(corner, period);
  return k > 0 && k > (answers[key] ?? 0) ? { key, k } : null;
}

/** When `corner`'s next swap falls, as the TV shows it (slice 4, call 25). */
export type SwapCountdown =
  | { kind: 'now' }
  | { kind: 'seconds'; msLeft: number }
  | { kind: 'exchanges'; left: number }
  /** The `points` count it falls at: `swapPoints`'s, cards in (ruling 1284), earned when down. */
  | { kind: 'points'; at: number }
  /** Survivor: by `number` (the one on the piste), of N; or, `number` null, in all, of `size × N`. */
  | { kind: 'taken'; taken: number; of: number | null; number: number | null };

/**
 * When is `corner`'s next swap (call 25): `swapDue`'s rule read forward, from the same
 * `swapPeriod` and `swapsPassed`, so a count ends exactly where `swapDue` turns due. "Now" while
 * `swapDue` gives a swap. Else the side's next own k past the highest swap passed or answered (an
 * answered swap never comes back): every k together, red odd and blue even one team at a time
 * (decision 4). Null with no rule in force, a `who` or a `count` this copy does not know, a time
 * count's next k at or past the period's limit or in sudden death, and once a side is out under
 * survivor. Display only: the server never acts on it.
 */
export function swapCountdown(
  format: SwapFormat,
  corner: SwapCorner,
  counters: SwapCounters,
  answers: SwapAnswers,
): SwapCountdown | null {
  const rule = ruleInForce(format);
  if (rule === null) return null;
  if (swapDue(format, corner, counters, answers)) return { kind: 'now' };
  if (rule.who === 'own') return survivorLeft(rule.every, corner.color, counters.survivor);
  if (!(rule.every > 0)) return null;
  const period = swapPeriod({ ...counters, count: rule.count });
  const reached = Math.max(
    swapsPassed(rule, counters, period),
    answers[answerKey(corner, period)] ?? 0,
  );
  const next = nextOwn(rule.who, corner.color, reached);
  if (next === null) return null;
  const at = next * rule.every;
  if (rule.count === 'exchanges') return { kind: 'exchanges', left: at - counters.exchanges };
  if (rule.count === 'points') return { kind: 'points', at };
  if (rule.count !== 'seconds' || period.periodMs === null) return null;
  const limit = period.periodLimitMs;
  const atMs = at * 1000;
  return limit === null || atMs < limit
    ? { kind: 'seconds', msLeft: atMs - period.periodMs }
    : null;
}

/** The side's first own k past `reached`: every k together; red odd, blue even one at a time. */
function nextOwn(
  who: TeamSwapRule['who'],
  color: SwapCorner['color'],
  reached: number,
): number | null {
  if (who === 'together') return reached + 1;
  if (who !== 'alternating') return null;
  const own = color === 'red' ? 1 : 0;
  return (reached + 1) % 2 === own ? reached + 1 : reached + 2;
}

/** The key an answer to `corner`'s swap is held under, in `period`. */
function answerKey(corner: SwapCorner, period: SwapPeriod): string {
  return `${corner.teamId}:${period.key}`;
}

/** Survivor's count (call 25): null once a side is out, as `survivorDue`. */
function survivorLeft(
  every: number,
  color: SwapCorner['color'],
  survivor: SwapCounters['survivor'],
): SwapCountdown | null {
  if (survivor === null || !(every > 0)) return null;
  if (isOut(survivor.red, every) || isOut(survivor.blue, every)) return null;
  const { taken } = survivor[color];
  const number = countedNumber(survivor[color]);
  return {
    kind: 'taken',
    number,
    taken: number === null ? totalTaken(taken) : (taken.byNumber[number] ?? 0),
    of: number !== null ? every : taken.size === null ? null : taken.size * every,
  };
}

/**
 * Survivor's cue (call 22): N = `every` points taken. Nothing on either side once a side is out:
 * the Match ends at once (ruling 726), and one afterblow can bring both Fighters to N. A side whose
 * size is not known is read as not out: a cue is harmless, the server decides (call 15).
 *
 * A named side with someone on is due while that Slot number has taken N, answered per number
 * (`<teamId>:own:n<number>`): after "Not now" the next point on Anna asks nothing. A side with no
 * names, or nobody known on the piste (ruling 1188), is due at each `k × N` taken in total,
 * answered per k (`<teamId>:own:total`): "Not now" ends that swap, not the next (ruling 1283).
 */
function survivorDue(
  every: number,
  corner: SwapCorner,
  survivor: SwapCounters['survivor'],
  answers: SwapAnswers,
): SwapDue | null {
  if (survivor === null || !(every > 0)) return null;
  if (isOut(survivor.red, every) || isOut(survivor.blue, every)) return null;
  const { taken } = survivor[corner.color];
  const number = countedNumber(survivor[corner.color]);
  const key = `${corner.teamId}:own:${number === null ? 'total' : `n${number}`}`;
  const onNumber = number === null ? 0 : (taken.byNumber[number] ?? 0);
  const k = number === null ? Math.floor(totalTaken(taken) / every) : onNumber >= every ? 1 : 0;
  return k > 0 && k > (answers[key] ?? 0) ? { key, k } : null;
}

/**
 * The Slot number a survivor side is counted on, for the cue and the countdown alike: the number on
 * the piste of a named side; null for a side with no names or nobody known on (ruling 1188), which
 * is counted on its total.
 */
function countedNumber({ named, onPiste }: SurvivorCue): number | null {
  return named ? onPiste : null;
}

/** The points a side took in total: every number's and those with none. */
function totalTaken(taken: SurvivorCue['taken']): number {
  return Object.values(taken.byNumber).reduce((sum, n) => sum + n, taken.unnumbered);
}

/** `teamIsOut` on the cue's own count; a side with no size known is not out. */
function isOut({ taken }: SurvivorCue, every: number): boolean {
  const { size } = taken;
  return size !== null && teamIsOut({ ...taken, size }, every);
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
export function canSwap(team: BoutTeamAnswer): boolean {
  if (team === null) return false;
  if (team === 'unknown') return true;
  return team.size > 1 || team.members.some((member) => member.position === null);
}
