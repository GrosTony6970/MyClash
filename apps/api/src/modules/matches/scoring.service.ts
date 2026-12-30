/**
 * ScoringService — derives match scores from exchanges using @myclash/rulesets.
 *
 * AGENTS.md hard rule #1: scores are ALWAYS derived from exchanges via the
 * ruleset engine. Never store computed scores as the source of truth.
 */
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
// Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
import { MatchCompletionService } from '../phases/match-completion.service';
import { LeagueRescoreService } from './league-rescore.service';
import {
  evaluateRound,
  getPointCapWinnerSideId,
  isDoubleLossBout,
  leadingColor,
  pendingLevelStep,
  seriesResult,
  timeIsFinished,
} from '@myclash/rulesets';
import type {
  AfterblowMode,
  DecisionEdition,
  Exchange as RulesetExchange,
  Match as RulesetMatch,
  MatchEndDecision,
  MatchFormatConfig,
  MatchScore,
  RoundEvaluation,
  Ruleset,
} from '@myclash/rulesets';
import {
  closedByTheOfficial,
  runsRounds,
  seriesPlan,
  teamOutOutcome,
  type SeriesPlan,
} from '@myclash/rules';
import { sideKey } from '@myclash/types/side-key';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';
import { unreadable } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { RulesetResolver } from './ruleset-resolver.service';
import { scoredMatchFormat, scoredRuleset } from './scored-match-format';
import { BOUT_RULES, afterblowModeOf, boutEngineOf, boutRulesOf } from './bout-rules';
import { ClockService, type ClockState, type SheetEnds } from './clock.service';
import {
  backInPlayColumns,
  popLastClosedRoundColumns,
  reopenedResultColumns,
} from './reopen-match-columns';
import { endedAtOf } from './ended-at';
import { endRefusal } from './level-at-time-refusal';
import { endedByForfeitRecord, forfeitHoldsMatch } from './forfeit-end-reason';
import { hasLeftItsBout, SIDES_OF_ITS_BOUT } from './forfeit-replaced';
import { holdsResultOf } from './forfeit-side';
import {
  againOnCollision,
  BOUT_COMPLETED,
  ClockRowCollided,
  elapsedAt,
  eventStatusOf,
} from './late-press';
import { nextSequence } from './timeline-sequence';
import { advanceRound, type LateRoundPress } from './round-advance';
import { writeRoundRow } from './round-rows';
import {
  assertDuelLossAllowed,
  assertExtraDuelCanDraw,
  duelLostBeforeStart,
  placeLateRoundEnd,
  roundEndLine,
  ROUND_NOT_OPEN,
  type DuelLoss,
  type RoundEndBout,
} from './round-end';
import { ROUND_AWAITS_ADVANCE } from './round-awaits-advance';
import { matchNotFound } from './pad-refusals';
import { countAtStart, type StartCountDeps } from './start-count';
import { isLevelBout } from './time-limit-result';
import { correctedClosedRound, type ClosedRound } from './closed-round-correction';
import {
  correctionOutcome,
  endNoLongerHeld,
  type CorrectionInput,
  type CorrectionOutcome,
} from './correction-outcome';
import {
  applyScoreChange,
  correctionRefused,
  type ScoreChange,
  type ScoreRows,
} from './correction-preflight';
import { winnerColumns, type SideColumns } from './winner-columns';
import { sidesOf } from './bout-sides';
import { pointsBesideHits, readScoreCorrections } from './score-rows';
import { readPricedSheets, type PriceBout, type PricedSheet } from './priced-sheets';
import { rowRound } from './sheet-round';

export type { ClosedRound };

type ClockDoor = Parameters<ClockService['clockAction']>;
/** A clock action over HTTP, as the clock takes it less what this door adds (`SheetEnds`). */
type ClockDoorArgs = [
  matchId: ClockDoor[0],
  action: ClockDoor[1],
  reason?: ClockDoor[2],
  actor?: ClockDoor[3],
  discardDependents?: ClockDoor[4],
  causedAt?: ClockDoor[5],
];
type LatePressDoor = Parameters<ClockService['latePress']>;
type LatePressArgs = [
  matchId: LatePressDoor[0],
  action: LatePressDoor[1],
  press: LatePressDoor[2],
  actor?: LatePressDoor[3],
];

/** One bout, read once: what it is fought under and what is on its sheet. */
interface LoadedBout extends ScoreRows {
  match: RulesetMatch;
  ruleset: Ruleset;
  config: unknown;
  afterblowMode: AfterblowMode;
  matchFormat: MatchFormatConfig;
  /** The result as the row holds it, before this recompute writes anything. */
  stored: CorrectionInput['bout'];
}

interface SingleFightScore {
  score: MatchScore;
  decision: MatchEndDecision;
  winnerSideId: string | null;
}

/**
 * The bout the scorer decides, with its copy (`BOUT_RULES`: its engine and settings).
 * `back_in_play_at`: a recompute that puts the bout back in play keeps a later mark
 * (`backInPlayColumns`); not asked for, the mark moved back all the same. With `started_at`, the
 * end of a bout decided late is never before either (`endedAtOf`). Each team's `size`: survivor
 * counts against it (`rulesetMatch`). Exported: built from a constant, the schema gate cannot read
 * it, so `bout-columns.schema.test.ts` does.
 */
export const MATCH_ROW_SELECT =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status, winner_registration_id, winner_team_id, end_reason, red_score, blue_score, match_number_label, current_round, rounds_json, red_round_wins, blue_round_wins, awaiting_round_advance, back_in_play_at, started_at, phases(type), red_team:teams!matches_red_team_id_fkey(size), blue_team:teams!matches_blue_team_id_fkey(size), ' +
  BOUT_RULES;

/** The bout a round end or a round advance decides, with its copy. Exported as the one above. */
export const ROUND_CONTEXT_SELECT =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, status, winner_registration_id, winner_team_id, match_number_label, current_round, rounds_json, red_round_wins, blue_round_wins, awaiting_round_advance, back_in_play_at, phases(type, tournaments(events(status))), ' +
  BOUT_RULES;

/** A completed bout's result and its score, asked whose it is (`holdsResultOf`). */
const HELD_BOUT_SELECT =
  'status, end_reason, winner_registration_id, winner_team_id, red_score, blue_score';

/** A live record of it: its result, and whether its Fighter left the bout (`hasLeftItsBout`). */
const HELD_RECORD_SELECT = `reason, winner_registration_id, winner_team_id, previous_match_state, forfeiting_registration_id, forfeiting_team_id, ${SIDES_OF_ITS_BOUT}`;

/** A side's id column of a `matches` row: an id, or null while the side is not that kind. */
type Id = string | null;

/** The fixed phrase of the score write's log line and report (`writeMatchScore`). */
const SCORE_WRITE = 'the write of the Match score';
const MATCH_READ = 'the read of matches';

/**
 * What a failed score write does (`writeMatchScore`): reported beside a save that landed, or thrown
 * by the End and by a black card's resend, which must not judge the bout on the row the write left.
 */
type FailedScoreWrite = 'report' | 'throw';

/**
 * Whether a recompute judges a finished bout's result again (`judge`), keeps it (`keep`, 1206), or
 * judges it only when the sheet gives another score or end than the row holds (`judge-if-moved`).
 * `score-corrected`: the same after a score correction, whose rule differs on a bout that ended on
 * time (ruling 2057, `correctionOutcome`). A correction sent again moves nothing, so it judges nothing.
 */
type ResultCheck = 'judge' | 'judge-if-moved' | 'keep' | 'score-corrected';

/** A team side's `size`, from its embed in `MATCH_ROW_SELECT`; null when there is no team. */
const teamSizeOf = (team: unknown): number | null =>
  (team as { size?: number } | null | undefined)?.size ?? null;

/** Map a `matches` row, its copy embedded (`BOUT_RULES`), to the ruleset's own type. */
function rulesetMatch(
  m: Record<string, unknown>,
  phaseType: RulesetMatch['phaseType'],
): RulesetMatch {
  // The engine of the bout's copy, the pair the pad is told to decide with (`withBoutRules`).
  const engine = boutEngineOf(m);
  // A side not known yet stays null, as before: `assertBothSides` (Task 7a) refuses Start, hits,
  // cards and swap on such a bout, and a card void still recomputes it. Never `''`.
  const { red: redSideId, blue: blueSideId } = sidesOf(m);
  return {
    id: m['id'] as string,
    redSideId: redSideId as string,
    blueSideId: blueSideId as string,
    rulesetCode: engine.code,
    rulesetVersion: engine.version,
    status: (m['status'] as RulesetMatch['status']) ?? 'running',
    phaseType,
    matchNumberLabel: (m['match_number_label'] as string | null) ?? null,
    // Survivor is in force only with both sizes (`survivorInForce`): an individual side has none,
    // and a read without the embed (`ROUND_CONTEXT_SELECT`: a best-of bout) reads none.
    redTeamSize: teamSizeOf(m['red_team']),
    blueTeamSize: teamSizeOf(m['blue_team']),
  };
}

function storedBout(m: Record<string, unknown>): CorrectionInput['bout'] {
  const { red: redSideId, blue: blueSideId } = sidesOf(m);
  return {
    status: m['status'] as string,
    winnerSideId: sideKey(m['winner_registration_id'] as Id, m['winner_team_id'] as Id),
    endReason: (m['end_reason'] as string | null) ?? null,
    redSideId,
    blueSideId,
    redScore: Number(m['red_score'] ?? 0),
    blueScore: Number(m['blue_score'] ?? 0),
  };
}

@Injectable()
export class ScoringService {
  private readonly logger = new Logger(ScoringService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly rulesets: RulesetResolver,
    private readonly clock: ClockService,
    /**
     * Optional so unit tests and any consumer that wires ScoringService without
     * PhasesModule keep working — same pattern MatchesService uses. In the real
     * app MatchesModule imports PhasesModule, so this always resolves.
     */
    @Optional() private readonly matchCompletion?: MatchCompletionService,
    /** Optional for the same unit wiring; `di-wiring.regression.test.ts` holds the real one. */
    @Optional() private readonly leagueRescore?: LeagueRescoreService,
  ) {}

