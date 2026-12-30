import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SupabaseService } from '../supabase/supabase.service';
import { ROUND_CODE_INPUTS, roundCodeOrNull } from '../matches/round-code.helper';
// Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
import { BracketAdvanceService } from './bracket-advance.service';
import { PhasesService } from './phases.service';
import { SwissAdvanceService } from '../swiss/swiss-advance.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { NextOnPisteService } from '../../workers/next-on-piste.service';
import { NotificationSchedulerService } from '../../workers/notification-scheduler.worker';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { captureApiException } from '../../common/observability/sentry';
import { logReason, unreadable } from '../../common/log-reason';
import { tellBracketNotFilled } from './bracket-not-filled-notice';
import { tellWinnerDecision, type DecisionNews } from './winner-decision-notice';
import { FrozenResultsGuard, type ExchangeEditRequestRow } from '../matches/frozen-results.guard';
import { clearDependentPairing, dependentClosure, type DependentBout } from './bracket-dependents';
import { restampAfterInsert } from './match-ruleset';
import { revertMatchToUnplayed } from './revert-match';
import { tournamentFormatOf } from '@myclash/types/tournament-format';
import {
  assertForfeitsVoidableHere,
  readActiveForfeits,
  voidForfeitRecords,
  type ActiveForfeitRecord,
} from '../matches/forfeit-void';
import { databaseFailed } from '../../common/database-failed';

/** Who is asking, and what they have already agreed to lose. */
export interface UncompleteOptions {
  actor?: {
    userId?: string;
    staffAccountId?: string;
    /** Granted only by `authorizeMatchOrganizer` — org editor, admin or owner. */
    canDiscardDependentResults?: boolean;
  };
  /** The organiser has been shown the fought dependents and wants them wiped. */
  discardDependents?: boolean;
  /** Recorded on each reverted bout's `match_events` row. */
  reason?: string;
}

/**
 * The single owner of "a match just completed".
 *
 * A match can complete down four different paths — `PATCH /matches/:id/status`,
 * the ruleset engine closing on the point cap, the clock's `end` action, and a
 * forfeit — and each one needs the same side effects: advance the bracket,
 * (for a pool match) try to auto-populate the bracket now the pools may be
 * finished, and (for a Swiss match) pair the next round if this one just
 * closed.
 *
 * Wiring those by hand at each call site kept going wrong, silently, because a
 * missing call looks like nothing at all:
 *   - advancement was wired ONLY to the status endpoint and forfeits, so a
 *     bracket scored on the pad never advanced its winner;
 *   - after that was fixed, the auto-populate sibling sitting on the very next
 *     line was still missed, so scoring the last pool match on the pad left the
 *     bracket empty.
 *
 * Both are the same defect: side effects owned by call sites rather than by the
 * event. This service exists so there is exactly ONE thing to call.
 * `di-wiring.regression.test.ts` asserts every completion path calls it;
 * `match-completion.service.test.ts` asserts it then performs BOTH side effects.
 *
 * Deliberately a leaf: it depends on BracketAdvanceService and PhasesService and
 * nothing depends back on it. It cannot live on MatchesService, which already
 * injects ScoringService — injecting MatchesService into scoring would close a
 * cycle.
 */
@Injectable()
export class MatchCompletionService {
  private readonly logger = new Logger(MatchCompletionService.name);

  constructor(
    private readonly supabase: SupabaseService,
    // NOT @Optional(), unlike its siblings. The other three degrade to a missing
    // side effect; this one degrades to a freeze that stops existing, which is
    // the worst shape a guard can take. It is reachable from here only because
    // FrozenResultsModule is a leaf — see its header.
    private readonly frozenResults: FrozenResultsGuard,
    @Optional() private readonly bracketAdvance?: BracketAdvanceService,
    @Optional() private readonly phases?: PhasesService,
    @Optional() private readonly swissAdvance?: SwissAdvanceService,
    @Optional() private readonly tournamentCompletion?: TournamentCompletionService,
    // Ruling 1176: who tells the organisers of a bracket that could not fill itself, and the
    // domain its link names.
    @Optional() private readonly notifications?: NotificationSchedulerService,
    @Optional() private readonly config?: ConfigService,
    @Optional() private readonly nextOnPiste?: NextOnPisteService,
  ) {}

