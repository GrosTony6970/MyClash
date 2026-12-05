/**
 * Match format — the arithmetic of a bout, with no schema anywhere near it.
 *
 * ── The split this file is half of ──────────────────────────────────────────
 * `@myclash/rulesets/src/match-format.ts` used to hold both the zod schemas that
 * VALIDATE a match-format config and the arithmetic that APPLIES one. Only the
 * first half needs zod. The second half — every function below — touches it
 * zero times, and being in the same file was the whole reason the scoring pad
 * could not reach it.
 *
 * The schemas stayed. `MatchFormatConfigSchema` still parses, still defaults,
 * still owns the federal baseline; a compile-time assertion there proves what it
 * produces satisfies the interface declared here. Zod is inverted OUT of the
 * contract: this package describes the shape, that package validates into it.
 *
 * ── MatchFormatConfig had two owners ────────────────────────────────────────
 * `@myclash/rulesets` derived it from the schema with `z.infer`, and
 * `@myclash/types` hand-wrote a structurally identical interface. Nothing
 * checked that they agreed, and every consumer picked whichever one its package
 * could already import. That is the same accident as the afterblow netting, one
 * type later.
 */
import { exchangeDeltas, type AfterblowMode } from './afterblow';
import type { Exchange, Match, MatchScore, PhaseType, PricedExchange } from './domain';
import { isSurvivorRule, pointsTaken, survivorRefusal, teamIsOut, type TakenRow } from './survivor';

export type ScoringDirection = 'normal' | 'reverse_zero_loses';
export type TimerMode = 'countdown' | 'countup';

/**
 * What a round counts.
 *
 *   points  the button values, up to the point cap — what every format did
 *           before venues, and the default
 *   venues  won exchanges: a clean hit is 1 to its striker, and a round ends
 *           after `venuesPerRound` of them (see {@link roundOutcome})
 */
export type ScoringUnit = 'points' | 'venues';

/**
 * What happens to a bout that reaches the doubles ceiling. The ceiling itself
 * ends the bout either way; this says what the result IS.
 *
 *   double_loss_zero_scores  both scores wiped, and it counts as a loss for
 *                            each fighter — the federal reading, and the default
 *   draw_zero_scores         both scores wiped, and it counts as a draw
 *   result_stands            the bout simply stops: the scores on the board
 *                            stand and whoever leads wins it
 *
 * The chosen value is resolved into `matches.end_reason` at completion rather
 * than read back by every consumer. That matters because the readers include a
 * SQL function and cross-event fighter stats, neither of which has the
 * tournament's config in hand — see `maxDoubleHitEndReason`.
 */
export type MaxDoubleHitOutcome = 'double_loss_zero_scores' | 'draw_zero_scores' | 'result_stands';

/**
 * The `matches.end_reason` values a ceiling-ended bout can carry — one per
 * {@link MaxDoubleHitOutcome}. Only `'max_doubles'` means loss for both.
 */
export type MaxDoubleHitEndReason =
  'max_doubles' | 'max_doubles_draw' | 'max_doubles_result_stands';

/**
 * One remedy for a bout that is LEVEL when it should be finished.
 *
 * `draw` and `sudden_death` are TERMINAL — a chain may end on either. Only
 * `extra_time` is not, because a bout can come back level from it, so a chain
 * ending there describes a bout the referee can never finish. The schema in
 * `@myclash/rulesets` refuses one rather than leaving that state representable.
 *
 * SUDDEN DEATH IS NOT "THE NEXT POINT". One exchange can score BOTH fighters —
 * a 1-1 or 2-2 afterblow in `full` mode — and a double scores neither, so a hit
 * can land and leave the bout exactly as level as before. It runs until someone
 * LEADS, however many exchanges that takes.
 */
export type LevelStep =
  { kind: 'draw' } | { kind: 'sudden_death' } | { kind: 'extra_time'; seconds: number };

/**
 * Anything the match format configures PER PHASE.
 *
 * `swiss` is optional in all three of them for one reason, written out at
 * {@link MatchFormatConfig.timeLimitsSeconds}: configs persisted before the
 * Swiss format have no such key, and a Swiss round is a group stage, so it
 * inherits `pool` rather than `bracket`.
 */
export interface ByPhase<T> {
  pool: T;
  swiss?: T;
  bracket: T;
  finals: T;
}

/** The four format phases a per-phase key names (a Pool, a Swiss round, a bracket, the finals). */
export type FormatPhase = 'pool' | 'swiss' | 'bracket' | 'finals';

/**
 * The format phase of a bout: which of the four per-phase keys it counts
 * against. A medal match is identified by its LABEL rather than its bracket
 * round, which is the part a second copy would most easily get wrong.
 *
 * Public because the rules lock asks it too: a finals key locks once a bout of
 * the finals has started, so the lock and the engine must name a bout's format
 * phase by one rule.
 */
export function formatPhaseOf(
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): FormatPhase {
  if (phaseType === 'pool') return 'pool';
  if (phaseType === 'swiss') return 'swiss';
  if (isMedalMatchLabel(matchNumberLabel)) return 'finals';
  return 'bracket';
}

/**
 * Which of the four per-phase values this match counts against.
 *
 * The dispatch had three hand-written copies — the time limit, best-of, and
 * whatever was added next — differing only in which record they read. A Swiss
 * round without its own value reads the pool's (see {@link ByPhase}).
 */
function forPhase<T>(
  byPhase: ByPhase<T>,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): T {
  const phase = formatPhaseOf(phaseType, matchNumberLabel);
  if (phase === 'swiss') return byPhase.swiss ?? byPhase.pool;
  return byPhase[phase];
}

/**
 * A resolved match format. Plain data — this is what a ruleset RESOLVES TO, and
 * what the pad already carries in `tournaments.scoring_config_json`.
 */
