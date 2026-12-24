/**
 * apps/api/src/modules/matches/clock.service.ts
 *
 * Match clock service — persists clock state as match_events rows.
 * Clock state is always recomputed from the match_events timeline,
 * never stored as a separate field. This makes it lossless and replayable.
 * One row is ever taken back: a press whose bout was completed between its
 * read and its write (`writeBoutInPlay`, and `record` after `startOnCopy`).
 *
 * Clock actions: start | halt | resume | end | reopen | reset_clock
 *
 * Active time = sum of (resume_at - start_at) intervals.
 * Current active time = sum of closed intervals + (now - last_start) if running.
 */
import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { CLOCK_STATUS_REFUSED_CODE } from '@myclash/types/clock-status-refused';
import { SupabaseService } from '../supabase/supabase.service';
// Value import, not `import type`: Nest needs the runtime class for DI metadata.
import { MatchCompletionService } from '../phases/match-completion.service';
import { NextOnPisteService } from '../../workers/next-on-piste.service';
import {
  backInPlayColumns,
  noResultColumns,
  popClinchingRoundColumns,
  reopenedResultColumns,
} from './reopen-match-columns';
import { timeLimitResult } from './time-limit-result';
import { BOUT_RULES } from './bout-rules';
import type { MatchRulesetStamp } from '../phases/match-ruleset';
import { startCopyOf } from './start-copy';
import { takeLevelStep, type LateLevelPress } from './level-step';
import { endRefusal } from './level-at-time-refusal';
import { isOver } from '../../common/live-status';
import { databaseFailed } from '../../common/database-failed';
import { eventResultsFrozen } from './event-results-frozen';
import {
  againOnCollision,
  alreadyTrue,
  boutCompleted,
  ClockRowCollided,
  elapsedAt,
  eventStatusOf,
  lastTimelineRow,
  placeLatePress,
  savedPressSpeaksForBout,
  placedInTimeline,
  pressIsSaved,
  type LatePress,
  type PressAction,
} from './late-press';
import { matchLocked } from './match-locked';
import { assertBothSides, sidesOf } from './bout-sides';
import { scoredBeforeReset } from './hit-before-reset';
import { matchNotFound } from './pad-refusals';
import { pressedBeforeReopen } from './press-before-reopen';
import { nextSequence, takeBackRow } from './timeline-sequence';
import { resetAfterLevelStep } from './reset-after-level-step';
import { roundAwaitsAdvance } from './round-awaits-advance';
import type { LevelStep } from '@myclash/rulesets';
import { CLOCK_ACTIONS_FROM, foldClock } from '@myclash/rules';

/**
 * Asked by an End once every refusal of its door has passed: what did the sheet do to the bout
 * (`ScoringService.sheetEnds`)? `ended`: the sheet's score ended it, and the End writes nothing.
 * `{ rescored }`: the sheet's score was saved over a stale row; it is the score saved, which the
 * End lays over the row its door read (`judgedBout`). `unchanged`: the row holds the sheet's
 * score. Given by the clock's HTTP doors only; the server's own Ends (a cap, a forfeit) decide on
 * their own. Asked HERE and not before the door: a queued End made before a Reopen, on an Event
 * that is over, or on a locked bout must meet its refusal first. It throws before the door writes
 * anything.
 */
export type SheetEnds = (
  matchId: string,
  at?: string,
) => Promise<'ended' | 'unchanged' | { rescored: { red_score: number; blue_score: number } }>;

export type ClockAction =
  | 'start'
  | 'halt'
  | 'resume'
  | 'end'
  | 'reopen'
  | 'reset_clock'
  | 'adjust_time'
  | 'reset_match'
  | 'level_resolution';

/** Who takes a step of a level bout, and whether they pass the lock. */
interface LevelActor {
  userId?: string;
  staffAccountId?: string;
  canOverrideLocked?: boolean;
}

export interface ClockState {
  matchId: string;
  status: 'idle' | 'running' | 'halted' | 'ended';
  /** Total active time in milliseconds (excluding current running interval) */
  activeMs: number;
  /** If running: timestamp when the current interval started */
  runningFrom: string | null;
  /** Computed total active time including current interval (if running) */
  totalActiveMs: number;
  /**
   * Wall-clock origin of the pad's TOTAL TIME: the first Start, or the first
   * Resume after a referee's clock Reset. Null until then; a `reset_match` and
   * the referee's Reset clear it, the zero of a new best-of round does not.
   */
  startedAt: string | null;
  /**
   * How far down the phase's level-at-time chain this bout has been taken —
   * the count of `level_resolution` events since the last `reset_match`.
   *
   * It rides on the clock because the pad reads the clock after every action
   * and the rows are in the same timeline, so it costs no extra query. A step
   * is in `events` too: a step of extra time carries the correction of the
   * clock that gives the time, and a reader that folds `events` by itself (the
   * chart of a bout) must see it.
   */
  levelResolutionSteps: number;
  events: Array<{
    id: string;
    type: ClockAction;
    occurredAt: string;
    reason: string | null;
    adjustmentMs: number | null;
    /**
     * Set, and true, on the `reset_clock` that puts a new round of a best-of bout to zero
     * (`roundZeros`); absent on the referee's Reset. The `round_advance` row itself is not
     * sent, so this mark is how a reader of `events` (the TV's swap answers, slice 4 call 24)
     * knows where the open round starts.
     */
    opensRound?: true;
  }>;
}