  /**
   * Run every side effect a completed match owes. Safe to call more than once
   * for the same match: advancement only fills slot sides that are still null,
   * and populateBracket's own gate makes a repeat a no-op.
   *
   * Never throws — a completion side effect must not fail the write that
   * triggered it (an exchange, a clock action, a status change).
   *
   * True when a step moved something: a repeat that finds it all done answers false, and so does
   * a step that failed. The forfeit door's second press reads it (ruling 1214).
   */
  async onMatchCompleted(matchId: string): Promise<boolean> {
    const moved = [
      await this.advance(matchId),
      // Before the populate: it is what closes the round, and the bracket seeds from a Swiss phase
      // whose rounds are all closed. Run after, the last Swiss bout never filled the bracket.
      await this.maybeAdvanceSwiss(matchId),
      await this.maybePopulateBracket(matchId),
      // After the advance: a bout whose result asks for a grand-final reset has made it by now, so
      // the Tournament is not "finished" while that reset is still to fight.
      await this.maybeCompleteTournament(matchId),
    ];
    // Last: the next bout of the piste may have got its Fighters from this one.
    this.pistesMoveOn([matchId]);
    return moved.includes(true);
  }

  /**
   * These bouts are over, or wait again: who is next on their pistes is told (`NextOnPisteService`). Not waited for:
   * this runs inside the pad's save (hard rule 3). A Fighter or a team who goes out hands every bout they
   * forfeited here: `onMatchCompleted` runs once per Pool then, and the bouts are on several pistes.
   */
  pistesMoveOn(matchIds: readonly string[]): void {
    if (matchIds.length > 0) this.nextOnPiste?.movedOn(...matchIds);
  }

  /**
   * Ruling 892, S4: a Tournament whose format has its last part over completes by itself, and a
   * completed one that a correction or a put-back gave a bout to fight runs again.
   */
  private async maybeCompleteTournament(matchId: string): Promise<boolean> {
    if (!this.tournamentCompletion) return false;
    try {
      const tournamentId = await this.tournamentOfMatch(matchId);
      if (!tournamentId) return false;
      return await this.tournamentCompletion.settleAfterBout(tournamentId);
    } catch (err) {
      this.logger.warn(`Tournament completion after match ${matchId} failed: ${describe(err)}`);
      return false;
    }
  }

  /** Ruling 892: a bout reopened in a completed Tournament runs it again, while its Event is live. */
  private async maybeReopenTournament(matchId: string): Promise<void> {
    if (!this.tournamentCompletion) return;
    try {
      const tournamentId = await this.tournamentOfMatch(matchId);
      if (tournamentId) await this.tournamentCompletion.reopenForBoutUndone(tournamentId);
    } catch (err) {
      this.logger.warn(`Tournament reopen after match ${matchId} failed: ${describe(err)}`);
    }
  }

  private async tournamentOfMatch(matchId: string): Promise<string | null> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('phases!inner(tournament_id)')
      .eq('id', matchId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    const embed = (data as { phases?: unknown } | null)?.phases;
    // Many-to-one embeds are objects; normalize defensively (embed-flip gotcha).
    const phase = (Array.isArray(embed) ? embed[0] : embed) as { tournament_id?: string } | null;
    return phase?.tournament_id ?? null;
  }

