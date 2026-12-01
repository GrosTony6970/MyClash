import type { SupabaseClient } from '@supabase/supabase-js';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { idOf, sidesOf } from '../matches/bout-sides';
import type { LiveSeat } from './team-roster-read';

/**
 * The finished team Matches of a member: the one owner of who fought them (rulings 1182, 1194,
 * 1198). A Match not finished is her live teams' (her live seats, ruling 1189).
 *
 * The story: Chloé fights two Lyon bouts, then David takes her place. The two stay on her page, and
 * are not on David's. A finished bout is judged for each of its teams apart:
 *   - the team has a record of it (a live line-up row, or a live hit stamped on its side): it is
 *     hers when a line-up or a stamp names one of her rows of the team;
 *   - the team has none (ended before any change, a forfeit, a typed result): it is hers when one
 *     of her rows was live at the bout's time: when it started; with no start, when it was planned
 *     (a result typed at 18:00 for a 10:00 bout is the 10:00 roster's); with neither, when it
 *     ended. The members of a team cannot change while its bout runs. A bout with no time at all
 *     comes only from a restored archive: the roster now.
 * The roster write keeps the retired rows this needs (0298). A hit with no stamp, as every one of
 * before 0297, is no record.
 */

/** One finished bout of hers, and the team she fought it for. */
export interface FoughtBout {
  matchId: string;
  teamId: string;
  tournamentId: string;
  /** Null only when the team's row was not read with hers. */
  teamName: string | null;
  /** The Slot she held then; null for a Reserve. */
  position: number | null;
}

interface SlotRow extends Record<string, unknown> {
  id: string;
  person_id: string;
  team_id: string;
  tournament_id: string;
  position: number | null;
  created_at: string;
  retired_at: string | null;
  /** A to-one embed: an object, or an array in the client's types. */
  teams: { name: string } | { name: string }[] | null;
}

interface BoutRow extends Record<string, unknown> {
  id: string;
  red_team_id: string | null;
  blue_team_id: string | null;
  started_at: string | null;
  scheduled_at: string | null;
  ended_at: string | null;
}

interface LineupRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  team_id: string;
  team_slot_id: string | null;
}

interface StampRow extends Record<string, unknown> {
  id: string;
  match_id: string;
  red_team_slot_id: string | null;
  red_position: number | null;
  blue_team_slot_id: string | null;
  blue_position: number | null;
}

/** A member's teams, from one read of her rows. */
export interface MemberTeams {
  /** Her live seats (ruling 1189), each Person's, by row id: what `liveSeatsOf` answers. */
  liveSeats: LiveSeat[];
  /** Each Person's finished bouts, in the order fought, each once; a Person with none is not in it. */
  fought: Map<string, FoughtBout[]>;
}

/**
 * The live seats and the finished bouts of each Person. Each read is paged and split; a refused
 * page throws `PageReadFailed`: read as empty, her bouts would vanish, or a teammate's appear.
 */
