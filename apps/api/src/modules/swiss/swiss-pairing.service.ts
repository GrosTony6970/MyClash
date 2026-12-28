import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { planSwissRound, type SwissPlayer, type SwissRoundPlan } from '@myclash/rules/scheduling';
import { SupabaseService } from '../supabase/supabase.service';
// Value imports, not `import type`: Nest needs the runtime class for DI.
import { ProgrammeService } from '../programme/programme.service';
import { NotificationEventsService } from '../notifications/event-handlers/notification-events.service';
import { matchRulesetForPhase, restampAfterInsert } from '../phases/match-ruleset';
import { SwissStandingsService } from './swiss-standings.service';
import { parseSwissConfig, type SwissConfig } from './dto/swiss-config.dto';
import { COMMIT_TRIES, fieldChanged, writeRound, type PlannedRound } from './swiss-commit';
import {
  activeEntrants,
  buildSwissPlayers,
  describeInvalidRound,
  validateSwissRound,
  type SwissEntrantRecord,
  type SwissRoundRecord,
} from './swiss-snapshot';
import { databaseFailed } from '../../common/database-failed';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { captureApiException } from '../../common/observability/sentry';

/**
 * The Swiss commit path: plan a round, write it (`swiss-commit.ts`), schedule it.
 *
 * Lives in the LEAF module on purpose. Automatic advancement means
 * MatchCompletionService (PhasesModule) has to invoke this, so PhasesModule
 * gains an edge to Swiss. If that edge pointed at the full SwissModule the
 * graph would close a cycle, and a NestJS module cycle is invisible to tsc and
 * to vitest — it only surfaces when the API boots, i.e. in production. Keeping
 * the commit path here, with only leaf dependencies, is what makes the edge
 * safe. See module-graph.test.ts.
 *
 * Its collaborators are chosen the same way: ProgrammeService is a true leaf.
 * When the round-published notification is wired up it must come from the
 * NotificationSchedulingModule leaf — importing NotificationsModule instead
 * reaches WorkersModule → LeaguesModule → TournamentPlacementModule →
 * PhasesModule and closes the cycle after all. module-graph.test.ts forbids it.
 */
@Injectable()
export class SwissPairingService {
  private readonly logger = new Logger(SwissPairingService.name);

  constructor(
    private readonly supabase: SupabaseService,
    @Optional() private readonly programme?: ProgrammeService,
    // Only read for score-band grouping; @Optional so the pairing path still
    // works if the standings provider is ever absent.
    @Optional() private readonly standings?: SwissStandingsService,
    // From the LEAF NotificationSchedulingModule — see this class's docblock.
    @Optional() private readonly notifications?: NotificationEventsService,
  ) {}

  /** Read-only preview of what the next round would be. Writes nothing. */
  async planNextRound(
    phaseId: string,
  ): Promise<{ roundNumber: number; plan: SwissRoundPlan } | null> {
    const planned = await this.planRound(phaseId);
    return planned && { roundNumber: planned.roundNumber, plan: planned.plan };
  }

  private async planRound(phaseId: string): Promise<PlannedRound | null> {
    const context = await this.loadContext(phaseId);
    if (!context) return null;
    const { config, entrants, rounds } = context;

    const nextRoundNumber = rounds.length + 1;
    if (nextRoundNumber > config.roundCount) return null;
    this.assertPreviousRoundValid(context);

    const field = activeEntrants(entrants, nextRoundNumber);
    const players = buildSwissPlayers(field, rounds, config.points, this.seedOrderOf(rounds));

    return {
      roundNumber: nextRoundNumber,
      plan: planSwissRound(await this.withScores(players, context.tournamentId, config), {
        pairingMethod: config.pairingMethod,
        grouping: config.grouping,
      }),
      field: field.map((entrant) => entrant.registrationId),
    };
  }

