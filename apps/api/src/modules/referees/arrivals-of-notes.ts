/**
 * The notes of the names that entered a bout or a team (`bout_name_arrivals`, migration 0311), read
 * as Persons and the bouts they just entered (`Arrival`).
 *
 * A note says what WAS true when it was written. Paul won and entered semi-final 1; ten seconds later
 * the result is corrected, and he is not in it any more: his note is dropped here, and he keeps his
 * duties. So a side's note counts while that side is still in the bout and the bout still waits to
 * be fought, and a member's note while she is still on the team.
 *
 * A Person with no Global Person is dropped: referee rule 8 cannot see her (ADR-016, 2026-11-13).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { sideKey } from '@myclash/types/side-key';
import { pagedReadOrFault } from '../../common/database-failed';
import { embeddedOne, type Embedded } from '../schedule/match-lengths';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { teamRostersOf, type TeamRoster } from '../teams/team-roster-read';
import type { Arrival } from './clashing-duties';

/** One row of `bout_name_arrivals`: a side of a bout, or a member of a team. */
export interface NameNote {
  id: string;
  event_id: string;
  match_id: string | null;
  registration_id: string | null;
  team_id: string | null;
  person_id: string | null;
  attempts: number;
  /** A Pool bout written again, whose side was already in that Pool (0317). */
  already_in_pool: boolean;
}

export const NAME_NOTE_SELECT =
  'id, event_id, match_id, registration_id, team_id, person_id, attempts, already_in_pool';

interface SideRow extends Record<string, unknown> {
  id: string;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
}
const SIDES = 'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id';

const present = (ids: ReadonlyArray<string | null>) => [
  ...new Set(ids.filter((id): id is string => id !== null)),
];

/** The bouts of `ids`, by `column`, that still wait to be fought. */
const waitingBouts = (
  db: SupabaseClient,
  column: 'id' | 'red_team_id' | 'blue_team_id',
  ids: readonly string[],
) =>
  readEveryRowOfListOrFault<SideRow>('the read of matches', ids, (piece) =>
    db.from('matches').select(SIDES).eq('status', 'scheduled').in(column, piece),
  );

const holds = (bout: SideRow, side: string) =>
  side === sideKey(bout.red_registration_id, bout.red_team_id) ||
  side === sideKey(bout.blue_registration_id, bout.blue_team_id);

/** Registration id → its Fighter's Global Person, or null. */
async function globalPersonsOf(db: SupabaseClient, registrationIds: readonly string[]) {
  const rows = await readEveryRowOfListOrFault<{
    id: string;
    persons: Embedded<{ global_person_id: string | null }>;
  }>('the read of registrations', registrationIds, (piece) =>
    db.from('registrations').select('id, persons(global_person_id)').in('id', piece),
  );
  return new Map(rows.map((row) => [row.id, embeddedOne(row.persons)?.global_person_id ?? null]));
}

/** The people a side's note names: the Registration's Fighter, or every named member of the team. */
function peopleOfSide(
  note: NameNote,
  fighters: ReadonlyMap<string, string | null>,
  rosters: ReadonlyMap<string, TeamRoster>,
): Array<string | null> {
  if (note.registration_id !== null) return [fighters.get(note.registration_id) ?? null];
  const roster = note.team_id === null ? undefined : rosters.get(note.team_id);
  return roster?.members.map((member) => member.globalPersonId) ?? [];
}

/** The Global Person a member's note names, when she still holds a seat of that team. */
const memberOf = (note: NameNote, rosters: ReadonlyMap<string, TeamRoster>) =>
  rosters.get(note.team_id ?? '')?.members.find((member) => member.personId === note.person_id)
    ?.globalPersonId ?? null;

export async function arrivalsOfNotes(
  db: SupabaseClient,
  notes: readonly NameNote[],
): Promise<Arrival[]> {
  const sideNotes = notes.filter((note) => note.match_id !== null);
  const memberNotes = notes.filter((note) => note.match_id === null);

  const bouts = await waitingBouts(db, 'id', present(sideNotes.map((note) => note.match_id)));
  const boutById = new Map(bouts.map((bout) => [bout.id, bout]));
  const stillThere = sideNotes.filter((note) => {
    const bout = boutById.get(note.match_id ?? '');
    const side = sideKey(note.registration_id, note.team_id);
    return bout !== undefined && side !== null && holds(bout, side);
  });

  const fighters = await globalPersonsOf(
    db,
    present(stillThere.map((note) => note.registration_id)),
  );
  const teamIds = present([...stillThere, ...memberNotes].map((note) => note.team_id));
  const read = await pagedReadOrFault('the read of teams', () => teamRostersOf(db, { teamIds }));
  const rosters = new Map(read.map((roster) => [roster.teamId, roster]));

  const joined = present(memberNotes.map((note) => note.team_id));
  const teamBouts = [
    ...(await waitingBouts(db, 'red_team_id', joined)),
    ...(await waitingBouts(db, 'blue_team_id', joined)),
  ];

  const book = arrivalsBook();
  for (const note of stillThere) {
    for (const person of peopleOfSide(note, fighters, rosters)) {
      book.enter(person, [note.match_id!], note.already_in_pool);
    }
  }
  for (const note of memberNotes) {
    const ofTeam = teamBouts.filter((bout) => holds(bout, note.team_id!)).map((bout) => bout.id);
    book.enter(memberOf(note, rosters), ofTeam, false);
  }
  return book.arrivals();
}

/**
 * Each Person's bouts, and those she entered only as one already in their Pool (0317): a bout one
 * note says she was new to is new, whatever another note says.
 */
function arrivalsBook() {
  const entered = new Map<string, { all: Set<string>; known: Set<string>; fresh: Set<string> }>();
  return {
    enter(person: string | null, matchIds: readonly string[], alreadyInPool: boolean) {
      if (person === null || matchIds.length === 0) return;
      const seen = entered.get(person) ?? { all: new Set(), known: new Set(), fresh: new Set() };
      for (const id of matchIds) {
        seen.all.add(id);
        (alreadyInPool ? seen.known : seen.fresh).add(id);
      }
      entered.set(person, seen);
    },
    arrivals(): Arrival[] {
      return [...entered].map(([personId, { all, known, fresh }]) => ({
        personId,
        matchIds: all,
        knownIn: new Set([...known].filter((id) => !fresh.has(id))),
      }));
    },
  };
}