/** Who presses, and what they may pass. */
interface ClockActor {
  userId?: string;
  staffAccountId?: string;
  canOverrideLocked?: boolean;
  canDiscardDependentResults?: boolean;
}

/** One clock row to write, once every rule has let it through. */
interface ClockStep {
  action: ClockAction;
  reason?: string;
  actor?: ClockActor;
  /** What an End does to the bout. Null for every other action. */
  ending: ReturnType<typeof timeLimitResult> | null;
  uncompletes: boolean;
  /** A press sent late: its id. */
  press?: { clientUuid: string };
  /** Of a Start from a pad's queue: the copy of the rules it puts the bout on (`startCopyOf`). */
  copy?: MatchRulesetStamp | null;
  /**
   * Where the row is placed in the timeline: a press sent late, or the
   * server's own press after a queued hit or card. None: now.
   */
  at?: string;
  /** The sequence a press sent late took with its placement (`placedInTimeline`). None: next. */
  sequence?: number;
}

// The scores and the bout's match format (its copy of its rules) are here so `end` can NAME
// the winner of a bout that ran out of time — see `timeLimitResult`.
// `status` is there because a bout already completed is not decided again. A bout in play holds
// no winner (ruling 331), so the decision reads the board alone. Both kinds of side column, because
// a side is a Registration or a team (0282): the leader wins into the columns of its kind. The
// Event's status is for a press sent late, and the bout's copies of its rules for a Start that
// names the copy its pad showed (`startCopyOf`).
export const BOUT_COLUMNS =
  'id, status, locked_at, match_rules_id, earlier_rules_ids, rounds_json, current_round, ' +
  'red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
  'red_score, blue_score, match_number_label, awaiting_round_advance, back_in_play_at, ' +
  'phases(type, tournaments(events(status))), ' +
  BOUT_RULES;

/** Postgres: a unique key refused the row. */
const UNIQUE_VIOLATION = '23505';

/** The statuses an End's write accepts, from the one its door read: running and paused are one. */
const statusFamily = (read: unknown): string[] =>
  read === 'running' || read === 'paused' ? ['running', 'paused'] : [String(read)];

// Valid transitions: the pad folds its own presses by the same table.
const VALID_TRANSITIONS: Record<string, readonly ClockAction[]> = CLOCK_ACTIONS_FROM;

@Injectable()
export class ClockService {
  private readonly logger = new Logger(ClockService.name);

  constructor(
    private readonly supabase: SupabaseService,
    /** Optional so tests and non-Phases consumers still construct. */
    @Optional() private readonly matchCompletion?: MatchCompletionService,
    @Optional() private readonly nextOnPiste?: NextOnPisteService,
  ) {}

  // ── Get clock state ───────────────────────────────────────────────────────

  async getClockState(matchId: string): Promise<ClockState> {
    const { data: events, error } = await this.supabase.service
      .from('match_events')
      .select('id, type, reason, occurred_at, adjustment_ms')
      .eq('match_id', matchId)
      // `level_resolution` is how far down the phase's level-at-time chain the
      // bout has been taken: `computeClockState` counts it, and folds the time
      // a step of extra time gives. One query rather than two, on the read the
      // pad makes after every action.
      .in('type', [
        'start',
        'halt',
        'resume',
        'end',
        'reopen',
        'reset_clock',
        'adjust_time',
        'reset_match',
        'level_resolution',
        // Not a clock event either — it RESETS the chain, because each round of
        // a best-of match is its own bout and works the chain from the top.
        // Without it round 2 opened already in sudden death.
        'round_advance',
      ])
      .order('occurred_at', { ascending: true })
      .order('sequence', { ascending: true });

    if (error) throw databaseFailed('the read of match_events', error);

    return this.computeClockState(matchId, events ?? []);
  }

  // ── Clock action ──────────────────────────────────────────────────────────

