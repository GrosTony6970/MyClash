import { Injectable, Logger } from '@nestjs/common';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { databaseFailed } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { storedKind, type EntrantKind } from '../events/tournament-kind';
// Value imports ON PURPOSE: `import type` erases the DI metadata of a required parameter.
import { FighterStatusService } from '../matches/fighter-status.service';
import { PhasesService } from '../phases/phases.service';
import type { GeneratePoolsDto } from '../phases/dto/phases.dto';
import { SupabaseService } from '../supabase/supabase.service';
import { TeamStatusService } from '../teams/team-status.service';

/** The Tournament a write's bouts belong to, and the kind of its entrants. */
interface OutScope {
  tournamentId: string;
  kind: EntrantKind;
}

/**
 * The one caller of the writers of Pool bouts (ruling 1375; the architecture call of slice 9).
 * Each wrapper sends the write, then re-checks the out entrants of the Tournament: an entrant
 * taken out or withdrawn while the write ran has its new bouts forfeited by their status's own
 * follow (Race 5: the status door and the writer each read after their own write, so the one that
 * runs second sees the other's). It lives above Phases, Matches and Teams: the follow reaches
 * `MatchCompletionService`, which injects `PhasesService`, so `PhasesService` cannot call it.
 *
 * A write that was refused follows nothing. A write that landed is never answered as an error:
 * a follow that fails is logged, reported, and answered as `outFollowFailed: true` (Call 27).
 */
@Injectable()
export class BoutWritesService {
  private readonly logger = new Logger(BoutWritesService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly phases: PhasesService,
    private readonly fighterStatus: FighterStatusService,
    private readonly teamStatus: TeamStatusService,
  ) {}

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
