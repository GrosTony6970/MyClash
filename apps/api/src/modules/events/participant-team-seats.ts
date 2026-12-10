import type { SupabaseClient } from '@supabase/supabase-js';
import { pagedReadOrFault } from '../../common/database-failed';
import type { WeaponRating } from '../hema-ratings/weapon-rating';
import { teamRostersOf } from '../teams/team-roster-read';

/** One Tournament of a person's row on the Event's Participants page. */
export interface ParticipantEntry {
  id: string;
  slug: string;
  name: string;
  color: string | null;
  registrationState: 'active' | 'waitlist';
  waitlistPosition: number | null;
  hemaRating: WeaponRating | null;
  /** The team she fights in, for a team Tournament (ruling 1246); null on a Registration's entry. */
  team: { name: string; slug: string } | null;
}

/** One person's row on the Event's Participants page (`listPublicParticipants`). */
export interface ParticipantRow {
  personId: string | null;
  globalPersonId: string;
  displayName: string;
  clubName: string | null;
  clubAbbrev: string | null;
  isReferee: boolean;
  isInstructor: boolean;
  tournaments: ParticipantEntry[];
}

/** One live seat of a team: a Slot holder or a Reserve. */
export interface TeamSeat {
  personId: string;
  tournamentId: string;
  team: { name: string; slug: string };
}

/**
 * The live team seats of these Tournaments (slice 4 plan, call 22): the members of each team of a
 * team Tournament among them. The caller passes the Tournaments the reader may see, so a draft one
 * is already left out; `teamRostersOf` drops a retired member. An individual Tournament holds no
 * team and is not read. An out team gives no seat (ruling 1367). A refused page fails the read
 * (`databaseFailed`), never "no member".
 */
export async function readTeamSeats(
  db: SupabaseClient,
  tournaments: ReadonlyArray<{ id: string; entrant_kind: string | null }>,
): Promise<TeamSeat[]> {
  const tournamentIds = tournaments.filter((t) => t.entrant_kind === 'team').map((t) => t.id);
  const rosters = await pagedReadOrFault('the read of teams', () =>
    teamRostersOf(db, { tournamentIds }),
  );
  // An out team's members are not participants, as a withdrawn Fighter is not (ruling 1367).
  // The Teams tab and the team page still show the team, marked (1343): they read it elsewhere.
  return rosters.flatMap((roster) =>
    (roster.outStatus === null ? roster.members : []).map((member) => ({
      personId: member.personId,
      tournamentId: roster.tournamentId,
      team: { name: roster.name, slug: roster.slug },
    })),
  );
}

type SeatTournament = Pick<ParticipantEntry, 'id' | 'slug' | 'name' | 'color'> & {
  weapon: string | null;
};

/**
 * Each seat as a Tournament entry of her person's row (ruling 1246): `active`, never waiting, so
 * the Event home counts her as a participant. Keyed by her Person, as an entrant is (`rowOf`), so
 * a Fighter in a team and an individual Tournament is one row with two entries. The caller runs
 * this BEFORE it appends the staff: the staff append skips a person already listed, so a referee
 * who fights only in a team stays one row.
 */
export function addTeamSeats<P>(
  seats: readonly TeamSeat[],
  from: {
    personById: ReadonlyMap<string, P>;
    tournamentById: ReadonlyMap<string, SeatTournament>;
    rowOf: (person: P) => ParticipantRow;
    ratingFor: (person: P, weapon: string | null) => WeaponRating | null;
  },
): void {
  for (const seat of seats) {
    const person = from.personById.get(seat.personId);
    const tournament = from.tournamentById.get(seat.tournamentId);
    if (!person || !tournament) continue;
    from.rowOf(person).tournaments.push({
      id: tournament.id,
      slug: tournament.slug,
      name: tournament.name,
      color: tournament.color,
      registrationState: 'active',
      waitlistPosition: null,
      hemaRating: from.ratingFor(person, tournament.weapon),
      team: seat.team,
    });
  }
}