  async clockAction(
    matchId: string,
    action: ClockAction,
    reason?: string,
    actor?: {
      userId?: string;
      staffAccountId?: string;
      canOverrideLocked?: boolean;
      canDiscardDependentResults?: boolean;
      /**
       * A step of another door that must never touch a completed bout (the round advance, the
       * series Halt after a round closes). Every action but End on a bout completed when this
       * reads it is refused with `bout_completed`, its result and its round kept.
       */
      keepsCompleted?: boolean;
    },
    discardDependents = false,
    /**
     * Of the server's own End or Halt: its time of the hit or the card that
     * decided the bout, when a tablet kept it in a queue (`scoredAtServer`).
     * The row is written there, not at the time the queue arrives.
     */
    causedAt?: string,
    sheetEnds?: SheetEnds,
  ): Promise<ClockState> {
    // The bout's row as the rules below read it.
    const row = await this.boutRow(matchId);
    // Before every other rule: the caller learns the bout was won, never a transition error.
    const completed = (row as { status?: string }).status === 'completed';
    if (completed && action !== 'end' && actor?.keepsCompleted) throw boutCompleted();
    if ((row as { locked_at?: string | null }).locked_at && !actor?.canOverrideLocked) {
      throw matchLocked();
    }
    // A bout waiting for a Fighter takes no Start (operator, 2026-11-24). This door answers no
    // press the server holds, so nothing saved is refused here.
    if (action === 'start') assertBothSides(sidesOf(row));

    // Get current state
    const current = await this.getClockState(matchId);

    // Validate transition
    const allowed = VALID_TRANSITIONS[current.status] ?? [];
    if (!allowed.includes(action)) {
      throw new BadRequestException({
        message:
          `Cannot ${action} clock when status is '${current.status}'. ` +
          `Allowed: ${allowed.length ? allowed.join(', ') : 'none'}`,
        code: CLOCK_STATUS_REFUSED_CODE,
      });
    }

    // Between two rounds of a best-of bout nobody fights: the clock does not
    // start there (operator, 2026-10-09). "Start round N+1" opens the round
    // first, and uses a Halt, a Reopen and a Reset only, which pass.
    if (
      (action === 'start' || action === 'resume') &&
      (row as { awaiting_round_advance?: boolean | null }).awaiting_round_advance
    ) {
      throw roundAwaitsAdvance();
    }
    // Once a level step is taken, a Reset would put regulation time back under a chain already
    // at its next step ("Reset + chain", 2026-10-16). "Start round N+1" resets after its own row,
    // which puts the chain back to the top first.
    if (action === 'reset_clock' && current.levelResolutionSteps > 0) {
      throw resetAfterLevelStep();
    }
    // Every refusal of this door has passed: an End asks the sheet first (`SheetEnds`).
    const sheet = action === 'end' && sheetEnds ? await sheetEnds(matchId) : 'unchanged';
    if (sheet === 'ended') return this.getClockState(matchId);
    const judged = judgedBout(row, sheet);

    // What ending the clock would do — resolved BEFORE the event row is
    // written, because it can refuse and a refusal must leave the timeline as
    // untouched as the row. `totalActiveMs` rather than `activeMs`: it includes
    // the interval still running, which is the elapsed time the referee is
    // looking at. See `endRefusal` for what a refusal says.
    const ending =
      action === 'end'
        ? timeLimitResult(judged, current.levelResolutionSteps, current.totalActiveMs)
        : null;
    if (ending && 'refuse' in ending) throw endRefusal(ending.refuse);

    // Four of the six actions write a non-completed status, and the transition
    // table above cannot see that: it is keyed on the clock status replayed from
    // `match_events`, and never reads `matches.status`. A bout completed without
    // an `end` event — every `PATCH /status` completion, every forfeit or point
    // cap on a clock that was never started — has clock status 'idle', so
    // 'start' is legal on it, and 'halt' and 'resume' after that. Only 'reopen'
    // looks like an un-completion; all four are one.
    //
    // Owned once, here, before the event row is written, so a refusal leaves the
    // timeline as well as the row untouched.
    const uncompletes = completed && action !== 'end' && action !== 'reset_clock';
    if (uncompletes) {
      await this.matchCompletion?.onMatchUncompleted(matchId, {
        actor,
        discardDependents,
        reason: reason ?? `clock ${action}`,
      });
    }

    const at = causedAt
      ? await placedInTimeline(this.supabase.service, matchId, Date.parse(causedAt))
      : undefined;
    return this.record(matchId, row, current, {
      action,
      reason,
      actor,
      ending,
      uncompletes,
      at,
    });
  }

  // ── A press sent late ─────────────────────────────────────────────────────

