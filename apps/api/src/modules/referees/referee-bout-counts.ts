/**
 * referee-bout-counts.ts — how many bouts each referee of an Event has, Tournament by Tournament: the
 * number on the referee list.
 *
 * It is over the whole Event, the fought bouts and those to come alike, the ones with no time yet too
 * (ruling 141: the daily cap answers "how much that day"). Who referees a bout is
 * `refereesOfBouts`'s, as for the pay and the statistics (ruling 1069): a bout of a Pool that somebody
 * else took in that role is theirs, and a voided bout is no bout. Somebody in two roles of one bout has
 * one bout.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { type PlacedBout, refereesOfBouts } from '../matches/referees-of-bouts';

type Tournament = { id: string; name: string };
/** A to-one embed, as PostgREST hands it: an object or a one-element array. */
type One<T> = T | T[] | null;
type CountedBout = PlacedBout & { phases: One<{ tournaments: One<Tournament> }> };

const one = <T>(value: One<T>): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

export interface BoutCount {
  tournamentId: string;
  tournamentName: string;
  matchCount: number;
}

/**
 * By referee (`global_persons.id`), the Tournaments in the order of their names. A failed read throws:
 * a short count reads as a true one.
 */
export async function boutCountsByReferee(
  db: Pick<SupabaseClient, 'from'>,
  eventId: string,
): Promise<Map<string, BoutCount[]>> {
  const refereed = await refereesOfBouts<CountedBout>(
    db,
    { column: 'event_id', ids: [eventId] },
    (column, ids) =>
      db
        .from('matches')
        .select('id, pool_id, lice_id, phases!inner(tournaments!inner(id, name))')
        .in(column, ids)
        .neq('status', 'voided'),
  );
  const seen = new Set<string>();
  const counts = new Map<string, BoutCount[]>();
  for (const { bout, personId } of refereed) {
    const tournament = one(one(bout.phases)?.tournaments ?? null);
    if (!tournament || seen.has(`${bout.id}:${personId}`)) continue;
    seen.add(`${bout.id}:${personId}`);
    const own = counts.get(personId) ?? [];
    counts.set(personId, own);
    const row = own.find((count) => count.tournamentId === tournament.id);
    if (row) row.matchCount += 1;
    else own.push({ tournamentId: tournament.id, tournamentName: tournament.name, matchCount: 1 });
  }
  for (const own of counts.values()) {
    own.sort((a, b) => (a.tournamentName < b.tournamentName ? -1 : 1));
  }
  return counts;
}
