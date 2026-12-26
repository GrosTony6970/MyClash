import { Injectable } from '@nestjs/common';
import { assertEventMember } from '../../common/auth/event-authz';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { teamRostersOf, type TeamRoster } from '../teams/team-roster-read';
import { teamMemberPersonsOf } from './team-fighters';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { switchesOf } from './event-commitments';
import { SettingsService } from './settings.service';
import {
  toRefereeMatchAssignments,
  toRegistrationPersons,
  toSidePeople,
  type RawRefereeAssignmentRow,
  type RawRegistrationRow,
  type RefereeMatchAssignmentsPayload,
} from './referee-match-assignments';
import { databaseFailed } from '../../common/database-failed';

/**
 * Serves the schedule board what it needs to run the one referee checker
 * (ADR-016) for itself, on every card move.
 *
 * The board already holds every bout and re-derives fighter conflicts on each
 * render. It cannot do the same for referees because it has no idea who is
 * refereeing what, nor which person a registration belongs to, nor which amber
 * rules the Event switched on. So this endpoint hands over those INPUTS rather
 * than a computed answer — a computed answer would be stale the instant a card
 * moved, which is the whole failure the board's own derivation exists to avoid.
 * Both scopes: a Pool crew is one Pool-scoped row, and a read of bout rows only
 * never saw it. A piste-scoped row has no window rule and stays out.
 *
 * Scope is the EVENT, not a tournament. A referee crossing from one tournament's
 * pool to another's bracket is the case most likely to be missed by eye, and a
 * per-tournament read cannot see it.
 *
 * The same read lists every side and its people by Person of the Event (`sides`), for the
 * board's person check (ruling 1105); the board re-reads it when it goes stale (ruling 1138).
 *
 * Rows to payload is in ./referee-match-assignments, which is pure and carries
 * the id-space rule. This file is the query and the authorization.
 */

@Injectable()
export class RefereeMatchAssignmentsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly settings: SettingsService,
  ) {}

  async getForEvent(eventId: string, userId: string): Promise<RefereeMatchAssignmentsPayload> {
    // Staff data: any member of the organisation, published or not. See
    // `assertEventMember` for why this is not the public read gate.
    await assertEventMember({ supabase: this.supabase, orgs: this.organizations }, eventId, userId);

    // `referee_assignments.event_id` is a real column, so the per-match crew
    // needs no walk down through tournaments and phases.
    const assignments = toRefereeMatchAssignments(await this.dutiesOf(eventId));
    const rules = switchesOf(await this.settings.getSettings(eventId));

    // `registrations` keys on `tournament_id` and carries no event id, so the
    // event's tournaments have to be resolved first.
    const { data: tournamentRows, error: tournamentErr } = await this.supabase.service
      .from('tournaments')
      .select('id')
      .eq('event_id', eventId);
    if (tournamentErr) throw databaseFailed('the read of tournaments', tournamentErr);
    const tournamentIds = ((tournamentRows ?? []) as Array<{ id: string }>).map((t) => t.id);
    if (tournamentIds.length === 0) {
      return { assignments, registrations: [], teamMembers: [], sides: [], rules };
    }

    const registrationRows = await this.registrationsOf(tournamentIds);
    const rosters = await this.rostersOf(tournamentIds);
    return {
      assignments,
      registrations: toRegistrationPersons(registrationRows),
      teamMembers: teamMemberPersonsOf(rosters),
      sides: toSidePeople(registrationRows, rosters),
      rules,
    };
  }

  /**
   * Every duty of the Event, both scopes, page after page (ruling 1138): PostgREST can cut a read at
   * 1,000 rows without an error, and a short list reads as a clean board. A refused page answers
   * through `databaseFailed`.
   */
  private async dutiesOf(eventId: string): Promise<RawRefereeAssignmentRow[]> {
    try {
      const { rows } = await readEveryRowById<Record<string, unknown>>((after) => {
        const query = this.supabase.service
          .from('referee_assignments')
          .select(
            'id, scope_type, match_id, pool_id, role, conflicts_jsonb, global_persons ( id, given_name, family_name, display_name )',
          )
          .eq('event_id', eventId)
          .in('scope_type', ['match', 'pool'])
          .order('id', { ascending: true });
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      });
      return rows as unknown as RawRefereeAssignmentRow[];
    } catch (err) {
      if (err instanceof PageReadFailed)
        throw databaseFailed('a paged read of referee_assignments', err);
      throw err;
    }
  }

  /** Every Registration of the Event's Tournaments with her Person, paged like the duties. */
  private async registrationsOf(tournamentIds: string[]): Promise<RawRegistrationRow[]> {
    try {
      const rows = await readEveryRowInChunks<string, Record<string, unknown>>(
        tournamentIds,
        (piece, after) => {
          const query = this.supabase.service
            .from('registrations')
            .select('id, persons ( id, global_person_id, given_name, family_name )')
            .in('tournament_id', piece)
            .order('id', { ascending: true });
          return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
        },
      );
      return rows as unknown as RawRegistrationRow[];
    } catch (err) {
      if (err instanceof PageReadFailed) throw databaseFailed('a paged read of registrations', err);
      throw err;
    }
  }

  /**
   * Every team of the Event with its named members, an empty team too. A refused page fails:
   * the board then says its referee check is unavailable, never an all-clear read from half a
   * roster.
   */
  private async rostersOf(tournamentIds: string[]): Promise<TeamRoster[]> {
    try {
      return await teamRostersOf(this.supabase.service, { tournamentIds });
    } catch (err) {
      if (err instanceof PageReadFailed)
        throw databaseFailed('a paged read of the team rosters', err);
      throw err;
    }
  }
}
