import { Injectable, Logger } from '@nestjs/common';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { databaseFailed } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
// Value imports ON PURPOSE: `import type` erases the DI metadata of a required parameter.
import { FighterStatusService } from '../matches/fighter-status.service';
import { MatchesService } from '../matches/matches.service';
import { PhasesService } from '../phases/phases.service';
import { DrawRoundService } from '../phases/pool-rounds/draw-round.service';
import { PrepareRoundService } from '../phases/pool-rounds/prepare-round.service';
import { ReserveService } from '../phases/pool-rounds/reserve.service';
import type {
  DrawRoundDto,
  PrepareRoundDto,
  ReplaceSeatDto,
} from '../phases/pool-rounds/pool-rounds.dto';
import type { PoolRound } from '@myclash/types/tournament-format';
import type { CreateMatchDto } from '../matches/dto/matches.dto';
import type { AddPoolMemberDto, GeneratePoolsDto } from '../phases/dto/phases.dto';
import { SupabaseService } from '../supabase/supabase.service';
import { TeamStatusService } from '../teams/team-status.service';

/** The Tournament a write's bouts belong to, and the kind of its entrants. */
interface OutScope {
  tournamentId: string;
  kind: EntrantKind;
}

/** A phase's Tournament and its kind, as a scope read embeds them. */
interface PhaseRow {
  tournament_id: string;
  tournaments: { entrant_kind?: unknown } | null;
}

const scopeOfPhase = (phase: PhaseRow): OutScope => ({
  tournamentId: phase.tournament_id,
  kind: storedKind(phase.tournaments?.entrant_kind),
});

/**
 * The one caller of the writers of Pool bouts (ruling 1375; the architecture call of slice 9):
 * Generate Pools, a seat added, moved or removed, and a bout made by hand. Each wrapper sends the
 * write, then re-checks the out entrants of the Tournament: an entrant taken out or withdrawn while
 * the write ran has its new bouts forfeited by their status's own follow (Races 5-8: the status
 * door and the writer each read after their own write, so the one that runs second sees the
 * other's). A Pool made again gives its bouts new ids, so a bout of an out entrant put back by
 * hand there is forfeited again (ruling 1378). It lives above Phases, Matches and Teams: the
 * follow reaches `MatchCompletionService`, which injects `PhasesService`, so `PhasesService`
 * cannot call it. A source scan keeps every caller of the five writers here
 * (`bout-writes.guard.test.ts`).
 *
 * A write that was refused follows nothing. A write that landed is never answered as an error:
 * a follow that fails is logged, reported, and answered as `outFollowFailed: true` (Call 27). The
 * follow runs when the write changed nothing too (a seat edit answered `moved: false`): a seat
 * edit sent again repairs a follow cut short.
 */
@Injectable()
export class BoutWritesService {
  private readonly logger = new Logger(BoutWritesService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly matches: MatchesService,
    private readonly fighterStatus: FighterStatusService,
    private readonly teamStatus: TeamStatusService,
    private readonly rounds: PrepareRoundService,
    private readonly draws: DrawRoundService,
    private readonly reserves: ReserveService,
  ) {}