export interface MatchFormatConfig {
  pointCap: number;
  scoringDirection: ScoringDirection;
  timerMode: TimerMode;
  timeLimitsSeconds: {
    pool: number | null;
    /**
     * Optional on purpose: every ruleset config persisted before the Swiss
     * format exists without this key, and `getEffectiveMatchTimeLimitSeconds`
     * falls back to `pool` when it is absent. Giving it a default would rewrite
     * those stored configs on the next round-trip.
     */
    swiss?: number | null;
    bracket: number | null;
    finals: number | null;
  };
  softClockLimitSeconds: number;
  maxDoubleHits: number | null;
  maxDoubleHitOutcome: MaxDoubleHitOutcome;
  /**
   * Best-of-N rounds per phase. A match is decided by winning ceil(N/2) rounds.
   * 1 = single round (default everywhere). Odd values only. Mirrors
   * {@link timeLimitsSeconds} so each phase configures independently.
   */
  bestOf: {
    pool: number;
    /** Optional, falling back to `pool` — same reasoning as `timeLimitsSeconds.swiss`. */
    swiss?: number;
    bracket: number;
    finals: number;
  };
  /**
   * What a LEVEL bout is worth, per phase, as an ordered chain of remedies the
   * referee works down until someone leads.
   *
   * A drawn pool bout is a real result — the standings have a D column for it.
   * A drawn ELIMINATION bout is not: it cannot advance, so it completed with
   * nobody through and stalled the round. The organiser now says which it is.
   *
   * The last step must be terminal ({@link LevelStep}), and the chain answers
   * two separate questions: {@link pendingLevelStep} says what the referee does
   * next, and {@link chainAllowsLevelEnd} says whether an AUTOMATIC end
   * condition may leave this phase's bout level at all.
   */
  levelAtTime: ByPhase<LevelStep[]>;
  /**
   * Points or venues. In venues mode `pointCap` is not read, and the direction
   * is always `normal` (`normalizeMatchFormatConfig` resolves it so).
   */
  scoringUnit: ScoringUnit;
  /** N, the venues a round is fought over, per phase. Read only in venues mode. */
  venuesPerRound: ByPhase<number>;
  /**
   * End a venues round as soon as the lead cannot be caught in the venues left,
   * rather than fight all N. Read only in venues mode.
   */
  stopWhenDecided: boolean;
  /** Absent when unused, never null: a present key would move every ruleset's fingerprint. */
  teamSwap?: TeamSwapRule;
  /**
   * A team Tournament's series of duels (slice 6), per phase. No Swiss phase: no team bout is
   * Swiss. Absent when unused, never null, for the same reason as `teamSwap`.
   */
  teamDuels?: { pool: TeamDuelsPhase; bracket: TeamDuelsPhase; finals: TeamDuelsPhase };
}

/** One phase's duels: 1 to 10 (ruling 1239), and whether every one is fought (ruling 1240). */
export interface TeamDuelsPhase {
  count: number;
  fightAll: boolean;
}

/** Every `every` of `count`: both teams, one at a time from red, or each on its own (survivor). */
export interface TeamSwapRule {
  count: 'exchanges' | 'points' | 'seconds';
  every: number;
  who: 'together' | 'alternating' | 'own';
}

/**
 * Medal matches are identified by their label, not their bracket round: a
 * bronze match sits in the same round as nothing else, and the finals time
 * limit is configured separately from the rest of the bracket.
 */
export function isMedalMatchLabel(label: string | null | undefined): boolean {
  const normalized = (label ?? '').trim().toUpperCase();
  return (
    normalized === 'F' ||
    normalized === 'FINAL' ||
    normalized === 'GOLD' ||
    normalized === 'GOLD MEDAL MATCH' ||
    normalized === '3RD' ||
    normalized === 'BRONZE' ||
    normalized === 'BRONZE MEDAL MATCH'
  );
}

/**
 * The time limit this match counts against, in seconds. `null` = no limit
 * (the clock can only count up).
 *
 * Takes the phase and the label rather than a {@link Match}, because every
 * scoreboard has those two and none of them has a whole match: the projector
 * renders a row, the pad renders its own fetched summary. The Match-shaped
 * entry point is {@link getEffectiveMatchTimeLimitSeconds}.
 */
export function effectiveTimeLimitSeconds(
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): number | null {
  return forPhase(config.timeLimitsSeconds, phaseType, matchNumberLabel);
}

export function getEffectiveMatchTimeLimitSeconds(
  match: Match,
  config: MatchFormatConfig,
): number | null {
  return effectiveTimeLimitSeconds(config, match.phaseType, match.matchNumberLabel);
}

/**
 * Effective best-of for this match by phase, mirroring the time-limit dispatch:
 * pool → bestOf.pool, swiss → bestOf.swiss ?? bestOf.pool, medal match →
 * bestOf.finals, else (bracket) → bestOf.bracket.
 * Returns 1 (single round) when bestOf is absent (legacy configs).
 *
 * A series of duels answers its phase's duel count (D12), so the summary and the TV carry it.
 * Whether a bout runs rounds is {@link runsRounds}'s, not `> 1`: one duel is a series too.
 */
export function getEffectiveBestOf(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  config: MatchFormatConfig,
): number {
  if (config.teamDuels) {
    return forPhase(config.teamDuels, match.phaseType, match.matchNumberLabel).count;
  }
  const bestOf = config.bestOf ?? { pool: 1, bracket: 1, finals: 1 };
  return forPhase(bestOf, match.phaseType, match.matchNumberLabel);
}

/**
 * How a bout's series is fought: its regular rounds, whether every one is fought, whether a level
 * series earns one extra round, and whether its rounds are duels. {@link seriesResult} reads it.
 */
export interface SeriesPlan {
  rounds: number;
  fightAll: boolean;
  extra: boolean;
  duels: boolean;
}

/** A best-of of `rounds`: stops when clinched, no extra round (a single fight is `bestOfPlan(1)`). */
export function bestOfPlan(rounds: number): SeriesPlan {
  return { rounds, fightAll: false, extra: false, duels: false };
}

/**
 * The one owner of a bout's series plan. With no duels key it is the best-of of the phase. With
 * it, the phase's count and `fightAll` (rulings 1239, 1240), and an extra duel in the bracket and
 * the finals only (ruling 1241: a level Pool series is drawn, whatever its chain says).
 */
export function seriesPlan(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  config: MatchFormatConfig,
): SeriesPlan {
  if (!config.teamDuels) return bestOfPlan(getEffectiveBestOf(match, config));
  const { count, fightAll } = forPhase(config.teamDuels, match.phaseType, match.matchNumberLabel);
  const phase = formatPhaseOf(match.phaseType, match.matchNumberLabel);
  return { rounds: count, fightAll, extra: phase === 'bracket' || phase === 'finals', duels: true };
}

/** Does this bout run the round lifecycle? A best-of above 1, or any series of duels, even one. */
export function runsRounds(plan: SeriesPlan): boolean {
  return plan.duels || plan.rounds > 1;
}

/**
 * N, the venues this bout's rounds are fought over, by the one phase dispatch
 * the time limit and best-of read — a Swiss round with no value of its own
 * reads the pool's. Exported for the pad, which closes a round with no network
 * and must read the N the server closes it on.
 */
export function getEffectiveVenuesPerRound(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  config: MatchFormatConfig,
): number {
  return forPhase(config.venuesPerRound, match.phaseType, match.matchNumberLabel);
}