  /**
   * The mirror: a match STOPPED being completed, so everything its result
   * produced has to stop standing.
   *
   * Advancement writes a downstream side only while it is null — the property
   * that makes re-advancing idempotent — so a stale side is permanent. Undo the
   * bout and nothing corrects it: replay it, let the other fighter win, and the
   * next round still carries the first one. Silently, for the rest of the event.
   *
   * THE ERROR CONTRACT IS DELIBERATELY THE OPPOSITE OF ITS SIBLING.
   * `onMatchCompleted` must never throw, because a side effect must not fail the
   * write that triggered it. This one MUST be able to refuse: a caller that
   * swallows a failure here leaves the bracket describing a match that did not
   * happen, which is worse than the write not going through. Call it BEFORE the
   * status write, so a refusal leaves nothing half-done — there is no
   * transaction through supabase-js, and ordering is the whole guarantee.
   *
   * THREE OUTCOMES.
   *   - No dependent has been fought: clear and return. Nothing is lost.
   *   - A dependent has been fought, `discardDependents` not set: refuse, naming
   *     the count. The caller is expected to have shown the operator the
   *     pre-flight first.
   *   - A dependent has been fought and an authorised organiser said yes: those
   *     bouts are reverted to unplayed too, deepest round first, and go back on
   *     the schedule to be re-fought. Completing this match again refills them
   *     through the ordinary advance path.
   *
   * WHAT IT DELIBERATELY DOES NOT DO. It never deletes a bout. The grand-final
   * reset is the one row created on demand rather than at generation time, and
   * `retractGrandFinalReset` removes it when a re-completion flips the result to
   * a winners-bracket win. Doing that here as well would hard-delete a reset
   * that was actually played, taking its exchanges, penalties and events with it
   * through ON DELETE CASCADE. Clearing is enough: the row survives as an empty
   * scheduled bout and the completion path decides its fate.
   */
  async onMatchUncompleted(matchId: string, opts: UncompleteOptions = {}): Promise<void> {
    // Once, on the root. The guard is per EVENT — it walks match → phase →
    // tournament → event — and every dependent is in the same phase, so asking
    // per bout would be 5N sequential reads for one answer. It also throws, and
    // a throw from inside the revert loop leaves a half-applied cascade.
    await this.frozenResults.assertResultMutationAllowed(matchId, opts.actor?.userId);

    const dependents = await dependentClosure(this.supabase.service, matchId);
    const fought = dependents.filter((bout) => bout.hasBeenFought);
    const reverted = fought.flatMap((bout) => (bout.matchId ? [bout.matchId] : []));
    const touched = [matchId, ...reverted];

    const forfeits = await this.assertUncompletionAllowed(matchId, touched, fought, opts);

    const closed: ExchangeEditRequestRow[] = [];
    try {
      await this.revertFought(fought, opts, closed);
      await this.clearFedSides(matchId, fought, dependents);

      // LAST. Not-yet-done is exactly today's behaviour — the F stands and the row
      // still says completed — so a crash before this leaves the safest partial
      // state there is, and a re-run converges because `MatchesService.uncomplete`
      // still sees `status === 'completed'`. Voiding earlier would strand a bout
      // whose result nobody fought with no forfeit explaining it.
      // Then the Swiss mirror of clearing the fed sides: the round this bout
      // closed is open again. A no-op for every non-Swiss match.
      await voidForfeitRecords(this.supabase.service, forfeits, opts.actor ?? {});
      // Of a later bout too, when its result was decided and this undo takes it back.
      for (const { id, decision } of forfeits) if (decision) this.tellDecision(id, 'cancelled');
      await this.swissAdvance?.onMatchUncompleted(matchId);
    } finally {
      // Last: no step waits on a notice. Told on a failure too: the close is saved.
      await this.frozenResults.tellClosedByReset(closed);
    }
    // Only once every step above held: the bout is about to be fought again.
    await this.maybeReopenTournament(matchId);
  }

  /**
   * Put each fought later bout back to unplayed, and close the requests that
   * waited on its hits (`closeResetRequests`) before the next step.
   *
   * Bout by bout, not once after the loop: a later step that throws leaves these
   * bouts unplayed, so a retry finds no fought bout and would close nothing.
   * NOT the root: its hits stay here, so its requests still wait (ruling 260);
   * `resetMatch` voids them and closes its own.
   *
   * Deepest round first, which `dependentClosure` has already ordered. Every
   * edge increases the round, so a bout is reverted only after everything it
   * feeds — a crash part-way leaves a suffix reverted and converges on re-run.
   */
  private async revertFought(
    fought: DependentBout[],
    opts: UncompleteOptions,
    closed: ExchangeEditRequestRow[],
  ): Promise<void> {
    const reason = opts.reason ?? 'result of an earlier bout was undone';
    let reverted: string | null = null;
    for (const bout of fought) {
      if (!bout.matchId) continue;
      await revertMatchToUnplayed(this.supabase.service, bout.matchId, reason, opts.actor ?? {});
      reverted = bout.matchId;
      closed.push(
        ...(await this.frozenResults.rejectPendingEditsForMatch(
          [bout.matchId],
          opts.actor?.userId,
        )),
      );
    }
    // Each bout read its copy before its write: a change of the rules between left it on the
    // older one (R3). Once for the walk: every dependent is in one phase (`dependentClosure`).
    if (reverted)
      await restampAfterInsert(this.supabase.service, { matchId: reverted }, this.logger);
  }