  /**
   * Pair and persist the next round.
   *
   * Idempotent by construction against the one race that matters: two matches
   * of the final round completing at the same instant both see "round complete"
   * and both call this. The second write finds the round standing ('exists'),
   * a benign no-op rather than an error — the round exists, which is all the
   * caller wanted.
   *
   * A withdraw landing between the plan and the write makes it 'stale': the
   * round is planned again from the field as it is now (`swiss-commit.ts`).
   */
  async commitNextRound(phaseId: string): Promise<{ roundId: string; roundNumber: number } | null> {
    for (let tries = 0; tries < COMMIT_TRIES; tries++) {
      const planned = await this.planRound(phaseId);
      if (!planned) return null;
      // The Tournament's ruleset, stamped per bout, read before the write.
      const stamp = await matchRulesetForPhase(this.supabase.service, phaseId);
      const answer = await writeRound(this.supabase, phaseId, planned, stamp);
      if (answer.status === 'stale') {
        this.logger.log(
          `swiss round ${planned.roundNumber} for phase ${phaseId}: the field changed (try ${tries + 1} of ${COMMIT_TRIES})`,
        );
        continue;
      }
      if (answer.status === 'exists') {
        this.logger.log(
          `swiss round ${planned.roundNumber} for phase ${phaseId} already committed`,
        );
        return null;
      }
      await this.publishRound(phaseId, planned, answer.roundId, answer.matchIds);
      return { roundId: answer.roundId, roundNumber: planned.roundNumber };
    }
    throw fieldChanged();
  }