/**
 * The remedy the referee applies NEXT to a level bout, or null when the chain
 * is spent.
 *
 * `stepsTaken` is the number of `level_resolution` events on the bout since its
 * last reset — the chain's position lives on the match timeline, not in a
 * column, so it replays and resets exactly like the clock does.
 *
 * It is REQUIRED, not an optional trailing argument. The last two rules that
 * took one had a caller that never passed it, and a silent opt-out reads as
 * working code: a caller with nothing to say has to say `0` out loud.
 *
 * A `draw` here means the bout may simply complete, so the End is not refused —
 * which is why the chain's position never runs past a terminal `draw`, and why
 * a null return means one thing only: sudden death is live.
 */
export function pendingLevelStep(
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
  stepsTaken: number,
): LevelStep | null {
  const chain = forPhase(config.levelAtTime, phaseType, matchNumberLabel);
  return chain[stepsTaken] ?? null;
}

/**
 * May an AUTOMATIC end condition finish this phase's bout with nobody leading?
 *
 * The clock is not the only way a level bout completes. Both fighters can cross
 * the point cap on the SAME exchange — 9-9 plus a 1-1 afterblow in `full` mode
 * is 10-10 — and the point-cap winner is then nobody, so the bout completed
 * with a null winner and a bracket round stalled with no clock action to refuse.
 *
 * So the chain owns that too, and it answers from its CONTENT rather than its
 * position: a phase whose chain contains a `draw` can end level, and one that
 * cannot must keep the bout open for the remedies instead. No server state is
 * involved, so this cannot disagree with itself between two reads.
 */
export function chainAllowsLevelEnd(
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): boolean {
  return forPhase(config.levelAtTime, phaseType, matchNumberLabel).some((s) => s.kind === 'draw');
}

/** Round wins needed to take a best-of-N match: ⌈N/2⌉ (1 for a single round). */
export function roundWinTarget(bestOf: number): number {
  return Math.ceil(Math.max(1, bestOf) / 2);
}

/** Where a series (a best-of, or a series of duels) stands once a round has closed. */
export interface SeriesResult {
  /** The series is finished — clinched, or out of rounds. */
  over: boolean;
  /** Who took it, or null for a DRAWN series (level on round wins). */
  winnerColor: 'red' | 'blue' | null;
  /** Over because the rounds ran out, rather than because someone clinched. */
  roundsSpent: boolean;
}

/**
 * Has this series finished under its `plan`, and who won it?
 *
 * The win target is the usual way out and used to be the ONLY one, which left a
 * series that could not reach it running forever: a round nobody won counts for
 * neither side, so `advanceRound` kept opening rounds and the pad read
 * "Round 4/3", "Round 5/3". A best-of plan's `rounds` is odd (the schema refuses
 * an even best-of), so once no round can end level the target is always reached
 * by round N — the second condition here is what makes
 * that true rather than merely likely, and it fires wherever drawn rounds are
 * possible: the doubles ceiling in a pool, or a phase chain containing a `draw`.
 *
 * A spent series goes to whoever is ahead on ROUND WINS, which needs no new
 * rule — it is {@link leadingColor} over the two tallies, the same owner the
 * board uses. Level on round wins is a drawn series, exactly as a single bout
 * at the ceiling is a drawn bout.
 *
 * The plan is REQUIRED: every caller says which series it runs. Three ways out:
 * - **clinched**, never in a "fight all" plan: a best-of side reached
 *   {@link roundWinTarget}; a duel side leads by more than the regular duels left
 *   (ruling 1240's "stops when decided": 2–0 after a drawn duel 3 of 4 is decided).
 * - **spent**: every regular round fought, and no extra round due.
 * - **an extra round due** holds it open: an `extra` plan level after its regular
 *   rounds, with none fought yet (ruling 1241).
 * The duels left are never below 0, so after the extra duel a level series is spent
 * (drawn), and a won one is clinched in a "stop" plan, spent in a "fight all" one.
 */
export function seriesResult(
  closedRounds: ReadonlyArray<{ winnerColor: 'red' | 'blue' | null }>,
  plan: SeriesPlan,
): SeriesResult {
  const redScore = closedRounds.filter((r) => r.winnerColor === 'red').length;
  const blueScore = closedRounds.filter((r) => r.winnerColor === 'blue').length;
  const fought = closedRounds.length;
  const target = roundWinTarget(plan.rounds);
  const duelsLeft = Math.max(0, plan.rounds - fought);
  const clinched =
    !plan.fightAll &&
    (plan.duels
      ? Math.abs(redScore - blueScore) > duelsLeft
      : redScore >= target || blueScore >= target);
  const extraDue = plan.extra && fought === plan.rounds && redScore === blueScore;
  const roundsSpent = !clinched && fought >= Math.max(1, plan.rounds) && !extraDue;
  return {
    over: clinched || roundsSpent,
    winnerColor: leadingColor({ redScore, blueScore }),
    roundsSpent,
  };
}

/**
 * Effective max-doubles end condition by phase. The max-doubles "double loss"
 * rule applies in the group stages — pools and Swiss rounds — where a
 * double loss (0 points each) is a coherent result the standings can carry.
 * Bracket & finals must always produce a winner, so they never end on
 * max-doubles (single-round or best-of). A match without a known phase is
 * treated as non-group (no max-doubles), matching the time-limit dispatch's
 * default.
 */
/**
 * `match` is narrowed to the one field this reads. Callers that hold a finished
 * bout rather than a whole Match — the pool-scoring path holds a `ScoredMatch`
 * — can then ask directly instead of casting a row into a shape it is not.
 */
export function getEffectiveMaxDoubles(
  match: Pick<Match, 'phaseType'>,
  config: MatchFormatConfig,
): number | null {
  return match.phaseType === 'pool' || match.phaseType === 'swiss' ? config.maxDoubleHits : null;
}

/**
 * Which side is ahead on the board, or null when level.
 *
 * Distinct from {@link pointCapWinnerColor}, which answers "who reached the
 * cap". Under `result_stands` the bout ends on the CEILING, so nobody reached
 * the cap and the winner is simply whoever leads.
 */
export function leadingColor(
  score: Pick<MatchScore, 'redScore' | 'blueScore'>,
): 'red' | 'blue' | null {
  if (score.redScore > score.blueScore) return 'red';
  if (score.blueScore > score.redScore) return 'blue';
  return null;
}