  /**
   * What a correction on this finished bout has to know before it decides.
   *
   * `staysFinished`: nobody will end the bout again. The Event is over, or a
   * later Swiss round was drawn from it, which is exactly when
   * `assertUncompletable` refuses a reopen. `laterBoutFought`: a bout this one
   * FEEDS has been fought. A Swiss round or a bracket seeded from a ranking is
   * not fed by one result, so neither counts (ruling 228).
   */
  async resultChangeContext(
    matchId: string,
  ): Promise<{ eventOver: boolean; staysFinished: boolean; laterBoutFought: boolean }> {
    const eventOver = await this.frozenResults.isEventOver(matchId);
    const dependents = await dependentClosure(this.supabase.service, matchId);
    const laterRounds = eventOver ? [] : ((await this.swissAdvance?.roundsAhead(matchId)) ?? []);
    return {
      eventOver,
      staysFinished: eventOver || laterRounds.length > 0,
      laterBoutFought: dependents.some((bout) => bout.hasBeenFought),
    };
  }

  /**
   * A bout that STAYS completed names another result (rulings 225, 229).
   *
   * The sides it fed are cleared first, because advancement fills a side only
   * while it is null: the slot sides, and the pairing on the row of each bout
   * it feeds directly. The advance that follows hands each slot to
   * `syncMatchToSlot`, which writes the row again. It returns early when the
   * new result names nobody (a draw), and the cleared row is then what says
   * so: an empty bout waiting on its feeder. The caller has established that
   * no bout this one feeds was fought.
   *
   * On an over Event a grand final that the losers' side now wins is NOT
   * advanced: that would make a second final nobody can fight. The final
   * ranking reads the grand final while no reset was played (ruling 230).
   *
   * Never throws, like `onMatchCompleted`: the row is already written.
   */
  async onResultChanged(matchId: string, eventOver: boolean): Promise<void> {
    try {
      await this.bracketAdvance?.clearDownstreamOf(matchId);
      for (const fed of (await this.bracketAdvance?.findDownstreamMatchIds(matchId)) ?? []) {
        await clearDependentPairing(this.supabase.service, fed);
      }
      if (eventOver && (await this.bracketAdvance?.asksForGrandFinalReset(matchId))) return;
    } catch (err) {
      this.logger.warn(`Bracket re-advance after match ${matchId} failed: ${describe(err)}`);
      return;
    }
    await this.onMatchCompleted(matchId);
  }

  /**
   * Every refusal, before any write.
   *
   * A 409 raised after two bouts have already been reverted is exactly the
   * half-applied cascade this method's ordering exists to prevent, and there is
   * no transaction to undo one.
   *
   * Returns the live forfeit records so the write phase voids precisely what was
   * asserted on — reading them twice is how the two ends come to disagree about
   * which records are covered.
   */
  private async assertUncompletionAllowed(
    matchId: string,
    touched: string[],
    fought: DependentBout[],
    opts: UncompleteOptions,
  ): Promise<ActiveForfeitRecord[]> {
    const forfeits = await readActiveForfeits(this.supabase.service, touched);
    if (fought.length > 0) this.assertMayDiscard(fought, opts);
    await assertForfeitsVoidableHere(this.supabase.service, forfeits);
    await this.swissAdvance?.assertUncompletable(matchId, opts);
    return forfeits;
  }

  /**
   * Take back everything these results propagated.
   *
   * `clearDownstreamOf` reaches exactly one level, so applying it only at the
   * root would leave every deeper slot holding what its now-reverted parent put
   * there, and the permanent-stale-side bug simply moves a round along. Bouts
   * that were never fought propagated nothing, so they need no clear.
   *
   * The pairing clear is separate and runs over EVERY dependent, fought or not:
   * the slot clear does not touch the matches row, so until a re-completion
   * happens the bout would keep naming a pair that has not earned it.
   */
  private async clearFedSides(
    matchId: string,
    fought: DependentBout[],
    dependents: DependentBout[],
  ): Promise<void> {
    await this.bracketAdvance?.clearDownstreamOf(matchId);
    for (const bout of fought) {
      if (bout.matchId) await this.bracketAdvance?.clearDownstreamOf(bout.matchId);
    }
    for (const bout of dependents) {
      if (bout.matchId) await clearDependentPairing(this.supabase.service, bout.matchId);
    }
  }