  /**
   * Recompute and persist the match score from all non-voided exchanges.
   * Called after every exchange insert or void.
   *
   * This is the authoritative scoring path — the ruleset engine is the
   * single source of truth.
   *
   * `causedAt`: the server's time of the hit or the card that asks, when a
   * tablet kept it in a queue (`scoredAtServer`). If it decides the bout or
   * closes a round, the clock is stopped at that time, not at the time the
   * queue arrives. Every other caller is a person with a network: now.
   *
   * `failed`: `throw` for a caller that goes on to what the score decides and is sent again on a
   * fault (a black card's resend, ruling 1213): the bout not read, or its score not written, is
   * then an error, never "scored".
   */
  async recomputeMatchScore(
    matchId: string,
    causedAt?: string,
    failed: FailedScoreWrite = 'report',
  ): Promise<{ redScore: number; blueScore: number }> {
    return this.recompute(matchId, causedAt, 'judge', failed);
  }

  /**
   * The recompute of a sheet that gives the result it gave before (ruling 1206): after a colour
   * swap, and after an edit that was not saved is taken back. A swap moves each Fighter with her
   * hits, so it never changes who won: a finished bout stays finished, with its winner, and the
   * bracket it fed is not touched. The score is still derived from the sheet; only the correction's question
   * ("does the result still stand?") is not asked, since it hands back any bout ended on time in a
   * running Event, changed or not (`correctionOutcome`). A series has no such question here: the
   * swap moved its closed rounds with their Fighters (0295), and it never reopens its open round.
   *
   * Its callers have saved by then: they ask it through `rescoreAfterSave`.
   */
  async recomputeKeepingResult(matchId: string): Promise<{ redScore: number; blueScore: number }> {
    return this.recompute(matchId, undefined, 'keep');
  }

  /**
   * The recompute that nobody corrected anything for: a hit or a card sent again, a finished bout
   * put back as an override found it. The sheet may still give another score than the row holds (the
   * first send stopped before its recompute, a hit was voided under the override), and then the
   * result is judged as after a correction; so it is when the ruleset ended the bout and no longer does
   * (`endNoLongerHeld`). Else it stands: the correction's question
   * hands back any bout ended on time in a running Event, changed or not (`correctionOutcome`).
   */
  async recomputeSheetAgain(
    matchId: string,
    causedAt?: string,
  ): Promise<{ redScore: number; blueScore: number }> {
    return this.recompute(matchId, causedAt, 'judge-if-moved');
  }

  /**
   * The recompute after a score correction is added, sent again or undone (ruling 2057). Safe to
   * repeat: a sheet that did not move keeps the result it gave.
   */
  async recomputeCorrectedScore(
    matchId: string,
    causedAt?: string,
  ): Promise<{ redScore: number; blueScore: number }> {
    return this.recompute(matchId, causedAt, 'score-corrected');
  }

  /**
   * `recomputeMatchScore`'s body; `result` says whether a finished bout's result is judged. A bout
   * that cannot be read is reported as a failed score write is, or a fault (`failed`).
   */
  private async recompute(
    matchId: string,
    causedAt: string | undefined,
    result: ResultCheck,
    failed: FailedScoreWrite = 'report',
  ): Promise<{ redScore: number; blueScore: number }> {
    const { row: m, error } = await this.readMatchRow(matchId);
    if (error && failed === 'throw') throw unreadable(MATCH_READ, error);
    if (error) reportDatabaseFault(MATCH_READ, error, 'scoring/score-read');
    if (!m) {
      if (!error) this.logger.error(`Cannot recompute score for match ${matchId}: not found`);
      return { redScore: 0, blueScore: 0 };
    }
    // Ruling 322: a forfeit's result is not the sheet's. See `heldByLiveRecord`.
    if (await this.heldByLiveRecord(m)) {
      this.logger.log(`Match ${matchId} keeps the result of its forfeit record beside its sheet`);
      return { redScore: Number(m['red_score'] ?? 0), blueScore: Number(m['blue_score'] ?? 0) };
    }
    return this.recomputeFromSheet(matchId, m, causedAt, result, failed);
  }

  /** The sheet's half of `recomputeMatchScore`: a single fight, or a series' open round. */
  private async recomputeFromSheet(
    matchId: string,
    m: Record<string, unknown>,
    causedAt: string | undefined,
    result: ResultCheck,
    failed: FailedScoreWrite,
  ): Promise<{ redScore: number; blueScore: number }> {
    const bout = await this.loadBout(m);
    const { match, matchFormat } = bout;

    // A series (a best-of above 1, or any series of duels, even one) runs the round
    // lifecycle instead of the single-fight path below, which a best-of of 1 keeps.
    if (runsRounds(seriesPlan(match, matchFormat))) {
      return this.recomputeBestOfRounds({ matchId, ...bout, matchRow: m, causedAt, failed });
    }
    return this.recomputeSingleFight(matchId, m, bout, causedAt, failed, result);
  }

  /**
   * A single fight's half of `recomputeFromSheet`, from the bout as read. Returns the score it
   * COMPUTED, also when its write failed: `countAtStart` reads the row again and compares.
   * `failed`: see `writeMatchScore`.
   */
  private async recomputeSingleFight(
    matchId: string,
    m: Record<string, unknown>,
    bout: LoadedBout,
    causedAt?: string,
    failed: FailedScoreWrite = 'report',
    result: ResultCheck = 'judge',
  ): Promise<{ redScore: number; blueScore: number }> {
    const { match } = bout;
    const scored = this.scoreSingleFight(bout, bout);
    const { score, decision } = scored;
    // True only on the transition INTO completed — the guard makes the
    // side effects below (clock end) fire exactly once.
    const justCompleted = match.status !== 'completed' && decision.isOver;
    const matchUpdates: Record<string, unknown> = {
      red_score: score.redScore,
      blue_score: score.blueScore,
      updated_at: new Date().toISOString(),
    };
    if (justCompleted) {
      matchUpdates['status'] = 'completed';
      // At the time of the hit that decided it, when a tablet sent it late: a clock that never
      // ran has no End to stop at that time, and the row kept the queue's arrival.
      matchUpdates['ended_at'] = endedAtOf(causedAt, m);
      Object.assign(matchUpdates, winnerColumns(m as SideColumns, scored.winnerSideId));
      // 'first_to_points' | 'time_limit' | 'venue_limit' | 'team_out' | a max-doubles reason —
      // lets the pad + TV tell a 0-0 double loss from a genuine tie.
      matchUpdates['end_reason'] = decision.reason;
    }

    // A bout that was ALREADY completed: the score just moved under a result
    // somebody recorded. `correctionOutcome` owns what happens to that result,
    // unless a colour swap asks (ruling 1206: the result follows the Fighter), or nothing moved
    // under a sheet that is only read again (`recomputeSheetAgain`).
    const moved =
      score.redScore !== bout.stored.redScore ||
      score.blueScore !== bout.stored.blueScore ||
      endNoLongerHeld(bout.stored.endReason, decision);
    const scoreCorrected = result === 'score-corrected';
    const judged = result === 'judge' || (result !== 'keep' && moved);
    const correction =
      match.status === 'completed' && judged
        ? await this.correctionOrNone(bout, scored, scoreCorrected)
        : null;
    const outcome = correction?.outcome ?? { kind: 'unchanged' };
    // The side effects of an un-completion run BEFORE the row write, because
    // `onMatchUncompleted` can REFUSE and there is no transaction to undo a
    // half-applied reopen. Only once it has agreed do the result columns move.
    if (outcome.kind === 'reopen' && (await this.uncompleteBestEffort(matchId))) {
      Object.assign(
        matchUpdates,
        reopenedResultColumns(),
        backInPlayColumns(causedAt, m['back_in_play_at']),
      );
    }
    if (outcome.kind === 'redecide') {
      Object.assign(matchUpdates, winnerColumns(m as SideColumns, outcome.winnerSideId));
      matchUpdates['end_reason'] = outcome.endReason;
    }
    if (outcome.kind === 'refuse') {
      // The doors that can refuse ask BEFORE they write. Here the correction is
      // already in, so only the score follows, and the log says the result did not.
      this.logger.warn(`Match ${matchId} kept its result beside a new score: ${outcome.code}`);
    }

    const computed = { redScore: score.redScore, blueScore: score.blueScore };
    // A write that failed stops here, before every after-effect: the clock's End would judge the
    // row it left, and give the bout to whoever led before the deciding hit (ruling 1155).
    if (!(await this.writeMatchScore(matchId, matchUpdates, failed))) return computed;

    const redecided = outcome.kind === 'redecide' && correction ? correction : null;
    await this.afterFightWrite(matchId, justCompleted, redecided, causedAt);
    await this.rescoreLeagues(matchId, justCompleted || match.status === 'completed');

    return computed;
  }

  /**
   * The one write of a derived score onto its Match: a single fight's, a series' open round, a
   * round put back in play (rulings 1153, 1155). True when it landed.
   *
   * A failed write is logged in our words and reported, and the caller answers as its own save
   * did: that save (a hit, a card, a void) has landed, and a refusal would break the doors (the
   * pad never resends an undo the server holds, a resent colour swap swaps back). The bout stays
   * in play on its old row, and its next hit or End writes the score again from the sheet.
   *
   * `throw`: the End's save (`sheetEnds`) and a black card's resend (ruling 1213). Always a fault
   * (a 500 the pad sends again), even for a
   * refusal code: the database refusing our own derived score is our fault, and a 400 would file
   * the End in Review. Not reported here: the filter reports the 500.
   */
  private async writeMatchScore(
    matchId: string,
    updates: Record<string, unknown>,
    failed: FailedScoreWrite = 'report',
  ): Promise<boolean> {
    const { error } = await this.supabase.service.from('matches').update(updates).eq('id', matchId);
    if (!error) return true;
    if (failed === 'throw') throw unreadable(SCORE_WRITE, error);
    reportDatabaseFault(SCORE_WRITE, error, 'scoring/score-write');
    return false;
  }