/**
 * Did this bout end as a LOSS FOR BOTH fighters?
 *
 * The one owner of the fact that `'max_doubles'` — and only that reason — means
 * a double loss. It reads a raw `matches.end_reason`, because that is what every
 * caller has: a completed bout, no config in hand.
 *
 * Here rather than inferred from the scores because it CANNOT be: a double loss
 * is 0-0 with no winner, which is indistinguishable from a draw. Every consumer
 * that tried to read the outcome off the score or the winner therefore got it
 * wrong, each in its own way — a draw in the standings, a draw on a fighter's
 * recent form, and a VICTORY for the leader in the formula rulesets.
 *
 * The other two ceiling reasons deliberately return false: `'max_doubles_draw'`
 * IS a draw and `'max_doubles_result_stands'` carries a real winner, so both are
 * already read correctly by every consumer.
 *
 * The SQL side (`compact_fighter_stats`) repeats the literal, because it cannot
 * import this. That copy is named in the migration that carries it.
 */
export function isDoubleLossBout(endReason: string | null | undefined): boolean {
  return endReason === 'max_doubles';
}

/**
 * Was this closed round ended by the official, so it never reopens? "End round" on time writes
 * `time_limit`, "Duel lost" writes `duel_lost` (slice 6, call 12), and a row with no reason is
 * read as the official's. Every other reason is the engine's own closure, which reopens when the
 * sheet no longer ends the round. One owner: the server's `roundShouldReopen` and the offline pad.
 */
export function closedByTheOfficial(endReason: unknown): boolean {
  return endReason == null || endReason === 'time_limit' || endReason === 'duel_lost';
}

/**
 * Which side won a finished bout: its stored winner, and nothing else.
 *
 * A recorded `winner_registration_id` (`winner_team_id` for a team bout)
 * decides, never the scores: a forfeit, a walkover or a referee override can
 * award a bout to the fighter BEHIND on points, which is the canonical reason
 * explicit scores exist at all.
 *
 * No stored winner is no winner: a draw, or a loss for both (the caller reads
 * `isDoubleLossBout`). There used to be a score fallback here, for bouts the
 * clock completed with no winner. Every path that finishes a bout now stores its
 * result (spec 2026-11-27-bout-result-is-stored), and the fallback made the W
 * column and TF_v1's score disagree on the few that did not: a card after a
 * doubles-limit draw read as a win for the leader (ruling 1009). Who LEADS a bout
 * still in play is `leadingColor`, asked of the score.
 *
 * A stored winner matching NEITHER side means the caller handed over a
 * mismatched pairing, and the answer is "nobody".
 *
 * Extracted from `resolveMatchWinner`, which keeps the status guard and its
 * nine display call sites and now delegates the rule here — so the crown on a
 * scoreboard and the W in a standings table cannot drift apart.
 */
export function winnerColorFrom(bout: {
  winnerSideId?: string | null;
  redSideId?: string | null;
  blueSideId?: string | null;
}): 'red' | 'blue' | null {
  const winner = bout.winnerSideId ?? null;
  if (winner === null) return null;
  if (winner === bout.redSideId) return 'red';
  if (winner === bout.blueSideId) return 'blue';
  return null;
}

/** What one bout was worth to one fighter. */
export type BoutOutcome = 'win' | 'loss' | 'draw';

/**
 * What a finished bout was worth to BOTH fighters.
 *
 * Returns the pair rather than one side's answer, because a double loss is the
 * one outcome a single-sided view cannot express — and that is precisely how it
 * kept getting lost. Five sites derived this rule for themselves and gave a
 * 3-1 time-out five different answers, on the same fighter's profile.
 *
 * `endReason` is REQUIRED, not optional. The last version of this rule took it
 * as an optional trailing parameter and one caller kept passing four arguments,
 * so a max-doubles bout quietly read as a draw on the public person-schedule
 * page. An optional input is a silent opt-out; a caller with nothing to say here
 * has to say `null` out loud.
 */
export function boutOutcomes(bout: {
  winnerSideId?: string | null;
  redSideId?: string | null;
  blueSideId?: string | null;
  endReason: string | null;
}): { red: BoutOutcome; blue: BoutOutcome } {
  // First: a ceiling double loss has no winner, so the test below reads it as a draw.
  if (isDoubleLossBout(bout.endReason)) return { red: 'loss', blue: 'loss' };
  const winner = winnerColorFrom(bout);
  if (winner === 'red') return { red: 'win', blue: 'loss' };
  if (winner === 'blue') return { red: 'loss', blue: 'win' };
  return { red: 'draw', blue: 'draw' };
}

/** Does reaching the ceiling wipe the board? Two of the three outcomes do. */
export function maxDoubleHitZeroesScores(config: MatchFormatConfig): boolean {
  return config.maxDoubleHitOutcome !== 'result_stands';
}

/**
 * The `matches.end_reason` a ceiling-ended bout is recorded under.
 *
 * THE OUTCOME IS RESOLVED HERE, ONCE, AND TRAVELS AS THE REASON. Every reader
 * of a finished bout would otherwise need the tournament's match format to
 * interpret a single `'max_doubles'` marker — and the readers include a SQL
 * function (`compact_fighter_stats`), cross-event fighter stats and the archive
 * CSVs, none of which has that config in hand.
 *
 * Only `'max_doubles'` means LOSS FOR BOTH, which is what it has always meant,
 * so Swiss standings, the HEMA Ratings export and the TV scoreboard keep working
 * untouched. The other two values need no special case anywhere: a
 * `'max_doubles_draw'` bout is 0-0 with no winner, which already reads as a
 * draw, and a `'max_doubles_result_stands'` bout carries a real winner, which
 * every winner-based reader already handles.
 */
export function maxDoubleHitEndReason(config: MatchFormatConfig): MaxDoubleHitEndReason {
  switch (config.maxDoubleHitOutcome) {
    case 'draw_zero_scores':
      return 'max_doubles_draw';
    case 'result_stands':
      return 'max_doubles_result_stands';
    default:
      return 'max_doubles';
  }
}

/**
 * The two scores, how far under zero each side went when the scorer said so, and the points
 * each team took on a bout fought under survivor.
 */
export type CapScore = Pick<MatchScore, 'redScore' | 'blueScore'> &
  Partial<Pick<MatchScore, 'redBelowZero' | 'blueBelowZero' | 'survivor'>>;

/**
 * Which end decision a ruleset version runs (operator ruling "TF_v1 version",
 * 2026-10-16: bump the version when an engine's decision changes, and keep the
 * old engine registered). A name, so it travels as it is to the pad and into a
 * column, and in code only an edition that exists can be named (a name read
 * from the network or a store is checked where it comes in).
 *
 * Every decider takes one. A ruleset version carries its own, and the server
 * asks with the edition of the bout's version, so a bout fought before a change
 * and corrected after it is decided as it was fought. The pad asks with the
 * edition the server sends with the bout (`decision_edition`).
 */
