import { Injectable, NotFoundException } from '@nestjs/common';
import type { TeamRatingsRefreshAnswer, TeamWire } from '@myclash/types/team-view';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { SupabaseService } from '../supabase/supabase.service';
import { acceptanceRowsOf, acceptedComposition, type ShownOnRow } from './composition/accept';
import { writeAcceptanceAudit } from './composition/accept-audit';
import { compositionFor, judgementsOf } from './composition/composition-read';
import {
  acceptedMovedOf,
  assertNotDrawn,
  ratedWeaponOf,
  ratingsToSend,
} from './composition/refresh';
import { snapshotHeld } from './composition/snapshot-held';
import { hemaRatingsNotSynced } from './team-refusals';
import { teamRostersOf, teamWireOf, type TeamRoster } from './team-roster-read';

/**
 * "Accept as it is" on a team (slice 7a T7; ruling 1220, Calls 15, 29, 34, 36). The organiser
 * accepts, for the roster of now, a rule the team breaks or a fact it misses. The caller's role is
 * checked on the Tournament of the URL by the controller; the team is held to that Tournament here
 * (404 otherwise).
 *
 * The team is judged by the Teams list's own reader (`judgementsOf`), so each finding carries
 * `acceptable` (Call 36) and the keys stored are those of this read (`acceptanceRowsOf`). Each
 * finding is accepted only as the organiser was shown it, and for the roster it was shown for
 * (`isAsShown`, `isSameRoster`, ruling 1080). One upsert on `(team_id, kind)` writes every kind
 * accepted; then the audit line, best effort, the same line "Save and accept" writes
 * (`writeAcceptanceAudit`, Call 45).
 *
 * A kind accepted already, whose acceptance still holds, is left as it is (as the members write
 * does): no write, no audit line. When nothing is left, the answer is the team judged.
 *
 * THE RACES, named (the plan's races 4 and 5): a roster save that lands between this read and the
 * write changes the roster key, so the acceptance counts for nothing and the row shows "Breaks a
 * rule" again: the roster save wins. Two acceptances of one team and kind: the last one wins. So a
 * "Save and accept" of the same kind that lands between this read and this upsert loses its fresh
 * acceptance: this upsert writes it over with the old roster key, and the team shows "Breaks a
 * rule" though the organiser accepted twice. Recoverable: accept it again.
 *
 * And "Refresh ratings" (T8; Calls 7, 30, 34, 37; ruling 1223): every named member's rating read
 * again, before the draw, and written in one database call.
 */
@Injectable()
export class TeamCompositionService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly hemaRatings: HemaRatingsService,
  ) {}

  /**
   * Refused for a Tournament of individuals, with stored rules that cannot be read, with no rating
   * rule or no weapon, or once drawn (`ratedWeaponOf`, `assertNotDrawn`), and before any HEMA
   * Ratings sync on this stack (409 `hema_ratings_not_synced`, Call 42: with no snapshot every
   * member would be written "unrated" over the ratings taken) when a named member has a HEMA
   * Ratings id: one with none is unrated whatever the snapshot says. Else every named member is
   * rated strictly (a snapshot that cannot be read is the 500 of `databaseFailed`, and nothing is
   * written), and one call of `refresh_team_member_ratings` writes them all or none. It answers
   * the rows it wrote, never the rows sent, and the accepted teams whose numbers moved.
   *
   * THE RACE, named (the plan's race 3, Call 37): a save that removes Ben between the roster read
   * and the call has deleted his row; the function writes only the members on a live row of their
   * team, read in the same statement, so Ben gets none and `members` does not count him. The
   * judgement after reads the rosters of before: a roster changed in between shows whole at the
   * next read of the Teams list (race 6).
   *
   * Named, not fixed: when the judgement after fails once the call has committed, the route
   * answers 500 though the ratings were written. A retry is harmless (the same ratings again), but
   * it answers `acceptedMoved: []`: the list of accepted teams to look at again is lost.
   *
   * Named, not fixed: a fighter whose profile fetch failed in the nightly sync is stored in that
   * snapshot with no ratings, so a refresh writes her unrated over the rating taken when she was
   * named. The draw and the seeding read the same snapshot. A later refresh, after a sync that
   * fetched her, repairs it before the draw.
   */
  async refreshRatings(tournamentId: string): Promise<TeamRatingsRefreshAnswer> {
    const db = this.supabase.service;
    const { weapon, rosters, hemaIds } = await this.toRefresh(tournamentId);
    const byHemaId = await this.hemaRatings.resolveWeightedRatings([...new Set(hemaIds)], weapon);
    const before = await judgementsOf(db, rosters);
    const { data, error } = await db.rpc('refresh_team_member_ratings', {
      p_tournament_id: tournamentId,
      p_ratings: ratingsToSend(rosters, weapon, byHemaId),
    });
    if (error) throw databaseFailed('the call of refresh_team_member_ratings', error);
    const after = await judgementsOf(db, rosters);
    return { members: data as number, acceptedMoved: acceptedMovedOf(rosters, before, after) };
  }

  /** Every refusal of a refresh before its write, and what it will read again. */
  private async toRefresh(tournamentId: string) {
    const db = this.supabase.service;
    const weapon = await ratedWeaponOf(db, tournamentId);
    await assertNotDrawn(db, tournamentId);
    const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
      teamRostersOf(db, { tournamentIds: [tournamentId] }),
    );
    const hemaIds = rosters.flatMap((roster) =>
      roster.members.flatMap((member) => member.hemaRatingsId ?? []),
    );
    // A member with no HEMA Ratings id is unrated whatever the snapshot says: with nobody holding
    // an id, no snapshot is asked for.
    if (hemaIds.length > 0 && !(await snapshotHeld(this.hemaRatings))) {
      throw hemaRatingsNotSynced();
    }
    return { weapon, rosters, hemaIds };
  }

  /** How many people `refreshRatings` will read again, or the refusal it will answer. */
  async checkRefresh(tournamentId: string): Promise<{ members: number }> {
    const { rosters } = await this.toRefresh(tournamentId);
    return { members: rosters.reduce((sum, roster) => sum + roster.members.length, 0) };
  }

  /** The team, its composition as these acceptances leave it. */
  async accept(
    tournamentId: string,
    teamId: string,
    shown: ShownOnRow,
    userId: string,
  ): Promise<TeamWire> {
    const db = this.supabase.service;
    const roster = await this.rosterOf(tournamentId, teamId);
    const judgement = compositionFor(await judgementsOf(db, [roster]), teamId);
    const rows = acceptanceRowsOf(judgement, roster, shown, {
      teamId,
      userId,
      at: new Date().toISOString(),
    });
    if (rows.length > 0) {
      const { error } = await db
        .from('team_rule_exceptions')
        .upsert(rows, { onConflict: 'team_id,kind' });
      if (error) throw databaseFailed('the write of team_rule_exceptions', error);
      await writeAcceptanceAudit(db, {
        actorUserId: userId,
        tournamentId,
        teamId,
        teamName: roster.name,
        kinds: rows.map((row) => row.kind),
      });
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
}
