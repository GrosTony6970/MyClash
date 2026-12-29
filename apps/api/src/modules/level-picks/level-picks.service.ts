import { BadRequestException, ConflictException, Injectable, Logger } from '@nestjs/common';
import type { LevelRun } from '@myclash/types';
import { levelRuns, type LevelPick } from '@myclash/types/level-picks';
import { insertAuditLog } from '../../common/audit-log';
import { assertCanManageTournament } from '../../common/auth/registration-authz';
import { databaseFailed } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
// Value imports: Nest needs the runtime classes for DI metadata.
import { LeaguesService } from '../leagues/leagues.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { saveLevelPick } from '../pool-standings/level-picks-store';
import { PoolRoundsService } from '../pool-standings/pool-rounds.service';
import { SupabaseService } from '../supabase/supabase.service';
import { SwissStandingsService } from '../swiss/swiss-standings.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { TournamentPlacementService } from '../tournament-placement/tournament-placement.service';
import type { LevelPickDto } from './level-picks.dto';

const OVER_EVENT_STATUSES: readonly unknown[] = ['completed', 'archived'];

/**
 * What the organiser says about entrants exactly level (operator, 2026-12-25 and 2026-12-27): who
 * takes the bracket seats left, or who comes first in the final ranking, or that they share the place.
 * The alphabet never decides.
 *
 * An answer names a run as the server ranks it NOW. A result corrected while the page was open makes
 * another run: the answer is refused (`level_run_changed`) and the page reads again. Two organisers
 * at once: both answers are kept, and the newer one speaks.
 */
@Injectable()
export class LevelPicksService {
  private readonly logger = new Logger(LevelPicksService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly rounds: PoolRoundsService,
    private readonly swiss: SwissStandingsService,
    private readonly placement: TournamentPlacementService,
    private readonly completion: TournamentCompletionService,
    private readonly leagues: LeaguesService,
  ) {}

  /** Every run of level entrants of a Tournament that is over, answered or not. */
  async runsOf(tournamentId: string, userId: string): Promise<{ runs: LevelRun[] }> {
    await this.assertMayAnswer(tournamentId, userId);
    return { runs: await this.placement.levelRunsOf(tournamentId) };
  }

  async pick(tournamentId: string, dto: LevelPickDto, userId: string): Promise<void> {
    await this.assertMayAnswer(tournamentId, userId);
    const named = dto.groups.flat();
    if (new Set(named).size !== named.length || named.length < 2) {
      throw new BadRequestException('An answer names two entrants or more, each once.');
    }
    const tournament = await this.tournamentOf(tournamentId);
    const groups =
      dto.kind === 'places'
        ? await this.placesOf(tournamentId, dto.groups)
        : await this.seatsOf(tournamentId, dto.groups, dto.poolId ?? null);
    const pick: LevelPick = { kind: dto.kind, groups };
    await saveLevelPick(this.supabase.service, tournamentId, tournament.kind, pick);
    await insertAuditLog(this.supabase.service, {
      actorUserId: userId,
      action: 'tournament.level_picked',
      entityType: 'tournament',
      entityId: tournamentId,
      payload: { kind: dto.kind, groups },
    });
    if (dto.kind === 'places') await this.follow(tournamentId, tournament);
  }

  /** The final places: an order of the whole run, or everybody in it on one place. */
  private async placesOf(tournamentId: string, groups: string[][]): Promise<string[][]> {
    if (groups.length > 1 && groups.some((group) => group.length > 1)) {
      throw new BadRequestException('Put them all in order, or all on one place.');
    }
    const named = new Set(groups.flat());
    const runs = await this.placement.levelRunsOf(tournamentId);
    const same = runs.some(
      ({ sides }) =>
        sides.length === named.size && sides.every((side) => named.has(side.entrantId)),
    );
    if (!same) throw runChanged();
    return groups;
  }

  /**
   * The bracket seats: the first group takes them. The answer settles the whole run they are in, so
   * whoever is level too and was not asked about (out, or ranked for no seat) stands after them.
   */
  private async seatsOf(
    tournamentId: string,
    groups: string[][],
    poolId: string | null,
  ): Promise<string[][]> {
    if (groups.length !== 2)
      throw new BadRequestException('Say who takes the seats, and who does not.');
    const [after, swiss] = await Promise.all([
      this.rounds.rankingAfter(tournamentId, 'last'),
      this.swiss.getSwissStandings(tournamentId),
    ]);
    const pools = after.byPool.filter((pool) => poolId === null || pool.poolId === poolId);
    const swissRows = swiss.rows.map(({ entrantId, levelWithAbove }) => ({
      entrantId,
      levelWithAbove: levelWithAbove === true,
    }));
    // The whole ranking first: level there, the answer must name everybody of that run.
    const across = poolId === null ? [after.rows, after.commonRows, swissRows] : [];
    const runs = [...across, ...pools.map((pool) => pool.rows)].flatMap(idRuns);
    const named = groups.flat();
    const whole = runs.find((run) => named.every((id) => run.includes(id)));
    if (whole) {
      const others = whole.filter((id) => !named.includes(id));
      return [groups[0]!, [...groups[1]!, ...others]];
    }
    // A tie in a Pool that meets one between Pools (`mergeOverlapping`): no one run holds them all.
    const isLevel = (id: string) =>
      runs.some(
        (run) => run.includes(id) && named.some((other) => other !== id && run.includes(other)),
      );
    if (!named.every(isLevel)) throw runChanged();
    return groups;
  }

  /**
   * The places are known, or known otherwise: the Fighters are told the results once nobody is left to
   * ask about, and the Leagues of an Event that is over are scored again, as after a correction. The
   * answer is saved, and neither may undo it: a failure is logged.
   */
  private async follow(tournamentId: string, tournament: TournamentFacts): Promise<void> {
    const steps = [
      () => this.completion.placesMoved(tournamentId, 'answer'),
      ...(tournament.eventOver ? [() => this.leagues.recomputeForEvent(tournament.eventId)] : []),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch (err) {
        this.logger.warn(`After the answer on Tournament ${tournamentId}: ${logReason(err)}`);
      }
    }
  }

  /** Who may fill the bracket may say who is seated: the club's admins. */
  private assertMayAnswer(tournamentId: string, userId: string): Promise<void> {
    const deps = { supabase: this.supabase, orgs: this.orgs };
    return assertCanManageTournament(deps, tournamentId, userId, 'admin');
  }

  private async tournamentOf(tournamentId: string): Promise<TournamentFacts> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('entrant_kind, event_id, events!inner(status)')
      .eq('id', tournamentId)
      .single();
    if (error) throw databaseFailed('the read of tournaments', error);
    const row = data as unknown as {
      entrant_kind: string | null;
      event_id: string;
      events: { status: string };
    };
    return {
      kind: row.entrant_kind === 'team' ? 'team' : 'individual',
      eventId: row.event_id,
      eventOver: OVER_EVENT_STATUSES.includes(row.events.status),
    };
  }
}

/** The runs of level entrants of one table, by id. */
const idRuns = (rows: ReadonlyArray<{ entrantId: string; levelWithAbove: boolean }>): string[][] =>
  levelRuns(rows).map((run) => run.map((row) => row.entrantId));

interface TournamentFacts {
  kind: 'individual' | 'team';
  eventId: string;
  eventOver: boolean;
}

const runChanged = () =>
  new ConflictException({
    code: 'level_run_changed',
    message:
      'These entrants are not level any more, or somebody else is level with them: read again.',
  });