export const DECISION_EDITIONS = ['2026-04', '2026-10'] as const;
export type DecisionEdition = (typeof DECISION_EDITIONS)[number];

/**
 * Is this the name of an edition? A name read from the network or a store can
 * be anything (an older bundle, a newer server): checked where it comes in, an
 * unknown one never reaches a decider, which would throw on it.
 */
export function isDecisionEdition(value: unknown): value is DecisionEdition {
  return DECISION_EDITIONS.some((edition) => edition === value);
}

/** The end decision before 2026-10-11. */
export const EDITION_2026_04: DecisionEdition = '2026-04';

/** The end decision since 2026-10-11 (`c7cedc92`, `6b30e5bc`). */
export const EDITION_2026_10: DecisionEdition = '2026-10';

/**
 * What moved on 2026-10-11, for a bout that counts down only: with both
 * fighters out of points, the fighter less far below zero is ahead (before:
 * the leader on the board), and the doubles limit is asked before the cap.
 */
const COUNTDOWN_RULES: Record<
  DecisionEdition,
  { readonly lessFarBelowLeads: boolean; readonly doublesBeforeCap: boolean }
> = {
  '2026-04': { lessFarBelowLeads: false, doublesBeforeCap: false },
  '2026-10': { lessFarBelowLeads: true, doublesBeforeCap: true },
};

/**
 * Who is ahead, for the two rules of the point cap.
 *
 * In a bout that counts down the board stops at zero, so two fighters out of
 * points on one exchange both read 0. The fighter LESS FAR BELOW zero is ahead
 * (operator, 2026-10-11), and both as far below is a true tie. A card's points
 * are in the score already, so a card counts here as it counts on the board.
 *
 * A caller that holds the two scores alone gets the leader on the board, as
 * before. So does every bout that counts up, and every bout of an edition
 * before that ruling.
 */
export function capLeader(
  score: CapScore,
  config: MatchFormatConfig,
  edition: DecisionEdition,
): 'red' | 'blue' | null {
  if (config.scoringDirection !== 'reverse_zero_loses') return leadingColor(score);
  if (!COUNTDOWN_RULES[edition].lessFarBelowLeads) return leadingColor(score);
  return leadingColor({
    redScore: score.redScore - (score.redBelowZero ?? 0),
    blueScore: score.blueScore - (score.blueBelowZero ?? 0),
  });
}

/**
 * Which side reached the point cap, as a colour (mirrors
 * {@link getPointCapWinnerSideId} without needing the side ids).
 */
export function pointCapWinnerColor(
  score: CapScore,
  config: MatchFormatConfig,
  edition: DecisionEdition,
): 'red' | 'blue' | null {
  // Nobody reached a cap that is not reached: every branch below is a side at it.
  if (!isPointCapReached(score, config)) return null;
  if (config.scoringDirection === 'reverse_zero_loses') {
    // Both out of points: the leader `capLeader` names by the edition (the
    // fighter less far below zero since 2026-10-11). Level answers nobody.
    if (score.redScore <= 0 && score.blueScore <= 0) return capLeader(score, config, edition);
    if (score.redScore <= 0) return 'blue';
    if (score.blueScore <= 0) return 'red';
    return null;
  }
  // BOTH over the cap is reachable, twice over: one afterblow can score both
  // sides, and a bout the level-at-time chain kept open sits AT the cap while
  // sudden death runs. Answering "nobody" there completed a bout with a null
  // winner and stalled the bracket — the same failure the chain exists to stop.
  // Whoever leads has won it; a genuine tie still answers nobody.
  if (score.redScore >= config.pointCap && score.blueScore >= config.pointCap) {
    return leadingColor(score);
  }
  if (score.redScore >= config.pointCap) return 'red';
  if (score.blueScore >= config.pointCap) return 'blue';
  return null;
}

/**
 * Has the point cap actually FINISHED this bout?
 *
 * Reaching the cap is not the whole question, because both fighters can cross it
 * on the SAME exchange — 9-9 plus a 1-1 afterblow in `full` mode is 10-10 — and
 * nobody has then won. Completing there wrote a null winner, and a bracket round
 * with a null winner never advances: the stalled round this slice exists to
 * close, reached by one afterblow and with no clock action to refuse.
 *
 * So the phase's level-at-time chain decides, from its CONTENT: a phase that can
 * end level does, and one that cannot keeps the bout open for the remedies —
 * where the next scoring exchange puts someone ahead and finishes it.
 *
 * The doubles ceiling deliberately does NOT go through this. It is an explicit
 * "stop this bout now" rule whose result is already the organiser's choice via
 * `maxDoubleHitOutcome`, and blocking it would leave a bout at the ceiling with
 * no exit at all.
 */
export function pointCapEndsBout(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: CapScore,
  config: MatchFormatConfig,
  edition: DecisionEdition,
): boolean {
  if (!isPointCapReached(score, config)) return false;
  if (capLeader(score, config, edition) !== null) return true;
  return chainAllowsLevelEnd(config, match.phaseType, match.matchNumberLabel);
}

/**
 * Raw elapsed active ms → the numeral to put on the scoreboard. Countdown
 * subtracts from the phase limit and clamps at zero; count-up (or a phase with
 * no limit) returns elapsed unchanged.
 *
 * This is the number a referee reads AND the number the bout ends on. It had
 * two implementations — one here and one in `@myclash/types` (match-clock.ts) —
 * kept in step by a parity test in the API, the one place that could see both
 * packages at once. Drift did not throw: it showed a referee 01:30 while the
 * engine counted to 02:00.
 */
export function displayClockMs(
  elapsedMs: number,
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): number {
  if (config.timerMode === 'countup') return Math.max(0, elapsedMs);

  const limitSeconds = effectiveTimeLimitSeconds(config, phaseType, matchNumberLabel);
  if (limitSeconds === null) return Math.max(0, elapsedMs);
  return Math.max(0, limitSeconds * 1000 - elapsedMs);
}