  /**
   * Take a Start, Halt, Resume or End a pad pressed earlier and sends now.
   * The order of the rules is the design, and `late-press.ts` says why:
   *
   *   1. A press the server holds is answered with the clock. No rule below may
   *      answer it: the pad reads a refusal as "never taken" and sends it for ever.
   *   2. An over Event refuses it with a new hit's refusal, and to everybody:
   *      the clock of an over Event was closed to a super admin too.
   *   3. A press that asks for the state the clock is in is done, and writes
   *      nothing (ruling 12). This is the common case: the hit at the cap ended
   *      the clock before the pad's own End arrived. Before the lock, because
   *      such a bout may be locked by then.
   *   4. The rules of `placeLatePress`, which says where the press goes.
   *   5. A level bout at its time. The End is judged on the time the clock had
   *      run WHEN IT WAS PRESSED.
   *
   * Two writers on one bout: another tablet, or the server's own End, can
   * write a row between these rules and the insert. The insert then fails on
   * the sequence's unique key, and EVERY rule is asked again on the new
   * timeline: the row that won may have ended the clock or the bout. A new
   * sequence alone would write a press nobody judged.
   */
  async latePress(
    matchId: string,
    action: PressAction,
    press: LatePress,
    actor?: ClockActor,
    sheetEnds?: SheetEnds,
  ): Promise<ClockState> {
    return againOnCollision(() => this.takePress(matchId, action, press, actor, sheetEnds));
  }

  private async takePress(
    matchId: string,
    action: PressAction,
    press: LatePress,
    actor?: ClockActor,
    sheetEnds?: SheetEnds,
  ): Promise<ClockState> {
    const db = this.supabase.service;
    if (await pressIsSaved(db, press.clientUuid))
      return this.finishSavedPress(matchId, action, press);
    // Before the reads that judge the press (S11): a row written meanwhile collides with it.
    const sequence = await nextSequence(db, matchId);
    const match = await this.boutRow(matchId);
    if (isOver(eventStatusOf(match))) throw eventResultsFrozen();

    const current = await this.getClockState(matchId);
    if (alreadyTrue(action, current.status)) return current;
    const at = await placeLatePress(db, {
      matchId,
      match,
      action,
      press,
      mayPassLock: actor?.canOverrideLocked === true,
      fits: (VALID_TRANSITIONS[current.status] ?? []).includes(action),
      clockStatus: current.status,
    });
    // Every refusal of a late press has passed (`placeLatePress`): an End asks the sheet first.
    const sheet = action === 'end' && sheetEnds ? await sheetEnds(matchId, at) : 'unchanged';
    if (sheet === 'ended') return this.getClockState(matchId);
    const judged = judgedBout(match, sheet);
    const ending =
      action === 'end'
        ? timeLimitResult(judged, current.levelResolutionSteps, elapsedAt(current, at))
        : null;
    if (ending && 'refuse' in ending) throw endRefusal(ending.refuse);
    const copy = action === 'start' ? startCopyOf(match, press, this.logger) : null;

    return this.record(matchId, match, current, {
      action,
      actor,
      ending,
      uncompletes: false,
      press: { clientUuid: press.clientUuid },
      copy,
      at,
      sequence,
    });
  }