  /** A round just written: its bouts take the ruleset of now, land on pistes, and are announced. */
  private async publishRound(
    phaseId: string,
    planned: PlannedRound,
    roundId: string,
    matchIds: string[],
  ): Promise<void> {
    const { roundNumber, plan } = planned;
    if (matchIds.length > 0) {
      await restampAfterInsert(this.supabase.service, { phaseId }, this.logger);
    }
    await this.scheduleRound(phaseId, matchIds);
    // AFTER scheduling, so the message can name the piste. Swallowed on
    // failure for the same reason `scheduleRound` is: this runs inside
    // MatchCompletionService, which is documented as never throwing, and an
    // un-notified round is recoverable where an unpaired one is not. Not waited
    // for (hard rule 3): the pad's save runs this, and the queue's client
    // retries for minutes when Redis is down. It never throws.
    void this.notifyRoundPublished(roundId, roundNumber);

    this.logger.log(
      `swiss round ${roundNumber} committed phase=${phaseId} matches=${matchIds.length} bye=${plan.byeRegistrationId ?? 'none'}`,
    );
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  /**
   * Refuse to pair on top of a round that is not a legal Swiss round.
   *
   * `setMatchSides` is the escape hatch: it writes whoever it is told to, so a
   * fighter can end up in two bouts of one round or in none. Pairing round N+1
   * from such a round does not fail — it carries the error forward into every
   * later round's opponent lists and standings, permanently and invisibly.
   *
   * So advancement stops here instead. `SwissAdvanceService` swallows this (it
   * must never fail the exchange that triggered it), which is exactly the
   * behaviour wanted: the round simply does not pair, and the organiser sees
   * why on the round card, which already renders this same validation. The
   * manual commit route surfaces the message directly.
   *
   * Only the LAST round is checked. Earlier ones have already been carried, and
   * re-litigating them would block a phase over history nobody can now change.
   */
  private assertPreviousRoundValid(context: SwissContext): void {
    const previous = context.rounds[context.rounds.length - 1];
    if (!previous) return;

    const detail = describeInvalidRound(
      validateSwissRound(
        activeEntrants(context.entrants, previous.roundNumber).map((e) => e.registrationId),
        previous.matches,
        previous.byeRegistrationId,
      ),
    );
    if (detail === null) return;

    throw new ConflictException(
      `Round ${previous.roundNumber} is not a valid Swiss round (${detail}). ` +
        `Fix it before the next round can be paired.`,
    );
  }

  /**
   * Attach the ruleset score, but ONLY when the pairing actually groups on it.
   *
   * Score-band grouping is the one mode that reads `SwissPlayer.score`; points
   * grouping never looks at it. Computing full standings on every match
   * completion just to discard the number would make the common path pay for
   * the rare one.
   */
  private async withScores(
    players: SwissPlayer[],
    tournamentId: string,
    config: SwissConfig,
  ): Promise<SwissPlayer[]> {
    if (config.grouping.kind !== 'scoreBands' || !this.standings) return players;

    const standings = await this.standings.getSwissStandings(tournamentId);
    const scoreOf = new Map(
      standings.rows.map((row) => [row.entrantId, Number(row.stats['score'] ?? 0)]),
    );
    return players.map((player) => ({
      ...player,
      score: scoreOf.get(player.registrationId) ?? null,
    }));
  }

  /**
   * Hand the round to the programme so it lands on pistes.
   *
   * `mode: 'pool'` is the greedy fan-out, which is what a Swiss round wants: a
   * round is a flat set of simultaneous bouts spread ACROSS pistes, with no
   * tree to respect. It is laid from now, or from the opening of the day; a bout that would end
   * after the hours of the day waits with the unscheduled ones. Failure is logged, not thrown — an unscheduled round is
   * recoverable from the schedule grid, an unpaired one is not. It is reported too.
   */
  private async scheduleRound(phaseId: string, matchIds: string[]): Promise<void> {
    if (!this.programme || matchIds.length === 0) return;
    try {
      const context = await this.eventAndLices(phaseId);
      if (!context || context.liceIds.length === 0) return;
      // Unchecked by design: no HTTP caller to attribute, and the round
      // advance this belongs to is authorized upstream.
      const round = {
        matchIds,
        liceIds: context.liceIds,
        startTime: new Date().toISOString(),
        mode: 'pool' as const,
      };
      await this.programme.scheduleGroupUnchecked(context.eventId, round, { whatFits: true });
    } catch (err) {
      this.logger.warn(`swiss round scheduling failed for phase ${phaseId}: ${describe(err)}`);
      // The round is written and its caller is a bout's completion: nobody asks again. A refusal of
      // the programme is the organiser's to fix.
      if (isReportedFault(problemOf(err))) {
        captureApiException(err, { door: 'swiss/schedule-round' });
      }
    }
  }

  /**
   * Announce the round to its field (decision 17).
   *
   * Never throws: the notification service applies its own status gate and
   * preference gate, and a delivery failure must not roll back a round that is
   * already written and scheduled.
   */
  private async notifyRoundPublished(roundId: string, roundNumber: number): Promise<void> {
    if (!this.notifications) return;
    try {
      await this.notifications.swissRoundPublished(roundId);
    } catch (err) {
      this.logger.warn(`swiss round ${roundNumber} notification failed: ${describe(err)}`);
    }
  }

  private async eventAndLices(
    phaseId: string,
  ): Promise<{ eventId: string; liceIds: string[] } | null> {
    // Read after the round is written, inside `scheduleRound`'s catch (ruling 1162): a read that
    // fails is logged and reported there, never "no piste". Read as none, the round stayed off the
    // pistes in silence.
    const { data, error } = await this.supabase.service
      .from('phases')
      .select('tournaments(event_id)')
      .eq('id', phaseId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of phases', error);
    const embed = (data as { tournaments?: unknown } | null)?.tournaments;
    // Many-to-one embeds are objects; normalise defensively (embed-flip trap).
    const tournament = Array.isArray(embed) ? embed[0] : embed;
    const eventId = (tournament as { event_id?: string } | null)?.event_id;
    if (!eventId) return null;

    const { data: lices, error: licesError } = await this.supabase.service
      .from('lices')
      .select('id')
      .eq('event_id', eventId)
      .order('sort_order', { ascending: true });
    if (licesError) throw databaseFailed('the read of lices', licesError);
    return { eventId, liceIds: ((lices ?? []) as Array<{ id: string }>).map((l) => l.id) };
  }

  /**
   * Round 1's draw order, used to break point ties in every later round.
   *
   * Persisted on the round rather than recomputed because the whole point of a
   * seeded draw is that it can be replayed months later when someone contests
   * it — recomputing would make the tiebreak depend on today's data.
   */
  private seedOrderOf(rounds: SwissRoundRecord[]): string[] {
    const first = rounds.find((r) => r.roundNumber === 1);
    if (!first) return [];
    const ranked = first.pairingMeta?.['ranked'];
    return Array.isArray(ranked) ? ranked.filter((id): id is string => typeof id === 'string') : [];
  }

  async loadContext(phaseId: string): Promise<SwissContext | null> {
    const { data: phase, error } = await this.supabase.service
      .from('phases')
      .select('id, type, config_json, tournament_id')
      .eq('id', phaseId)
      .maybeSingle();
    // Read as "not a Swiss phase", a blip left the next round unpaired with no word.
    if (error) throw databaseFailed('the read of phases', error);
    const row = phase as {
      id: string;
      type: string;
      config_json: unknown;
      tournament_id: string;
    } | null;
    if (!row || row.type !== 'swiss') return null;

    const config = parseSwissConfig(row.config_json);
    if (!config) throw new BadRequestException(`Swiss phase ${phaseId} has an invalid config`);

    return {
      phaseId,
      tournamentId: row.tournament_id,
      config,
      entrants: await this.loadEntrants(phaseId),
      rounds: await this.loadRounds(phaseId),
    };
  }

  async loadEntrants(phaseId: string): Promise<SwissEntrantRecord[]> {
    const { data, error } = await this.supabase.service
      .from('swiss_entrants')
      .select('registration_id, withdrawn_at_round, missed_rounds')
      .eq('phase_id', phaseId);
    if (error) throw databaseFailed('the read of swiss_entrants', error);
    return (
      (data ?? []) as Array<{
        registration_id: string;
        withdrawn_at_round: number | null;
        missed_rounds: number[];
      }>
    ).map((r) => ({
      registrationId: r.registration_id,
      withdrawnAtRound: r.withdrawn_at_round,
      missedRounds: r.missed_rounds,
    }));
  }

  async loadRounds(phaseId: string): Promise<SwissRoundRecord[]> {
    const { data, error } = await this.supabase.service
      .from('swiss_rounds')
      .select(
        'id, round_number, status, bye_registration_id, pairing_meta_json, ' +
          'matches(id, red_registration_id, blue_registration_id, winner_registration_id, status, end_reason)',
      )
      .eq('phase_id', phaseId)
      .order('round_number', { ascending: true });
    if (error) throw databaseFailed('the read of swiss_rounds', error);

    // Double cast: the concatenated select string defeats Supabase's literal
    // type inference, which then resolves the row type to GenericStringError.
    return ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
      id: row['id'] as string,
      roundNumber: row['round_number'] as number,
      status: row['status'] as string,
      byeRegistrationId: (row['bye_registration_id'] as string | null) ?? null,
      pairingMeta: (row['pairing_meta_json'] as Record<string, unknown> | null) ?? null,
      matches: ((row['matches'] ?? []) as Array<Record<string, unknown>>).map((m) => ({
        id: m['id'] as string,
        redRegistrationId: (m['red_registration_id'] as string | null) ?? null,
        blueRegistrationId: (m['blue_registration_id'] as string | null) ?? null,
        winnerRegistrationId: (m['winner_registration_id'] as string | null) ?? null,
        status: m['status'] as string,
        endReason: (m['end_reason'] as string | null) ?? null,
      })),
    })) as SwissRoundRecord[];
  }

  /** Throwing variant for callers that treat a missing phase as a 404. */
  async requireContext(phaseId: string): Promise<SwissContext> {
    const context = await this.loadContext(phaseId);
    if (!context) throw new NotFoundException(`Swiss phase ${phaseId} not found`);
    return context;
  }
}

export interface SwissContext {
  phaseId: string;
  tournamentId: string;
  config: SwissConfig;
  entrants: SwissEntrantRecord[];
  rounds: SwissRoundRecord[];
}

const describe = (err: unknown): string => (err instanceof Error ? err.message : String(err));
