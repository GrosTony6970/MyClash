import { Injectable, NotFoundException } from '@nestjs/common';
import type { PublicTeam, PublicTeamPage } from '@myclash/types/public-team';
import {
  hiddenFromReader,
  type CompetitionEvent,
  type PublicReader,
} from '../../common/auth/competition-visibility';
import { assertCanReadEventRow, eventNotFound } from '../../common/auth/event-read-gate';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { storedKind } from '../events/tournament-kind';
import { FOUGHT_STATUSES } from '../matches/fought-match';
import { scorerNamesOf } from '../matches/team-scorer-names';
// Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
import { ScoringService } from '../matches/scoring.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { TEAM_BOUT_SELECT, publicTeamOf, teamBoutOf, teamPageScorers } from './team-page';
import { teamRostersOf, type TeamRoster } from './team-roster-read';

/** `isPublicEvent` reads `event_kind`: a row read without it counts as a standard Event. */
const EVENT_SELECT = 'id, status, organization_id, event_kind';
const TOURNAMENT_SELECT = 'id, status, entrant_kind';

type Row = Record<string, unknown>;

/**
 * The public teams of a team Tournament and a team's page (slice 4 plan, A4). One gate, one 404
 * per level (call 20): the Event by its slug through `assertCanReadEventRow` (an unknown Event, a
 * draft and a TEST Event answer the Event's words), the Tournament through `hiddenFromReader` (an
 * unknown or hidden Tournament, and an unknown team, answer the Tournament's words). The gate runs
 * on every request: the request's moment wins over a publish or an unpublish.
 */
@Injectable()
export class PublicTeamsService {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly scoring: ScoringService,
  ) {}

  /** The teams by name; none for an individual Tournament. */
  async list(
    eventSlug: string,
    tournamentSlug: string,
    reader: PublicReader,
  ): Promise<PublicTeam[]> {
    const tournament = await this.readableTournament(eventSlug, tournamentSlug, reader);
    if (tournament.kind !== 'team') return [];
    const rosters = await this.rostersOf(tournament.id);
    return rosters.sort((a, b) => a.name.localeCompare(b.name)).map(publicTeamOf);
  }

  /**
   * The team, its bouts (voided ones out), and who scored over the bouts it fought. A team is
   * addressed by its slug, which a rename keeps (call 5).
   */
  async page(
    eventSlug: string,
    tournamentSlug: string,
    teamSlug: string,
    reader: PublicReader,
  ): Promise<PublicTeamPage> {
    const tournament = await this.readableTournament(eventSlug, tournamentSlug, reader);
    const unknown = tournamentNotFound(tournamentSlug);
    if (tournament.kind !== 'team') throw unknown;
    const roster = (await this.rostersOf(tournament.id)).find((team) => team.slug === teamSlug);
    if (!roster) throw unknown;
    const rows = await this.boutsOf(tournament.id, roster.teamId);
    // `pricedSheets` faults on a bout that is not two teams: a bracket bout whose other side is
    // not known yet (a bye) is listed, never priced.
    const fought = rows
      .filter((row) => (FOUGHT_STATUSES as readonly unknown[]).includes(row['status']))
      .filter((row) => row['red_team_id'] && row['blue_team_id'])
      .map((row) => row['id'] as string);
    return {
      team: publicTeamOf(roster),
      bouts: rows.map((row) => teamBoutOf(row, roster.teamId)),
      scorers: fought.length === 0 ? null : await this.scorersOf(fought, roster.teamId),
    };
  }

  /** The Tournament the reader may see, and its kind: else the Event's or the Tournament's 404. */
  private async readableTournament(
    eventSlug: string,
    tournamentSlug: string,
    reader: PublicReader,
  ): Promise<{ id: string; kind: 'individual' | 'team' }> {
    const db = this.supabase.service;
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const events = await db.from('events').select(EVENT_SELECT).eq('slug', eventSlug).maybeSingle();
    if (events.error) throw databaseFailed('the read of events', events.error);
    const event = events.data as CompetitionEvent | null;
    // `assertCanReadEventRow` returns on a missing row: the unknown Event is this door's 404.
    if (!event) throw eventNotFound(eventSlug);
    await assertCanReadEventRow(deps, eventSlug, event, () => Promise.resolve(reader.userId));
    const tournaments = await db
      .from('tournaments')
      .select(TOURNAMENT_SELECT)
      .eq('event_id', event.id)
      .eq('slug', tournamentSlug)
      .maybeSingle();
    if (tournaments.error) throw databaseFailed('the read of tournaments', tournaments.error);
    const row = tournaments.data as { id: string; status: string; entrant_kind: unknown } | null;
    const unknown = tournamentNotFound(tournamentSlug);
    if (!row) throw unknown;
    if (await hiddenFromReader(deps, { tournamentStatus: row.status, event }, reader))
      throw unknown;
    return { id: row.id, kind: storedKind(row.entrant_kind) };
  }

  private rostersOf(tournamentId: string): Promise<TeamRoster[]> {
    const db = this.supabase.service;
    return pagedReadOrFault('the read of teams', () =>
      teamRostersOf(db, { tournamentIds: [tournamentId] }),
    );
  }

  /**
   * The team's bouts, red or blue, in one read: a team fights a handful of bouts, far under the
   * 1000 rows PostgREST cuts a read at. The time order, the bouts not yet placed last.
   */
  private async boutsOf(tournamentId: string, teamId: string): Promise<Row[]> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(TEAM_BOUT_SELECT)
      .eq('phases.tournament_id', tournamentId)
      .or(`red_team_id.eq.${teamId},blue_team_id.eq.${teamId}`)
      .neq('status', 'voided')
      .order('scheduled_at', { ascending: true, nullsFirst: false })
      .order('id');
    if (error) throw databaseFailed('the read of matches', error);
    // A select built from pieces is typed as an error string by supabase-js: the rows are plain.
    return (data ?? []) as unknown as Row[];
  }

  /** Who scored over these bouts: the scorer once for all of them (call 15), in their order. */
  private async scorersOf(matchIds: string[], teamId: string) {
    const sheets = await this.scoring.pricedSheets(matchIds);
    const byId = new Map(sheets.map((sheet) => [sheet.matchId, sheet]));
    const inOrder = matchIds.flatMap((id) => byId.get(id) ?? []);
    const names = await scorerNamesOf(this.supabase.service, inOrder);
    return teamPageScorers(inOrder, teamId, names);
  }
}

/** The Tournament's 404: an unknown or hidden Tournament, and an unknown team (call 20). */
const tournamentNotFound = (slug: string) => new NotFoundException(`Tournament ${slug} not found`);