  /**
   * The bout's row as a clock door reads it first (`BOUT_COLUMNS`). A blip is a fault (a 500 the
   * pad sends again), never "no such bout"; a bout that is not there is a 404.
   */
  private async boutRow(matchId: string): Promise<Record<string, unknown>> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(BOUT_COLUMNS)
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!data) throw matchNotFound();
    return data as unknown as Record<string, unknown>;
  }

  /**
   * A press sent again whose clock row is saved: the server finishes the bout write it missed.
   *
   * The row is written first and the bout after it. When the second write failed, the tablet got
   * an error and sent the press again, and the server answered it from the clock alone: an End
   * left the bout "running" under an ended clock, with no winner and no bracket move, for good; a
   * Start left it "scheduled", and every hit was held as a hit of a bout not started.
   *
   * Only while nothing since speaks for the bout: the press is the row the timeline ends with (a
   * forfeit's own End or a Reopen after it makes it history), no door put the bout back in play
   * after it (a correction, which writes no clock row, sets `back_in_play_at`), the bout is not
   * voided and its Event is not over. Any of those, and the bout is left as it reads. Never a row
   * taken back here: the saved row may be an old one, and the clock would lose it.
   */
  private async finishSavedPress(
    matchId: string,
    action: PressAction,
    press: LatePress,
  ): Promise<ClockState> {
    const db = this.supabase.service;
    const current = await this.getClockState(matchId);
    const last = await lastTimelineRow(db, matchId);
    if (!last || last.client_uuid !== press.clientUuid) return current;
    const { data, error } = await db
      .from('matches')
      .select(BOUT_COLUMNS)
      .eq('id', matchId)
      .maybeSingle();
    // A blip is a fault, never "nothing to finish": the resend would be answered "saved".
    if (error) throw databaseFailed('the read of matches', error);
    const match = data as unknown as Record<string, unknown> | null;
    if (!match || !savedPressSpeaksForBout(match, last.occurred_at)) return current;
    const at = last.occurred_at;
    if (action === 'end') {
      if (match['status'] === 'completed') return current;
      const ending = timeLimitResult(match, current.levelResolutionSteps, elapsedAt(current, at));
      if ('refuse' in ending) return current;
      const refusal = await this.completeOnEnd(matchId, match, current, ending, at);
      // The row stays (see above); the bout is left as the write that won it.
      if (refusal) this.logger.warn(`Match ${matchId}: saved End not finished: ${refusal.message}`);
    } else {
      const status = action === 'halt' ? 'paused' : 'running';
      if (match['status'] === status) return current;
      const copy = action === 'start' ? startCopyOf(match, press, this.logger) : null;
      if (copy) await this.startOnCopy(matchId, match, at, copy);
      else {
        const started = action === 'start' ? { started_at: at } : {};
        await this.writeIfNotCompleted(matchId, { status, ...started });
      }
    }
    return this.getClockState(matchId);
  }

  /**
   * A Start from a pad's queue that puts its bout on the copy of the rules its pad showed
   * (`startCopyOf`): `running` and the copy in ONE write, so a change of the Tournament's rules
   * that lands before it is undone, and one after it meets a bout started (the stamp moves only
   * `scheduled` bouts, 0229).
   *
   * A literal, with no spread, so `db-schema-conformance.test.ts` reads every column it names.
   * Only while the bout is not completed, as `writeIfNotCompleted`; false when the completion won.
   */
  private async startOnCopy(
    matchId: string,
    match: Record<string, unknown>,
    now: string,
    copy: MatchRulesetStamp,
  ): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .update({
        status: 'running',
        started_at: now,
        match_rules_id: copy.match_rules_id,
      })
      .eq('id', matchId)
      .neq('status', 'completed')
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`Clock row saved, bout ${matchId} not updated: ${error.message}`);
    if (data !== null && copy.match_rules_id !== match['match_rules_id']) {
      this.logger.warn(`Bout ${matchId}: kept the pad's copy ${copy.match_rules_id}`);
    }
    if (data !== null) this.nextOnPiste?.movedOn(matchId);
    return data !== null;
  }

  /**
   * Insert the clock row at the bout's next sequence.
   *
   * The error MUST be checked: an unchecked failed insert would return a
   * recomputed-but-unchanged clock with HTTP 200 — a silent no-op the operator
   * can't diagnose. A press sent late that loses its sequence, or its own id,
   * to another writer says so with `ClockRowCollided`: `latePress` asks again.
   */
  private async insertRow(matchId: string, step: ClockStep, at: string): Promise<number> {
    const sequence = step.sequence ?? (await nextSequence(this.supabase.service, matchId));
    const { error } = await this.supabase.service.from('match_events').insert({
      match_id: matchId,
      sequence,
      type: step.action,
      reason: step.reason ?? null,
      by_user_id: step.actor?.userId ?? null,
      staff_account_id: step.actor?.staffAccountId ?? null,
      occurred_at: at,
      ...(step.press ? { client_uuid: step.press.clientUuid } : {}),
    });
    if (!error) return sequence;
    if (step.press && error.code === UNIQUE_VIOLATION) throw new ClockRowCollided();
    throw databaseFailed('the write of match_events', error);
  }

  /**
   * Write what a clock row does to its bout. Checked: the row is saved by now,
   * and a lost update would leave the clock ended on a bout that still runs,
   * with every later send of that press answered "done".
   */
  private async writeBout(matchId: string, columns: Record<string, unknown>): Promise<void> {
    const { error } = await this.supabase.service.from('matches').update(columns).eq('id', matchId);
    if (error) throw new Error(`Clock row saved, bout ${matchId} not updated: ${error.message}`);
    this.tellWhoIsNext(matchId, columns);
  }

  /**
   * A bout that starts moves its piste on: the next one's Fighters are told (`NextOnPisteService`). Not a
   * Halt, a Resume or a Reopen: nobody becomes the next one, and a bout has one of each at every hit. Not
   * waited for.
   */
  private tellWhoIsNext(matchId: string, written: Record<string, unknown>): void {
    if ('started_at' in written) this.nextOnPiste?.movedOn(matchId);
  }

  /** Write the bout only while it is not completed; false when the completion won. */
  private async writeIfNotCompleted(
    matchId: string,
    columns: Record<string, unknown>,
  ): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .update(columns)
      .eq('id', matchId)
      .neq('status', 'completed')
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`Clock row saved, bout ${matchId} not updated: ${error.message}`);
    if (data !== null) this.tellWhoIsNext(matchId, columns);
    return data !== null;
  }

  /**
   * Put a bout in play (Start, Halt, Resume, or a Reopen that un-completes nothing) only while it
   * is not completed (`writeIfNotCompleted`). The race, named: the bout's status was read before the clock row, and a
   * closing hit, a forfeit, an End from another tablet or a PATCH can complete it in between.
   * Unguarded, the write left it running with its winner kept and its bracket already moved on.
   * The refusal is in the write itself, as `MatchesService.updateStatus` does (ruling 338). When
   * the completion won, the clock row just written is taken back, so a resend is judged afresh,
   * and the press meets the refusal a press sent late on a completed bout already meets.
   * A narrower window stays, named: a resend landing between the insert and the take-back is
   * answered "saved" by `pressIsSaved`. It heals: the take-back is a `match_events` change, which
   * the live views read again, and the bout is completed either way.
   */
  private async writeBoutInPlay(
    matchId: string,
    sequence: number,
    columns: Record<string, unknown>,
  ): Promise<void> {
    if (await this.writeIfNotCompleted(matchId, columns)) return;
    await takeBackRow(this.supabase.service, matchId, sequence, boutCompleted());
  }

  /** Write one clock row, and what it does to the bout. */
  private async record(
    matchId: string,
    match: Record<string, unknown>,
    current: ClockState,
    step: ClockStep,
  ): Promise<ClockState> {
    const { action, ending, uncompletes } = step;
    // The time of the row: now, or where a press sent late or the server's own is placed.
    const now = step.at ?? new Date().toISOString();
    const sequence = await this.insertRow(matchId, step, now);
    // Ruling 331 takes a bout out of `completed` on purpose; any other press puts in play only
    // a bout that is not completed when it is written.
    const inPlay = (columns: Record<string, unknown>) =>
      uncompletes
        ? this.writeBout(matchId, columns)
        : this.writeBoutInPlay(matchId, sequence, columns);

    // Ruling 331: out of `completed`, no result. An End read the old winner first.
    // And the mark of a bout put back in play, in the same write.
    // A series also gets back the round whose close ended it, as a Reopen does: kept closed, no
    // hit could close it again, and a later End completed the bout with no winner.
    const noResult = uncompletes
      ? {
          ...noResultColumns(),
          ...popClinchingRoundColumns(match),
          ...backInPlayColumns(now, match['back_in_play_at']),
        }
      : {};
    if (action === 'start' && step.copy) {
      // A Start from a pad's queue never un-completes (`takePress`): `noResult` is empty.
      if (!(await this.startOnCopy(matchId, match, now, step.copy))) {
        await takeBackRow(this.supabase.service, matchId, sequence, boutCompleted());
      }
    } else if (action === 'start' || action === 'resume') {
      const started = action === 'start' ? { started_at: now } : {};
      await inPlay({ status: 'running', ...started, ...noResult });
    } else if (action === 'halt') {
      await inPlay({ status: 'paused', ...noResult });
    } else if (action === 'end') {
      // Reset or put back in play since its read: not this End's bout any more.
      const refusal = await this.completeOnEnd(matchId, match, current, ending, now);
      if (refusal) await takeBackRow(this.supabase.service, matchId, sequence, refusal);
    } else if (action === 'reopen') {
      await inPlay(reopenColumns(match, uncompletes, now));
    }

    this.logger.log(`Match ${matchId}: clock ${action}`);
    return this.getClockState(matchId);
  }

  /**
   * Complete the bout an End ended: completed at `now`, with its two durations and its result.
   * Null when written, or when a completion won the bout meanwhile; the refusal, for the caller
   * to take the End's row back, when the bout was reset or put back in play since `match` was read.
   *
   * The races, named (S4b). The write asks for the status the door read (running and paused are
   * one: a Halt from another tablet changes nothing here) and for the mark it read
   * (`back_in_play_at`, which only a reset puts back to null). So:
   *   - a desk's Reopen, or the undo of the hit that ended the bout: the mark moved, refused;
   *   - a desk's Reset: the bout is "scheduled", refused. Unguarded, the End wrote the reset bout
   *     back as completed with the old winner, and moved its bracket on;
   *   - a closing hit, a forfeit or another tablet's End completes it: refused, and the End's row
   *     STAYS. That completion skipped its own End, as the clock already read ended: taken back,
   *     the clock ran on a completed bout for good. Unguarded, the End wrote its own winner over
   *     the one that won.
   */
  private async completeOnEnd(
    matchId: string,
    match: Record<string, unknown>,
    current: ClockState,
    ending: ClockStep['ending'],
    now: string,
  ): Promise<Error | null> {
    let finalActiveMs = current.activeMs;
    if (current.status === 'running' && current.runningFrom) {
      finalActiveMs += new Date(now).getTime() - new Date(current.runningFrom).getTime();
    }
    // From the origin of the pad's TOTAL TIME, not `matches.started_at`: the referee's clock
    // Reset starts it again, so the saved total is the one the referee saw (operator,
    // 2026-11-27). Null when the clock was reset and ended with no Resume between: no time ran.
    const durationTotalMs = current.startedAt
      ? new Date(now).getTime() - new Date(current.startedAt).getTime()
      : null;
    const write = this.supabase.service
      .from('matches')
      .update({
        status: 'completed',
        ended_at: now,
        duration_active_ms: finalActiveMs,
        ...(durationTotalMs !== null ? { duration_total_ms: durationTotalMs } : {}),
        ...(ending && 'complete' in ending ? ending.complete : {}),
      })
      .eq('id', matchId)
      .in('status', statusFamily(match['status']));
    const mark = match['back_in_play_at'];
    const { data, error } = await (
      typeof mark === 'string'
        ? write.eq('back_in_play_at', mark)
        : write.is('back_in_play_at', null)
    )
      .select('id')
      .maybeSingle();
    if (error) throw new Error(`Clock row saved, bout ${matchId} not updated: ${error.message}`);
    if (!data) return this.endLostTo(matchId, match['status']);
    // Ending the clock completes the match, so the bracket must advance here
    // too — this and the point-cap path in ScoringService are the only ways a
    // pad-scored match ever finishes. It can advance now: the update above
    // NAMES the leader, where it used to leave the winner null and strand
    // every time-limit bout in the bracket.
    await this.matchCompletion?.onMatchCompleted(matchId);
    return null;
  }

  /**
   * What won the bout over an End (`completeOnEnd`): a completion (null: the End's row stays and
   * stops the clock), a reset (`scored_before_reset`), or a put-back in play
   * (`pressed_before_reopen`).
   */
  private async endLostTo(matchId: string, readStatus: unknown): Promise<Error | null> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('status')
      .eq('id', matchId)
      .maybeSingle();
    // Not knowing what won, the row stays and the press is a fault: its resend finishes it
    // (`finishSavedPress`). Taken back, a completion that won would leave the clock running.
    if (error) throw new Error(`Bout ${matchId} changed under its End, not read: ${error.message}`);
    const status = (data as { status?: unknown } | null)?.status;
    // First: a row that stays on a completed bout does no harm, and stops its clock.
    if (status === 'completed') {
      this.logger.log(`Match ${matchId}: completed meanwhile, the End only stops the clock`);
      return null;
    }
    if (status === readStatus) return pressedBeforeReopen();
    return status === 'scheduled' ? scoredBeforeReset() : pressedBeforeReopen();
  }

  // ── Level at time ─────────────────────────────────────────────────────────

  /**
   * Take a LEVEL bout one step down its phase's chain of remedies: extra time,
   * then sudden death. `level-step.ts` owns the step, for a press of now and
   * for one a pad sends late (`late`), which is answered with the clock alone,
   * as a clock press sent late is.
   */
  advanceLevelResolution(
    matchId: string,
    actor?: LevelActor,
  ): Promise<{ applied: LevelStep; clock: ClockState }>;
  advanceLevelResolution(
    matchId: string,
    actor: LevelActor | undefined,
    late: LateLevelPress,
  ): Promise<ClockState>;
  advanceLevelResolution(
    matchId: string,
    actor?: LevelActor,
    late?: LateLevelPress,
  ): Promise<{ applied: LevelStep; clock: ClockState } | ClockState> {
    const deps = { db: this.supabase.service, clock: this };
    return late ? takeLevelStep(deps, matchId, actor, late) : takeLevelStep(deps, matchId, actor);
  }

  async adjustTime(
    matchId: string,
    adjustmentMs: number,
    reason?: string,
    actor?: { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean },
  ): Promise<ClockState> {
    const { data: match, error } = await this.supabase.service
      .from('matches')
      .select('id, locked_at')
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    if (!match) throw matchNotFound();
    if ((match as { locked_at?: string | null }).locked_at && !actor?.canOverrideLocked) {
      throw matchLocked();
    }
    const sequence = await nextSequence(this.supabase.service, matchId);
    // Same silent-no-op guard as clockAction: a failed insert must surface
    // as an error, not as an unchanged clock with HTTP 200.
    const { error: insertErr } = await this.supabase.service.from('match_events').insert({
      match_id: matchId,
      sequence,
      type: 'adjust_time',
      reason: reason ?? null,
      adjustment_ms: adjustmentMs,
      by_user_id: actor?.userId ?? null,
      staff_account_id: actor?.staffAccountId ?? null,
      occurred_at: new Date().toISOString(),
    });
    if (insertErr) throw databaseFailed('the write of match_events', insertErr);
    return this.getClockState(matchId);
  }

  // ── Compute clock state from events ──────────────────────────────────────

  computeClockState(matchId: string, rawEvents: TimelineRow[]): ClockState {
    const { clockRows, roundZeros, levelResolutionSteps } = clockTimeline(rawEvents);

    const events = clockRows.map((e) => ({
      id: e.id,
      type: e.type as ClockAction,
      occurredAt: e.occurred_at,
      reason: e.reason,
      adjustmentMs: e.adjustment_ms ?? null,
      ...(roundZeros.has(e.id) ? { opensRound: true as const } : {}),
    }));

    // The fold is the shared one: the pad replays the presses it still holds
    // by the same rules. It reads the round's zero from the same mark it returns.
    const { status, activeMs, runningFrom, startedAt } = foldClock(events);

    // Compute total including current running interval
    const totalActiveMs =
      status === 'running' && runningFrom
        ? activeMs + (Date.now() - new Date(runningFrom).getTime())
        : activeMs;

    return {
      matchId,
      status,
      activeMs,
      runningFrom,
      totalActiveMs,
      startedAt,
      levelResolutionSteps,
      events,
    };
  }
}