  /**
   * What un-completing this match would do, without doing any of it.
   *
   * A pure read. It never writes and never throws on the condition it reports —
   * including the frozen-results refusal, which becomes a `blockedReason` rather
   * than a 409, because the whole point is that the operator sees the answer
   * BEFORE pressing anything. Modelled on `getRecomputePreflight`.
   *
   * Names, never ids. `vw_tournament_query_matches` already projects the two
   * fighter names and the bout's label, so the affected list reads as bouts an
   * organiser recognises rather than a column of UUIDs.
   */
  async previewUncompletion(matchId: string, actor?: UncompleteOptions['actor']) {
    const dependents = await dependentClosure(this.supabase.service, matchId);
    const fought = dependents.filter((bout) => bout.hasBeenFought);
    const named = await this.nameBouts(dependents);
    const forfeits = await this.previewForfeits(matchId, fought);

    return {
      ...forfeits,
      affected: dependents.map((bout) => ({
        // Null when the bout has no code: the dialog then names it by its round.
        label: named.get(bout.matchId ?? '')?.label ?? null,
        redName: named.get(bout.matchId ?? '')?.redName ?? null,
        blueName: named.get(bout.matchId ?? '')?.blueName ?? null,
        round: bout.round,
        status: bout.status,
        hasBeenFought: bout.hasBeenFought,
        locked: bout.lockedAt !== null,
      })),
      foughtCount: fought.length,
      blocked: fought.length > 0,
      canDiscard: actor?.canDiscardDependentResults === true,
      // A fact, not a permission: every undo is refused on an over Event, to a
      // super admin too, so the preview promises one to nobody (ruling 259).
      frozen: await this.frozenResults.isEventOver(matchId),
    };
  }

  /**
   * What the forfeit records on these bouts would do, without doing it.
   *
   * `forfeitBlocked` is the same question `assertForfeitsVoidableHere` answers
   * with a 409 — asked here so the dialog can say "an organiser has to void the
   * withdrawal first" instead of the operator discovering it by being refused.
   * `forfeitsToVoid` counts the records that WILL be voided, because a reset
   * that quietly removes an F should say so first.
   */
  private async previewForfeits(matchId: string, fought: DependentBout[]) {
    const touched = [matchId, ...fought.flatMap((bout) => (bout.matchId ? [bout.matchId] : []))];
    const forfeits = await readActiveForfeits(this.supabase.service, touched);
    const blockedReason = await this.forfeitBlockedReason(forfeits);
    return {
      swissRoundsAhead: (await this.swissAdvance?.roundsAhead(matchId)) ?? [],
      forfeitsToVoid: forfeits.length,
      forfeitBlocked: blockedReason !== null,
      forfeitBlockedReason: blockedReason,
    };
  }

  /** The refusal's `code`, or null when nothing would refuse. Never throws. */
  private async forfeitBlockedReason(forfeits: ActiveForfeitRecord[]): Promise<string | null> {
    try {
      await assertForfeitsVoidableHere(this.supabase.service, forfeits);
      return null;
    } catch (err) {
      const body = (err as { response?: { code?: string } }).response;
      return body?.code ?? 'forfeit_withdrew_fighter';
    }
  }

  private async nameBouts(bouts: DependentBout[]) {
    const ids = bouts.map((bout) => bout.matchId).filter((id): id is string => id !== null);
    const named = new Map<string, { label: string | null; redName: string; blueName: string }>();
    if (ids.length === 0) return named;

    // The fighters' names from the view; each bout's code (`LSW-B-SF-M01`, never its
    // stored label) from the bout itself, which carries the code's inputs.
    const [{ data, error }, { data: boutRows, error: boutRowsError }] = await Promise.all([
      this.supabase.service
        .from('vw_tournament_query_matches')
        .select('match_id, red_name, blue_name')
        .in('match_id', ids),
      this.supabase.service
        .from('matches')
        .select(`id, match_number_label, ${ROUND_CODE_INPUTS}`)
        .in('id', ids),
    ]);
    if (error) throw databaseFailed('the read of vw_tournament_query_matches', error);
    if (boutRowsError) throw databaseFailed('the read of matches', boutRowsError);
    const names = new Map(
      ((data ?? []) as Array<Record<string, string | null>>).map((row) => [
        row['match_id'] as string,
        row,
      ]),
    );
    const codes = new Map(
      ((boutRows ?? []) as unknown as Array<{ id: string }>).map((row) => [
        row.id,
        roundCodeOrNull(row),
      ]),
    );
    for (const id of ids) {
      named.set(id, {
        label: codes.get(id) ?? null,
        redName: names.get(id)?.['red_name'] ?? '',
        blueName: names.get(id)?.['blue_name'] ?? '',
      });
    }
    return named;
  }

