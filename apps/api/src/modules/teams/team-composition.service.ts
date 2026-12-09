import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { TeamRuleKind } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { acceptanceRowsOf, acceptedComposition } from './composition/accept';
import { compositionFor, judgementsOf } from './composition/composition-read';
import { teamRostersOf, teamWireOf, type TeamRoster } from './team-roster-read';

/**
 * "Accept as it is" on a team (slice 7a T7; ruling 1220, Calls 15, 29, 34, 36). The organiser
 * accepts, for the roster of now, a rule the team breaks or a fact it misses. The caller's role is
 * checked on the Tournament of the URL by the controller; the team is held to that Tournament here
 * (404 otherwise).
 *
 * The team is judged by the Teams list's own reader (`judgementsOf`), so each finding carries
 * `acceptable` (Call 36) and the keys stored are those of this read (`acceptanceRowsOf`). One
 * upsert on `(team_id, kind)` writes every kind accepted; then the audit line, best effort.
 *
 * A kind accepted already, whose acceptance still holds, is left as it is (`isLeftToAccept`, as the
 * members write does): no write, no audit line. When nothing is left, the answer is the team judged.
 *
 * THE RACES, named (the plan's races 4 and 5): a roster save that lands between this read and the
 * write changes the roster key, so the acceptance counts for nothing and the row shows "Breaks a
 * rule" again: the roster save wins. Two acceptances of one team and kind: the last one wins. So a
 * "Save and accept" of the same kind that lands between this read and this upsert loses its fresh
 * acceptance: this upsert writes it over with the old roster key, and the team shows "Breaks a
 * rule" though the organiser accepted twice. Recoverable: accept it again.
 */
@Injectable()
export class TeamCompositionService {
  private readonly logger = new Logger(TeamCompositionService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /** The team, its composition as these acceptances leave it. */
  async accept(
    tournamentId: string,
    teamId: string,
    kinds: readonly TeamRuleKind[],
    userId: string,
  ): Promise<TeamWire> {
    const db = this.supabase.service;
    const roster = await this.rosterOf(tournamentId, teamId);
    const judgement = compositionFor(await judgementsOf(db, [roster]), teamId);
    const rows = acceptanceRowsOf(judgement, [...new Set(kinds)], {
      teamId,
      userId,
      at: new Date().toISOString(),
    });
    if (rows.length > 0) {
      const { error } = await db
        .from('team_rule_exceptions')
        .upsert(rows, { onConflict: 'team_id,kind' });
      if (error) throw databaseFailed('the write of team_rule_exceptions', error);
      await this.writeAudit(
        userId,
        tournamentId,
        roster,
        rows.map((row) => row.kind),
      );
    }
    return teamWireOf(roster, acceptedComposition(judgement, rows));
  }

  /** The team, when it is one of the Tournament's; else 404. */
  private async rosterOf(tournamentId: string, teamId: string): Promise<TeamRoster> {
    const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
      teamRostersOf(this.supabase.service, { teamIds: [teamId] }),
    );
    const roster = rosters.find((read) => read.tournamentId === tournamentId);
    if (!roster) throw new NotFoundException(`Team ${teamId} not found`);
    return roster;
  }

  /**
   * Best effort, as the fork's audit (`writeForkAudit`): an acceptance must not fail because
   * logging did. A write that fails is said in our words, with the ids and the kinds.
   */
  private async writeAudit(
    actorUserId: string,
    tournamentId: string,
    roster: TeamRoster,
    kinds: readonly string[],
  ): Promise<void> {
    const notWritten = (reason: string) =>
      this.logger.warn(
        `The acceptance audit of team ${roster.teamId} of Tournament ${tournamentId} was not written (${reason}): kinds ${kinds.join(', ')}`,
      );
    try {
      const { error } = await insertAuditLog(this.supabase.service, {
        actorUserId,
        action: 'tournament.team_rules.accept',
        entityType: 'tournament',
        entityId: tournamentId,
        payload: { team: roster.name, kinds },
      });
      if (error) notWritten(databaseReason(error));
    } catch {
      notWritten('the write threw');
    }
  }
}
