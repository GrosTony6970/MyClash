/**
 * The rows a recap is made of, one function for each read, so that each read has one owner: `RecapPartsService`
 * asks them for "what did she do, and is it over?", and the cards are made of the same rows.
 *
 * Every read is split and paged, and a failed one is a fault (`databaseFailed`), never "nothing": read as
 * nothing, somebody would lose a card, or get a recap while a bout is still to come. The rows of a draft are
 * here too: `recap-parts.ts` leaves them out.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { type RefereedBout, refereesOfBouts } from '../matches/referees-of-bouts';
import { boutsFoughtBy } from '../teams/fought-bouts';
import type {
  CrewBoutRow,
  EntryRow,
  EntryWithBouts,
  EventRow,
  FoughtRow,
  RecapPerson,
  SeatRow,
  TaughtRow,
  TeamRow,
  TeamWithBouts,
} from './recap-parts';

export type EntryBoutRow = FoughtRow & {
  red_registration_id: string | null;
  blue_registration_id: string | null;
};

/** Each of these ids once, without the missing ones. */
export const idsOf = (ids: Iterable<string | null>): string[] => [
  ...new Set([...ids].filter((id): id is string => id !== null)),
];

/** The rows of each key, in their order. */
export function groupedBy<T>(rows: Iterable<T>, keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

export const readEvents = (db: SupabaseClient, eventIds: readonly string[]): Promise<EventRow[]> =>
  readEveryRowOfListOrFault<EventRow>('the read of events', eventIds, (piece) =>
    db
      .from('events')
      .select('id, status, start_date, end_date, timezone, event_kind')
      .in('id', piece),
  );

/** Whose bout it was, and whether it was fought. */
export const ENTRY_BOUT_SELECT =
  'id, red_registration_id, blue_registration_id, started_at, end_reason';

/** The finished bouts of these entries, each once: one whose sides are in two pieces is read twice. */
export async function readFinishedBouts<Row extends EntryBoutRow>(
  db: SupabaseClient,
  entryIds: readonly string[],
  columns: string,
): Promise<Row[]> {
  const rows = await readEveryRowOfListOrFault<Row>('the read of matches', entryIds, (piece) => {
    const list = `in.(${piece.join(',')})`;
    return db
      .from('matches')
      .select(columns)
      .eq('status', 'completed')
      .or(`red_registration_id.${list},blue_registration_id.${list}`);
  });
  return [...new Map(rows.map((bout) => [bout.id, bout])).values()];
}

/** The entries of these people, whatever their status, each with its finished bouts. */
export async function readEntries(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<EntryWithBouts[]> {
  const entries = await readEveryRowOfListOrFault<EntryRow>(
    'the read of registrations',
    personIds,
    (piece) =>
      db
        .from('registrations')
        .select('id, person_id, status, tournaments(id, status, events(id, status, event_kind))')
        .in('person_id', piece),
  );
  const bouts = await readFinishedBouts<EntryBoutRow>(
    db,
    entries.map(({ id }) => id),
    ENTRY_BOUT_SELECT,
  );
  const bySide = groupedBy(
    bouts.flatMap((bout) =>
      idsOf([bout.red_registration_id, bout.blue_registration_id]).map((side) => ({ side, bout })),
    ),
    ({ side }) => side,
  );
  return entries.map((entry) => ({
    entry,
    bouts: (bySide.get(entry.id) ?? []).map(({ bout }) => bout),
  }));
}

/** Whether a team's bout was fought. */
export const TEAM_BOUT_SELECT = 'id, started_at, end_reason';

/**
 * The teams of these people: those they sit in now, and those they left and fought for. Which bouts are theirs
 * is `boutsFoughtBy`'s; it counts a forfeit too and says no Start, so those bouts are read again.
 */
export async function readTeams<Row extends FoughtRow>(
  db: SupabaseClient,
  personIds: readonly string[],
  boutColumns: string,
): Promise<(TeamWithBouts<Row> & { personId: string })[]> {
  const { liveSeats, fought } = await pagedReadOrFault(
    'the read of team_slots, matches, match_lineups and exchanges',
    () => boutsFoughtBy(db, personIds),
  );
  const theirs = [...fought].flatMap(([personId, bouts]) =>
    bouts.map(({ teamId, matchId }) => ({ personId, teamId, matchId })),
  );
  const [teams, bouts] = await Promise.all([
    readEveryRowOfListOrFault<TeamRow>(
      'the read of teams',
      idsOf([...liveSeats, ...theirs].map(({ teamId }) => teamId)),
      (piece) =>
        db
          .from('teams')
          .select(
            'id, name, out_status, tournaments(id, name, weapon, status, events(id, status, event_kind))',
          )
          .in('id', piece),
    ),
    readEveryRowOfListOrFault<Row>(
      'the read of matches',
      idsOf(theirs.map(({ matchId }) => matchId)),
      (piece) => db.from('matches').select(boutColumns).in('id', piece),
    ),
  ]);
  const teamById = new Map(teams.map((team) => [team.id, team]));
  const boutById = new Map(bouts.map((bout) => [bout.id, bout]));
  const pairOf = (of: { personId: string; teamId: string }) => `${of.personId}:${of.teamId}`;
  const seated = new Set(liveSeats.map(pairOf));
  const foughtFor = groupedBy(theirs, pairOf);
  const pairs = new Map([...liveSeats, ...theirs].map((of) => [pairOf(of), of]));
  return [...pairs].flatMap(([pair, { personId, teamId }]) => {
    const team = teamById.get(teamId);
    // Deleted between the two reads: nothing of it is left to tell.
    if (!team) return [];
    const ofTeam = (foughtFor.get(pair) ?? []).flatMap(
      ({ matchId }) => boutById.get(matchId) ?? [],
    );
    return [{ personId, team, seated: seated.has(pair), bouts: ofTeam }];
  });
}

/** Whether the crew's bout is over, whether it was fought, and what the public can see of it. */
export const CREW_BOUT_SELECT =
  'id, pool_id, lice_id, status, started_at, end_reason, ' +
  'phases(tournaments(id, status, events(id, status, event_kind)))';

/**
 * Who refereed which bouts, in which role, whatever the bouts' status: a bout still to come holds its crew back.
 * `personId` is a profile's. One person is asked by profile, at these Events only; the people of one Event are
 * asked by the Event, whose duties and bouts are then read once for all. Everybody else on those bouts is
 * answered too, as by `refereesOfBouts`: the caller takes the rows of the person.
 */
export function readCrewBouts<Row extends CrewBoutRow>(
  db: SupabaseClient,
  people: readonly RecapPerson[],
  columns: string,
): Promise<RefereedBout<Row>[]> {
  const profileIds = idsOf(people.map(({ globalPersonId }) => globalPersonId));
  const eventIds = idsOf(people.map(({ eventId }) => eventId));
  if (profileIds.length === 0) return Promise.resolve([]);
  return refereesOfBouts<Row>(
    db,
    eventIds.length === 1 && profileIds.length > 1
      ? { column: 'event_id', ids: eventIds }
      : { column: 'person_id', ids: profileIds, eventIds },
    (column, piece) => db.from('matches').select(columns).in(column, piece),
  );
}

/** The confirmed seats of these people, and the sessions in which somebody was ticked present by hand. */
export async function readSeats(
  db: SupabaseClient,
  personIds: readonly string[],
): Promise<{ seats: SeatRow[]; tickedByHand: Set<string> }> {
  const seats = await readEveryRowOfListOrFault<SeatRow>(
    'the read of workshop_enrollments',
    personIds,
    (piece) =>
      db
        .from('workshop_enrollments')
        .select(
          'id, user_id, workshop_session_id, checked_in_at, check_in_source, workshop_sessions(id, starts_at, ends_at, status, workshops(id, status, duration_minutes, events(id, status, event_kind)))',
        )
        .in('user_id', piece)
        .eq('status', 'confirmed'),
  );
  const sessionIds = idsOf(seats.map((seat) => seat.workshop_session_id));
  return { seats, tickedByHand: await readTickedByHand(db, sessionIds) };
}

/** Those of these sessions in which somebody, whoever it is, was ticked present by hand. */
export async function readTickedByHand(
  db: SupabaseClient,
  sessionIds: readonly string[],
): Promise<Set<string>> {
  const ticks = await readEveryRowOfListOrFault<{ id: string; workshop_session_id: string }>(
    'the read of the ticks of workshop_enrollments',
    sessionIds,
    (piece) =>
      db
        .from('workshop_enrollments')
        .select('id, workshop_session_id')
        .in('workshop_session_id', piece)
        .eq('check_in_source', 'hand')
        .not('checked_in_at', 'is', null),
  );
  return new Set(ticks.map((tick) => tick.workshop_session_id));
}

/** The Workshops these profiles teach, at any Event, each with its sessions. */
export const readTaught = (
  db: SupabaseClient,
  profileIds: readonly string[],
): Promise<TaughtRow[]> =>
  readEveryRowOfListOrFault<TaughtRow>('the read of workshop_instructors', profileIds, (piece) =>
    db
      .from('workshop_instructors')
      .select(
        'id, global_person_id, workshops(id, status, duration_minutes, events(id, status, event_kind), workshop_sessions(id, starts_at, ends_at, status))',
      )
      .in('global_person_id', piece),
  );
