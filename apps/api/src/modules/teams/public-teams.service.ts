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
import type { PricedSheet } from '../matches/priced-sheets';
import { scorerNamesFrom, stampedSlotIds } from '../matches/team-scorer-names';
// Value imports, not `import type`: Nest needs the runtime classes for DI metadata.
import { ScoringService } from '../matches/scoring.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { fighterSlugsOf } from './team-member-links';
import {
  TEAM_BOUT_SELECT,
  publicTeamOf,
  teamBoutOf,
  teamOnPageOf,
  teamPageScorers,
} from './team-page';
import { teamRostersOf, type TeamRoster } from './team-roster-read';

/** `isPublicEvent` reads `event_kind`: a row read without it counts as a standard Event. */
const EVENT_SELECT = 'id, status, organization_id, event_kind';
const TOURNAMENT_SELECT = 'id, name, status, entrant_kind';

/** The Tournament the reader may see. */
interface ReadableTournament {
  id: string;
  name: string;
  status: string;
  kind: 'individual' | 'team';
}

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
   * The team, its bouts (voided ones out), and who scored over the bouts it fought; a member and a
   * row of who scored link to the person's fighter page where it answers (call 19). A team is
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
    // Race: the bouts are read above, then `pricedSheets` reads them again. A bout voided between
    // the two reads is still priced, so it counts once in this answer; a bracket side cleared
    // between them makes the scorer fault, so this answer fails (the page's load-failed state).
    // Both are one answer wide: the next read (the page refreshes, at most once per 10 s) wins.
    const sheets = fought.length === 0 ? [] : await this.sheetsOf(fought);
    const stamped = stampedSlotIds(sheets, roster.teamId);
    // One read of the links (call 19) for the members and the rows of who scored alike.
    const slugs = await fighterSlugsOf(this.supabase, [
      ...roster.members.map((member) => member.teamSlotId),
      ...stamped,
    ]);
    // Race: a roster saved while the page reads. The members and their names come from the roster
    // read above, the hits from the sheets read after it. A member row the save retired, or one a
    // hit stamped after it, is on no roster read here: it is read by its id, with its Person, so
    // its hits still sum on her (`teamScorers`' key). One answer wide: the next read wins.
    const names =
      sheets.length === 0 ? null : await scorerNamesFrom(this.supabase.service, [roster], stamped);
    return {
      tournament: { name: tournament.name, status: tournament.status },
      team: teamOnPageOf(roster, slugs),
      bouts: rows.map((row) => teamBoutOf(row, roster.teamId)),
      scorers: names === null ? null : teamPageScorers(sheets, roster.teamId, names, slugs),
    };
  }

  /** The Tournament the reader may see, and its kind: else the Event's or the Tournament's 404. */
  private async readableTournament(
    eventSlug: string,
    tournamentSlug: string,
    reader: PublicReader,
  ): Promise<ReadableTournament> {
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
    const row = tournaments.data as {
      id: string;
      name: string;
      status: string;
      entrant_kind: unknown;
    } | null;
    const unknown = tournamentNotFound(tournamentSlug);
    if (!row) throw unknown;
    if (await hiddenFromReader(deps, { tournamentStatus: row.status, event }, reader))
      throw unknown;
    return { id: row.id, name: row.name, status: row.status, kind: storedKind(row.entrant_kind) };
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

  /** The priced sheets of these bouts: the scorer once for all of them (call 15), in their order. */
  private async sheetsOf(matchIds: string[]): Promise<PricedSheet[]> {
    const sheets = await this.scoring.pricedSheets(matchIds);
    const byId = new Map(sheets.map((sheet) => [sheet.matchId, sheet]));
    return matchIds.flatMap((id) => byId.get(id) ?? []);
  }
}

/** The Tournament's 404: an unknown or hidden Tournament, and an unknown team (call 20). */
const tournamentNotFound = (slug: string) => new NotFoundException(`Tournament ${slug} not found`);
