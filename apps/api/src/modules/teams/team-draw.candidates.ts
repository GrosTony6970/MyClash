import type { SupabaseClient } from '@supabase/supabase-js';
import type { DrawCandidate, DrawCandidates } from '@myclash/types/team-view';
import { databaseFailed } from '../../common/database-failed';
import { entrantKindMismatch } from '../../common/entrant-kind-refusal';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { storedKind } from '../events/tournament-kind';
import { catalogWeaponName } from '../fighters/weapon-catalog.util';
import { personName } from '../referees/referee-match-assignments';
import { freshRatingsOf, type MembersCheckDeps } from './composition/members-check';
import type { PersonRow } from './composition/members-reads';
import { tournamentGone } from './team-refusals';

/**
 * Team draw's reads (slice 5): the Tournament it deals into, and the list the organiser ticks from.
 * A failed read is `databaseFailed`'s answer.
 */

const TOURNAMENT_SELECT =
  'event_id, entrant_kind, weapon, team_default_size, max_participants, team_rules';
export const CANDIDATE_SELECT =
  'id, given_name, family_name, club_id, hema_ratings_id, global_persons(hema_ratings_id), clubs(name)';

export interface DrawTournament {
  event_id: string;
  entrant_kind: unknown;
  weapon: string | null;
  team_default_size: number | null;
  max_participants: number | null;
  team_rules: unknown;
}

type ClubName = { name: string };
interface CandidateRow extends PersonRow, Record<string, unknown> {
  id: string;
  given_name: string | null;
  family_name: string | null;
  clubs: ClubName | ClubName[] | null;
}

/** The Tournament, refused 404 when gone and 409 `entrant_kind_mismatch` for an individual one. */
export async function drawTournamentOf(
  db: SupabaseClient,
  tournamentId: string,
): Promise<DrawTournament> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_SELECT)
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) throw tournamentGone();
  const row = data as DrawTournament;
  if (storedKind(row.entrant_kind) !== 'team') throw entrantKindMismatch();
  return row;
}

/**
 * The Persons of the Event on no live Slot or Reserve of the Tournament (D16). Both reads are paged:
 * PostgREST can stop at 1000 rows and says nothing, so a Person past them would be missing from the list,
 * or offered while they hold a seat.
 */
async function candidateRowsOf(
  db: SupabaseClient,
  eventId: string,
  tournamentId: string,
): Promise<CandidateRow[]> {
  const persons = await readEveryRowOfListOrFault<CandidateRow>(
    'the read of persons',
    [eventId],
    (piece) => db.from('persons').select(CANDIDATE_SELECT).in('event_id', piece),
  );
  const seated = await readEveryRowOfListOrFault<{ id: string; person_id: string }>(
    'the read of team_slots',
    [tournamentId],
    (piece) =>
      db
        .from('team_slots')
        .select('id, person_id')
        .in('tournament_id', piece)
        .is('retired_at', null),
  );
  const taken = new Set(seated.map((row) => row.person_id));
  return persons.filter((row) => !taken.has(row.id));
}

const byText = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');

/** The rated from high to low, then the unrated, each by family name, given name, then id. */
function byRatingThenName(
  ratingOf: (row: CandidateRow) => number | null,
): (a: CandidateRow, b: CandidateRow) => number {
  return (a, b) => {
    const ra = ratingOf(a);
    const rb = ratingOf(b);
    if (ra !== rb) {
      if (ra === null) return 1;
      if (rb === null) return -1;
      return rb - ra;
    }
    return (
      byText(a.family_name, b.family_name) ||
      byText(a.given_name, b.given_name) ||
      byText(a.id, b.id)
    );
  };
}

/**
 * The list "Draw teams" ticks from. `asked` is the weapon the organiser sorts by, else the
 * Tournament's; a name the catalog does not hold is none. With a weapon, every Person is rated
 * strictly (`freshRatingsOf`): a snapshot that cannot be read gives `ratingsRead: false`, every
 * rating null and the list in name order, never "nobody is rated" in silence.
 */
export async function drawCandidatesOf(
  deps: MembersCheckDeps,
  tournamentId: string,
  asked: string | undefined,
): Promise<DrawCandidates> {
  const tournament = await drawTournamentOf(deps.db, tournamentId);
  const rows = await candidateRowsOf(deps.db, tournament.event_id, tournamentId);
  // An empty weapon is none, as `teamFactsOf` reads it.
  const named = (asked ?? tournament.weapon ?? '').trim();
  const weapon = named === '' ? null : await catalogWeaponName(deps.db, named);
  let ratings = new Map<string, number | null>();
  let ratingsRead = weapon !== null;
  if (weapon !== null && rows.length > 0) {
    const ids = rows.map((row) => row.id);
    const fresh = await freshRatingsOf(deps, weapon, rows, ids, 'for a Team draw list');
    ratingsRead = !fresh.notRead;
    if (ratingsRead) ratings = fresh.byPerson;
  }
  const ratingOf = (row: CandidateRow) => ratings.get(row.id) ?? null;
  const people: DrawCandidate[] = [...rows].sort(byRatingThenName(ratingOf)).map((row) => {
    const club = Array.isArray(row.clubs) ? row.clubs[0] : row.clubs;
    return {
      personId: row.id,
      name: personName(row),
      clubLabel: club?.name ?? null,
      rating: ratingOf(row),
    };
  });
  return { size: tournament.team_default_size, weapon, ratingsRead, people };
}