/**
 * Has this bout's time run out?
 *
 * The one owner of the rule the clock REFUSES on: a bout that is level may not
 * be stopped while there is time left to fight, and the pad may not offer the
 * remedy for a level bout before then either. Two copies of that comparison
 * would let the pad offer a button the server answers with a 400 — and this
 * package exists because `displayClockMs` had two copies and
 * `effectiveTimeLimitSeconds` three, and both drifted.
 *
 * INDEPENDENT OF `timerMode`, which is display only: the bout ends at the limit
 * whether or not the scoreboard counts towards it. Same reasoning as
 * `shouldWarnClock` in `@myclash/types`.
 *
 * NO LIMIT CONFIGURED ANSWERS TRUE, which reads as a lie against the name and is
 * said out loud here for that reason. A phase with no time limit has no time to
 * wait for, so the guard must not hold a bout open forever; the caller's next
 * question — the level-at-time chain — is the one that decides such a bout.
 */
export function timeIsFinished(
  elapsedMs: number,
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): boolean {
  const limitSeconds = effectiveTimeLimitSeconds(config, phaseType, matchNumberLabel);
  if (limitSeconds === null) return true;
  return elapsedMs >= limitSeconds * 1000;
}

export function isSoftClockLocked(
  match: Match,
  elapsedMs: number,
  clockRunning: boolean,
  config: MatchFormatConfig,
): boolean {
  if (clockRunning || config.timerMode !== 'countdown' || config.softClockLimitSeconds <= 0) {
    return false;
  }

  const limitSeconds = getEffectiveMatchTimeLimitSeconds(match, config);
  if (limitSeconds === null) return false;
  const remainingMs = Math.max(0, limitSeconds * 1000 - elapsedMs);
  return remainingMs < config.softClockLimitSeconds * 1000;
}

/**
 * Points EARNED → the scores a scoreboard shows, under the config's direction.
 *
 * In `reverse_zero_loses` a fighter starts at the point cap and their opponent
 * takes it off them, so a side's score is what the OTHER side earned. That one
 * rule is the whole transform, and it had a second hand-written copy in
 * `packages/ui/src/utils/bout-flow.ts` — whose own docblock said it reproduces
 * the engine's transform rather than the raw deltas, which is exactly the
 * accident this package exists to stop.
 *
 * Penalties are deliberately NOT applied here. They land AFTER the direction
 * transform (the order `recomputeMatchScore` uses), so a caller adds them to
 * the result rather than to the earnings.
 */
export function applyScoringDirection(
  config: Pick<MatchFormatConfig, 'pointCap' | 'scoringDirection'>,
  redEarned: number,
  blueEarned: number,
): { redScore: number; blueScore: number } {
  if (config.scoringDirection !== 'reverse_zero_loses') {
    return { redScore: redEarned, blueScore: blueEarned };
  }
  return {
    redScore: Math.max(0, config.pointCap - blueEarned),
    blueScore: Math.max(0, config.pointCap - redEarned),
  };
}

export function computeMatchFormatScore(
  match: Pick<Match, 'phaseType' | 'redTeamSize' | 'blueTeamSize'>,
  exchanges: Exchange[],
  config: MatchFormatConfig,
  afterblowMode: AfterblowMode = 'full',
): MatchScore {
  const active = exchanges.filter((e) => !e.voided);
  const sizes = survivorSizes(match, config);
  const taken: TakenRow[] = [];
  // "Who scored" reads these, on a team bout only (slice 4 plan, call 14).
  const priced: PricedExchange[] | null = teamBout(match) ? [] : null;

  let redEarned = 0;
  let blueEarned = 0;
  let redTargetPoints = 0;
  let blueTargetPoints = 0;
  let redTimesHit = 0;
  let blueTimesHit = 0;
  let doubles = 0;
  let redVenuesWon = 0;
  let blueVenuesWon = 0;

  for (const ex of active) {
    // Raw button values are stored on the exchange; `exchangeDeltas` prices
    // them under the afterblow mode and the scoring unit. Target points follow
    // the board: in points mode they are the earned points as they always were,
    // in venues mode a won venue's 1 rather than the button pressed.
    const { red, blue, venue } = exchangeDeltas(ex, afterblowMode, config.scoringUnit);
    redEarned += red;
    blueEarned += blue;
    redTargetPoints += red;
    blueTargetPoints += blue;
    if (venue === 'red') redVenuesWon += 1;
    if (venue === 'blue') blueVenuesWon += 1;
    if (sizes) {
      taken.push({ red, blue, redPosition: ex.redPosition, bluePosition: ex.bluePosition });
    }
    priced?.push({ id: ex.id, red, blue });

    // Who was hit, whatever the unit: a clean hit lands on the other side, and
    // an afterblow lands on the first striker.
    switch (ex.type) {
      case 'clean':
        if (ex.firstStrikerColor === 'red') blueTimesHit += 1;
        else if (ex.firstStrikerColor === 'blue') redTimesHit += 1;
        break;

      case 'afterblow':
        if (ex.firstStrikerColor === 'red') redTimesHit += 1;
        else if (ex.firstStrikerColor === 'blue') blueTimesHit += 1;
        break;

      case 'double':
        doubles += 1;
        break;

      case 'no_exchange':
        break;
    }
  }

  // Max-doubles is a pool-only rule (bracket/finals must always resolve to a
  // winner). getEffectiveMaxDoubles returns null off the pool phase.
  //
  // Whether reaching it WIPES the scores is the organiser's choice: under
  // `result_stands` the bout stops but the board stands, so there is nothing to
  // zero and the fighter who leads wins it.
  const effectiveMaxDoubles = getEffectiveMaxDoubles(match, config);
  // Survivor's tally rides on the score only while survivor is in force (call 19).
  const survivor = sizes ? { survivor: pointsTaken(taken, sizes) } : {};
  const withPriced = priced ? { priced } : {};
  if (
    effectiveMaxDoubles !== null &&
    doubles >= effectiveMaxDoubles &&
    maxDoubleHitZeroesScores(config)
  ) {
    return {
      redScore: 0,
      blueScore: 0,
      redWins: 0,
      blueWins: 0,
      redTargetPoints,
      blueTargetPoints,
      redTimesHit,
      blueTimesHit,
      doubles,
      redVenuesWon,
      blueVenuesWon,
      ...survivor,
      ...withPriced,
    };
  }

  const { redScore, blueScore } = applyScoringDirection(config, redEarned, blueEarned);

  return {
    redScore,
    blueScore,
    redWins: 0,
    blueWins: 0,
    redTargetPoints,
    blueTargetPoints,
    redTimesHit,
    blueTimesHit,
    doubles,
    redVenuesWon,
    blueVenuesWon,
    ...belowZero(config, redEarned, blueEarned),
    ...survivor,
    ...withPriced,
  };
}

type TeamSizes = Pick<Match, 'redTeamSize' | 'blueTeamSize'>;

/**
 * Both team sizes given: the scorer's reading of "both sides are teams". The one test of it, for
 * the `survivor` key and the `priced` key alike.
 */
