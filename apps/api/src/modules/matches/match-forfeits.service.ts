import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import {
  COUNTED_FORFEIT_REASONS,
  forfeitOutcomeOf,
  isBlackCardReason,
  isOverrideReason,
  type BlackCardEffect,
  type ForfeitOutcome,
  type ForfeitReason,
} from '@myclash/rulesets';
import { asksInPhase, isPoolOrSwissPhase, type ForfeitRules } from '@myclash/types/forfeit-rules';
import { MATCH_ALREADY_CLOSED_CODE } from '@myclash/types/match-already-closed';
import { MATCH_HELD_BY_FORFEIT_CODE } from '@myclash/types/match-held-by-forfeit';
import { sideKey } from '@myclash/types/side-key';
import { blackCardEffectOf } from '../penalties/card-rules-pin';
import {
  cardAndForfeitRules,
  forfeitRulesRefusal,
  teamForfeitRules,
} from '../penalties/forfeit-rules-in-force';
import { SupabaseService } from '../supabase/supabase.service';
import {
  databaseFailed,
  isUniqueViolation,
  reportDatabaseFault,
} from '../../common/database-failed';
import { logReason, OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
// Value import ON PURPOSE — `import type` erases DI metadata and @Optional()
// silently injects undefined (see di-wiring.regression.test.ts).
import { MatchCompletionService } from '../phases/match-completion.service';
import { BracketAdvanceService } from '../phases/bracket-advance.service';
import { restampAfterInsert } from '../phases/match-ruleset';
import type { CreateMatchForfeitDto } from './dto/matches.dto';
import { ClockService } from './clock.service';
import {
  completeMatch,
  insertForfeit,
  matchSnapshot,
  readSheetAgain,
  reopenClockTakenBack,
  resolveScores,
  restoreMatchState,
  rulesetsOfBoutsPutBack,
  stampResultingState,
  winnerOf,
  type BoutDeps,
} from './fighter-bouts';
import { isOut } from './fighter-cause';
import {
  completeFromRecord,
  forfeitingSideOf,
  forfeitSideColumns,
  holdsResultOf,
  isTeamRecord,
  keptNoResult,
  repairTeamForfeit,
  TEAM_FIGHTER_PART,
  type ForfeitingSide,
} from './forfeit-side';
import {
  asClosed,
  closeReplaced,
  isReplaced,
  leftItsBout,
  replacedFighters,
  standingRecords,
  type StandingRecords,
} from './forfeit-replaced';
import { FighterStatusService, type SettleInput } from './fighter-status.service';
import { FrozenResultsGuard } from './frozen-results.guard';
import { forfeitEndReason } from './forfeit-end-reason';
import { hasBeenFought } from './fought-match';
import { recordedResultDiverged } from './recorded-result';
import { matchLocked } from './match-locked';
import { matchNotFound, notASide } from './pad-refusals';
import { isSideOfBout, sideKindsOf } from './named-side';
import { clearVoidThenFail, stampForfeitVoided } from './forfeit-void';
import { assertBoutStarted } from './bout-not-started';
import type { CorrectionRefusalCode } from './correction-outcome';
import { isSameDecision, isWinnerDecision, overrideOutcomeOf } from './winner-decision';
import { ScoringService } from './scoring.service';
import type { SideColumns } from './winner-columns';

/**
 * `canOverrideLocked` comes from `authorizeMatchScoring` and was being dropped
 * on the floor: the controller has always passed the full ScoringActor, and
 * this type simply did not declare the flag, so the lock could not be honoured
 * even in principle.
 */
type Actor = { userId?: string; staffAccountId?: string; canOverrideLocked?: boolean };
type Row = Record<string, unknown>;

/** The door a forfeit's after-write failures are reported under: the panel's, and a black card's. */
const FORFEIT_DOOR = 'matches/forfeit';

/** The unique index that lets a Match hold one live record at a time. */
const ONE_LIVE_RECORD = 'match_forfeits_one_active_per_match';

const heldByAnotherRecord = () =>
  new ConflictException({
    message:
      'This match already has a forfeit or override on record. Void it before recording another.',
    code: MATCH_HELD_BY_FORFEIT_CODE,
  });

/** The pad's words for "a later bout was fought from this result" (`correction-outcome.ts`). */
const LATER_BOUT_FOUGHT: CorrectionRefusalCode = 'correction_later_bout_fought';

/** What a forfeit did to its Fighter at its time (`match_forfeits.fighter_outcome`, 0240). */
type FighterOutcome = 'withdrawn' | 'disqualified' | null;

/**
 * What a new record belongs under: a live root forfeit or, with none, whatever else holds the
 * Fighter out with no live root — the hand, a black card, a confirmed review (rulings 118, 120).
 */
interface Inheritance {
  parentId: string | null;
  underOutStatus: boolean;
}

/**
 * `settledByCaller`: the take-back of a black card's forfeit, whose door settles the Fighter once
 * the card itself is voided. A settle here would read the card still live and forfeit the bout
 * just put back, for the door's own settle to bring it back again.
 */
export interface VoidOptions {
  settledByCaller?: boolean;
}

/** The place a reserve takes: a side of a first-round slot and of its bout. */
interface ReserveSeat {
  slotId: string;
  matchId: string;
  /** Each asked of its own row: a colour swap (0294) moves the bout's sides, not its slot's. */
  slotSide: 'registration_a_id' | 'registration_b_id';
  boutSide: 'red_registration_id' | 'blue_registration_id';
  forfeitingId: string;
}

/** What a write of a reserve's seat did: `unmatched` is no row, so nothing written. */
type SeatWrite = 'named' | 'unmatched' | 'failed';

/**
 * A voided bout takes no forfeit and no override. An override's whole purpose is a match that has
 * already ended, so `completed` is a reason to run it rather than to refuse it. A forfeit needs a
 * live bout.
 */
const isClosedTo = (match: Row, dto: CreateMatchForfeitDto): boolean =>
  match['status'] === 'voided' ||
  (match['status'] === 'completed' && !isOverrideReason(dto.reason));

/** A bracket phase: the bout's winner goes to the next bout it feeds. */
const isElimination = (phase: { type: string }) =>
  phase.type === 'single_elim' || phase.type === 'double_elim';

/**
 * A forfeit's own effect on its Fighter, stored once at its insert and read by the status settle.
 * None for an override (nobody forfeited), nor for a black card's forfeit its card sent (the card
 * is the cause, ruling 56, and the settle counts the cards). A black card forfeit recorded by hand
 * has no card: it stores what its card rule does (rulings 58, 82). A forfeit recorded under what
 * holds the Fighter out is one of its effects, so it withdraws nobody (rulings 89, 118, 120: the
 * Fighter's return frees them, 105), but one whose reason disqualifies still does (112).
 * "Disqualify after N" is never stored: the settle counts (ruling 80).
 */
function fighterOutcomeOf(
  reason: string,
  stored: string,
  canContinue: boolean | null,
  opts: { inherited: boolean; sentByItsCard: boolean },
): FighterOutcome {
  if (isOverrideReason(reason) || (isBlackCardReason(reason) && opts.sentByItsCard)) return null;
  if (stored === 'disqualified') return 'disqualified';
  return !opts.inherited && canContinue === false ? 'withdrawn' : null;
}

/**
 * The rules a forfeit is recorded by: the Tournament's forfeit rules of now and, for a black card,
 * what that card does. The card path reads both before it writes the card and hands them over.
 */
export interface ForfeitInForce {
  rules: ForfeitRules;
  cardEffect: BlackCardEffect | null;
}

/**
 * Where one live record sits in the cascade, computed on the READ.
 *
 * None of it is derivable from the record itself: `parent_forfeit_id` says a
 * parent exists, not whether that parent is still on record, and nothing on the
 * row counts the children a void would carry down. The organiser needs both to
 * be told the truth about what voiding this record does.
 */
export interface ForfeitCascadeContext {
  /**
   * `child` — this record was written under a withdrawal (auto-created by the
   * cascade, or re-recorded on a bout the organiser reopened).
   * `root` — this record withdrew the fighter and carries live children.
   * `standalone` — it closed nothing but its own bout.
   */
  role: 'root' | 'child' | 'standalone';
  /** Live children this void would carry down. */
  childCount: number;
  /** For a child: is the record that withdrew the fighter still on record? */
  parentActive: boolean;
}

@Injectable()
export class MatchForfeitsService {
  private readonly logger = new Logger(MatchForfeitsService.name);
  private readonly fighterStatus: FighterStatusService;

  constructor(
    private readonly supabase: SupabaseService,
    @Optional() private readonly matchCompletion?: MatchCompletionService,
    // Optional so direct `new MatchForfeitsService(supabase)` in tests still
    // works; in the app it's provided by MatchesModule (Supabase-only dep).
    @Optional() private readonly clock?: ClockService,
    @Optional() private readonly bracketAdvance?: BracketAdvanceService,
    @Optional() private readonly frozenResults?: FrozenResultsGuard,
    @Optional() private readonly scoring?: ScoringService,
    // REQUIRED, and last only because a required parameter cannot follow optional ones. The
    // `?:` shape keeps the class in `design:paramtypes` (a `T | undefined` type emits `Object`,
    // and Nest would then inject undefined into every `@Optional()` one above); Nest injects it
    // as it does every required dependency, and a hand construction without it throws here.
    fighterStatus?: FighterStatusService,
  ) {
    if (!fighterStatus) throw new Error('MatchForfeitsService needs the FighterStatusService');
    this.fighterStatus = fighterStatus;
  }

  /**
   * `causedAt`: of a black card a tablet kept in its queue, the server's time
   * of that card (`scoredAtServer`). The clock is ended there, not at the time
   * the queue arrives. A forfeit a person records has none: now.
   *
   * `inForce`: the rules the card path read before it wrote its card. A forfeit
   * recorded by hand reads them itself; an override reads none, as it states
   * the result.
   */
  async createForfeit(
    matchId: string,
    dto: CreateMatchForfeitDto,
    actor: Actor = {},
    causedAt?: string,
    inForce?: ForfeitInForce,
  ) {
    const match = await this.loadMatch(matchId);
    if (!match) throw matchNotFound();

    const side = forfeitingSideOf(dto);
    if (isWinnerDecision(dto)) {
      const saved = await this.decisionSentAgain(match, side, actor);
      if (saved) return saved;
      assertBoutStarted(match.status);
    }
    const wasCompleted = match.status === 'completed';
    if (isClosedTo(match, dto)) {
      return this.pressOnClosedBout(match, { side, actor, byCard: inForce !== undefined });
    }
    await this.assertWritable(matchId, match, side, actor);

    const phase = this.phase(match);
    const records = await this.recordsOf(match);
    // Judged by side (`sidesOf`) and kind: a team bout's Registration columns are both null.
    if (!isSideOfBout(sideKindsOf(match), side)) {
      return this.pressForAnotherSide(records.replaced, side, actor, inForce !== undefined);
    }
    await this.settleReplaced(records.replaced, side, actor);
    const active = this.repeatable(records.live, dto);
    if (active) {
      // A retry: its first send may have stopped after the record, before the bout or the settle.
      await this.repairRetry(active, side, actor, match);
      return active;
    }

    const rules = isOverrideReason(dto.reason)
      ? null
      : (inForce ?? (await this.handForfeitRules(phase.tournament_id, dto.reason, side)));
    const policy: ForfeitOutcome = rules
      ? forfeitOutcomeOf(rules.rules, dto.reason as ForfeitReason, phase.type)
      : overrideOutcomeOf(dto);
    const forfeitingSideId = side.id;
    const winnerSideId = winnerOf(match, forfeitingSideId, policy);
    // A team forfeits this Match only (call 1): no Fighter part.
    const { inheritance, canContinue, fighterOutcome } =
      side.kind === 'team'
        ? TEAM_FIGHTER_PART
        : await this.fighterPart(matchId, dto, side.id, phase, { policy, rules, inForce });
    const scores = resolveScores(match, forfeitingSideId, policy, dto.explicitScores);
    const now = new Date().toISOString();

    const forfeit = await this.insertForfeit({
      match_id: matchId,
      parent_forfeit_id: inheritance.parentId,
      under_out_status: inheritance.underOutStatus,
      tournament_id: phase.tournament_id,
      ...forfeitSideColumns(match, side, winnerSideId),
      reason: dto.reason,
      score_policy: policy.scorePolicy,
      forfeiting_score: scores.forfeitingScore,
      opponent_score: scores.opponentScore,
      can_continue: canContinue,
      fighter_outcome: fighterOutcome,
      auto_created: false,
      previous_match_state: matchSnapshot(match),
      note: dto.note ?? null,
      by_user_id: actor.userId ?? null,
      staff_account_id: actor.staffAccountId ?? null,
    });
    if (forfeit === 'another-came-first') return this.decisionRaced(match, side, actor, dto);

    // RESOLVED BEFORE THE BOUT IS COMPLETED, not after. Replacing a no-show with
    // a reserve means the bout has not happened — so the honest sequence is to
    // never complete it, rather than to complete it and write it back.
    //
    // It used to run after `completeMatch`, reading `status` off the snapshot
    // loaded at the top of this method. That made the guard `!== 'scheduled'`
    // read a value the row no longer held, and its remedy was to write the row
    // back to scheduled/0-0 — an un-completion that bypassed
    // `MatchCompletionService` entirely. Self-inverting within the request, so
    // never data loss, but it broke the invariant the un-completion owner now
    // assumes, and left a bout momentarily completed that never was.
    //
    // A team has no reserve to take its place (call 13): never asked for one.
    const replacementRegistrationId =
      phase.type === 'pool' || side.kind === 'team'
        ? null
        : await this.tryReplaceMainRoundOneFighter(match, side.id, dto.reason as ForfeitReason);

    if (!replacementRegistrationId) {
      await completeMatch(this.boutDeps, matchId, {
        winnerSideId,
        sides: match as SideColumns,
        scores,
        endReason: forfeitEndReason(dto.reason),
        endedAt: now,
        causedAt,
      });
    }

    // A pool match feeds no bracket slot, so a pool forfeit has no dependents
    // and this list stays empty. It used to hold the auto-forfeited CHILD match
    // ids — whose one reader is `assertNoneStarted`, whose started-set includes
    // 'completed', and the cascade had just completed every one of them. Every
    // cascading pool forfeit was therefore permanently unvoidable. The bouts a
    // withdrawal forfeits are EFFECTS of the Fighter's status, not dependents of
    // this record: they follow the status the settle below works out.
    const downstreamIds: string[] = [];
    if (phase.type !== 'pool') {
      downstreamIds.push(
        ...(await this.applyBracketOutcome(match, phase, forfeit.id as string, {
          wasCompleted,
          replacementRegistrationId,
        })),
      );
    }

    if (downstreamIds.length > 0) {
      const { error } = await this.supabase.service
        .from('match_forfeits')
        .update({ downstream_match_ids: downstreamIds, updated_at: now })
        .eq('id', forfeit.id as string);
      if (error) reportDatabaseFault('the write of match_forfeits', error, FORFEIT_DOOR);
    }

    // Last, once every branch above has had its say about the matches row.
    await this.orReported(matchId, 'the stamp of its result', () =>
      stampResultingState(this.supabase.service, forfeit.id as string, matchId),
    );

    // After every write of the door: a settle that fails leaves the forfeit whole, and is an error
    // (ruling 1212), so nobody takes the Fighter for settled; a second press repairs it. Its Pool
    // bouts follow the status, and the last Pool bout a forfeit ends fills the bracket (ruling
    // 109). A team's forfeit settles no status (its hand's, 1338): it hands its bout to the
    // completion owner itself (call 13), or the last Pool bout a team forfeit ends never closes it.
    if (side.kind === 'team') await this.handOnOrReported(matchId);
    else await this.settleFighterOf(forfeit, actor, phase);
    if (isWinnerDecision(dto)) {
      this.matchCompletion?.tellDecision(forfeit['id'] as string, 'decided');
    }
    return { ...forfeit, downstream_match_ids: downstreamIds };
  }

  /**
   * The same decision sent again: its answer was lost, or its send stopped before the bout was
   * completed. It is repaired as a forfeit's retry is, and answered with its record. Asked before
   * every refusal, a lock and a fought dependent among them: it writes only what its record decided.
   */
  private async decisionSentAgain(
    match: Row,
    side: ForfeitingSide,
    actor: Actor,
  ): Promise<Row | null> {
    const { live } = await this.recordsOf(match);
    if (!live || !isSameDecision(live, side.id)) return null;
    await this.repairRetry(live, side, actor, match);
    this.matchCompletion?.tellDecision(live['id'] as string, 'decided');
    return live;
  }

  /**
   * Another record of this Match was saved between the read above and the insert: the pad gave up on
   * a slow send and pressed again, or two tablets pressed at once. The same decision answers with that
   * record; anything else is the conflict a later send gets.
   */
  private async decisionRaced(
    match: Row,
    side: ForfeitingSide,
    actor: Actor,
    dto: CreateMatchForfeitDto,
  ): Promise<Row> {
    const saved = isWinnerDecision(dto) ? await this.decisionSentAgain(match, side, actor) : null;
    if (!saved) throw heldByAnotherRecord();
    return saved;
  }

  /**
   * A step after the record and its completed bout are saved (ruling 1205): its failure is logged
   * and reported, the forfeit stands and the door answers done. Thrown, the door answered 500 over
   * a saved forfeit, and its second press met "Match is already closed". NOT for `completeMatch`:
   * a bout still in play under its record is no success to answer. Nor for the status settle
   * (ruling 1212): a disqualification lost in silence is none either. A retry is not asked for, so
   * the step waits for the next door that runs it: a second press, a resent card. Answers whether
   * the step wrote something: not when it failed.
   */
  private async orReported(
    matchId: string,
    step: string,
    work: () => Promise<boolean>,
  ): Promise<boolean> {
    try {
      return await work();
    } catch (fault) {
      this.reportAfterRecord(matchId, step, fault);
      return false;
    }
  }

  private reportAfterRecord(matchId: string, step: string, fault: unknown): void {
    this.logger.error(`After the forfeit of bout ${matchId}, ${step} failed: ${logReason(fault)}`);
    captureApiException(fault, { door: FORFEIT_DOOR });
  }

  /** The bout handed to the completion owner, after the record. */
  private handOnOrReported(matchId: string): Promise<boolean> {
    return this.orReported(
      matchId,
      'the hand-on of its bout',
      async () => (await this.matchCompletion?.onMatchCompleted(matchId)) ?? false,
    );
  }

  /**
   * A Fighter's part of a forfeit: what it hangs under, whether the Fighter continues, and what it
   * does to them at its time. The forfeit rules can escalate the per-reason state to a
   * disqualification, resolved BEFORE canContinue, because a DQ implies the fighter cannot
   * continue (which in pools also auto-forfeits their remaining matches). A forfeit recorded
   * under what holds the Fighter out belongs to it, and is no new forfeit of the Fighter: it
   * escalates nothing (rulings 89, 118, 120). Nor does an override: nobody forfeited.
   */
  private async fighterPart(
    matchId: string,
    dto: CreateMatchForfeitDto,
    registrationId: string,
    phase: { tournament_id: string; type: string },
    decided: { policy: ForfeitOutcome; rules: ForfeitInForce | null; inForce?: ForfeitInForce },
  ) {
    const { policy, rules, inForce } = decided;
    const inheritance = await this.resolveInheritance(matchId, dto, registrationId, phase);
    const inherited = inheritance.parentId !== null || inheritance.underOutStatus;
    const reasonState = this.reasonState(
      dto.reason,
      policy.tournamentState,
      rules?.cardEffect ?? null,
    );
    const escalated =
      inherited || !rules
        ? { state: reasonState, stored: reasonState }
        : await this.escalateTournamentState(
            registrationId,
            matchId,
            phase.tournament_id,
            reasonState,
            rules.rules,
            dto.reason as ForfeitReason,
          );
    // Stored as `can_continue`: a later forfeit of this Fighter hangs off a record that took them
    // out, "after N" included (`resolveInheritance`). Their bouts follow their status.
    const canContinue = this.resolveCanContinue(escalated.state, dto.canContinue, phase.type);
    const fighterOutcome = fighterOutcomeOf(
      dto.reason,
      escalated.stored,
      this.resolveCanContinue(escalated.stored, dto.canContinue, phase.type),
      // `inForce` is handed over by the card path alone, which writes its card first.
      { inherited, sentByItsCard: inForce !== undefined },
    );
    return { inheritance, canContinue, fighterOutcome };
  }

  /**
   * The completion owner, which a team forfeit and its take-back hand their bout to (call 13).
   * Optional for the tests that build this service bare; absent, a team forfeit refuses before
   * its first write rather than skip the hand-on in silence.
   */
  private completionOrThrow(): MatchCompletionService {
    if (!this.matchCompletion) {
      throw new Error('A team forfeit hands its bout on: MatchCompletionService is not provided');
    }
    return this.matchCompletion;
  }

  /**
   * The one team repair (`repairTeamForfeit`): a bout still in play completed from its record, a
   * completed one stamped when its record kept no result, then the bout handed on. The forfeit
   * door's retries call it, and the card door's resend.
   */
  private async repairTeamForfeit(record: Row): Promise<boolean> {
    return repairTeamForfeit(this.boutDeps, this.completionOrThrow(), record);
  }

  /** What the card door's resend repairs of the live record its black card made, of either side. */
  async repairCardForfeit(record: Row, actor: Actor): Promise<void> {
    if (isTeamRecord(record)) {
      await this.repairTeamForfeit(record);
      return;
    }
    // A reserve has the Fighter's place: the record was never to complete the bout.
    if (isReplaced(record)) return this.sayReplaced(record['match_id']);
    const match = await this.loadMatch(record['match_id'] as string);
    if (!match) return;
    if (leftItsBout(record, match)) return void (await this.closeLeft(record));
    if (this.isRepairable(record, match)) await this.repairFighterForfeit(record, match, actor);
  }

  private sayReplaced(matchId: unknown): void {
    this.logger.log(
      `The forfeit of bout ${String(matchId)} completes nothing: its Fighter left the bout`,
    );
  }

  /**
   * The close a first send did not land (reported there, `applyBracketOutcome`): its Fighter is no
   * side of the bout any more, so the record is none of its live one. Which reserve closed it is
   * not known here. A failure is an error, sent again. Answers the record closed.
   */
  private async closeLeft(record: Row): Promise<Row> {
    this.sayReplaced(record['match_id']);
    const error = await closeReplaced(this.supabase.service, record['id'] as string, null);
    if (error) throw databaseFailed('the write of match_forfeits', error);
    return { ...record, replaced_at: new Date().toISOString() };
  }

  /** The standing records of the bout, a live one whose Fighter left it closed first. */
  private async recordsOf(match: Row): Promise<StandingRecords> {
    const records = await standingRecords(this.supabase.service, match['id'] as string);
    const { live, replaced } = records;
    if (!live || !leftItsBout(live, match)) return records;
    return { live: null, replaced: [...replaced, await this.closeLeft(live)] };
  }

  /**
   * The settle of the Fighters a reserve replaced on this bout, at every press on it: the one of the
   * first press may have failed, and a disqualification is never lost in silence (ruling 1212). Of
   * the side that pressed it is an error; of another it is reported, so that a closed record blocks
   * nobody's forfeit (ruling 1215). True when it moved the side that pressed.
   */
  private async settleReplaced(
    replaced: Row[],
    side: ForfeitingSide,
    actor: Actor,
  ): Promise<boolean> {
    let moved = false;
    for (const record of replaced) {
      const settle = async () => (await this.settleFighterOf(record, actor)).moved;
      if (record['forfeiting_registration_id'] === side.id) {
        if (await settle()) moved = true;
      } else
        await this.orReported(
          record['match_id'] as string,
          'the settle of a replaced Fighter',
          settle,
        );
    }
    return moved;
  }

  /**
   * A press for a side that is not on the bout. The Fighter a reserve replaced is settled; a settle
   * that moved them answers their record (ruling 1214: the press repaired its first send), but for a
   * black card, whose resend decides by its own rules.
   */
  private async pressForAnotherSide(
    replaced: Row[],
    side: ForfeitingSide,
    actor: Actor,
    byCard: boolean,
  ): Promise<Row> {
    const moved = await this.settleReplaced(replaced, side, actor);
    const own = replaced.find((record) => record['forfeiting_registration_id'] === side.id);
    if (own && moved && !byCard) return own;
    throw notASide(
      side.kind === 'team'
        ? 'The forfeiting team must be a side of the current match'
        : 'Forfeiting registration must belong to the current match',
    );
  }

  /**
   * Whether a live Fighter record is its bout's to repair: the bout in play, or completed and still
   * holding the record's result. A bout that ended otherwise, or voided, is left alone. A record its
   * Fighter left is none (`recordsOf`).
   */
  private isRepairable(record: Row, match: Row): boolean {
    if (match['status'] === 'voided') return false;
    return match['status'] !== 'completed' || holdsResultOf(match, record);
  }

  /**
   * A Fighter's forfeit a send cut short (rulings 1208, 1211), of a bout to repair
   * (`isRepairable`). The card door's resend and the forfeit door's retries ask it here. A bout
   * still in play is completed from its record. Then, as after a first send: handed on, stamped,
   * settled. A completed bout gets those too, as a team's does: its completion may have landed with
   * its answer lost, and no step after it ran. Each is safe to repeat. True when a step wrote
   * something, as a team's repair answers (ruling 1214).
   *
   * No mark says a step is missing: every retry runs them all. The settle works the status out from
   * what is live, so one already done moves nothing, and one that fails is an error, sent again
   * (ruling 1212); the other two are reported.
   *
   * THE RACE: a send still running between its record and the reserve it seats (`seatReserve`).
   * This one then completes the bout as forfeited, and the first seats nobody. The forfeit panel
   * holds its button while a press runs.
   */
  private async repairFighterForfeit(record: Row, match: Row, actor: Actor): Promise<boolean> {
    const matchId = record['match_id'] as string;
    const inPlay = match['status'] !== 'completed';
    const phase = this.phase(match);
    if (inPlay) await completeFromRecord(this.boutDeps, match, record);
    const handedOn = isElimination(phase) && (await this.handOnOrReported(matchId));
    const stamped =
      (inPlay || keptNoResult(record)) &&
      (await this.orReported(matchId, 'the stamp of its result', () =>
        stampResultingState(this.supabase.service, record['id'] as string, matchId),
      ));
    const { moved } = await this.settleFighterOf(record, actor, phase);
    return inPlay || handedOn || stamped || moved;
  }

  /**
   * What a retry repairs of its first send: the team repair when a live team record stands on the
   * bout. Else the repair of the Fighter's forfeit (ruling 1211); of a bout that is not to repair,
   * the settle of the Fighter whose record it is. The two repairs complete the bout through one
   * owner (`completeFromRecord`); a Fighter's settles too, and a Pool or Swiss bout is handed on
   * there. True when a repair wrote something. That settle alone is none (ruling 1214): the bout did
   * not end by its record.
   *
   * A repair runs for any live record, whichever side sent again, and a team's before the side
   * check of a closed bout. Safe: it writes only what that record already decided (completes a bout
   * still in play from it, stamps a missing result, hands the bout on), each step a no-op once
   * done, and the completion owner is safe twice. A resend names no new result, so the side that
   * sent it changes nothing the repair writes.
   */
  private async repairRetry(
    active: Row,
    side: ForfeitingSide,
    actor: Actor,
    match: Row,
  ): Promise<boolean> {
    if (isTeamRecord(active)) return this.repairTeamForfeit(active);
    if (this.isRepairable(active, match)) return this.repairFighterForfeit(active, match, actor);
    if (side.kind === 'registration') {
      await this.settleIfTheirs(active, side.id, actor, this.phase(match));
    }
    return false;
  }

  /**
   * A forfeit sent on a bout closed to one. A retry of one whose first send stopped after its
   * record is repaired; a repair that wrote something answers the record, as the first send would
   * have (ruling 1214). With nothing left to repair, or no live record, the bout is closed. So it is
   * for a bout that did not end by its record, for a voided one (an override's press comes here too),
   * and for a black card's own forfeit, whose resend decides by its own rules (1208 to 1210). Before
   * the lock, the freeze and the side check: a repair writes what its record already decided.
   *
   * THE RACE: two presses at once. Each repairs, each step is safe twice, and one that finds the
   * other's work done is refused.
   */
  private async pressOnClosedBout(
    match: Row,
    press: { side: ForfeitingSide; actor: Actor; byCard: boolean },
  ): Promise<Row> {
    const { live, replaced } = await this.recordsOf(match);
    const repaired = live && (await this.repairRetry(live, press.side, press.actor, match));
    await this.settleReplaced(replaced, press.side, press.actor);
    if (live && repaired && !press.byCard) return live;
    throw new BadRequestException({
      message: 'Match is already closed',
      code: MATCH_ALREADY_CLOSED_CODE,
    });
  }

  /**
   * The live record on this match, as a press over it takes it — or a conflict.
   *
   * A repeated FORFEIT stays idempotent: the pad can double-tap, and the second
   * press must not create a second row or error at the referee mid-bout.
   *
   * A repeated OVERRIDE must not be idempotent. Before overrides existed,
   * `assertWritable` refused a second attempt outright, so returning the
   * existing row was unreachable for anything a user could retry; admitting
   * completed matches turned it into a live trap that answered 201 and wrote
   * nothing — so correcting a mistyped score, or correcting a match that ended
   * in a real forfeit (the case migration 0177 exists for), silently did
   * nothing while the UI reported success.
   *
   * `match_forfeits_one_active_per_match` means a second row cannot be inserted
   * anyway, so the honest answer is a conflict that names the remedy — and
   * `GET /matches/:id/forfeit` plus the admin void button are what make that
   * remedy reachable. The one exception is the table's own decision (`decisionSentAgain`).
   */
  private repeatable(active: Row | null, dto: CreateMatchForfeitDto): Row | null {
    if (active && isOverrideReason(dto.reason)) {
      throw heldByAnotherRecord();
    }
    return active;
  }

  /**
   * The live forfeit/override on this match, or else the last one a reserve closed
   * (`replaced_at`), or null. A live one whose Fighter left the bout is answered closed too: its
   * close failed (`closeLeft`), and shown live it hid the form whose next press closes it.
   *
   * Exists so the organiser can SEE the record that a second attempt now
   * conflicts with, and void it. Without this read the 409 names a remedy
   * nothing in the product can reach — `PATCH /match-forfeits/:id/void` had no
   * caller in any app. A closed record conflicts with nothing, and can still be
   * what holds its Fighter out: its void is reached here too.
   */
  async getActiveForfeit(matchId: string): Promise<Row | null> {
    const { live, replaced } = await standingRecords(this.supabase.service, matchId);
    const active = live ? await this.asItsBoutHoldsIt(live) : replaced.at(-1);
    if (!active) return null;
    return { ...active, cascade: await this.cascadeContext(active) };
  }

  /** A live record, closed when its Fighter left the bout. */
  private async asItsBoutHoldsIt(live: Row): Promise<Row> {
    const bout = await this.lockAndSides(live['match_id'] as string);
    return bout && leftItsBout(live, bout) ? asClosed(live) : live;
  }

  /**
   * Where this record sits in the cascade — see `ForfeitCascadeContext`.
   *
   * Two cheap indexed reads, on the ORGANISER READ only: the write path reads
   * the records alone, so the pad's idempotency check and the override conflict
   * both cost exactly what they did before.
   */
  private async cascadeContext(forfeit: Row): Promise<ForfeitCascadeContext> {
    const parentId = (forfeit['parent_forfeit_id'] as string | null) ?? null;

    // Served by 0178's `match_forfeits_parent_forfeit_id_idx`.
    const { count, error } = await this.supabase.service
      .from('match_forfeits')
      .select('id', { count: 'exact', head: true })
      .eq('parent_forfeit_id', forfeit['id'] as string)
      .is('voided_at', null);
    // Read as none, a root told the organiser its void reopens no bout.
    if (error) throw databaseFailed('the read of match_forfeits', error);
    const childCount = count ?? 0;

    let parentActive = false;
    if (parentId) {
      const { data, error: parentError } = await this.supabase.service
        .from('match_forfeits')
        .select('voided_at')
        .eq('id', parentId)
        .maybeSingle();
      if (parentError) throw databaseFailed('the read of match_forfeits', parentError);
      const parent = data as Row | null;
      parentActive = !!parent && parent['voided_at'] == null;
    }

    return {
      role: parentId ? 'child' : childCount > 0 ? 'root' : 'standalone',
      childCount,
      parentActive,
    };
  }

  /**
   * What this new record belongs under: a live ROOT forfeit, or what else holds the Fighter out.
   *
   * The case: an injury withdraws a fighter mid-pool and their remaining bouts
   * are forfeited because they are out. The organiser voids ONE of those to put
   * that bout back on, and a fresh forfeit is written on it later (ruling 89).
   * Without this the new row is a root of its own, so voiding the injury no
   * longer brings it back (ruling 105) and the fighter returns carrying an F
   * that names a withdrawal nothing points at. The organiser's hand, a black
   * card, a confirmed review — whatever holds the Fighter out with no live root —
   * leave nothing to hang off: the new row is marked as under the Fighter's out status
   * (rulings 118, 120), and the Fighter's return brings it back.
   *
   * Keyed on THIS BOUT: it held a bout forfeited because the Fighter was out,
   * live or voided. Not on the Pool: a forfeit the Fighter really chose later in
   * the Pool, on a bout the withdrawal never closed (one running then), is a
   * forfeit of its own and counts.
   *
   * Read PRESENT STATE for the root, never the void history. A root that was
   * voided and re-recorded is a DIFFERENT row, and it is the new one that has
   * the fighter withdrawn. Never a bout forfeited because the Fighter was out
   * (`auto_created`), nor a record under the out status: those are effects, not roots.
   */
  private async resolveInheritance(
    matchId: string,
    dto: CreateMatchForfeitDto,
    registrationId: string,
    phase: { tournament_id: string },
  ): Promise<Inheritance> {
    const none: Inheritance = { parentId: null, underOutStatus: false };
    // NEVER for an override. An override asserts the bout WAS fought and the
    // result was X; hanging it off a withdrawal would let voiding that
    // withdrawal erase a result an organiser stated. Nor for a black card: the
    // card is a cause of its own, which voiding the withdrawal must not erase.
    if (isOverrideReason(dto.reason) || isBlackCardReason(dto.reason)) return none;
    const db = this.supabase.service;
    const readFailed = (what: string, error: { message: string }) =>
      new Error(`${what} of match ${matchId} could not be read: ${error.message}`);
    const forfeitedHere = await db
      .from('match_forfeits')
      .select('id')
      .eq('match_id', matchId)
      .eq('forfeiting_registration_id', registrationId)
      .eq('auto_created', true)
      .limit(1);
    if (forfeitedHere.error) throw readFailed('The forfeits', forfeitedHere.error);
    if ((forfeitedHere.data ?? []).length === 0) return none;

    const roots = await db
      .from('match_forfeits')
      .select('id')
      .eq('tournament_id', phase.tournament_id)
      .eq('forfeiting_registration_id', registrationId)
      // Roots a person wrote, and only a record that actually withdrew the
      // fighter — a one-bout forfeit closed nothing else and adopts nothing.
      .is('parent_forfeit_id', null)
      .eq('auto_created', false)
      .eq('under_out_status', false)
      .eq('can_continue', false)
      .is('voided_at', null)
      .neq('match_id', matchId)
      .order('created_at', { ascending: false })
      .limit(1);
    if (roots.error) throw readFailed('The withdrawals', roots.error);
    const root = (roots.data ?? [])[0] as Row | undefined;
    if (root) return { parentId: root['id'] as string, underOutStatus: false };
    return { parentId: null, underOutStatus: await this.heldOut(registrationId) };
  }

  /**
   * Something holds the Fighter out of the Tournament: the status the last settle worked out
   * (0240). With no live root, that is the hand, a black card, a confirmed review, or another
   * cause no root stands for.
   *
   * THE RACES: read outside the settle's row lock. (1) Two doors at once: this one reads "out",
   * the door that brings the Fighter back settles "in" before this record is written; this door's
   * own settle then works out "in", and its reconcile voids the record just written and puts its
   * bout back (0241's hand read had the same window). (2) A door that changed a cause and whose
   * settle failed (a 5xx; its retry settles) leaves the status behind its causes, and a forfeit
   * recorded before that retry is marked by the old status: the hand's own column never lagged
   * (the settle writes it), a card or a review can. Both accepted: rare, and the organiser sees
   * the bout's result.
   */
  private async heldOut(registrationId: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select('status')
      .eq('id', registrationId)
      .maybeSingle();
    if (error)
      throw new Error(`Registration ${registrationId} could not be read: ${error.message}`);
    return isOut(((data as Row | null)?.['status'] as string | undefined) ?? '');
  }

  /**
   * Undo a forfeit or override: restore the result it replaced.
   *
   * Everything the WRITE half refuses, this half must refuse too. It did not,
   * and that only became reachable when this endpoint gained its first caller:
   * a completed event's freeze and a locked match both stopped the recording
   * and neither stopped the undoing, so the same organiser who could not write
   * an override could erase a published one.
   *
   * And it must undo the same things the write DID. Advancement is the one
   * that bites: a bracket forfeit sends the winner into the next round, and
   * restoring the match here left them there — then the replayed bout could
   * never re-advance, because `advanceFromSlot` fills a downstream side only
   * while it is null. The bracket would silently keep the loser of the replay.
   *
   * NOT ROUTED THROUGH `MatchCompletionService.onMatchUncompleted`, deliberately
   * rather than by omission, so the question does not get re-opened. This path
   * restores a PREVIOUS state, which for an override is itself `completed` with
   * a winner — so it re-advances (`readvanceIfDecided`) exactly where the owner
   * would revert. The owner would also refuse through the whole dependent
   * closure, where this has its own narrower and already-tested guard in
   * `assertNoneStarted` over the bouts it feeds, read when it runs. Consolidating would change
   * behaviour and buy nothing; only `stampVoided` is shared, via
   * `forfeit-void.ts`.
   *
   * THE RACE (G2.1, ruling 1145): two writers on one bout, this take-back and a
   * black card's resend (`forfeitOnResend`). The resend completes a
   * bout still in play from a live record of its card, and stops when a forfeit
   * of the bout was taken back since the card. So the record is voided BEFORE
   * the bout is put back: no moment shows a bout back in play under a live
   * record, and a resend that lands between the two writes finds the take-back
   * and stops. A put-back that fails clears the void again before its error
   * goes on (`clearVoidThenFail`): while the void stood the bout still held its
   * result, so a resend in that moment stopped; cleared, the record is live
   * over its completed bout, and the next try of either door runs the whole
   * take-back again (the organiser's button, and the pad's resend of a black
   * card's undo, which looks for a live forfeit). A clear that fails too is a
   * database failure in our words; the record then stays voided over a bout
   * that holds its result, and an organiser resets that bout.
   *
   * Left open, no lock spanning the reads: a resend that read the record live
   * before the void and reads the bout after the put-back completes it again;
   * and one that read it live hands the bout on (`onMatchCompleted`, in
   * `repairTeamForfeit`) between the clear of the fed slots and the put-back,
   * filling again the slot the clear emptied.
   */
  async voidForfeit(forfeitId: string, actor: Actor = {}, opts: VoidOptions = {}) {
    const forfeit = await this.standingForfeit(forfeitId, actor, opts);
    const matchId = forfeit['match_id'] as string;
    // A team's take-back hands its bout back itself: refused before any write when it cannot.
    if (isTeamRecord(forfeit)) this.completionOrThrow();
    const alone = await this.recordVoidedAlone(forfeit, await this.assertVoidable(matchId, actor));
    if (alone) return this.voidRecordAlone(alone, actor, opts);

    // The bouts this one feeds, read now (ruling 1205), never the list the record stored: a read
    // that failed after the forfeit left that list empty, and the guard would then see nothing.
    const downstreamIds = (await this.bracketAdvance?.findDownstreamMatchIds(matchId)) ?? [];
    await this.assertNoneStarted(
      downstreamIds,
      'Cannot void forfeit after a dependent match has started',
    );

    const previousMatch = (forfeit['previous_match_state'] as Row | null) ?? {};
    // Every read that can fail comes BEFORE the first write.
    const rulesets = await rulesetsOfBoutsPutBack(this.supabase.service, [
      { match_id: matchId, previous_match_state: previousMatch },
    ]);

    // Un-advance BEFORE restoring the match, while the winner this forfeit
    // propagated is still on the row that names it — `downstreamSlots` reads the
    // match to resolve its slot. Clearing the fed sides is what lets the replayed
    // bout advance its real winner. Skipped for a pool match, which feeds none.
    // (The header says why this is hand-rolled rather than routed through the owner.)
    await this.bracketAdvance?.clearDownstreamOf(matchId);

    // Voided BEFORE the bout is put back: the race with a team card's resend (header).
    const updated = await stampForfeitVoided(this.supabase.service, forfeitId, actor);
    // A failed put-back clears the void: the next try, of either door, runs again (header).
    await restoreMatchState(this.supabase.service, matchId, previousMatch, rulesets).catch(
      clearVoidThenFail(this.supabase.service, forfeitId),
    );
    await this.readvanceIfDecided(matchId, previousMatch);

    await reopenClockTakenBack(this.boutDeps, matchId, previousMatch);
    await readSheetAgain(this.boutDeps, matchId, previousMatch);
    // The bout put back reads its copy before its write (R3).
    if (rulesets.size > 0)
      await restampAfterInsert(this.supabase.service, { matchId }, this.logger);
    // The status follows what is still live: no status this record found is written back, and
    // the Fighter's Pool bouts follow it. When the Fighter comes back in, the bouts forfeited
    // because they were out come back with them; while another cause holds them out, those bouts
    // stay forfeited. Last, so a settle that fails leaves the take-back whole; its retry settles.
    const settled = await this.afterTakeBack(forfeit, actor, opts);
    return { ...(updated ?? {}), cascaded_forfeit_count: settled?.broughtBack ?? 0 };
  }

  /**
   * The record a take-back names, when its bout is left alone: a reserve closed it, or the bout was
   * fought since (`foughtOver`). Null when its bout is to be put back. One whose close failed is
   * closed first: voided live, it stops the reserve's card sent again (ruling 1111).
   */
  private async recordVoidedAlone(forfeit: Row, bout: Row | null): Promise<Row | null> {
    if (isReplaced(forfeit)) return forfeit;
    if (bout && leftItsBout(forfeit, bout)) return this.closeLeft(forfeit);
    return (await this.foughtOver(forfeit)) ? forfeit : null;
  }

  /**
   * The take-back of a record whose bout is left alone, and what it feeds with it: the bout is a
   * reserve's, or was fought since under a record its send cut short. The record no longer holds its
   * Fighter out, and the settle says what does. No bout is said put back.
   */
  private async voidRecordAlone(forfeit: Row, actor: Actor, opts: VoidOptions) {
    const updated = await stampForfeitVoided(this.supabase.service, forfeit['id'] as string, actor);
    const settled = await this.afterTakeBack(forfeit, actor, opts, false);
    return { ...(updated ?? {}), cascaded_forfeit_count: settled?.broughtBack ?? 0 };
  }

  /**
   * What follows a take-back's writes. A Fighter's record: the status settle, unless the caller
   * settles (`settledByCaller`). A team's: no settle (a team's forfeit settles no status), and its
   * bout goes back to the completion owner whatever the caller says (call 13), as the settle would
   * hand it. A bout the take-back left alone (`putBack`) is handed to neither. A retry does not
   * know of one its record did not close: it says the bout put back, which reads the bout as it is.
   */
  private async afterTakeBack(
    forfeit: Row,
    actor: Actor,
    opts: VoidOptions,
    putBack = !isReplaced(forfeit),
  ) {
    if (isTeamRecord(forfeit)) {
      if (putBack) await this.completionOrThrow().onBoutPutBack(forfeit['match_id'] as string);
      return null;
    }
    if (opts.settledByCaller) return null;
    return this.settleFighterOf(forfeit, actor, undefined, putBack);
  }

  /** The record a take-back names, when it still stands. */
  private async standingForfeit(forfeitId: string, actor: Actor, opts: VoidOptions): Promise<Row> {
    const { data, error } = await this.supabase.service
      .from('match_forfeits')
      .select('*')
      .eq('id', forfeitId)
      .maybeSingle();
    // Read as "not found", a blip was a 404: a verdict that dropped the pad's undo of a black card.
    if (error) throw databaseFailed('the read of match_forfeits', error);
    if (!data) throw new NotFoundException(`Forfeit ${forfeitId} not found`);
    const forfeit = data as Row;
    if (forfeit['voided_at']) {
      // A retry of a take-back whose first send stopped after the stamp, before the settle.
      await this.afterTakeBack(forfeit, actor, opts);
      throw new BadRequestException('Forfeit is already voided');
    }
    return forfeit;
  }

  /**
   * The status settle of a record's Fighter, after its own write; their Pool and Swiss bouts follow
   * it. A Pool or Swiss bout the record completed is handed to the completion owner after them
   * (ruling 109), by its unit: its Swiss round, else its Pool phase. A bout its take-back put back
   * is forfeited again by the other Fighter on it, when they are out.
   */
  private settleFighterOf(
    forfeit: Row,
    actor: Actor,
    completedIn?: { id: string; type: string; swissRoundId: string | null },
    putBack = false,
  ) {
    const completedBout =
      completedIn && isPoolOrSwissPhase(completedIn.type)
        ? {
            matchId: forfeit['match_id'] as string,
            unitId: completedIn.swissRoundId ?? completedIn.id,
          }
        : undefined;
    const input: SettleInput = {
      registrationId: forfeit['forfeiting_registration_id'] as string,
      tournamentId: forfeit['tournament_id'] as string,
      actor: { userId: actor.userId, staffAccountId: actor.staffAccountId },
      completedBout,
      boutsPutBack: putBack ? [forfeit['match_id'] as string] : undefined,
    };
    return this.fighterStatus.settle(input);
  }

  /** The settle of a retry, when the live record on its bout is this Fighter's. */
  private async settleIfTheirs(
    active: Row,
    registrationId: string,
    actor: Actor,
    phase: { id: string; type: string; swissRoundId: string | null },
  ): Promise<void> {
    if (active['forfeiting_registration_id'] !== registrationId) return;
    await this.settleFighterOf(active, actor, phase);
  }

  private get boutDeps(): BoutDeps {
    return {
      db: this.supabase.service,
      clock: this.clock,
      scoring: this.scoring,
      logger: this.logger,
    };
  }

  /**
   * Re-propagate a restored result that was already decided.
   *
   * The clear above un-advanced whoever the voided record sent through, and on
   * the normal path nothing needs to put anyone back: the bout returns to
   * un-completed, gets replayed, and completion advances the real winner. But
   * voiding an OVERRIDE on a match that had been completed by play restores a
   * finished result with a winner, and that path never re-advances — so the
   * downstream slot stayed empty and the bracket stalled on a result it already
   * had. Advancement fills a side only while it is null, which is exactly what
   * the clear just made it.
   */
  private async readvanceIfDecided(matchId: string, previous: Row): Promise<void> {
    const winnerSideId = sideKey(
      previous['winner_registration_id'] as string | null | undefined,
      previous['winner_team_id'] as string | null | undefined,
    );
    if (previous['status'] !== 'completed' || winnerSideId === null) return;
    await this.matchCompletion?.onMatchCompleted(matchId);
  }

  /**
   * Every reason this write can be refused before anything is inserted, on a bout not closed to it
   * (`isClosedTo`, `pressOnClosedBout`), but for a side that is none of the bout's
   * (`pressForAnotherSide`).
   *
   * The lock and freeze checks are NOT inherited from the sibling write paths —
   * they have to be stated here. Every other writer on a match enforces them
   * (`clock.service.ts`, `matches.service.ts`, `penalties.service.ts`), and the
   * omission was harmless only while this service could not touch a completed
   * match. An override targets exactly the completed matches that auto-lock
   * stamps and that a finished event freezes, so without these two an
   * auto-locked result could be rewritten by a PIN scorer who cannot void a
   * single exchange on the same bout, and a frozen event could be edited
   * around the exchange-edit-request review that exists to record such changes.
   */
  private async assertWritable(
    matchId: string,
    match: Row,
    side: ForfeitingSide,
    actor: Actor,
  ): Promise<void> {
    // A team forfeit hands its bout on itself (call 13): refused before any write when it cannot.
    if (side.kind === 'team') this.completionOrThrow();
    // `loadMatch` selects *, so locked_at is already on the row — no extra read.
    if (match['locked_at'] && !actor.canOverrideLocked) {
      throw matchLocked();
    }
    await this.frozenResults?.assertResultMutationAllowed(matchId, actor.userId);
    if (match['status'] === 'completed') await this.assertNoStartedDependents(matchId);
  }

  /**
   * Refuse an override once the old result has been built on.
   *
   * Voiding already refuses this — restoring a superseded winner would leave
   * the bracket describing a match that never happened. Overriding a COMPLETED
   * match rewrites the same winner, so it owes the same guard; without it the
   * two halves of one rule disagreed, and only the reversible half enforced it.
   *
   * Dependents come from BracketAdvanceService, which resolves them with the
   * ref algebra advancement itself uses.
   */
  private async assertNoStartedDependents(matchId: string): Promise<void> {
    const downstreamIds = (await this.bracketAdvance?.findDownstreamMatchIds(matchId)) ?? [];
    await this.assertNoneStarted(
      downstreamIds,
      'Cannot override a result after a dependent match has started',
      LATER_BOUT_FOUGHT,
    );
  }

  /**
   * The write-half guards, applied to the undo.
   *
   * Symmetry is the rule: a result an actor may not write is a result they may
   * not erase either. `assertWritable` reads the match row it already has;
   * this one has to fetch it, which is why the two are not one function.
   * Answers the bout it read.
   */
  private async assertVoidable(matchId: string, actor: Actor): Promise<Row | null> {
    await this.frozenResults?.assertResultMutationAllowed(matchId, actor.userId);
    const bout = await this.lockAndSides(matchId);
    if (bout?.['locked_at'] && !actor.canOverrideLocked) throw matchLocked();
    return bout;
  }

  /** The bout of a record: its lock and its sides, or null when it is gone. */
  private async lockAndSides(matchId: string): Promise<Row | null> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('locked_at, red_registration_id, red_team_id, blue_registration_id, blue_team_id')
      .eq('id', matchId)
      .maybeSingle();
    // Read as "not locked", a blip let a PIN scorer take back a result the lock holds.
    if (error) throw databaseFailed('the read of matches', error);
    return (data as Row | null) ?? null;
  }

  /**
   * Whether the bout moved off what this record produced, under a record that kept no result: its
   * take-back then leaves the bout alone.
   *
   * `assertVoidable` asks whether the ACTOR may void. This asks whether there is
   * still the same thing to void. A bout whose send stopped before it was
   * completed is fought under its record to a finish of its own, so no
   * status-shaped check notices. Restoring `previous_match_state` over it writes
   * the pre-forfeit snapshot straight over a real played result and the scores
   * are gone. The result is the fight's, so it stands and the record alone is
   * voided, as the status reconcile does (`putBackOutRecord` of `out-bouts.ts`).
   * Refused, a record that put its Fighter out had no end: a Reset and a Reopen
   * refuse it too (`assertForfeitsVoidableHere`).
   *
   * A record that kept its result completed its bout, and putting a COMPLETED
   * bout back in play voids its live record, or refuses (a reset, a Reopen, a
   * correction). One door moves a bout off a kept result and asks no record:
   * `PATCH /matches/:id/status`, which can write another winner over a completed
   * bout (0186's header names it). No screen calls it. Refused rather than
   * guessed at.
   *
   * THE RACE: a Reopen or a Reset of that bout between this read and the stamp. It leaves the
   * record voided, as the Reopen would, and the bout as the Reopen left it.
   */
  private async foughtOver(forfeit: Row): Promise<boolean> {
    const matchId = forfeit['match_id'] as string;
    const moved = await recordedResultDiverged(this.supabase.service, matchId, forfeit);
    if (moved !== true) return false;
    if (keptNoResult(forfeit)) return true;
    throw new BadRequestException(
      'Cannot void this record — the match has been replayed since it was created',
    );
  }

  /**
   * Refuse when any of these bouts has been fought.
   *
   * Routed through `hasBeenFought` rather than spelling the statuses again, and
   * excluding voided at the query the way its two other callers do — a voided
   * bout carries no live result, so it is not a reason to refuse.
   *
   * Both changes are answer-preserving: 'voided' was never in the status set
   * this used, and `started_at` cannot disagree with the status test on a row
   * this codebase can write. See the note in fought-match.ts.
   */
  private async assertNoneStarted(
    matchIds: string[],
    message: string,
    code?: string,
  ): Promise<void> {
    if (matchIds.length === 0) return;
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('id, status, started_at')
      .in('id', matchIds)
      .not('status', 'eq', 'voided');
    // Read as "none fought", a blip let a void or an override rewrite a result built on.
    if (error) throw databaseFailed('the read of matches', error);
    const started = (data ?? []).some((row) =>
      hasBeenFought(
        String((row as Row)['status']),
        ((row as Row)['started_at'] as string | null) ?? null,
      ),
    );
    if (started) throw new BadRequestException(code ? { message, code } : message);
  }

  /**
   * The bracket half of a forfeit, once the replacement question is settled.
   *
   * The replacement is decided by the caller BEFORE the bout is completed — see
   * `createForfeit` — so by here it is a fact, not a branch to evaluate. When
   * one applies the bout was never completed, so there is nothing to advance and
   * nothing downstream: close the record by the reserve (ruling 1215) and stop. A
   * close that fails is reported. An organiser reads the record as closed on the
   * Match page, and the next press on the bout (`recordsOf`), the resend of its
   * card or its Void closes it.
   */
  private async applyBracketOutcome(
    match: Row,
    phase: { type: string },
    forfeitId: string,
    ctx: { wasCompleted: boolean; replacementRegistrationId: string | null },
  ): Promise<string[]> {
    if (ctx.replacementRegistrationId) {
      const error = await closeReplaced(
        this.supabase.service,
        forfeitId,
        ctx.replacementRegistrationId,
      );
      if (error) reportDatabaseFault('the write of match_forfeits', error, FORFEIT_DOOR);
      return [];
    }

    // Overriding a completed bracket match changes who advanced. Advancement
    // fills a downstream side only while it is null — the property that makes it
    // idempotent — so without clearing first, re-advancing is a silent no-op and
    // the bracket keeps carrying the previous winner.
    if (ctx.wasCompleted) await this.bracketAdvance?.clearDownstreamOf(match['id'] as string);

    const downstreamIds: string[] = [];
    if (isElimination(phase)) await this.handOnOrReported(match['id'] as string);

    // The matches this one FEEDS — resolved after advancement has filled them,
    // by the same ref algebra advancement used. This used to push the match's
    // OWN id, which made `downstream_match_ids` a list containing self: void
    // then handed it to a started-check whose set includes 'completed', and
    // completeMatch had just set this very match to completed. Every bracket
    // forfeit and every bracket override was therefore permanently unvoidable
    // — the guard fired on the match being voided. The list is the record's
    // own: the take-back reads the fed bouts again when it runs.
    downstreamIds.push(...(await this.fedBoutsOrReported(match['id'] as string)));
    return downstreamIds;
  }

  /**
   * The bouts this one feeds, for the forfeit's record. Read after the forfeit and its bout are
   * saved (ruling 1205): a read that fails is logged and reported, the record keeps an empty list,
   * and the door answers done. Thrown, it answered 500 over a saved forfeit, and the forfeit
   * panel's second press met "Match is already closed". Nothing trusts the list: the take-back
   * reads the fed bouts again when it runs (`voidForfeit`).
   */
  private async fedBoutsOrReported(matchId: string): Promise<string[]> {
    try {
      return (await this.bracketAdvance?.findDownstreamMatchIds(matchId)) ?? [];
    } catch (fault) {
      this.reportAfterRecord(matchId, 'the read of the bouts it feeds', fault);
      return [];
    }
  }

  private async tryReplaceMainRoundOneFighter(
    match: Row,
    forfeitingRegistrationId: string,
    reason: ForfeitReason,
  ): Promise<string | null> {
    // Replacing a no-show with a reserve is a FORFEIT remedy: "the bout never
    // started, so the empty slot gets the next fighter in". An override states
    // what a bout's result WAS — substituting a different fighter would discard
    // the correction being written, and `voidForfeit` never reverts
    // `bracket_slots`, so the reserve would stay in the bracket even after a
    // void.
    if (isOverrideReason(reason)) return null;
    // `match` is the row as it stands NOW: the caller resolves this before
    // completing the bout, so `scheduled` genuinely means unplayed rather than
    // "unplayed a moment ago, according to a snapshot".
    if (match['status'] !== 'scheduled' || !match['bracket_slot_id']) return null;

    // Read after the record is written (ruling 1162): a read that fails is reported, and the bout
    // is forfeited with no reserve. Thrown, it left a live record over a bout never completed.
    const { data: slot, error } = await this.supabase.service
      .from('bracket_slots')
      .select(
        'id, phase_id, round, source_a_type, source_b_type, registration_a_id, registration_b_id',
      )
      .eq('id', match['bracket_slot_id'] as string)
      .maybeSingle();
    if (error) {
      reportDatabaseFault('the read of bracket_slots', error, FORFEIT_DOOR);
      return null;
    }
    const bracketSlot = slot as Row | null;
    if (!bracketSlot || bracketSlot['round'] !== 1) return null;
    if (
      bracketSlot['source_a_type'] === 'winner_of' ||
      bracketSlot['source_b_type'] === 'winner_of'
    ) {
      return null;
    }

    const replacementId = await this.findNextReplacementRegistration(
      this.phase(match).tournament_id,
      bracketSlot['phase_id'] as string,
    );
    if (!replacementId) return null;

    const names = (row: Row, column: string) => row[column] === forfeitingRegistrationId;
    const seat: ReserveSeat = {
      slotId: bracketSlot['id'] as string,
      matchId: match['id'] as string,
      slotSide: names(bracketSlot, 'registration_a_id') ? 'registration_a_id' : 'registration_b_id',
      boutSide: names(match, 'red_registration_id')
        ? 'red_registration_id'
        : 'blue_registration_id',
      forfeitingId: forfeitingRegistrationId,
    };
    return (await this.seatReserve(seat, replacementId)) ? replacementId : null;
  }

  /**
   * The reserve in the place of the Fighter who forfeits, on the bout then on its slot: false when
   * it could not be, and the bout is then forfeited with no reserve. The fighter, and nothing else:
   * the bout is never completed by now, so there is nothing to put back but the names.
   *
   * The bout decides, so it is written first: the slot never names a reserve its bout does not hold
   * (the reserve would be sent on as the loser of a bout they never fought).
   *
   * Every write replaces one named Fighter by another (`nameOnBout`, `nameOnSlot`), so it never
   * takes a place another request gave: the reserve only where the Fighter who forfeits still is, a
   * put-back only where THIS reserve is. A write whose answer was lost may have landed, so the one
   * that failed is put back, with the bout before it; a put-back that finds nothing to undo writes
   * nothing. The slot is put back only when its own write failed: a bout's failure never touched it.
   *
   * THE RACE: a second send of the forfeit completes the bout between the record and this seat
   * (`repairFighterForfeit`). Only a bout still waiting to be fought takes the reserve. A second send
   * between the two writes meets a bout its Fighter left, and closes the record (`recordsOf`): a slot
   * that then refuses the reserve puts the Fighter back on the bout under it, and the bout is
   * forfeited with no live record. Left open:
   * - a second send that read the bout before this seat and completes it after it, two writes a few
   *   milliseconds apart: the reserve's bout is then completed as forfeited, its loser the reserve.
   *   A completion conditional on the Fighter's side would close it;
   * - two no-shows pressed on two pistes within the same moments: each reads the slots before the
   *   other's seat is written, so both name the same reserve. Each write guards its own bout, so the
   *   reserve sits on two bouts, and the organiser sets one of the two slots by hand;
   * - a bout started between the bout's write and its put-back keeps the reserve's name;
   * - the API restarted between the two writes: the bout holds the reserve and its slot still names
   *   the Fighter who left. The bout decides who lost it (`BracketAdvanceService`); the bracket
   *   shows the Fighter until an organiser sets the slot, and filling the bracket again writes the
   *   slot's Fighter back on the bout.
   */
  private async seatReserve(seat: ReserveSeat, reserveId: string): Promise<boolean> {
    const { forfeitingId } = seat;
    const onBout = await this.nameOnBout(seat, forfeitingId, reserveId);
    if (onBout === 'unmatched') {
      await this.sayWhyNotSeated(seat.matchId);
      return false;
    }
    if (onBout === 'named') {
      const onSlot = await this.nameOnSlot(seat, forfeitingId, reserveId);
      if (onSlot === 'named') return true;
      // Its slot names another: a write we did not make, so not ours to undo.
      if (onSlot === 'unmatched') this.reportNoRow('the write of bracket_slots');
      else await this.nameOnSlot(seat, reserveId, forfeitingId);
    }
    await this.nameOnBout(seat, reserveId, forfeitingId);
    return false;
  }

  /**
   * No row of the bout took the reserve. A bout no longer waiting to be fought is the race above:
   * logged in our words. Anything else (deleted, its side renamed, still waiting as far as the read
   * says, or not read) is not explained by it: reported.
   */
  private async sayWhyNotSeated(matchId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('status')
      .eq('id', matchId)
      .maybeSingle();
    const status = (data as Row | null)?.['status'];
    if (typeof status === 'string' && status !== 'scheduled') {
      this.logger.warn(`No reserve was seated on bout ${matchId}: it no longer waits to be fought`);
      return;
    }
    if (error) reportDatabaseFault('the read of matches', error, FORFEIT_DOOR);
    this.reportNoRow('the write of matches');
  }

  /** A write the database took, and that matched no row: no error of its own to report. */
  private reportNoRow(what: string): void {
    this.logger.error(`${what} matched no row`);
    captureApiException(new OwnWordsError(`${what}: no row matched`), { door: FORFEIT_DOOR });
  }

  /**
   * One Fighter for another on a side of the slot, where `fromId` still is. A write that fails is
   * reported (1205).
   */
  private async nameOnSlot(seat: ReserveSeat, fromId: string, toId: string): Promise<SeatWrite> {
    const { data, error } = await this.supabase.service
      .from('bracket_slots')
      .update({ [seat.slotSide]: toId })
      .eq('id', seat.slotId)
      .eq(seat.slotSide, fromId)
      .select('id');
    return this.seatWritten('the write of bracket_slots', data, error);
  }

  /** The same on the bout, which must still wait to be fought. */
  private async nameOnBout(seat: ReserveSeat, fromId: string, toId: string): Promise<SeatWrite> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .update({ [seat.boutSide]: toId, updated_at: new Date().toISOString() })
      .eq('id', seat.matchId)
      .eq(seat.boutSide, fromId)
      .eq('status', 'scheduled')
      .select('id');
    return this.seatWritten('the write of matches', data, error);
  }

  private seatWritten(
    what: string,
    data: unknown[] | null,
    error: { code?: string } | null,
  ): SeatWrite {
    if (error) {
      reportDatabaseFault(what, error, FORFEIT_DOOR);
      return 'failed';
    }
    return (data ?? []).length > 0 ? 'named' : 'unmatched';
  }

  private async findNextReplacementRegistration(
    tournamentId: string,
    phaseId: string,
  ): Promise<string | null> {
    // Read after the record is written, as the slot above: a read that fails is reported, and no
    // reserve is named. Read as "no slot holds anyone", it named a Fighter already in the bracket.
    const { data: slots, error } = await this.supabase.service
      .from('bracket_slots')
      .select('registration_a_id, registration_b_id')
      .eq('phase_id', phaseId);
    if (error) {
      reportDatabaseFault('the read of bracket_slots', error, FORFEIT_DOOR);
      return null;
    }
    // A Fighter a reserve replaced is in no slot any more, and is no reserve.
    const replaced = await replacedFighters(this.supabase.service, tournamentId);
    if (replaced.error) {
      reportDatabaseFault('the read of match_forfeits', replaced.error, FORFEIT_DOOR);
      return null;
    }
    const used = new Set<string>(replaced.ids);
    for (const slot of slots ?? []) {
      const row = slot as Row;
      if (typeof row['registration_a_id'] === 'string') used.add(row['registration_a_id']);
      if (typeof row['registration_b_id'] === 'string') used.add(row['registration_b_id']);
    }

    const { data: registrations, error: registrationsError } = await this.supabase.service
      .from('registrations')
      .select('id, status, seed, bib_number')
      .eq('tournament_id', tournamentId)
      .in('status', ['registered', 'checked_in', 'done'])
      .order('seed', { ascending: true, nullsFirst: false });
    if (registrationsError) {
      reportDatabaseFault('the read of registrations', registrationsError, FORFEIT_DOOR);
      return null;
    }

    for (const registration of registrations ?? []) {
      const row = registration as Row;
      const id = row['id'] as string;
      if (!used.has(id)) return id;
    }
    return null;
  }

  /**
   * The rules a forfeit recorded by hand is recorded by, in one read of the
   * Tournament's card rules: its forfeit rules and, for a black card, what that
   * card does (rulings 58, 82). Stored rules that do not parse refuse it, worded.
   *
   * A team's are its penalty ruleset's own and nothing else (`teamForfeitRules`, call 1).
   */
  private async handForfeitRules(
    tournamentId: string,
    reason: string,
    side: ForfeitingSide,
  ): Promise<ForfeitInForce> {
    const db = this.supabase.service;
    try {
      const forfeitRules =
        side.kind === 'team'
          ? await teamForfeitRules(db, tournamentId)
          : (await cardAndForfeitRules(db, tournamentId)).forfeitRules;
      const cardEffect = isBlackCardReason(reason) ? blackCardEffectOf(forfeitRules, reason) : null;
      return { rules: forfeitRules, cardEffect };
    } catch (error) {
      throw forfeitRulesRefusal(error);
    }
  }

  /**
   * What the forfeit's reason does to the Fighter. A black card's is its card
   * rule's, never the scoring rules' (rulings 54, 58 and 82): 'tournament'
   * disqualifies, 'match' and 'none' end the bout only.
   */
  private reasonState(
    reason: string,
    policyState: string,
    cardEffect: BlackCardEffect | null,
  ): string {
    if (!isBlackCardReason(reason)) return policyState;
    return cardEffect === 'tournament' ? 'disqualified' : 'match_only';
  }

  /**
   * Apply the forfeit rules' two escalations to a forfeit's resulting state.
   *
   * - `disqualifyBeforeFirstBout` — "a forfeit before the 1st bout
   *   disqualifies". A registration id is tournament-scoped, so counting that
   *   fighter's completed matches needs no tournament filter.
   * - `disqualifyAfter` — "Disqualify after N forfeits". Counts the forfeits the
   *   Fighter chose: no black card, and no bout under what held them out — as the
   *   status settle counts (0242).
   *
   * A black card escalates neither (ruling 56). Counted before the new forfeit
   * row is inserted, hence the `+ 1`.
   *
   * `state` drives today's Pool cascade; `stored` is what the record keeps as its own effect
   * (`fighter_outcome`). The 1st escalation is stored; the 2nd never is: the status settle counts
   * the live forfeits every time, so a void counts again (ruling 80).
   */
  private async escalateTournamentState(
    registrationId: string,
    matchId: string,
    tournamentId: string,
    state: string,
    rules: ForfeitRules,
    reason: ForfeitReason,
  ): Promise<{ state: string; stored: string }> {
    const kept = { state, stored: state };
    if (state === 'disqualified') return kept;
    // The Fighter did not choose a black card: its own rule says what it does.
    if (isBlackCardReason(reason)) return kept;

    if (rules.disqualifyBeforeFirstBout) {
      const { count, error } = await this.supabase.service
        .from('matches')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'completed')
        .neq('id', matchId)
        .or(`red_registration_id.eq.${registrationId},blue_registration_id.eq.${registrationId}`);
      // Read as none, a blip disqualified a Fighter who had fought.
      if (error) throw databaseFailed('the read of matches', error);
      if ((count ?? 0) === 0) return { state: 'disqualified', stored: 'disqualified' };
    }

    const threshold = rules.disqualifyAfter;
    if (threshold !== 'off') {
      const { count, error } = await this.supabase.service
        .from('match_forfeits')
        .select('id', { count: 'exact', head: true })
        .eq('tournament_id', tournamentId)
        .eq('forfeiting_registration_id', registrationId)
        .in('reason', COUNTED_FORFEIT_REASONS)
        // The bouts under what held the Fighter out, forfeited with it or recorded again since,
        // are its effects, not forfeits (rulings 56, 89, 118 and 120). A bout taken out under
        // the hand, a card or a review hangs off no record: `auto_created` names it.
        .is('parent_forfeit_id', null)
        .eq('auto_created', false)
        .eq('under_out_status', false)
        .is('voided_at', null);
      // Read as none, a blip counted the Fighter's forfeits from zero.
      if (error) throw databaseFailed('the read of match_forfeits', error);
      if ((count ?? 0) + 1 >= threshold) return { state: 'disqualified', stored: state };
    }

    return kept;
  }

  /**
   * A rule that asks takes the answer on a Pool or Swiss bout only (ruling 76). On a bracket bout
   * the Fighter continues in the Tournament, and no status is written.
   */
  private resolveCanContinue(
    state: string,
    input: boolean | undefined,
    phaseType: string,
  ): boolean | null {
    if (state === 'ask') return asksInPhase(phaseType) ? (input ?? true) : true;
    if (state === 'match_only') return true;
    return false;
  }

  private async insertForfeit(row: Row): Promise<Row | 'another-came-first'> {
    const { data, error } = await insertForfeit(this.supabase.service, row);
    if (isUniqueViolation(error, ONE_LIVE_RECORD)) return 'another-came-first';
    if (error) throw databaseFailed('the write of match_forfeits', error);
    return data ?? row;
  }

  /** Read before any write. Read as none, a blip was a 404 "Match not found". */
  private async loadMatch(matchId: string): Promise<Row | null> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('*, phases(id, type, tournament_id, config_json)')
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of matches', error);
    return (data as Row | null) ?? null;
  }

  /** The bout's phase, and its Swiss round when it has one (`loadMatch` selects `*`). */
  private phase(match: Row) {
    const phase = Array.isArray(match['phases']) ? match['phases'][0] : match['phases'];
    return {
      ...(phase as { id: string; type: string; tournament_id: string }),
      swissRoundId: (match['swiss_round_id'] as string | null | undefined) ?? null,
    };
  }
}