  /** What a single fight's row write is followed by. AFTER it: the bracket reads the row. */
  private async afterFightWrite(
    matchId: string,
    justCompleted: boolean,
    redecided: { eventOver: boolean } | null,
    causedAt?: string,
  ): Promise<void> {
    if (justCompleted) await this.afterBoutEnded(matchId, causedAt);
    if (redecided) await this.matchCompletion?.onResultChanged(matchId, redecided.eventOver);
  }

  /**
   * A hit or a card just ended the bout, a single fight or a series: the one owner of what follows.
   *
   * Stop the clock, so it freezes and the scoreboard's clock-driven endcard fires. Then tell the
   * bracket: THIS is how a real bracket match ends — the pad never calls
   * PATCH /matches/:id/status. Told here and not only through the clock's End, which skips a clock
   * that is idle or already ended and swallows its own failure: a series told the bracket only
   * that way, and a won series whose clock had nothing to end left the next round empty. The
   * End, when it runs, tells it too; advancing writes a side only while it is empty, so twice is
   * once. Awaited rather than fire-and-forget: the pad's next read should already see the next
   * slot filled. MatchCompletionService swallows and logs its own errors, so this cannot fail the
   * exchange that triggered it.
   */
  private async afterBoutEnded(matchId: string, causedAt?: string): Promise<void> {
    await this.endClockBestEffort(matchId, causedAt);
    await this.matchCompletion?.onMatchCompleted(matchId);
  }

  /**
   * Ruling 248: a hit or a card moved a bout that is finished once the row is
   * written. On an over Event its League results are scored again; whether the
   * Event is over is `LeagueRescoreService`'s question. Asked LAST: a League
   * placement reads the bracket. A bout still being fought asks nothing, so a
   * live hit pays no read for it.
   */
  private async rescoreLeagues(matchId: string, finished: boolean): Promise<void> {
    if (finished) await this.leagueRescore?.afterResultWrite(matchId);
  }

  /** A series' clock after its row write: ended with the series, halted between two rounds. */
  private async stopSeriesClock(
    matchId: string,
    ended: boolean,
    awaiting: boolean,
    causedAt?: string,
  ): Promise<void> {
    if (ended) await this.afterBoutEnded(matchId, causedAt);
    else if (awaiting) await this.haltClockBestEffort(matchId, causedAt);
  }

  /**
   * Would this correction land whole? Asked by a door BEFORE it writes (ruling
   * 226): the score is derived from the sheet as it would read, and a result
   * that a later fought bout or a level board forbids is refused here, with
   * nothing written. The recompute after the write asks the same owner.
   *
   * A single fight that is not completed has no result to protect. A best-of
   * series has one per CLOSED round, finished or not (ruling 247): a change
   * that takes a closed round from its winner is refused. Only a change that
   * does so is: a round already out of step with its sheet refuses nothing.
   */
  async assertCorrectionLands(matchId: string, change: ScoreChange): Promise<void> {
    return this.assertLands(matchId, change, false);
  }

  /** The same question for a score correction, by the rule its recompute follows (ruling 2057). */
  async assertScoreCorrectionLands(matchId: string, change: ScoreChange): Promise<void> {
    return this.assertLands(matchId, change, true);
  }

  private async assertLands(
    matchId: string,
    change: ScoreChange,
    scoreCorrected: boolean,
  ): Promise<void> {
    const m = await this.loadMatchRow(matchId);
    const closed = this.parseRoundsJson(m?.['rounds_json']);
    if (!m || (m['status'] !== 'completed' && closed.length === 0)) return;
    const bout = await this.loadBout(m);
    const restored = await this.voidedExchanges(change.restoreExchangeIds ?? []);
    const after = applyScoreChange(bout, change, restored);

    if (runsRounds(seriesPlan(bout.match, bout.matchFormat))) {
      const reopenable = await this.reopenableRound(m);
      const before = this.closedRoundsCorrected(bout, bout, closed, reopenable).refused;
      const taken = this.closedRoundsCorrected(bout, after, closed, reopenable).refused;
      if (taken.some((round) => !before.includes(round))) {
        throw correctionRefused('correction_changes_closed_round');
      }
      return;
    }
    if (m['status'] !== 'completed') return;

    const scored = this.scoreSingleFight(bout, after);
    const { outcome } = await this.correctionFor(bout, scored, scoreCorrected);
    if (outcome.kind === 'refuse') throw correctionRefused(outcome.code);
  }

  /**
   * Each closed round, counted again from its own exchanges and cards (ruling
   * 247): the snapshots as they should read, and the rounds whose sheet no
   * longer gives them the result they closed with (their snapshot is kept).
   *
   * `reopenable` is left alone when it is about to REOPEN: a round the engine
   * closed that its sheet no longer ends goes back to the referee (`reopens`).
   */
  private closedRoundsCorrected(
    bout: Pick<LoadedBout, 'match' | 'ruleset' | 'config' | 'afterblowMode' | 'matchFormat'>,
    rows: ScoreRows,
    closed: ClosedRound[],
    reopenable: number | null,
  ): { rounds: ClosedRound[]; refused: number[]; changed: boolean; reopens: boolean } {
    const refused: number[] = [];
    let changed = false;
    let reopens = false;
    const rounds = closed.map((snapshot) => {
      const ev = this.evaluateOpenRound(
        bout.ruleset,
        bout.match,
        rows.rawRows.filter((r) => rowRound(r) === snapshot.round).map((r) => this.mapExchange(r)),
        bout.afterblowMode,
        bout.config,
        bout.matchFormat,
        this.penaltiesInRound(rows.penaltyRows, snapshot.round),
      );
      if (snapshot.round === reopenable && this.roundShouldReopen(snapshot, ev)) {
        reopens = true;
        return snapshot;
      }
      const corrected = correctedClosedRound(snapshot, ev);
      if (corrected.kind === 'refuse') refused.push(snapshot.round);
      if (corrected.kind !== 'score') return snapshot;
      changed = true;
      return corrected.round;
    });
    return { rounds, refused, changed, reopens };
  }

  /**
   * The round today's reopen rule may still pop: the current one. Not the round
   * that CLINCHED a series nobody can take back out of `completed` (ruling
   * 247a): the Event is over, a later Swiss round was drawn, or a bout fed by
   * the series was fought. That round is a closed round like any other.
   */
  private async reopenableRound(m: Record<string, unknown>): Promise<number | null> {
    const current = (m['current_round'] as number) ?? 1;
    const clinched = this.parseRoundsJson(m['rounds_json']).some((r) => r.round === current);
    if (m['status'] !== 'completed' || !clinched) return current;
    const context = await this.matchCompletion?.resultChangeContext(m['id'] as string);
    return context && (context.staysFinished || context.laterBoutFought) ? null : current;
  }

  /**
   * The snapshots the recompute works from. A round that is refused here kept
   * its snapshot: the correction is already in (a door that did not ask, a late
   * hit of the pad's queue, a colour swap), so only the log can say it.
   *
   * A context that cannot be read leaves the current round reopenable, as it
   * was before ruling 247a: the recompute runs after its door's write and must
   * not throw.
   */
  private async correctedSnapshots(
    args: Parameters<ScoringService['closedRoundsCorrected']>[0] &
      ScoreRows & { matchId: string; matchRow: Record<string, unknown> },
    currentRound: number,
  ): Promise<{ rounds: ClosedRound[]; changed: boolean; reopens: boolean }> {
    const closed = this.parseRoundsJson(args.matchRow['rounds_json']);
    const reopenable = await this.reopenableRound(args.matchRow).catch((err: unknown) => {
      this.logger.warn(
        `Match ${args.matchId}: the Event and the bracket were not read: ${String(err)}`,
      );
      return currentRound;
    });
    const { refused, ...snapshots } = this.closedRoundsCorrected(args, args, closed, reopenable);
    for (const round of refused) {
      this.logger.warn(
        `Match ${args.matchId} kept the result of round ${round} beside a sheet that no longer gives it`,
      );
    }
    return snapshots;
  }

  /** The rows of exchanges about to be restored. A failed read is not "none". */
  private async voidedExchanges(ids: string[]): Promise<Record<string, unknown>[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.supabase.service.from('exchanges').select('*').in('id', ids);
    if (error) throw new Error(`Could not read the exchanges to restore: ${error.message}`);
    return (data ?? []) as Record<string, unknown>[];
  }

  /**
   * The bout's own row, with the format it is fought under, asked BEFORE a write. `null` when
   * gone. A failed read is a 500 the pad sends again, never "no bout": the End (`sheetEnds`) would
   * judge the row its door read, and a correction would land past the question that forbids it
   * (`assertCorrectionLands`, rulings 226 and 247).
   */
  private async loadMatchRow(matchId: string): Promise<Record<string, unknown> | null> {
    const { row, error } = await this.readMatchRow(matchId);
    if (error) throw unreadable(MATCH_READ, error);
    return row;
  }