function teamBout<M extends TeamSizes>(
  match: M,
): match is M & { redTeamSize: number; blueTeamSize: number } {
  return typeof match.redTeamSize === 'number' && typeof match.blueTeamSize === 'number';
}

/**
 * The two team sizes when the bout is fought under survivor, else null: the scorer then adds no
 * `survivor` key, so an individual bout, a team bout without survivor and a best-of bout keep the
 * score they had (call 19).
 */
function survivorSizes(
  match: TeamSizes,
  config: MatchFormatConfig,
): { red: number; blue: number } | null {
  if (!teamBout(match)) return null;
  return survivorInForce(config, { bothTeams: true })
    ? { red: match.redTeamSize, blue: match.blueTeamSize }
    : null;
}

/** What {@link survivorInForce} reads of a bout. */
export interface SurvivorBout {
  /** Both sides are teams: the scorer reads both team sizes given, the End both team ids set. */
  bothTeams: boolean;
}

/**
 * Is this bout fought under survivor? The one test of it (slice 3 plan, calls 18 and 19): the
 * format holds "each team on its own", both sides are teams, and {@link survivorRefusal} refuses
 * nothing. A rule the refusal names (kept by a kind switch, call 8) is no rule. "The phase plays
 * one round" needs no read of the phase: the refusal refuses best-of above 1 in every phase, so a
 * format it lets through plays one round everywhere.
 */
export function survivorInForce(config: MatchFormatConfig, bout: SurvivorBout): boolean {
  return bout.bothTeams && isSurvivorRule(config) && survivorRefusal(config) === null;
}

/**
 * Must a survivor bout's End wait for a team out (rulings 1289, 1290)? While its time limit has
 * not run out, and always in a phase with no limit: there "no limit" is time left, where
 * {@link timeIsFinished} reads it as time up. The server refuses the End on it and the pad refuses
 * it before it sends, so both ask this one function; each asks {@link survivorInForce} first.
 */
export function survivorTimeLeft(
  elapsedMs: number,
  config: MatchFormatConfig,
  phaseType: PhaseType | undefined,
  matchNumberLabel: string | null | undefined,
): boolean {
  if (effectiveTimeLimitSeconds(config, phaseType, matchNumberLabel) === null) return true;
  return !timeIsFinished(elapsedMs, config, phaseType, matchNumberLabel);
}

/**
 * How far under zero each side went, for a bout that counts down: a side loses
 * what the OTHER side earned, and the board stops at zero. Nothing for a bout
 * that counts up, whose score stays the object it was.
 */
export function belowZero(
  config: Pick<MatchFormatConfig, 'pointCap' | 'scoringDirection'>,
  redEarned: number,
  blueEarned: number,
): Pick<MatchScore, 'redBelowZero' | 'blueBelowZero'> {
  if (config.scoringDirection !== 'reverse_zero_loses') return {};
  return {
    redBelowZero: Math.max(0, blueEarned - config.pointCap),
    blueBelowZero: Math.max(0, redEarned - config.pointCap),
  };
}

/**
 * Has a side reached the point cap? The ONE test of it: {@link pointCapWinnerColor}
 * and {@link pointCapEndsBout} ask it first.
 *
 * Never in venues mode. A venues format still carries a cap (hidden in the
 * editor, never asked), and the venue count takes its place
 * ({@link roundOutcome}). Read here, a low cap ended a venues bout on its board.
 *
 * Never on a score that carries `survivor`: survivor's format keeps a cap (hidden, default 10)
 * that is never used, and a team out takes its place (ruling 1231, {@link teamOutOutcome}). The
 * score says so, not the config: an individual bout under a club's survivor rule keeps its cap.
 */
export function isPointCapReached(score: CapScore, config: MatchFormatConfig): boolean {
  if (config.scoringUnit === 'venues' || score.survivor) return false;
  if (config.scoringDirection === 'reverse_zero_loses') {
    return score.redScore <= 0 || score.blueScore <= 0;
  }
  return score.redScore >= config.pointCap || score.blueScore >= config.pointCap;
}

export function getPointCapWinnerSideId(
  match: Match,
  score: CapScore,
  config: MatchFormatConfig,
  edition: DecisionEdition,
): string | null {
  // The side-id shape of {@link pointCapWinnerColor}, delegating so the
  // two cannot answer differently — which they would have done the moment both
  // fighters could sit over the cap at once.
  const color = pointCapWinnerColor(score, config, edition);
  if (color === null) return null;
  return color === 'red' ? match.redSideId : match.blueSideId;
}

/** A round's automatic end condition, evaluated from that round's exchanges. */
export interface RoundEvaluation {
  /** Live score of this round (current open round, or the round being closed). */
  score: MatchScore;
  /**
   * True when the round ended on an AUTOMATIC condition (point cap, venue
   * limit, a team out under survivor, or pool max-doubles). Time-expiry is NOT
   * automatic — it's operator-driven (the engine never sees the clock here), so
   * `autoOver` is false when only time would end the round; the operator closes
   * it via the End-round action.
   */
  autoOver: boolean;
  /**
   * Round winner when `autoOver`; null for a DRAWN round — the doubles ceiling,
   * or a phase whose level-at-time chain contains a `draw` and whose round
   * reached the cap level. A phase that cannot end level never answers null
   * here, which is what bounds the series to its `bestOf` rounds.
   */
  winnerColor: 'red' | 'blue' | null;
  endReason: 'first_to_points' | 'venue_limit' | 'team_out' | MaxDoubleHitEndReason | null;
}

/**
 * How a round's exchanges become a score.
 *
 * A parameter and not a fixed call, because the API runs the RESOLVED ruleset's
 * own `computeMatchScore` here: a custom ruleset must score a round of a
 * best-of match exactly the way it scores a single-round match. The default
 * covers every caller that has no resolved ruleset to hand.
 */
export type RoundScorer = (match: Match, roundExchanges: Exchange[]) => MatchScore;

/**
 * Evaluate a single round from its (round-scoped) exchanges. Used by the
 * best-of round lifecycle: the open round is scored live and auto-closes on
 * point cap or pool max-doubles.
 *
 * The API had its own copy of the three checks below, as
 * `ScoringService.evaluateOpenRound`, for one reason: it needed the resolved
 * ruleset's scorer and this function hard-coded {@link computeMatchFormatScore}.
 * `scoreRound` is that reason removed.
 *
 * The cap goes through {@link pointCapEndsBout} and the doubles ceiling
 * deliberately does not: guarding the ceiling would leave a round at it with
 * no way to end. The single-bout path (`endOnPointCapOrMaxDoubles`) asks the
 * same {@link roundOutcome}.
 */