export async function boutsFoughtBy(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<MemberTeams> {
  const slots = await slotsOf(db, personIds);
  const bouts = await finishedBoutsOf(db, [...new Set(slots.map((slot) => slot.team_id))]);
  const record = await recordOf(db, bouts);

  const fought = new Map<string, FoughtBout[]>();
  for (const personId of new Set(slots.map((slot) => slot.person_id))) {
    const rows = slots.filter((slot) => slot.person_id === personId);
    const hers = bouts.flatMap((bout) => {
      const row = rowThatFought(bout, rows, record);
      return row ? [foughtBout(bout, row)] : [];
    });
    if (hers.length > 0) fought.set(personId, hers);
  }
  const liveSeats = slots.flatMap((slot) => (slot.retired_at === null ? [seatOf(slot)] : []));
  return { liveSeats, fought };
}

/** Every row of these Persons on a team, the retired ones too: they left, and they fought. */
function slotsOf(db: SupabaseClient, personIds: readonly string[]): Promise<SlotRow[]> {
  return readEveryRowInChunks<string, SlotRow>([...new Set(personIds)], (piece, after) => {
    const query = db
      .from('team_slots')
      .select(
        'id, person_id, team_id, tournament_id, position, created_at, retired_at, teams(name)',
      )
      .in('person_id', piece)
      .order('id');
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
}

/** The finished bouts of these teams, the earliest first. */
async function finishedBoutsOf(db: SupabaseClient, teamIds: string[]): Promise<BoutRow[]> {
  const rows = await readEveryRowInChunks<string, BoutRow>(teamIds, (piece, after) => {
    const teams = `(${piece.join(',')})`;
    const query = db
      .from('matches')
      .select('id, red_team_id, blue_team_id, started_at, scheduled_at, ended_at')
      .eq('status', 'completed')
      .or(`red_team_id.in.${teams},blue_team_id.in.${teams}`)
      .order('id');
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
  // A bout of two of the teams can be read by two pieces.
  const once = [...new Map(rows.map((bout) => [bout.id, bout])).values()];
  return once.sort((a, b) => (timeOf(a) ?? 0) - (timeOf(b) ?? 0));
}

/** What was recorded of these bouts: which teams have a record, and which rows it names. */
interface BoutRecord {
  /** By bout and team (`pairOf`). */
  teams: Set<string>;
  /** By bout and `team_slots` row (`pairOf`). */
  rows: Set<string>;
}

const pairOf = (matchId: string, id: string): string => `${matchId}:${id}`;

async function recordOf(db: SupabaseClient, bouts: readonly BoutRow[]): Promise<BoutRecord> {
  const record: BoutRecord = { teams: new Set(), rows: new Set() };
  if (bouts.length === 0) return record;
  const boutById = new Map(bouts.map((bout) => [bout.id, bout]));
  const note = (matchId: string, teamId: string | null | undefined, slotId: string | null) => {
    if (teamId) record.teams.add(pairOf(matchId, teamId));
    if (slotId !== null) record.rows.add(pairOf(matchId, slotId));
  };
  const [lineups, hits] = await Promise.all([
    lineupsOf(db, [...boutById.keys()]),
    stampedHitsOf(db, [...boutById.keys()]),
  ]);
  for (const row of lineups) note(row.match_id, row.team_id, row.team_slot_id);
  for (const hit of hits) {
    const bout = boutById.get(hit.match_id);
    if (hit.red_position !== null) note(hit.match_id, bout?.red_team_id, hit.red_team_slot_id);
    if (hit.blue_position !== null) note(hit.match_id, bout?.blue_team_id, hit.blue_team_slot_id);
  }
  return record;
}

/**
 * The live line-up rows of these bouts, both teams'. The hits stay read for every bout, also one
 * with a line-up: a stamp can name a member whose line-up tap was refused (ruling 1182).
 */
function lineupsOf(db: SupabaseClient, matchIds: string[]): Promise<LineupRow[]> {
  return readEveryRowInChunks<string, LineupRow>(matchIds, (piece, after) => {
    const query = db
      .from('match_lineups')
      .select('id, match_id, team_id, team_slot_id')
      .in('match_id', piece)
      .eq('voided', false)
      .order('id');
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
}

/** The live hits of these bouts that say who was on. A row comes with its number (0297). */
function stampedHitsOf(db: SupabaseClient, matchIds: string[]): Promise<StampRow[]> {
  return readEveryRowInChunks<string, StampRow>(matchIds, (piece, after) => {
    const query = db
      .from('exchanges')
      .select('id, match_id, red_team_slot_id, red_position, blue_team_slot_id, blue_position')
      .in('match_id', piece)
      .eq('voided', false)
      .or('red_position.not.is.null,blue_position.not.is.null')
      .order('id');
    return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
  });
}

/**
 * The row she fought this bout by, or null. Only a row of one of the bout's two teams. A row the
 * record names goes first: a pad with yesterday's roster can name her old team's row (ruling 1183)
 * while she is on the other team's roster, and a bout is on her page once.
 */
function rowThatFought(bout: BoutRow, rows: SlotRow[], record: BoutRecord): SlotRow | null {
  const ofTeams = rows.filter(
    (row) => row.team_id === bout.red_team_id || row.team_id === bout.blue_team_id,
  );
  const named = ofTeams.find((row) => record.rows.has(pairOf(bout.id, row.id)));
  const onRoster = ofTeams.find(
    (row) => !record.teams.has(pairOf(bout.id, row.team_id)) && wasLive(row, timeOf(bout)),
  );
  return named ?? onRoster ?? null;
}

/**
 * A bout's time: when it started; with no start (a forfeit, a typed result), when it was planned:
 * a paper result is judged by when the bout was meant to be fought, not when it was typed; with
 * neither, when it ended. Null for none.
 */
function timeOf(bout: BoutRow): number | null {
  const time = bout.started_at ?? bout.scheduled_at ?? bout.ended_at;
  return time === null ? null : Date.parse(time);
}

/** Whether a row was live at `time`; at no known time, whether it is live now. */
function wasLive(row: SlotRow, time: number | null): boolean {
  if (time === null) return row.retired_at === null;
  if (Date.parse(row.created_at) > time) return false;
  return row.retired_at === null || Date.parse(row.retired_at) > time;
}

function seatOf(row: SlotRow): LiveSeat {
  const team = Array.isArray(row.teams) ? (row.teams[0] ?? null) : row.teams;
  return {
    personId: row.person_id,
    teamId: row.team_id,
    tournamentId: row.tournament_id,
    position: row.position,
    teamName: team?.name ?? null,
  };
}

function foughtBout(bout: BoutRow, row: SlotRow): FoughtBout {
  const { teamId, tournamentId, teamName, position } = seatOf(row);
  return { matchId: bout.id, teamId, tournamentId, teamName, position };
}

/** What makes a bout hers. */
export interface OwnEntries {
  registrationIds: readonly string[];
  /** Her live teams (`MemberTeams.liveSeats`). */
  liveTeamIds: readonly string[];
  /** By bout: the team she fought it for (`boutsFoughtBy`). */
  foughtTeams: ReadonlyMap<string, string>;
}

/**
 * Her side keys for ONE bout row: her Registrations, and her team in it. A finished bout: the team
 * she fought it for; any other: her live teams (ruling 1189). Per bout, never one set for all: a
 * member who moved from Lyon to Paris has both teams, and one set would put her on the red side of
 * every Lyon-Paris bout.
 */
export function ownSidesOf(row: Record<string, unknown>, own: OwnEntries): Set<string> {
  if (row['status'] !== 'completed') return new Set([...own.registrationIds, ...own.liveTeamIds]);
  const team = own.foughtTeams.get(idOf(row['id']) ?? '');
  return new Set(team === undefined ? own.registrationIds : [...own.registrationIds, team]);
}

/** Whether a bout read for her is hers: one of its sides is in `own` (`ownSidesOf`). */
export function memberBoutKept(row: Record<string, unknown>, own: ReadonlySet<string>): boolean {
  const { red, blue } = sidesOf(row);
  return (red !== null && own.has(red)) || (blue !== null && own.has(blue));
}