  private assertMayDiscard(fought: DependentBout[], opts: UncompleteOptions): void {
    if (!opts.discardDependents) {
      throw new ConflictException({
        message:
          fought.length === 1
            ? 'A later bout has already been fought. Undoing this result would invalidate it.'
            : `${fought.length} later bouts have already been fought. Undoing this result would invalidate them.`,
        foughtCount: fought.length,
        code: 'dependent_results_would_be_discarded',
      });
    }
    if (!opts.actor?.canDiscardDependentResults) {
      // Object form, like its sibling above: the pad maps `code` to its own
      // wording, and a bare string leaves it rendering API English at a referee.
      throw new ForbiddenException({
        message: 'Only an organiser can undo a result once a later bout has been fought',
        code: 'uncomplete_requires_organiser',
      });
    }
  }

  private async advance(matchId: string): Promise<boolean> {
    try {
      return (await this.bracketAdvance?.onMatchCompleted(matchId)) ?? false;
    } catch (err) {
      // onMatchCompleted already swallows its own errors; this is belt-and-braces
      // so a future change there can never take the caller down with it.
      this.logger.warn(`Bracket advance after match ${matchId} failed: ${describe(err)}`);
      return false;
    }
  }

  /**
   * A bout a take-back or a Fighter's return put back (`FighterStatusService`): its Swiss round's
   * status follows its bouts as they now are. Not an un-completion: the bout is put back by its
   * own door, with no dependents to revert (a Pool or Swiss bout feeds no slot).
   *
   * Then the Tournament settles (S4): a completed one with a bout to fight again runs again. Through
   * `settleAfterBout`, never `reopenForBoutUndone`: a take-back that RESTORED a completed result
   * comes here too, and leaves no bout to fight, so the Tournament stays completed; and a bout of a
   * Swiss round set aside after a finalise (ruling 80) restarts nothing.
   *
   * Last, its piste: the bout waits again, and the alert of its Fighters may have been dropped while it was
   * over (`tellsNext`).
   */
  async onBoutPutBack(matchId: string): Promise<void> {
    await this.swissAdvance?.onBoutPutBack(matchId);
    await this.maybeCompleteTournament(matchId);
    this.pistesMoveOn([matchId]);
  }

  /**
   * A bout voided (S4): a void can end the last part of a format as a result does (the last Pool
   * bout of a Pools-only Tournament). A voided bout advances nobody, but its piste moves on.
   * Never throws: the void is already written.
   */
  async onMatchVoided(matchId: string): Promise<void> {
    await this.maybeCompleteTournament(matchId);
    this.pistesMoveOn([matchId]);
  }

  /**
   * After a SWISS match completes, pair the next round if this one just closed.
   *
   * A third side effect INSIDE the single owner, not a fifth call site: the
   * four completion paths are unchanged, which is what
   * di-wiring.regression.test.ts asserts. SwissAdvanceService swallows its own
   * errors and no-ops for every non-Swiss match.
   */
  private async maybeAdvanceSwiss(matchId: string): Promise<boolean> {
    try {
      return (await this.swissAdvance?.onMatchCompleted(matchId)) ?? false;
    } catch (err) {
      this.logger.warn(`Swiss advance after match ${matchId} failed: ${describe(err)}`);
      return false;
    }
  }