export function evaluateRound(
  match: Match,
  roundExchanges: Exchange[],
  config: MatchFormatConfig,
  edition: DecisionEdition,
  scoreRound: RoundScorer = (m, exchanges) => computeMatchFormatScore(m, exchanges, config),
): RoundEvaluation {
  const score = scoreRound(match, roundExchanges);
  return { score, ...roundOutcome(match, score, config, edition) };
}

/**
 * Is a round over by itself on this score, and for whom?
 *
 * The part of {@link evaluateRound} after the score is known, on its own so the
 * scoring pad asks it too: with no network the pad closes a round on the score
 * it shows, and the server closes it on the score of the ruleset's scorer, by
 * this one function. The server decides when the two scores differ.
 *
 * A bout of ONE round asks it too (`endOnPointCapOrMaxDoubles` in
 * `@myclash/rulesets`): the order of the cap and the doubles ceiling has this
 * one owner. The cap first, except in a bout that counts down under an edition
 * since 2026-10-11. In venues mode the venue count takes the cap's place. Under
 * survivor a team out is asked before all of them, and the cap is not read.
 */
export function roundOutcome(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: CapScore & Pick<MatchScore, 'doubles' | 'redVenuesWon' | 'blueVenuesWon'>,
  config: MatchFormatConfig,
  edition: DecisionEdition,
): Pick<RoundEvaluation, 'autoOver' | 'winnerColor' | 'endReason'> {
  const teamOut = teamOutOutcome(match, score, config);
  if (teamOut) return teamOut;
  const effectiveMaxDoubles = getEffectiveMaxDoubles(match, config);
  const atTheCeiling = effectiveMaxDoubles !== null && score.doubles >= effectiveMaxDoubles;
  // Pool only. A wiped board is a drawn round (no round win for either side);
  // under `result_stands` the board still holds a leader, so the round is won.
  const ceiling = {
    autoOver: true,
    winnerColor: maxDoubleHitZeroesScores(config) ? null : leadingColor(score),
    endReason: maxDoubleHitEndReason(config),
  };

  // A bout that counts DOWN asks the ceiling first (operator, 2026-10-11). The
  // ceiling wipes the board to 0-0, and there 0-0 reads as "both out of
  // points": asked first, the cap ended that bout as a draw, or for whoever a
  // card had left ahead, where the same bout counting up is a loss for both.
  // An edition before that ruling asks the cap first here too.
  const countdown = config.scoringDirection === 'reverse_zero_loses';
  if (atTheCeiling && countdown && COUNTDOWN_RULES[edition].doublesBeforeCap) return ceiling;

  if (config.scoringUnit === 'venues') {
    // The venue count takes the cap's place; the cap is not read at all.
    const venues = venueLimitOutcome(match, score, config);
    if (venues) return venues;
  } else if (pointCapEndsBout(match, score, config, edition)) {
    // A ROUND asks the cap exactly what a single bout asks it, through the same
    // owner. Asking `isPointCapReached` instead closed a bracket round 10-10 with
    // nobody winning it — one 1-1 afterblow at 9-9 in `full` mode — and a round
    // nobody won counts for neither side, so the series never reached its win
    // target and the bout could not finish at all.
    return {
      autoOver: true,
      winnerColor: pointCapWinnerColor(score, config, edition),
      endReason: 'first_to_points',
    };
  }

  return atTheCeiling ? ceiling : { autoOver: false, winnerColor: null, endReason: null };
}

/**
 * Has a team gone out under survivor, and who won? Null when the score carries no `survivor`
 * (survivor is not in force), when nobody is out, and when the bout plays on.
 *
 * One team out: the other wins, at once. Both out on one Exchange (an afterblow): the leader on
 * the board wins; a level board ends with no winner where the phase allows a level end, and plays
 * on in any other phase until the next hit puts someone ahead (ruling 1232). A best-of bout never
 * ends here: survivor is refused there, and this asks again, in depth.
 */
export function teamOutOutcome(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: CapScore,
  config: MatchFormatConfig,
): Pick<RoundEvaluation, 'autoOver' | 'winnerColor' | 'endReason'> | null {
  const rule = config.teamSwap;
  if (!score.survivor || !rule || getEffectiveBestOf(match, config) > 1) return null;
  const redOut = teamIsOut(score.survivor.red, rule.every);
  const blueOut = teamIsOut(score.survivor.blue, rule.every);
  if (!redOut && !blueOut) return null;
  const winnerColor = redOut && blueOut ? leadingColor(score) : redOut ? 'blue' : 'red';
  if (
    winnerColor === null &&
    !chainAllowsLevelEnd(config, match.phaseType, match.matchNumberLabel)
  ) {
    return null;
  }
  return { autoOver: true, winnerColor, endReason: 'team_out' };
}

/**
 * Has a venues round ended on its venue count, and for whom? Null when it plays
 * on, so the caller falls through to the doubles ceiling as a capped round does.
 *
 * It ends when the N venues are spent, or — with `stopWhenDecided` — as soon as
 * the lead on the BOARD is more than the venues left. The board, not the venue
 * count, because a card's points are on the board: a card can make a lead
 * uncatchable early, or keep open a round one side swept on venues.
 *
 * The leader wins. A level board when it ends (an even N, or a card) follows
 * the rule a level board at the point cap follows ({@link pointCapEndsBout}): a
 * phase whose chain allows a level end draws, and any other keeps the round open
 * for the next won venue, which puts someone ahead and ends it.
 */
function venueLimitOutcome(
  match: Pick<Match, 'phaseType' | 'matchNumberLabel'>,
  score: Pick<MatchScore, 'redScore' | 'blueScore' | 'redVenuesWon' | 'blueVenuesWon'>,
  config: MatchFormatConfig,
): Pick<RoundEvaluation, 'autoOver' | 'winnerColor' | 'endReason'> | null {
  const n = getEffectiveVenuesPerRound(match, config);
  const remaining = n - (score.redVenuesWon + score.blueVenuesWon);
  const lead = Math.abs(score.redScore - score.blueScore);
  if (remaining > 0 && !(config.stopWhenDecided && lead > remaining)) return null;

  const leader = leadingColor(score);
  if (leader) return { autoOver: true, winnerColor: leader, endReason: 'venue_limit' };
  if (chainAllowsLevelEnd(config, match.phaseType, match.matchNumberLabel)) {
    return { autoOver: true, winnerColor: null, endReason: 'venue_limit' };
  }
  return null;
}