  private async readMatchRow(matchId: string) {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(MATCH_ROW_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    return { row: (data as unknown as Record<string, unknown> | null) ?? null, error };
  }

  /** Everything a score is derived from: the live exchanges, the live cards, the ruleset. */
  private async loadBout(m: Record<string, unknown>): Promise<LoadedBout> {
    const matchId = m['id'] as string;
    const { data: exchangeRows, error: exchangesError } = await this.supabase.service
      .from('exchanges')
      .select('*')
      .eq('match_id', matchId)
      .eq('voided', false)
      .order('sequence', { ascending: true });

    const { data: penaltyRows, error: penaltiesError } = await this.supabase.service
      .from('match_penalties')
      .select('id, score_delta, registration_id, team_id, round_number')
      .eq('match_id', matchId)
      .eq('voided', false);
    // An unread sheet is not an empty one: scored as 0-0 it would write a wrong
    // score, and on a finished bout a wrong result with it.
    const unread = exchangesError ?? penaltiesError;
    if (unread) throw new Error(`Could not read the sheet of match ${matchId}: ${unread.message}`);
    const corrections = await readScoreCorrections(this.supabase.service, matchId);
    return this.boutOf(m, (exchangeRows ?? []) as Record<string, unknown>[], [
      ...((penaltyRows ?? []) as Record<string, unknown>[]),
      ...corrections,
    ]);
  }

  /**
   * One bout from its row and the sheet rows read for it: its live exchanges and live cards. The
   * row is read with `MATCH_ROW_SELECT` (the team sizes, the bout's copy of its rules) and the
   * exchanges come in `sequence` order, as `loadBout` reads them: the scorer counts in that order.
   */
  private async boutOf(
    m: Record<string, unknown>,
    rawRows: Record<string, unknown>[],
    penaltyRows: Record<string, unknown>[],
  ): Promise<LoadedBout> {
    const match = rulesetMatch(m, this.phaseType(m['phases']));

    // Resolve the ruleset (registry first, then DB-driven FormulaRuleset).
    const ruleset = await scoredRuleset(this.rulesets, match.rulesetCode, match.rulesetVersion);

    // The bout's copy of its rules, never its Tournament's of now (`bout-rules.ts`).
    const rules = boutRulesOf(m);
    const config = rules.rulesetConfig;
    return {
      match,
      ruleset,
      config,
      // afterblowMode lives in the copy's scoring_config_json, not in
      // ruleset_config. It used to be spliced ONTO the config object so the engine
      // could dig it back out before its Zod parse; the contract takes it as a
      // required parameter now, so the splice is gone and the config travels as
      // the ruleset authored it.
      afterblowMode: afterblowModeOf(rules),
      matchFormat: scoredMatchFormat(config, ruleset),
      stored: storedBout(m),
      rawRows,
      penaltyRows,
    };
  }

  /**
   * The priced sheets of these team bouts, for "who scored" (slice 4 plan, call 15): read by
   * `readPricedSheets`, each bout scored by its own ruleset as `scoreSingleFight` scores it.
   */
  async pricedSheets(matchIds: readonly string[]): Promise<PricedSheet[]> {
    const price: PriceBout = async (m, rawRows, penaltyRows) => {
      const { match, ruleset, config, afterblowMode } = await this.boutOf(m, rawRows, penaltyRows);
      const exchanges = rawRows.map((e) => this.mapExchange(e));
      const { priced } = ruleset.computeMatchScore(match, exchanges, afterblowMode, config);
      return { match, priced, closedRounds: this.parseRoundsJson(m['rounds_json']) };
    };
    return readPricedSheets(this.supabase.service, matchIds, MATCH_ROW_SELECT, price);
  }

  /**
   * A single fight's score, its end decision and the winner that decision names.
   *
   * Every card in the bout: a single fight has one round, so there is nothing
   * to filter by — `current_round` never leaves 1.
   *
   * The decision is taken AFTER the penalties, so it and the winner read the
   * SAME number — the one the referee is looking at. They used to disagree: the
   * decision was taken on the bare exchanges and the winner on the penalised
   * score, so a penalty that dropped the cap-reacher back below the cap
   * completed the bout with `end_reason: 'first_to_points'` and no winner.
   */
  private scoreSingleFight(bout: LoadedBout, rows: ScoreRows): SingleFightScore {
    const { match, ruleset, config, afterblowMode, matchFormat } = bout;
    const exchanges = rows.rawRows.map((e) => this.mapExchange(e));
    const score = this.applyPenaltyDeltas(
      ruleset.computeMatchScore(match, exchanges, afterblowMode, config),
      match,
      rows.penaltyRows,
      matchFormat,
    );
    const decision = ruleset.isMatchOver(match, score, config);
    return {
      score,
      decision,
      winnerSideId: this.endWinnerSideId(
        decision.reason,
        match,
        score,
        matchFormat,
        ruleset.decisionEdition,
      ),
    };
  }

  /**
   * `correctionFor`, for the recompute: `null` when the Event or the bracket
   * could not be read. The recompute runs AFTER its door has written, and a new
   * Exchange is retried by `client_uuid` without a second recompute, so a throw
   * here would leave the score itself stale. The score moves, the result waits
   * for the next recompute, and the log says so. A door that asks BEFORE it
   * writes calls `correctionFor` and lets the failure through. So does a score
   * correction: its door scores the bout again when it is sent again, and a score
   * that moved without its winner would never be judged after that.
   */
  private async correctionOrNone(
    bout: LoadedBout,
    scored: SingleFightScore,
    scoreCorrected: boolean,
  ): Promise<{ outcome: CorrectionOutcome; eventOver: boolean } | null> {
    try {
      return await this.correctionFor(bout, scored, scoreCorrected);
    } catch (err) {
      if (scoreCorrected) throw err;
      this.logger.warn(
        `Match ${bout.match.id} kept its result beside a new score: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return null;
    }
  }

  /**
   * What this score does to the result of a bout that is already completed.
   *
   * The context comes from the un-completion owner, which knows the Event and
   * the bracket. Unit wiring without it reads as a running Event that feeds
   * nothing, which is what every bout was before rulings 225 to 230.
   */
  private async correctionFor(
    bout: LoadedBout,
    scored: SingleFightScore,
    scoreCorrected: boolean,
  ): Promise<{ outcome: CorrectionOutcome; eventOver: boolean }> {
    const { match, matchFormat, stored } = bout;
    const context = (await this.matchCompletion?.resultChangeContext(match.id)) ?? {
      eventOver: false,
      staysFinished: false,
      laterBoutFought: false,
    };
    const { score, decision } = scored;
    // Asked only of a level board the engine does not end: the one case the
    // phase's chain of remedies decides, as it does for the End button.
    const level = !decision.isOver && leadingColor(score) === null;
    const drawAllowed =
      level &&
      pendingLevelStep(
        matchFormat,
        match.phaseType,
        match.matchNumberLabel,
        (await this.clock.getClockState(match.id)).levelResolutionSteps,
      )?.kind === 'draw';
    const outcome = correctionOutcome({
      bout: stored,
      score,
      engine:
        decision.isOver && decision.reason
          ? {
              isOver: true,
              reason: decision.reason,
              winnerSideId: scored.winnerSideId,
            }
          : { isOver: false },
      staysFinished: context.staysFinished,
      laterBoutFought: context.laterBoutFought,
      drawAllowed,
      scoreCorrected,
    });
    return { outcome, eventOver: context.eventOver };
  }

  /**
   * Add a set of cards and score corrections to a score. The one owner, used by the single-fight
   * path and — through the round scorer — by both best-of round-closing paths. What they give each
   * side is `pointsBesideHits`'s.
   *
   * `doubles` is untouched on purpose: a card is not an exchange, so it can
   * never move a bout toward the doubles ceiling.
   */
  private applyPenaltyDeltas(
    score: MatchScore,
    match: RulesetMatch,
    penaltyRows: Record<string, unknown>[],
    matchFormat: MatchFormatConfig,
  ): MatchScore {
    const cards = pointsBesideHits(match, penaltyRows, matchFormat, score.doubles);
    return {
      ...score,
      redScore: score.redScore + cards.red,
      blueScore: score.blueScore + cards.blue,
    };
  }

  /**
   * Who won a bout the engine has just ended, from the reason it ended for.
   *
   * `first_to_points` names the fighter who reached the cap.
   * `max_doubles_result_stands` names whoever LEADS: that outcome stops the bout
   * at the ceiling without wiping the board, so there is a real result to keep —
   * a level board is a genuine draw and stays winner-less.
   * `max_doubles` and `max_doubles_draw` both wipe the board, so neither has a
   * winner to name; a plain `max_doubles` is a loss for both.
   * `team_out` names the side not out, never null with one side out (a bracket
   * would stall); both out on one hit, the board's leader (ruling 1232).
   */
  private endWinnerSideId(
    reason: MatchEndDecision['reason'],
    match: RulesetMatch,
    score: MatchScore,
    matchFormat: MatchFormatConfig,
    edition: DecisionEdition,
  ): string | null {
    if (reason === 'first_to_points') {
      return getPointCapWinnerSideId(match, score, matchFormat, edition);
    }
    if (reason === 'team_out') {
      const winner = teamOutOutcome(match, score, matchFormat)?.winnerColor ?? null;
      return winner === null ? null : winner === 'red' ? match.redSideId : match.blueSideId;
    }
    // A venues bout ends on the venues won: the leader wins, as under a stood max-doubles.
    if (reason === 'max_doubles_result_stands' || reason === 'venue_limit') {
      const leader = leadingColor(score);
      if (leader === null) return null;
      return leader === 'red' ? match.redSideId : match.blueSideId;
    }
    return null;
  }

  /**
   * Take a bout back out of `completed` when its end condition stops holding —
   * today, when the penalty that ended it is voided.
   *
   * Best-effort for the same reason `endClockBestEffort` is: the score is
   * already persisted, and `onMatchUncompleted` REFUSES by design when a frozen
   * result, an active forfeit, a Swiss advance or an already-fought dependent
   * bout stands in the way. A refusal must not fail the penalty void that
   * triggered it — unlike `onMatchCompleted`, this one does not swallow its own
   * errors.
   *
   * RETURNS whether the reopen may proceed. Swallowing the refusal is not the
   * same as ignoring it: the caller must not move the result columns when the
   * side effects were refused, or the bracket keeps naming a winner the bout no
   * longer has. That is the half-applied state this ordering exists to prevent.
   *
   * `discardDependents` is deliberately false. If the winner has already fought
   * the next round, this refuses and logs rather than silently taking that
   * later result down with it; undoing a played bout is an operator's decision.
   */
  private async uncompleteBestEffort(matchId: string): Promise<boolean> {
    try {
      await this.matchCompletion?.onMatchUncompleted(matchId, {
        discardDependents: false,
        reason: 'the bout no longer meets its end condition',
      });
      return true;
    } catch (err) {
      this.logger.warn(
        `Match ${matchId} stayed completed though its end condition no longer holds: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
      return false;
    }
  }

  /**
   * Auto-end the clock when a match completes on its own (point/double cap).
   * Best-effort: the score + status are already persisted, so a clock-end
   * failure must NOT fail the originating exchange. Only ends a clock that
   * is running or halted — the 'end' transition is invalid (throws) from
   * idle (timer never started) or ended (already stopped), so we skip those.
   * Passes canOverrideLocked so a match auto-locked in the same cycle still
   * stops its clock. `causedAt`: see `recomputeMatchScore`.
   */
  private async endClockBestEffort(matchId: string, causedAt?: string): Promise<void> {
    try {
      const clock = await this.clock.getClockState(matchId);
      if (clock.status === 'running' || clock.status === 'halted') {
        const opensLock = { canOverrideLocked: true };
        const reason = 'auto: match complete';
        await this.clock.clockAction(matchId, 'end', reason, opensLock, false, causedAt);
      }
    } catch (err) {
      this.logger.warn(
        `Auto clock-end skipped for match ${matchId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // ── Best-of-N rounds ───────────────────────────────────────────────────────

  /** Map a raw `exchanges` DB row to the ruleset Exchange shape (non-voided). */
  private mapExchange(e: Record<string, unknown>): RulesetExchange {
    return {
      id: e['id'] as string,
      clientUuid: e['client_uuid'] as string,
      matchId: e['match_id'] as string,
      sequence: e['sequence'] as number,
      type: e['type'] as RulesetExchange['type'],
      occurredAt: e['occurred_at'] as string,
      firstStrikerColor: (e['first_striker_color'] as RulesetExchange['firstStrikerColor']) ?? null,
      firstStrikeValue: (e['first_strike_value'] as number | null) ?? null,
      afterblowValue: (e['afterblow_value'] as number | null) ?? null,
      noExchangeReason: (e['no_exchange_reason'] as string | null) ?? null,
      voided: false,
      // The Slot number each team side had on the piste (0297): survivor counts on it.
      redPosition: (e['red_position'] as number | null) ?? null,
      bluePosition: (e['blue_position'] as number | null) ?? null,
    };
  }

  /** Parse `matches.rounds_json` (the closed-round snapshots) defensively. */
  private parseRoundsJson(value: unknown): ClosedRound[] {
    if (!Array.isArray(value)) return [];
    return value
      .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
      .map((r) => ({
        round: Number(r['round'] ?? 0),
        redScore: Number(r['redScore'] ?? 0),
        blueScore: Number(r['blueScore'] ?? 0),
        winnerColor:
          r['winnerColor'] === 'red' || r['winnerColor'] === 'blue'
            ? (r['winnerColor'] as 'red' | 'blue')
            : null,
        endReason: (r['endReason'] as ClosedRound['endReason']) ?? null,
      }));
  }

  /**
   * Evaluate the OPEN round from its round-scoped exchanges AND its round-scoped
   * cards, scoring it with the RESOLVED ruleset's own scorer so per-round scoring
   * matches single-round scoring for every ruleset. The automatic round-end
   * rules — first-to-pointCap and pool-only max-doubles — live in
   * `evaluateRound`. Time expiry is operator-driven and handled by
   * endRoundOnTime, never here.
   *
   * The cards go INSIDE the scorer, which is what the `RoundScorer` parameter
   * exists for: the caller decides what "this round's score" means. Adding them
   * afterwards is how the round-end decision and the score recorded for that
   * round came to be two different numbers — the split `a81fb0cf` closed for a
   * single fight, on the same argument. A card can now END a round, so the
   * reverse has to hold too; see the reopen in `recomputeBestOfRounds`.
   */
  private evaluateOpenRound(
    ruleset: Ruleset,
    match: RulesetMatch,
    openExchanges: RulesetExchange[],
    afterblowMode: AfterblowMode,
    config: unknown,
    matchFormat: MatchFormatConfig,
    roundPenalties: Record<string, unknown>[],
  ): RoundEvaluation {
    return evaluateRound(
      match,
      openExchanges,
      matchFormat,
      ruleset.decisionEdition,
      (m, exchanges) =>
        this.applyPenaltyDeltas(
          ruleset.computeMatchScore(m, exchanges, afterblowMode, config),
          match,
          roundPenalties,
          matchFormat,
        ),
    );
  }

  /**
   * Build the matches-table updates for closing the current round (whether the
   * series ends or merely awaits operator advance). Shared by the automatic
   * close (point cap / max-doubles) and the operator's end-on-time close.
   *
   * `seriesResult` owns whether the series is finished, so the bound on the
   * round number lives HERE rather than as a guard in `advanceRound`: nothing
   * can leave a spent series awaiting advance, so a guard there could never
   * fire, and a branch that cannot fire is the bug.
   */
  private buildRoundClosure(
    match: RulesetMatch,
    row: SideColumns,
    closedRounds: ClosedRound[],
    currentRound: number,
    openRed: number,
    openBlue: number,
    winnerColor: 'red' | 'blue' | null,
    endReason: ClosedRound['endReason'],
    plan: SeriesPlan,
    currentStatus: string,
  ): { updates: Record<string, unknown>; justCompleted: boolean } {
    const newClosed: ClosedRound[] = [
      ...closedRounds,
      { round: currentRound, redScore: openRed, blueScore: openBlue, winnerColor, endReason },
    ];
    const series = seriesResult(newClosed, plan);
    const updates: Record<string, unknown> = {
      rounds_json: newClosed,
      red_round_wins: newClosed.filter((r) => r.winnerColor === 'red').length,
      blue_round_wins: newClosed.filter((r) => r.winnerColor === 'blue').length,
    };
    let justCompleted = false;
    if (series.over) {
      updates['awaiting_round_advance'] = false;
      justCompleted = currentStatus !== 'completed';
      if (justCompleted) {
        updates['status'] = 'completed';
        updates['ended_at'] = new Date().toISOString();
        // A DRAWN series writes no winner, exactly as a single bout at the
        // ceiling does. Only reachable where the organiser allowed a drawn
        // round — the ceiling in a pool, or a phase chain containing a `draw`.
        const winner =
          series.winnerColor === 'red'
            ? match.redSideId
            : series.winnerColor === 'blue'
              ? match.blueSideId
              : null;
        Object.assign(updates, winnerColumns(row, winner));
        updates['end_reason'] = this.seriesEndReason(newClosed, series.roundsSpent);
      }
    } else {
      // Round over but the series is not — wait for the operator to start the next.
      updates['awaiting_round_advance'] = true;
    }
    return { updates, justCompleted };
  }

  /**
   * Why the SERIES ended, which is not always why its last round did.
   *
   * A clinched series takes the reason of the last round somebody WON. In a
   * best-of that is the clinching round, as it always was: only a win reaches
   * the win target. A series of duels can clinch on a DRAWN duel too (the lead
   * rule: 2–0 after a drawn duel 3 of 4 is decided), and that duel's
   * `'max_doubles'` would contradict the winner beside it. A clinched series
   * always holds a won round: its leader leads by at least one.
   *
   * A series that merely ran out of rounds cannot borrow that reason, and this
   * is the whole point of the branch: `isDoubleLossBout` reads `'max_doubles'`
   * as a loss for BOTH fighters, and `compact_fighter_stats` (migration 0192)
   * repeats the literal in SQL. A pool best-of that red led 1-0 with two ceiling
   * rounds after it would have been recorded as a loss for the fighter the same
   * row names as the winner — and a 1-1 series with a ceiling decider as a loss
   * for two fighters who had won a round each.
   *
   * So the ceiling result survives only when it describes the whole series:
   * every round a double loss, which forces the tally to 0-0 and the winner to
   * nobody. Everything else says what actually happened — the rounds ran out.
   */
  private seriesEndReason(closed: ClosedRound[], roundsSpent: boolean): string | null {
    if (!roundsSpent) {
      return [...closed].reverse().find((r) => r.winnerColor !== null)?.endReason ?? null;
    }
    if (closed.every((r) => isDoubleLossBout(r.endReason))) return 'max_doubles';
    return 'rounds_spent';
  }

  /**
   * The penalties that belong to one round.
   *
   * A card carries the round it was given in (migration 0191), the way an
   * exchange does. Before that column existed every non-voided card in the bout
   * was added to whichever round was open, so in a BO3 a yellow from round 1
   * kept subtracting in rounds 2 and 3 — while round 1's snapshot in
   * `rounds_json` had already banked it.
   *
   * A card's round is read as an Exchange's is: `rowRound` (`sheet-round.ts`),
   * the one owner of the rule, which "who scored" reads too. A row written
   * before the column existed reads as round 1.
   */
  private penaltiesInRound(
    penaltyRows: Record<string, unknown>[],
    round: number,
  ): Record<string, unknown>[] {
    return penaltyRows.filter((r) => rowRound(r) === round);
  }

  /**
   * Round-aware recompute for best-of matches: scores the OPEN round, and when
   * that round auto-closes (cap / pool max-doubles) records the closure and
   * either completes the series (`seriesResult` over the bout's plan) or flags
   * `awaiting_round_advance`. A closed round keeps its winner; its score follows
   * its own sheet (`correctedSnapshots`, rulings 247, 247a).
   */
  private async recomputeBestOfRounds(args: {
    matchId: string;
    match: RulesetMatch;
    ruleset: Ruleset;
    config: unknown;
    matchFormat: MatchFormatConfig;
    afterblowMode: AfterblowMode;
    rawRows: Record<string, unknown>[];
    penaltyRows: Record<string, unknown>[];
    matchRow: Record<string, unknown>;
    causedAt?: string;
    failed: FailedScoreWrite;
  }): Promise<{ redScore: number; blueScore: number }> {
    const { matchId, match, ruleset, config, afterblowMode, matchFormat, rawRows, penaltyRows } =
      args;
    const plan = seriesPlan(match, matchFormat);
    const currentRound = (args.matchRow['current_round'] as number) ?? 1;
    const snapshots = await this.correctedSnapshots(args, currentRound);
    const { rounds: closedRounds, changed } = snapshots;
    const matchRow = { ...args.matchRow, rounds_json: closedRounds };

    const openExchanges = rawRows
      .filter((r) => rowRound(r) === currentRound)
      .map((r) => this.mapExchange(r));
    const ev = this.evaluateOpenRound(
      ruleset,
      match,
      openExchanges,
      afterblowMode,
      config,
      matchFormat,
      this.penaltiesInRound(penaltyRows, currentRound),
    );

    const { redScore: openRed, blueScore: openBlue } = ev.score;

    const currentAlreadyClosed = closedRounds.some((r) => r.round === currentRound);
    const updates: Record<string, unknown> = {
      red_score: openRed,
      blue_score: openBlue,
      current_round: currentRound,
      ...(changed ? { rounds_json: closedRounds } : {}),
      updated_at: new Date().toISOString(),
    };
    let justCompleted = false;

    if (snapshots.reopens) {
      const open = { openRed, openBlue, at: args.causedAt, failed: args.failed };
      return this.reopenClosedRound({ matchId, match, matchRow, updates, ...open });
    }

    if (!currentAlreadyClosed && ev.autoOver) {
      const closure = this.buildRoundClosure(
        match,
        args.matchRow as SideColumns,
        closedRounds,
        currentRound,
        openRed,
        openBlue,
        ev.winnerColor,
        ev.endReason,
        plan,
        match.status,
      );
      Object.assign(updates, closure.updates);
      justCompleted = closure.justCompleted;
      // At the time of the hit that won it, as a single fight (`recomputeFromSheet`).
      if (justCompleted) updates['ended_at'] = endedAtOf(args.causedAt, matchRow);
    } else {
      // Round in progress, or already closed (awaiting advance / completed).
      // The same `seriesResult` the closure used, so a repeated recompute of a
      // series whose rounds are spent cannot put it back to awaiting advance.
      const series = seriesResult(closedRounds, plan);
      updates['red_round_wins'] = closedRounds.filter((r) => r.winnerColor === 'red').length;
      updates['blue_round_wins'] = closedRounds.filter((r) => r.winnerColor === 'blue').length;
      updates['awaiting_round_advance'] =
        currentAlreadyClosed && !series.over && match.status !== 'completed';
    }

    // A failed write stops before the clock and the Leagues, as a single fight's does.
    const open = { redScore: openRed, blueScore: openBlue };
    if (!(await this.writeMatchScore(matchId, updates, args.failed))) return open;
    const awaiting = updates['awaiting_round_advance'] === true;
    await this.stopSeriesClock(matchId, justCompleted, awaiting, args.causedAt);
    await this.rescoreLeagues(matchId, justCompleted || match.status === 'completed');

    return open;
  }

  /**
   * Does a closed round have to be reopened?
   *
   * Only a round the engine closed BY ITSELF, and only while the re-evaluation
   * says its end condition no longer holds — which today means the card that
   * closed it was voided. That is the mirror of a card being able to close a
   * round; shipping the forward half alone installs a one-way door.
   *
   * A round closed on TIME is never reopened. The operator ended it, and
   * `rounds_json` exists precisely because a time-ended round cannot be derived
   * back from its exchanges. A round the series has already advanced PAST is not
   * reachable here either: `current_round` has moved on, so the closed entry
   * this looks for is not the current one.
   */
  private roundShouldReopen(closed: ClosedRound, ev: RoundEvaluation): boolean {
    // Everything except `time_limit` and `duel_lost` is an ENGINE closure:
    // `endRoundOnTime` is the only operator-driven closer, and it writes exactly
    // those two. Listing the engine's reasons instead would need a new entry each
    // time one is added, and a reason nobody added to the list stops being
    // reopenable in silence; the doubles ceiling grew two more the day this was
    // written. The pad asks the same owner (`closedByTheOfficial`).
    return !closedByTheOfficial(closed.endReason) && !ev.autoOver;
  }

  /**
   * Put the current round back on the board: pop its snapshot, re-derive the
   * round-win tallies from what is left, and — when the closure had clinched the
   * series — take the bout back out of `completed`.
   *
   * ORDER IS THE WHOLE GUARANTEE, because there is no transaction.
   * `onMatchUncompleted` refuses on a frozen result, an active forfeit, a Swiss
   * advance or a dependent bout already fought, so it runs FIRST and a refusal
   * leaves the round closed and the series standing rather than half of each.
   *
   * The clock stays where the closure left it: halted between two rounds, ended
   * when the closure won the series (a Reopen, then a Resume, restarts it).
   * Restarting it for the reopened round is the operator's action, as it is
   * after any round close.
   */
  private async reopenClosedRound(args: {
    matchId: string;
    match: RulesetMatch;
    matchRow: Record<string, unknown>;
    updates: Record<string, unknown>;
    openRed: number;
    openBlue: number;
    /** The mark of the round put back in play (`backInPlayColumns`): none is now. */
    at?: string;
    failed: FailedScoreWrite;
  }): Promise<{ redScore: number; blueScore: number }> {
    const { matchId, match, matchRow, updates, openRed, openBlue } = args;
    const popped = popLastClosedRoundColumns(
      matchRow['rounds_json'],
      (matchRow['current_round'] as number) ?? 1,
    );
    const seriesWasClinched = match.status === 'completed';
    if (popped && (!seriesWasClinched || (await this.uncompleteBestEffort(matchId)))) {
      Object.assign(updates, popped, backInPlayColumns(args.at, matchRow['back_in_play_at']));
      if (seriesWasClinched) Object.assign(updates, reopenedResultColumns());
    }
    // Named (plan "Races"): a failed write after a clinched series was un-completed leaves the
    // bout completed with its next slot cleared; reported, and the organiser reopens again.
    await this.writeMatchScore(matchId, updates, args.failed);
    return { redScore: openRed, blueScore: openBlue };
  }

  /**
   * Advance a best-of match to the next round: opens it for scoring, resets the
   * clock, and refreshes the (now empty) open-round score. `late`: the advance
   * a pad made earlier and sends now. `round-advance.ts` owns both.
   */
  async advanceRound(
    matchId: string,
    actor?: { userId?: string; staffAccountId?: string },
    late?: LateRoundPress | null,
  ): Promise<{ currentRound: number }> {
    const deps = {
      db: this.supabase.service,
      clock: this.clock,
      recompute: (id: string) => this.recomputeMatchScore(id),
    };
    return advanceRound(deps, matchId, actor, late);
  }

  /**
   * Operator ends the current round on time (a best-of or a series of duels). The round winner is
   * whoever leads on score; a level round follows the phase's chain
   * (`refuseLevelRound`). `late`: the press a pad made earlier and sends now
   * (`round-end.ts`); a row of it that collides asks every rule again, and so does
   * a bout another press closed between the read and the write (`writeRoundEnd`).
   * `lost`: "Duel lost" (`roundEndResult`).
   */
  async endRoundOnTime(
    matchId: string,
    actor?: { userId?: string; staffAccountId?: string },
    late?: LateRoundPress | null,
    lost: DuelLoss | null = null,
  ): Promise<{ redScore: number; blueScore: number }> {
    return againOnCollision(() => this.endRound(matchId, actor, late ?? null, lost));
  }

  private async endRound(
    matchId: string,
    actor: { userId?: string; staffAccountId?: string } | undefined,
    late: LateRoundPress | null,
    lost: DuelLoss | null,
  ): Promise<{ redScore: number; blueScore: number }> {
    const db = this.supabase.service;
    // Before the bout is read (S11): a row written meanwhile collides with the late one.
    const sequence = late ? await nextSequence(db, matchId) : null;
    const ctx = await this.loadRoundContext(matchId);
    if (!ctx) throw matchNotFound();
    const currentRound = (ctx.matchRow['current_round'] as number) ?? 1;
    const closedRounds = this.parseRoundsJson(ctx.matchRow['rounds_json']);
    const placed =
      late && sequence !== null
        ? await placeLateRoundEnd(
            db,
            matchId,
            this.roundEndBout(ctx, currentRound, closedRounds),
            late,
            sequence,
          )
        : null;
    if (placed && 'done' in placed) return placed.done;
    const plan = seriesPlan(ctx.match, ctx.matchFormat);
    assertDuelLossAllowed(lost, plan);
    if (!runsRounds(plan)) {
      throw new BadRequestException('Not a best-of match — end the match via the clock');
    }
    this.assertRoundCanEndNow(ctx, currentRound, closedRounds);

    const result = await this.roundEndResult(matchId, ctx, currentRound, lost, placed?.at);
    const { redScore, blueScore } = result;
    const closure = this.buildRoundClosure(
      ctx.match,
      ctx.matchRow as SideColumns,
      closedRounds,
      currentRound,
      redScore,
      blueScore,
      result.winnerColor,
      result.endReason,
      plan,
      ctx.match.status,
    );
    const press = late && placed ? { clientUuid: late.clientUuid, ...placed } : null;
    const round = { currentRound, redScore, blueScore, closure, lost, sides: ctx.match };
    await this.writeRoundEnd(matchId, round, actor, press);
    return { redScore, blueScore };
  }

  /**
   * How "End round" closes the open round. On time: the leader wins, and a level round follows
   * the phase's chain (`refuseLevelRound`). "Duel lost" (`lost`, slice 6, call 11): now, whatever
   * the clock and the board, on a bout that runs. The score is the duel's own sheet (ruling 1310:
   * a duel never fought is 0–0); the other team wins it, nobody when both lost, unless it is an
   * extra duel the chain gives no draw (`assertExtraDuelCanDraw`, after the bout's state).
   */
  private async roundEndResult(
    matchId: string,
    ctx: NonNullable<Awaited<ReturnType<ScoringService['loadRoundContext']>>>,
    currentRound: number,
    lost: DuelLoss | null,
    at: string | undefined,
  ): Promise<{
    redScore: number;
    blueScore: number;
    winnerColor: 'red' | 'blue' | null;
    endReason: 'time_limit' | 'duel_lost';
  }> {
    if (lost && ctx.match.status === 'scheduled') throw duelLostBeforeStart();
    assertExtraDuelCanDraw(lost, seriesPlan(ctx.match, ctx.matchFormat), currentRound, ctx);
    const score = this.openRoundScore(ctx, currentRound);
    if (lost) {
      const winnerColor = lost === 'red' ? 'blue' : lost === 'blue' ? 'red' : null;
      return { ...score, winnerColor, endReason: 'duel_lost' };
    }
    const winnerColor = leadingColor(score);
    if (winnerColor === null) await this.refuseLevelRound(matchId, ctx, at);
    return { ...score, winnerColor, endReason: 'time_limit' };
  }

  /**
   * Write a round ended on time, or a lost duel: its line, the bout, the clock.
   *
   * A press of now: the bout, then a line that is only an audit line. A press
   * sent late (`press`): the row FIRST. It carries the id that answers the next
   * send, and a send cut short after it finds its round still open, and closes
   * it (`saved`: no second row). The bout and the clock are then written at the
   * time of the press.
   *
   * The bout is written only as this press read it: the round open, no break, not completed
   * (Races named: the first press wins). Another press that closed the round in between leaves no
   * row to write; nothing more is written, and every rule is asked again (`againOnCollision`): a
   * late press is answered with the round as the first one closed it, a press of now is refused
   * (`round_awaits_advance`, `bout_completed`).
   */
  private async writeRoundEnd(
    matchId: string,
    round: {
      currentRound: number;
      redScore: number;
      blueScore: number;
      closure: { updates: Record<string, unknown>; justCompleted: boolean };
      lost: DuelLoss | null;
      sides: { redSideId: string; blueSideId: string };
    },
    actor: { userId?: string; staffAccountId?: string } | undefined,
    press: { clientUuid: string; at: string; sequence: number; saved: boolean } | null,
  ): Promise<void> {
    const db = this.supabase.service;
    const { currentRound, closure } = round;
    const reason = roundEndLine(currentRound, round.lost, round.sides);
    const line = { type: 'round_end', reason } as const;
    if (press && !press.saved) await writeRoundRow(db, matchId, line, actor, press);
    const { data, error } = await db
      .from('matches')
      .update({
        ...closure.updates,
        ...(closure.justCompleted && press ? { ended_at: press.at } : {}),
        red_score: round.redScore,
        blue_score: round.blueScore,
        current_round: currentRound,
        updated_at: new Date().toISOString(),
      })
      .eq('id', matchId)
      .eq('current_round', currentRound)
      .eq('awaiting_round_advance', false)
      .neq('status', 'completed')
      .select('id');
    if (error) throw databaseFailed('the write of matches', error);
    if (!data?.length) throw new ClockRowCollided();
    if (!press) await this.logRoundEnd(matchId, line, actor);
    await this.stopSeriesClock(matchId, closure.justCompleted, !closure.justCompleted, press?.at);
  }

  /** What the rules of a late "End round" read of the bout. */
  private roundEndBout(
    ctx: { match: RulesetMatch; matchRow: Record<string, unknown> },
    currentRound: number,
    closed: ClosedRound[],
  ): RoundEndBout {
    const eventStatus = eventStatusOf(ctx.matchRow);
    const backInPlayAt = ctx.matchRow['back_in_play_at'];
    return { status: ctx.match.status, currentRound, closed, eventStatus, backInPlayAt };
  }

  /**
   * A round that cannot be ended, in the words the pad of today reads. A press
   * sent late met its own rules first (`placeLateRoundEnd`), which answer or
   * refuse each of these cases with a code.
   */
  private assertRoundCanEndNow(
    ctx: { match: RulesetMatch; matchRow: Record<string, unknown> },
    currentRound: number,
    closedRounds: ClosedRound[],
  ): void {
    if (ctx.match.status === 'completed') {
      throw new BadRequestException({
        message: 'Match is already completed',
        code: BOUT_COMPLETED,
      });
    }
    if (ctx.matchRow['awaiting_round_advance']) {
      throw new BadRequestException({
        message: 'Round already ended — advance to the next round',
        code: ROUND_AWAITS_ADVANCE,
      });
    }
    if (closedRounds.some((r) => r.round === currentRound)) {
      throw new BadRequestException({ message: 'Round already closed', code: ROUND_NOT_OPEN });
    }
  }

  /** The open round's score, from its own hits and its own cards. */
  private openRoundScore(
    ctx: NonNullable<Awaited<ReturnType<ScoringService['loadRoundContext']>>>,
    currentRound: number,
  ): { redScore: number; blueScore: number } {
    const openExchanges = ctx.rawRows
      .filter((r) => rowRound(r) === currentRound)
      .map((r) => this.mapExchange(r));
    return this.evaluateOpenRound(
      ctx.ruleset,
      ctx.match,
      openExchanges,
      ctx.afterblowMode,
      ctx.config,
      ctx.matchFormat,
      this.penaltiesInRound(ctx.penaltyRows, currentRound),
    ).score;
  }

  /**
   * A round that is LEVEL when the operator ends it, and what happens instead.
   *
   * A round is a bout, so it follows the phase's chain exactly as a single bout
   * does — through the same `endRefusal`, so the pad's existing
   * `level_at_time_unresolved` copy covers this route with nothing added. It
   * used to throw a bare string saying "play a sudden-death point": no `code`,
   * so `refusal-copy.ts` fell through to the server's English on the tablet,
   * and it named a remedy the organiser had never chosen — a pool best-of could
   * not draw a round however its chain read.
   *
   * Returns only when the chain says `draw`, and then the caller closes the
   * round drawn. Every other answer throws, so the caller's `winnerColor` stays
   * null exactly when a drawn round is what the phase wants.
   */
  private async refuseLevelRound(
    matchId: string,
    ctx: { matchFormat: MatchFormatConfig; match: RulesetMatch },
    at?: string,
  ): Promise<void> {
    const { matchFormat, match } = ctx;
    const clock = await this.clock.getClockState(matchId);
    // A press sent late is judged on the time the clock had run WHEN PRESSED.
    const elapsedMs = at ? elapsedAt(clock, at) : clock.totalActiveMs;
    // The round's OWN clock and the round's OWN chain: `advanceRound` resets
    // both, so neither carries over from the round before it.
    if (!timeIsFinished(elapsedMs, matchFormat, match.phaseType, match.matchNumberLabel)) {
      throw endRefusal({ reason: 'time_not_finished' });
    }
    const step = pendingLevelStep(
      matchFormat,
      match.phaseType,
      match.matchNumberLabel,
      clock.levelResolutionSteps,
    );
    if (step?.kind === 'draw') return;
    throw endRefusal({ reason: 'level', step });
  }

  /**
   * The live hits and cards of a match, as a round door reads them. A blip is a fault (the pad sends
   * the press again): read as an empty sheet, it closed the round as drawn, or for the wrong side.
   */
  private async roundSheet(matchId: string) {
    const hits = await this.supabase.service
      .from('exchanges')
      .select('*')
      .eq('match_id', matchId)
      .eq('voided', false)
      .order('sequence', { ascending: true });
    if (hits.error) throw databaseFailed('the read of exchanges', hits.error);
    const cards = await this.supabase.service
      .from('match_penalties')
      .select('score_delta, registration_id, team_id, round_number')
      .eq('match_id', matchId)
      .eq('voided', false);
    if (cards.error) throw databaseFailed('the read of match_penalties', cards.error);
    const corrections = await readScoreCorrections(this.supabase.service, matchId);
    return {
      rawRows: (hits.data ?? []) as Record<string, unknown>[],
      penaltyRows: [...((cards.data ?? []) as Record<string, unknown>[]), ...corrections],
    };
  }

  /** Load the full scoring context (match + exchanges + config) for a match. */
  private async loadRoundContext(matchId: string): Promise<{
    match: RulesetMatch;
    matchRow: Record<string, unknown>;
    ruleset: Ruleset;
    config: unknown;
    afterblowMode: AfterblowMode;
    matchFormat: MatchFormatConfig;
    rawRows: Record<string, unknown>[];
    penaltyRows: Record<string, unknown>[];
  } | null> {
    const { data: matchData, error } = await this.supabase.service
      .from('matches')
      .select(ROUND_CONTEXT_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    // A blip is a fault, never "no such bout".
    if (error) throw databaseFailed('the read of matches', error);
    if (!matchData) return null;
    const m = matchData as unknown as Record<string, unknown>;

    const sheet = await this.roundSheet(matchId);
    const match = rulesetMatch(m, this.phaseType(m['phases']));

    const ruleset = await scoredRuleset(this.rulesets, match.rulesetCode, match.rulesetVersion);

    const rules = boutRulesOf(m);
    const config = rules.rulesetConfig;
    const afterblowMode = afterblowModeOf(rules);
    const matchFormat = scoredMatchFormat(config, ruleset);

    return {
      match,
      matchRow: m,
      ruleset,
      config,
      afterblowMode,
      matchFormat,
      ...sheet,
    };
  }

  /**
   * Append a `round_end` line to the match timeline for a press of now: an
   * audit line, best-effort. A press sent late writes it as state, with its id.
   */
  private async logRoundEnd(
    matchId: string,
    line: { type: 'round_end'; reason: string },
    actor?: { userId?: string; staffAccountId?: string },
  ): Promise<void> {
    try {
      await writeRoundRow(this.supabase.service, matchId, line, actor);
    } catch (err) {
      this.logger.warn(
        `Round event 'round_end' not logged for match ${matchId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Halt a running clock when a round closes but the series isn't decided. Never on a bout a
   * forfeit completed meanwhile (`keepsCompleted`): the Halt un-completed it and voided the
   * forfeit, in silence. Refused, it is logged below.
   */
  private async haltClockBestEffort(matchId: string, causedAt?: string): Promise<void> {
    try {
      const clock = await this.clock.getClockState(matchId);
      if (clock.status === 'running') {
        const opensLock = { canOverrideLocked: true, keepsCompleted: true };
        await this.clock.clockAction(
          matchId,
          'halt',
          'auto: round over',
          opensLock,
          false,
          causedAt,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Clock halt skipped for match ${matchId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Ruling 322: is this bout holding the result a live `match_forfeits` record
   * gave it (a forfeit, a black card, an organiser's override)?
   *
   * Such a result is not the sheet's. The record wrote its own score, so a late
   * card or a correction is saved on the sheet and the bout keeps score, winner
   * and status until the record is voided. A recompute from the sheet made the
   * record impossible to void: the void refuses a bout that no longer holds
   * what the record wrote.
   *
   * The row first, then the record. A bout fought again to the board's own end
   * says so on its row. The record is still asked: no row may hold a bout for
   * ever, whatever wrote its end reason.
   */
  private async heldByLiveRecord(m: Record<string, unknown>): Promise<boolean> {
    if (!endedByForfeitRecord(m)) return false;
    const { data, error } = await this.supabase.service
      .from('match_forfeits')
      .select('id')
      .eq('match_id', m['id'] as string)
      .is('voided_at', null)
      .is('replaced_at', null);
    if (error) throw new Error(`Could not read the forfeit record of a match: ${error.message}`);
    return (data ?? []).length > 0;
  }

  /**
   * For a door that changes what a result is READ from, not the sheet: the
   * colour swap moves the two Fighters and counts on the recompute to move the
   * score with them. On a held bout the recompute writes nothing, so the
   * record's score would sit on the wrong Fighters.
   */
  async assertNoRecordHolds(matchId: string): Promise<void> {
    const m = await this.loadMatchRow(matchId);
    if (m && (await this.heldByLiveRecord(m))) {
      throw forfeitHoldsMatch();
    }
  }

  /**
   * The clock's door over HTTP (ruling 331). A bout a forfeit record cut short
   * carries the record's score, not its sheet's. Once the clock has put it back
   * in play (it voids the record, or refuses), the bout reads its sheet again:
   * a clock End before the next hit would read the record's score.
   *
   * NOT a bout that was fought to its end, by the board or under an override:
   * a sheet at the cap would complete it again before the referee can correct
   * it. An override over such a bout wrote its own score, so the score the
   * override found is put back (ruling 332). Best effort: the clock action is
   * saved by then.
   */
  async clockAction(...asked: ClockDoorArgs): Promise<ClockState> {
    const [matchId, action, reason, actor, discardDependents, causedAt] = asked;
    const held =
      action !== 'end' && action !== 'reset_clock' ? await this.heldResult(matchId) : null;
    const state = await this.clock.clockAction(
      matchId,
      action,
      reason,
      actor,
      discardDependents,
      causedAt,
      this.sheetEnds,
    );
    if (!held) {
      if (action === 'start') await this.countAtStartBestEffort(matchId);
      return state;
    }
    try {
      if (held.found.status === 'completed') await this.putScoreBack(matchId, held);
      else await this.recomputeMatchScore(matchId);
    } catch (err) {
      this.logger.warn(`Match ${matchId} kept its record's score after clock ${action}`, err);
    }
    return this.clock.getClockState(matchId);
  }

  /**
   * A press from a tablet's queue, over `ClockService.latePress`. A Start is
   * followed by the count of a bout that starts (`start-count.ts`): every
   * screen then reads cap to cap in a bout that counts down, not 0 - 0 until
   * the first hit. The tablet sends EVERY Start through here.
   *
   * NOT best effort, unlike the door above: a count that did not land is an
   * error. The press is saved by then, so the tablet's next send of it is
   * answered by the clock and comes back to the count. Left at 0 - 0 in
   * silence, the row would read as "both out of points" once the first hit is
   * on the sheet, and a tablet would close that round as drawn.
   */
  async latePress(...asked: LatePressArgs): Promise<ClockState> {
    const [matchId, action, press, actor] = asked;
    const state = await this.clock.latePress(matchId, action, press, actor, this.sheetEnds);
    if (action === 'start') await countAtStart(this.startCount(), matchId);
    return state;
  }

  /**
   * An End on a single fight in play judges the sheet's score, never a stale row (rulings 1156,
   * 1157). Asked by the clock's two doors (`SheetEnds`), once their refusals have passed.
   *
   * When the row's score is not the sheet's (a score write that failed after a hit, a forfeit's
   * void, the score of an override put back by a Reopen, ruling 332), the sheet's score is saved
   * first. A save that ends the bout answers `ended`: the End adds nothing. One that does not
   * answers the score it saved (`rescored`), which the door lays over the row it read: no read
   * again. A failed read or save throws, before the door writes any clock row: a 500, and the pad
   * sends the End again.
   *
   * A row that holds the sheet's score is the End's to decide, as before, but for one board: a
   * bout that counts down and ended with both out of points keeps a board of 0 - 0, which names
   * no leader, and the End gave a draw, or "play sudden death", to a bout the fighter less far
   * below zero had won (under an edition since 2026-10-11). The sheet's own end decides it, with
   * its winner, by the bout's version. A Reopen does not read the sheet (ruling 331: the referee
   * may correct it first). A series ends its rounds by its own door (`endRoundOnTime`).
   *
   * A completed bout is never asked, so neither is one a forfeit record holds (ruling 322): a
   * record holds only a completed bout (`endedByForfeitRecord`). Cost: the sheet's two reads on
   * every End of a single fight.
   */
  private readonly sheetEnds: SheetEnds = async (matchId, causedAt) => {
    const m = await this.loadMatchRow(matchId);
    if (!m || m['status'] === 'completed') return 'unchanged';
    const bout = await this.loadBout(m);
    if (runsRounds(seriesPlan(bout.match, bout.matchFormat))) return 'unchanged';
    const { score, decision } = this.scoreSingleFight(bout, bout);
    const stale =
      score.redScore !== bout.stored.redScore || score.blueScore !== bout.stored.blueScore;
    if (!stale && !(decision.isOver && isLevelBout(m))) return 'unchanged';
    await this.recomputeSingleFight(matchId, m, bout, causedAt, 'throw');
    if (decision.isOver) return 'ended';
    return { rescored: { red_score: score.redScore, blue_score: score.blueScore } };
  };

  private startCount(): StartCountDeps {
    return { db: this.supabase.service, recompute: (id) => this.recomputeMatchScore(id) };
  }

  /** The count of a bout that starts, for a Start with no id: a person sees the screen. */
  private async countAtStartBestEffort(matchId: string): Promise<void> {
    try {
      await countAtStart(this.startCount(), matchId);
    } catch (err) {
      this.logger.warn(`Match ${matchId} was started with its score not counted`, err);
    }
  }

  /**
   * A completed bout a live record holds (a forfeit, a black card, an
   * override): the score on its row and what the record found, or null. The
   * bout holds the record's own result (`holdsResultOf`): one that ended on the
   * board under a record its send cut short was fought, and its sheet, counted
   * after a Reopen, would end it again at once. A bout being fought pays the
   * first read only. Not a record whose Fighter left the bout, its close failed
   * (ruling 1215): the result is the reserve's.
   */
  private async heldResult(matchId: string): Promise<HeldResult | null> {
    const bout = await this.supabase.service
      .from('matches')
      .select(HELD_BOUT_SELECT)
      .eq('id', matchId)
      .maybeSingle();
    if (bout.error) throw new Error(`Could not read a match's status: ${bout.error.message}`);
    const row = bout.data as (HeldResult['row'] & Record<string, unknown>) | null;
    if (row?.['status'] !== 'completed') return null;
    const { data, error } = await this.supabase.service
      .from('match_forfeits')
      .select(HELD_RECORD_SELECT)
      .eq('match_id', matchId)
      .is('voided_at', null)
      .is('replaced_at', null);
    if (error) throw new Error(`Could not read the forfeit record of a match: ${error.message}`);
    const records = (data ?? []) as unknown as Array<Record<string, unknown>>;
    const record = records.find((live) => !hasLeftItsBout(live) && holdsResultOf(row, live));
    return record ? { row, found: record['previous_match_state'] as HeldResult['found'] } : null;
  }

  /**
   * Ruling 332. Two writers: this, and the recompute of a hit sent right after
   * the clock action. The write names the score the row carried when the door
   * read it, so it lands only while that score still stands.
   *
   * Not closed: a clock End that lands between the clock action and this write
   * reads the override's score, and this write then lands on a completed bout.
   */
  private async putScoreBack(matchId: string, held: HeldResult): Promise<void> {
    const { error } = await this.supabase.service
      .from('matches')
      .update({
        red_score: held.found.red_score,
        blue_score: held.found.blue_score,
        updated_at: new Date().toISOString(),
      })
      .eq('id', matchId)
      .eq('red_score', held.row.red_score)
      .eq('blue_score', held.row.blue_score);
    if (error) throw new Error(`Could not put a match's score back: ${error.message}`);
  }

  private phaseType(value: unknown): RulesetMatch['phaseType'] {
    const phase = Array.isArray(value) ? value[0] : value;
    const type = (phase as { type?: unknown } | null)?.type;
    return type === 'pool' || type === 'single_elim' || type === 'double_elim' || type === 'swiss'
      ? type
      : undefined;
  }
}

/** A completed bout a live record holds: its row's score, and what the record found. */
interface HeldResult {
  row: { red_score?: number; blue_score?: number };
  found: { status?: string; red_score?: number; blue_score?: number };
}