  /**
   * A pool round drawn, or drawn again (S2 part 2), then the out entrants' follow (ruling 1375): a
   * Fighter withdrawn while the draw ran has her new bouts forfeited by her status's follow. The
   * referee check and the reminders come from the notes of 0311, within seconds.
   */
  async drawRound(tournamentId: string, round: PoolRound, dto: DrawRoundDto, userId: string) {
    const written = await this.draws.drawRound(tournamentId, round, dto, userId);
    const outFollowFailed = await this.followOut(
      `Draw of pool round ${round} of Tournament ${tournamentId}`,
      () => this.tournamentScope(tournamentId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /** What `drawRound` would do with the same request, or its refusal; nothing is written. */
  async checkDrawRound(tournamentId: string, round: PoolRound, dto: DrawRoundDto, userId: string) {
    return this.draws.checkDraw(tournamentId, round, dto, userId);
  }

  /**
   * A pool round prepared (S2 part 2): its Pools and bouts with nobody in them, so no out entrant
   * is followed: no bout has a side to forfeit.
   */
  async prepareRound(tournamentId: string, round: PoolRound, dto: PrepareRoundDto) {
    return this.rounds.prepareRound(tournamentId, round, dto);
  }

  /** What `prepareRound` would do with the same request, or its refusal; nothing is written. */
  async checkPrepareRound(tournamentId: string, round: PoolRound, dto: PrepareRoundDto) {
    return this.rounds.checkPrepare(tournamentId, round, dto);
  }

  /** "Generate Pools", by hand or by the assistant, then the out entrants' follow. */
  async generatePools(tournamentId: string, dto: GeneratePoolsDto, force: boolean, userId: string) {
    const written = await this.phases.generatePools(tournamentId, dto, force, userId);
    const outFollowFailed = await this.followOut(
      `Generate Pools of Tournament ${tournamentId}`,
      () => this.tournamentScope(tournamentId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /**
   * A seat added or moved: a team into a team Tournament's Pool, a Registration into an
   * individual one's (exactly one, `AddPoolMemberDto`; the other kind is the writer's 409).
   */
  async addPoolMember(poolId: string, dto: AddPoolMemberDto, userId: string) {
    const written =
      dto.teamId !== undefined
        ? await this.phases.addPoolTeam(poolId, dto.teamId, userId)
        : // The schema takes exactly one of the two.
          await this.phases.addPoolMember(poolId, dto.registrationId!, userId);
    const outFollowFailed = await this.followOut(
      `A seat edit of Pool ${poolId}`,
      () => this.poolScope(poolId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /**
   * A reserve takes a seat of a pool round (S2 part 2, Task 13), then the out entrants' follow: an
   * opponent who is out forfeits the new bout, so the reserve has the win (Review Focus 3).
   */
  async replaceSeat(poolId: string, entrantId: string, dto: ReplaceSeatDto, userId: string) {
    const written = await this.reserves.replaceSeat(poolId, entrantId, dto, userId);
    const outFollowFailed = await this.followOut(
      `A reserve into Pool ${poolId}`,
      () => this.poolScope(poolId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /** A seat removed: `entrantId` is the seat's side key, read by the Tournament's kind. */
  async removePoolMember(poolId: string, entrantId: string, userId: string) {
    const written = await this.phases.removePoolMember(poolId, entrantId, userId);
    const outFollowFailed = await this.followOut(
      `A seat removal of Pool ${poolId}`,
      () => this.poolScope(poolId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /**
   * A bout made by hand (an individual Tournament only: the writer refuses a team one). Its
   * answer is the row read at the insert: a bout the follow then forfeits still says `scheduled`
   * there; a reader reads the bout again.
   */
  async createMatch(dto: CreateMatchDto, userId: string) {
    const written = await this.matches.createMatch(dto);
    const outFollowFailed = await this.followOut(
      `A bout made by hand in phase ${dto.phaseId}`,
      () => this.phaseScope(dto.phaseId),
      userId,
    );
    return { ...written, outFollowFailed };
  }

  /** The Tournament's kind, read after the write; null when the Tournament is gone. */
  private async tournamentScope(tournamentId: string): Promise<OutScope | null> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('entrant_kind')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) return null;
    return { tournamentId, kind: storedKind((data as { entrant_kind?: unknown }).entrant_kind) };
  }

  /** The Pool's Tournament and its kind, read after the write; null when the Pool is gone. */
  private async poolScope(poolId: string): Promise<OutScope | null> {
    const { data, error } = await this.supabase.service
      .from('pools')
      .select('phases!inner(tournament_id, tournaments!inner(entrant_kind))')
      .eq('id', poolId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of pools', error);
    return data ? scopeOfPhase((data as unknown as { phases: PhaseRow }).phases) : null;
  }

  /** The phase's Tournament and its kind, read after the write; null when the phase is gone. */
  private async phaseScope(phaseId: string): Promise<OutScope | null> {
    const { data, error } = await this.supabase.service
      .from('phases')
      .select('tournament_id, tournaments!inner(entrant_kind)')
      .eq('id', phaseId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of phases', error);
    return data ? scopeOfPhase(data as unknown as PhaseRow) : null;
  }

  /**
   * The re-check after a write that landed (Call 15): the scope read, then the follow of every
   * entrant out of the Tournament, its Fighters or its teams. True when it failed: logged, and
   * reported when it is a fault, as the bracket's automatic fill does. Never throws.
   */
  private async followOut(
    write: string,
    readScope: () => Promise<OutScope | null>,
    userId: string,
  ): Promise<boolean> {
    try {
      const scope = await readScope();
      if (!scope) {
        this.logger.warn(`${write}: its bouts are gone, so no out entrant has any to follow`);
        return false;
      }
      if (scope.kind === 'team') {
        await this.teamStatus.followOutTeams(scope.tournamentId, { userId });
      } else {
        await this.fighterStatus.followOutFighters(scope.tournamentId, { userId });
      }
      return false;
    } catch (fault) {
      this.logger.error(`${write}: the out entrants did not all follow: ${logReason(fault)}`);
      try {
        if (isReportedFault(problemOf(fault))) {
          captureApiException(fault, { door: 'bout-writes/out-follow' });
        }
      } catch (cause) {
        this.logger.error(`${write}: the failed follow was not reported: ${logReason(cause)}`);
      }
      return true;
    }
  }
}
