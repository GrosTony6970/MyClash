import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { SupabaseService } from '../supabase/supabase.service';
import { insertAuditLog } from '../../common/audit-log';
// Value imports, not `import type`: Nest DI metadata.
import { FighterStatusService } from '../matches/fighter-status.service';
import { TournamentCompletionService } from '../tournament-completion/tournament-completion.service';
import { SwissPairingService } from './swiss-pairing.service';
import { hasStartedDownstreamBracket, writeSwissConfig } from './swiss-phase-config';

/**
 * Freezing and unfreezing a Swiss phase (decision 13).
 *
 * Finalising says "these standings are the result", which resolves the podium
 * and stops auto-advance from pairing another round. It is REVERSIBLE on
 * purpose: an organiser who finalises after round 4 of 5 because the venue is
 * closing should be able to resume if the schedule recovers.
 *
 * The one thing that makes it irreversible is a bracket already being fought
 * from these standings — that bracket's round 1 IS this ranking.
 *
 * A Swiss phase that is the last part of its format ends its Tournament when finalised, and a
 * resume before its last round runs the Tournament again (S4, ruling 78). Either ask is logged on
 * failure and never fails the finalise or the resume, as after a bout.
 */
@Injectable()
export class SwissFinaliseService {
  private readonly logger = new Logger(SwissFinaliseService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly pairing: SwissPairingService,
    private readonly fighterStatus: FighterStatusService,
    private readonly completion: TournamentCompletionService,
  ) {}

  async finalise(phaseId: string, actorUserId: string | null = null) {
    const context = await this.pairing.requireContext(phaseId);
    if (context.config.finalized) return context.config.finalized;

    const finalized = {
      // Rounds actually FOUGHT, not rounds generated: finalising with a paired
      // but unplayed round pending must not claim that round as a result.
      atRound: context.rounds.filter((r) => r.status === 'completed').length,
      at: new Date().toISOString(),
      byUserId: actorUserId,
    };
    await writeSwissConfig(this.supabase, phaseId, { ...context.config, finalized });
    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'swiss.finalise',
      entityType: 'phase',
      entityId: phaseId,
      payload: finalized,
    });
    this.logger.log(`swiss phase ${phaseId} finalised after round ${finalized.atRound}`);
    await this.settleTournament(context.tournamentId, () =>
      this.completion.settleAfterBout(context.tournamentId),
    );
    return finalized;
  }

  /**
   * Resume. The Fighters the phase did not follow while it was over then follow it as if it had
   * run all along (rulings 127, 129): on every send, so a retry repairs one cut short after its write.
   */
  async unfinalise(phaseId: string, actorUserId: string | null = null) {
    const context = await this.pairing.requireContext(phaseId);
    const actor = { userId: actorUserId ?? undefined };
    if (!context.config.finalized) {
      await this.fighterStatus.followReopenedSwissPhase(phaseId, context.tournamentId, actor);
      return { finalized: null };
    }

    if (await hasStartedDownstreamBracket(this.supabase, context.tournamentId, phaseId)) {
      throw new ConflictException(
        'A bracket seeded from these standings has already started. Resuming would change the seeding it was built from.',
      );
    }

    await writeSwissConfig(this.supabase, phaseId, { ...context.config, finalized: null });
    await insertAuditLog(this.supabase.service, {
      actorUserId,
      action: 'swiss.unfinalise',
      entityType: 'phase',
      entityId: phaseId,
      payload: { wasFinalizedAt: context.config.finalized },
    });
    this.logger.log(`swiss phase ${phaseId} resumed`);
    await this.settleTournament(context.tournamentId, () =>
      this.completion.reopenUnlessOver(context.tournamentId),
    );
    await this.fighterStatus.followReopenedSwissPhase(phaseId, context.tournamentId, actor);
    return { finalized: null };
  }

  /** The Tournament's status follows the phase; a failure is logged, never thrown. */
  private async settleTournament(tournamentId: string, ask: () => Promise<unknown>) {
    try {
      await ask();
    } catch (err) {
      this.logger.warn(
        `Tournament completion after a Swiss finalise or resume of ${tournamentId} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
