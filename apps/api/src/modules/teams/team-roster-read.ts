import type { SupabaseClient } from '@supabase/supabase-js';
import { teamOutStatusOf, type TeamOutStatus } from '@myclash/types/team-out';
import type { TeamComposition } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import { inListChunks, READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { eventHemaRatingsId, type RatedPerson } from '../hema-ratings/event-hema-ratings-id';
import { personName } from '../referees/referee-match-assignments';

/**
 * The one reader of the teams' rosters (slice 1c-2a, call 8). Every reader of a team's members
 * goes through it: the Teams list, the referee board, the drafts' notice, the schedule board, the
 * team's rating (`teamRatings`), and a member's own schedule (`liveSeatsOf`, below).
 *
 * It reads `teams`, one row per team, so a team with no member is there too, with its live
 * members embedded. A live member is a `team_slots` row with no `retired_at`. The filter runs here,
 * on the column the read selects, so the select string pins it. PostgREST can cut a read at 1000 rows
 * and says nothing, so the read is paged by id (`readEveryRowById`), and a long id list is split
 * (`inListChunks`): rule 8 must never miss a team.
 */
const TEAM_ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';

/** One named member, as the roster holds it. */
export interface RosterMember {
  /** The member's row of the team (`team_slots`): what a line-up and a stamp name. */
  teamSlotId: string;
  personId: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
  captain: boolean;
  name: string;
  /** Null when the Person has no Global Person: referee rule 8 cannot see them. */
  globalPersonId: string | null;
  /**
   * The HEMA Ratings id the Event uses for the member (`eventHemaRatingsId`); null for none. The
   * team's rating reads it (`teamRatings`). Never sent on the Teams wire.
   */
  hemaRatingsId: string | null;
}

/** One team and its live members: the Slot holders by Slot number, then the Reserves by name. */
export interface TeamRoster {
  teamId: string;
  tournamentId: string;
  name: string;
  slug: string;
  size: number;
  seed: number | null;
  color: string | null;
  logoUrl: string | null;
  /** Null while the team is in; else the organiser's word for it out (slice 8, ruling 1341). */
  outStatus: TeamOutStatus | null;
  members: RosterMember[];
}

type ProfileColumns = NonNullable<RatedPerson['global_persons']>;

interface PersonColumns {
  given_name: string | null;
  family_name: string | null;
  global_person_id: string | null;
  hema_ratings_id?: string | null;
  /** A to-one embed, like `persons` below: an object, or an array in the client's types. */
  global_persons?: ProfileColumns | ProfileColumns[] | null;
}

interface SlotRow {
  id: string;
  position: number | null;
  person_id: string | null;
  is_captain: boolean;
  retired_at: string | null;
  /** A to-one embed: PostgREST nests an object; the client's types say an array. Both are read. */
  persons: PersonColumns | PersonColumns[] | null;
}

interface TeamRow extends Record<string, unknown> {
  id: string;
  tournament_id: string;
  name: string;
  slug: string;
  size: number;
  seed: number | null;
  color: string | null;
  logo_url: string | null;
  /** Read through `teamOutStatusOf`: anything but the two words is "in". */
  out_status: unknown;
  team_slots: SlotRow[] | null;
}

/** The team of `rosters` the person is a member of; an out team holds its members too. */
export const teamHolding = (
  rosters: readonly TeamRoster[],
  personId: string,
): TeamRoster | undefined =>
  rosters.find((roster) => roster.members.some((member) => member.personId === personId));

/** Those of `personIds` who are a member of a team, each with the team's name. */
export const seatedAmong = (rosters: readonly TeamRoster[], personIds: readonly string[]) =>
  personIds.flatMap((personId) => {
    const team = teamHolding(rosters, personId);
    const member = team?.members.find((one) => one.personId === personId);
    return team && member ? [{ personName: member.name, teamName: team.name }] : [];
  });

/** Which teams: every team of these Tournaments, or these teams. */
export type RosterScope = { tournamentIds: readonly string[] } | { teamIds: readonly string[] };

/**
 * The rosters of the teams in `scope`, in no promised order. A refused page throws
 * `PageReadFailed`: the caller decides what its reader sees.
 */
export async function teamRostersOf(db: SupabaseClient, scope: RosterScope): Promise<TeamRoster[]> {
  const column = 'tournamentIds' in scope ? 'tournament_id' : 'id';
  const ids = 'tournamentIds' in scope ? scope.tournamentIds : scope.teamIds;
  const rosters: TeamRoster[] = [];
  for (const piece of inListChunks([...new Set(ids)])) {
    const { rows } = await readEveryRowById<TeamRow>((after) => {
      const query = db.from('teams').select(TEAM_ROSTER_SELECT).in(column, piece).order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    });
    rosters.push(...rows.map(rosterOf));
  }
  return rosters;
}

const LIVE_SEAT_SELECT = 'id, person_id, team_id, tournament_id, position, teams(name, out_status)';

/** One live seat of a Person: a Slot, or a Reserve's place. */
export interface LiveSeat {
  personId: string;
  teamId: string;
  tournamentId: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
  /** Null only when the team's row was not read with the seat. */
  teamName: string | null;
}

/** A live seat as `liveSeatsOf` reads it: with its team's out status (slice 8). */
export interface LiveSeatOfTeam extends LiveSeat {
  /**
   * Read through `teamOutStatusOf`: null while the team is in, or when its row was not read. Only
   * the public roles read it (ruling 1367); the gear check and the next bout keep an out team's
   * members.
   */
  teamOut: TeamOutStatus | null;
}

type SeatTeam = { name: string; out_status: unknown };

interface SeatRow extends Record<string, unknown> {
  id: string;
  person_id: string;
  team_id: string;
  tournament_id: string;
  position: number | null;
  /** A to-one embed: an object, or an array in the client's types. */
  teams: SeatTeam | SeatTeam[] | null;
}

/**
 * The live seats of these Persons (slice 1c-2b, call 8): Slot holders and Reserves alike, since a
 * Reserve fights the whole team Match (ruling 1106). Live rows only, the roster now: whose a Match
 * not yet played or running is (ruling 1189). A finished one is whose fought it
 * (`boutsFoughtBy`, fought-bouts.ts), so a reader that looks back asks that one, which answers
 * the live seats too, from the same read of her rows. Read from the
 * members' side, so a Person's seats need no Tournament; paged by id and split like
 * `teamRostersOf`. A refused page throws `PageReadFailed`.
 */
export async function liveSeatsOf(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<LiveSeatOfTeam[]> {
  const rows = await readEveryRowInChunks<string, SeatRow>(
    [...new Set(personIds)],
    (piece, after) => {
      const query = db
        .from('team_slots')
        .select(LIVE_SEAT_SELECT)
        .in('person_id', piece)
        .is('retired_at', null)
        .order('id');
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    },
  );
  return rows.map((row) => {
    const team = Array.isArray(row.teams) ? (row.teams[0] ?? null) : row.teams;
    return {
      personId: row.person_id,
      teamId: row.team_id,
      tournamentId: row.tournament_id,
      position: row.position,
      teamName: team?.name ?? null,
      teamOut: teamOutStatusOf(team?.out_status),
    };
  });
}

function rosterOf(row: TeamRow): TeamRoster {
  const members = (row.team_slots ?? []).flatMap((slot): RosterMember[] => {
    // A retired row is history (slice 2); a row with no Person names nobody.
    if (slot.retired_at !== null || slot.person_id === null) return [];
    const person = Array.isArray(slot.persons) ? (slot.persons[0] ?? null) : slot.persons;
    const profile = Array.isArray(person?.global_persons)
      ? (person.global_persons[0] ?? null)
      : (person?.global_persons ?? null);
    return [
      {
        teamSlotId: slot.id,
        personId: slot.person_id,
        position: slot.position,
        captain: slot.is_captain,
        name: person ? personName(person) : '',
        globalPersonId: person?.global_person_id ?? null,
        hemaRatingsId: eventHemaRatingsId(
          person && { hema_ratings_id: person.hema_ratings_id, global_persons: profile },
        ),
      },
    ];
  });
  return {
    teamId: row.id,
    tournamentId: row.tournament_id,
    name: row.name,
    slug: row.slug,
    size: row.size,
    seed: row.seed,
    color: row.color,
    logoUrl: row.logo_url,
    outStatus: teamOutStatusOf(row.out_status),
    members: members.sort(bySlotThenName),
  };
}

function bySlotThenName(a: RosterMember, b: RosterMember): number {
  if (a.position !== null && b.position !== null) return a.position - b.position;
  if (a.position !== null) return -1;
  if (b.position !== null) return 1;
  return a.name.localeCompare(b.name);
}

/**
 * Whether referee rule 8 cannot see every Fighter of the team (call 9; ADR-016): a Slot with no
 * name (fewer named Slots than the size), or a named member, Slot holder or Reserve, with no Global
 * Person. The one owner of this answer: every notice and mark follows it.
 */
export function uncheckedTeam(roster: {
  size: number;
  members: readonly Pick<RosterMember, 'position' | 'globalPersonId'>[];
}): boolean {
  const namedSlots = roster.members.filter((member) => member.position !== null).length;
  return (
    namedSlots < roster.size || roster.members.some((member) => member.globalPersonId === null)
  );
}

/**
 * The teams among `teamIds` that rule 8 cannot fully see: each whose roster is `uncheckedTeam`, and
 * each the roster read did not return (deleted meanwhile). A missing roster counts as unchecked,
 * never as checked: a notice that goes quiet because MyClash found no roster is the bug. The web
 * reads a team missing from its list the same way (`boutTeamsUnchecked`).
 */
export function uncheckedTeamIdsOf(
  teamIds: Iterable<string>,
  rosters: readonly TeamRoster[],
): Set<string> {
  const read = new Map(rosters.map((roster) => [roster.teamId, roster]));
  const unchecked = new Set<string>();
  for (const id of teamIds) {
    const roster = read.get(id);
    if (roster === undefined || uncheckedTeam(roster)) unchecked.add(id);
  }
  return unchecked;
}

/** A roster as the API answers it, with its verdict on the team rules (`compositionsOf`). */
export function teamWireOf(roster: TeamRoster, composition: TeamComposition | null): TeamWire {
  return {
    id: roster.teamId,
    tournamentId: roster.tournamentId,
    name: roster.name,
    slug: roster.slug,
    size: roster.size,
    seed: roster.seed,
    color: roster.color,
    logoUrl: roster.logoUrl,
    members: roster.members.map((member) => ({
      personId: member.personId,
      name: member.name,
      position: member.position,
      captain: member.captain,
      checked: member.globalPersonId !== null,
    })),
    unchecked: uncheckedTeam(roster),
    composition,
    outStatus: roster.outStatus,
  };
}