/** A row of the bout's timeline, as `getClockState` reads it. */
interface TimelineRow {
  id: string;
  type: string;
  reason: string | null;
  occurred_at: string;
  adjustment_ms?: number | null;
}

/**
 * The rows of the timeline that move the clock, and what the fold needs beside them.
 *
 * `levelResolutionSteps`: the level-at-time steps are counted while replaying. They share the
 * timeline and the query, and a step stays in the clock's rows: the one of extra time carries the
 * correction that gives the time (`level-step.ts`). Counting them here rather than in their own
 * read is also what keeps the ordered six-read queue in `clock-end-result.test.ts` intact.
 *
 * `roundZeros`: the `reset_clock` rows that put a new round to zero, not the referee's Reset. The
 * round keeps the bout's total time (`ClockMove.opensRound`, operator 2026-11-27).
 */
function clockTimeline(rawEvents: readonly TimelineRow[]) {
  const clockRows: TimelineRow[] = [];
  const roundZeros = new Set<string>();
  let roundOpening = false;
  let levelResolutionSteps = 0;
  for (const e of rawEvents) {
    if (e.type === 'level_resolution') levelResolutionSteps += 1;
    // Starting the next round of a best-of match puts the chain back to the
    // top: each round is its OWN bout, so it plays its own extra time and its
    // own sudden death. Dropped from `clockRows` rather than merely counted,
    // because `ClockAction` does not carry it and the pad's unified timeline
    // shows only what moved the clock — the clock is reset separately, by the
    // `reset_clock` row the advance writes after this one (`round-advance.ts`).
    if (e.type === 'round_advance') {
      levelResolutionSteps = 0;
      roundOpening = true;
      continue;
    }
    if (e.type === 'reset_clock' && roundOpening) roundZeros.add(e.id);
    // The round's zero is spent by its own reset, or by a press that runs the
    // clock: a round opened without one must not make a later Reset its own.
    if (e.type === 'reset_clock' || e.type === 'start' || e.type === 'resume') {
      roundOpening = false;
    }
    // A reset puts the bout back to unplayed, so the chain starts over too —
    // the same semantics the clock gets from replaying its own timeline.
    if (e.type === 'reset_match') levelResolutionSteps = 0;
    clockRows.push(e);
  }
  return { clockRows, roundZeros, levelResolutionSteps };
}