  /**
   * After a POOL match completes, try to auto-populate the bracket. Gated by
   * populateBracket itself: a silent no-op if the pools aren't all complete or
   * any round-1 match has already started. A bout of a pool round that is not
   * the format's last asks nothing: the bracket waits for the last round (S2 part 2).
   *
   * A failure is caught here, always: a scoring pad waits on this completion (hard rule 3).
   * It is reported, and the Event's organisers are told (ruling 1176): nothing retries a
   * populate by itself, and only their click on "Auto-populate bracket" finishes it.
   */
  private async maybePopulateBracket(matchId: string): Promise<boolean> {
    if (!this.phases) return false;
    let tournamentId: string | undefined;
    try {
      const { data, error } = await this.supabase.service
        .from('matches')
        .select('phases!inner(type, tournament_id, round, tournaments(format_json))')
        .eq('id', matchId)
        .maybeSingle();
      // Ruling 1162: a fault is not "not a Pool bout". It names no Tournament, so nobody is told.
      if (error) throw unreadable('the read of matches', error);
      const phaseEmbed = (data as { phases?: unknown } | null)?.phases;
      // Many-to-one embeds are objects; normalize defensively (embed-flip gotcha).
      const phase = Array.isArray(phaseEmbed) ? phaseEmbed[0] : phaseEmbed;
      const type = (phase as { type?: string } | null)?.type;
      // A SWISS match can also be the one that fills a bracket: in a
      // Swiss → elimination tournament the cut is taken from the Swiss
      // standings, so the last Swiss bout is what makes the bracket seedable.
      // populateBracket's own gate makes this a no-op until the phase is
      // actually finished (`swiss_not_finished`, as the Pool gates), so calling
      // it on every Swiss completion is safe.
      if (type !== 'pool' && type !== 'swiss') return false;
      if (type === 'pool' && !inLastPoolRound(phase)) return false;
      tournamentId = (phase as { tournament_id?: string } | null)?.tournament_id;
      if (!tournamentId) return false;
      // An out entrant (a Fighter or a team) holding a seeded slot keeps it on this re-fill (1351).
      const options = { silentIfGateNotMet: true, seats: 'keep-seated' } as const;
      return (await this.phases.populateBracket(tournamentId, {}, 'system', options)).moved;
    } catch (fault) {
      await this.bracketNotFilled(matchId, tournamentId, fault);
      return false;
    }
  }

  /**
   * Ruling 1176: log, report, tell. Never throws, not even when the report does. Only a fault is
   * reported, as the exception filter does: a 4xx refusal (a bracket type a team cannot use, a
   * value the database refused) is the organiser's to fix, so it is logged and told, not reported.
   */
  private async bracketNotFilled(
    matchId: string,
    tournamentId: string | undefined,
    fault: unknown,
  ): Promise<void> {
    this.logger.error(`Auto-populate after bout ${matchId} failed: ${logReason(fault)}`);
    try {
      if (isReportedFault(problemOf(fault))) {
        captureApiException(fault, { door: 'phases/auto-populate' });
      }
    } catch (cause) {
      this.logger.error(
        `Auto-populate after bout ${matchId} was not reported: ${logReason(cause)}`,
      );
    }
    if (!tournamentId) return;
    if (!this.notifications) {
      this.logger.warn(
        `Auto-populate after bout ${matchId}: no notice service, so nobody was told`,
      );
      return;
    }
    // Not waited for (hard rule 3): this runs inside the pad's save, and the queue's client
    // retries for minutes when Redis is down. The notice never throws (`tellBracketNotFilled`).
    void tellBracketNotFilled(this.noticeDeps(this.notifications), tournamentId);
  }

  /**
   * The organisers hear that the table decided a winner, or took that back (rulings 2056, 2058). Not
   * waited for, as the notice above. Safe to repeat: the same news of one record is sent once.
   */
  tellDecision(recordId: string, news: DecisionNews): void {
    if (!this.notifications) {
      this.logger.warn(`Winner decision ${recordId}: no notice service, so nobody was told`);
      return;
    }
    void tellWinnerDecision(this.noticeDeps(this.notifications), recordId, news);
  }

  private noticeDeps(notifications: NotificationSchedulerService) {
    return {
      supabase: this.supabase,
      notifications,
      logger: this.logger,
      domain: this.config?.get<string>('DOMAIN') ?? 'myclash.localhost',
    };
  }
}

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** A Pool phase is in the format's last pool round: one round, or the round the format ends with. */
function inLastPoolRound(phase: unknown): boolean {
  const row = phase as { round?: number | null; tournaments?: unknown } | null;
  const embed = row?.tournaments;
  const tournament = (Array.isArray(embed) ? embed[0] : embed) as { format_json?: unknown } | null;
  return (row?.round ?? 1) === tournamentFormatOf(tournament?.format_json ?? null).poolRounds;
}
