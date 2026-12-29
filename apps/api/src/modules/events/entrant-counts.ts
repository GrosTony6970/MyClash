import type { SupabaseClient } from '@supabase/supabase-js';
import type { EntrantKind } from './tournament-kind';
import { databaseFailed } from '../../common/database-failed';

/** A Registration as the counts read it. */
export interface CountedRegistration {
  id: string;
  tournament_id: string;
  person_id: string;
  status: string;
}

/**
 * Each Tournament's entrants and waiting list, as the Event overview shows them (ruling 1347):
 * counted against `maxParticipants`, its active Registrations (the waiting list apart, a withdrawn
 * or disqualified one nowhere), or a team Tournament's teams still in. The ONE count: the overview
 * and Suggest's estimate (S4, ruling 74) both read it.
 */
export function entrantCountsOf(
  tournaments: ReadonlyArray<{ id: string; entrant_kind: EntrantKind }>,
  registrations: ReadonlyArray<{ tournament_id: string; status: string | null }>,
  teams: ReadonlyArray<{ tournament_id: string }>,
): Map<string, { entrants: number; waitlisted: number }> {
  const add = (map: Map<string, number>, id: string) => map.set(id, (map.get(id) ?? 0) + 1);
  const teamsOf = new Map<string, number>();
  for (const team of teams) add(teamsOf, team.tournament_id);
  const activeOf = new Map<string, number>();
  const waitingOf = new Map<string, number>();
  for (const registration of registrations) {
    const status = registration.status ?? '';
    if (status === 'waitlist') add(waitingOf, registration.tournament_id);
    else if (!['withdrawn', 'disqualified'].includes(status)) {
      add(activeOf, registration.tournament_id);
    }
  }
  return new Map(
    tournaments.map((t) => [
      t.id,
      {
        entrants: (t.entrant_kind === 'team' ? teamsOf : activeOf).get(t.id) ?? 0,
        waitlisted: waitingOf.get(t.id) ?? 0,
      },
    ]),
  );
}

/**
 * The Registrations of `tournamentIds`, in one read: our server has no row cap (`READ_PAGE`). With one,
 * the count would be low past it.
 */
export async function readRegistrationsOf(
  db: SupabaseClient,
  tournamentIds: readonly string[],
): Promise<CountedRegistration[]> {
  if (tournamentIds.length === 0) return [];
  const { data, error } = await db
    .from('registrations')
    .select('id, tournament_id, person_id, status')
    .in('tournament_id', [...tournamentIds]);
  if (error) throw databaseFailed('the read of registrations', error);
  return (data ?? []) as CountedRegistration[];
}

/**
 * The teams still in of the team Tournaments among `tournaments`; no read when there is none. An
 * out team counts nowhere: not in the Event's counts, not in its readiness (ruling 1347).
 */
export async function readTeamsOf(
  db: SupabaseClient,
  tournaments: ReadonlyArray<{ id: string; entrant_kind: EntrantKind }>,
): Promise<Array<{ tournament_id: string }>> {
  const ids = tournaments.filter((t) => t.entrant_kind === 'team').map((t) => t.id);
  if (ids.length === 0) return [];
  const { data, error } = await db
    .from('teams')
    .select('tournament_id')
    .in('tournament_id', ids)
    .is('out_status', null);
  if (error) throw databaseFailed('the read of teams', error);
  return (data ?? []) as Array<{ tournament_id: string }>;
}

/** Each Tournament's entrants, read: Suggest's estimate (ruling 74). */
export async function readEntrantCounts(
  db: SupabaseClient,
  tournaments: ReadonlyArray<{ id: string; entrant_kind: EntrantKind }>,
): Promise<Map<string, number>> {
  const [registrations, teams] = await Promise.all([
    readRegistrationsOf(
      db,
      tournaments.map((t) => t.id),
    ),
    readTeamsOf(db, tournaments),
  ]);
  const counts = entrantCountsOf(tournaments, registrations, teams);
  return new Map([...counts].map(([id, count]) => [id, count.entrants]));
}