/**
 * The row an End judges: the one its door read, with the score the sheet's save just wrote laid
 * over it (`rescored`, ruling 1156). One snapshot, never a read again: the save changed only the
 * two scores (a bout it ended answers `ended`). Only the result is judged from it; the End's write
 * still asks for the status and the mark its door read (`completeOnEnd`). The race, named: a
 * desk's Reset that lands after the save meets that write, and the End is refused for what it is,
 * a press before the Reset (`scored_before_reset`). A read again took the reset row as the one to
 * judge, and could refuse for another reason (T14 review, Minor 1). The other race: a hit that
 * completes the bout after the save. The overlay is judged, not the completed row: the End's write
 * then loses to the completed bout, or, on a level or unfinished-time result, the End is refused
 * before it. Either way the hit ended the bout, and the End had nothing left to do.
 */
function judgedBout(
  read: Record<string, unknown>,
  sheet: 'unchanged' | { rescored: { red_score: number; blue_score: number } },
): Record<string, unknown> {
  return sheet === 'unchanged' ? read : { ...read, ...sheet.rescored };
}

/**
 * What a Reopen writes on its bout. It reverses a prior 'end': the clock goes back to halted with
 * the accumulated active time preserved (computeClockState reads the same event-sourced
 * timeline), and ended_at + locked_at are cleared so scoring can resume.
 */
function reopenColumns(
  match: Record<string, unknown>,
  uncompletes: boolean,
  now: string,
): Record<string, unknown> {
  const columns: Record<string, unknown> = {
    ...reopenedResultColumns(),
    locked_at: null,
    duration_total_ms: null,
  };
  // Best-of: pop the round that ended the series so it reopens for
  // correction. A series a forfeit ended keeps its closed rounds.
  const poppedRound = popClinchingRoundColumns(match);
  if (poppedRound) Object.assign(columns, poppedRound);
  // A Reopen on a bout that is not completed moves the clock alone, and
  // leaves no mark: the Reopen "Start round N+1" makes itself
  // (`round-advance.ts`), and the one a forfeit taken back makes on the clock
  // the forfeit ended (`reopenClockTakenBack`, fighter-bouts.ts).
  if (uncompletes) Object.assign(columns, backInPlayColumns(now, match['back_in_play_at']));
  return columns;
}
