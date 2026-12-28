import type { SupabaseClient } from '@supabase/supabase-js';
import type { RemovalCounts } from '@myclash/types';
import { databaseFailed } from '../../common/database-failed';

type Counted = PromiseLike<{ count: number | null; error: { message: string } | null }>;

async function countOf(table: string, query: Counted): Promise<number> {
  const { count, error } = await query;
  if (error) throw databaseFailed(`the read of ${table}`, error as never);
  return count ?? 0;
}

/** The question, without the rows: PostgREST answers the count alone. */
const number = { count: 'exact', head: true } as const;

async function entriesOf(db: SupabaseClient, tournamentId: string): Promise<number> {
  const [people, teams] = await Promise.all([
    countOf(
      'registrations',
      db.from('registrations').select('id', number).eq('tournament_id', tournamentId),
    ),
    countOf('teams', db.from('teams').select('id', number).eq('tournament_id', tournamentId)),
  ]);
  return people + teams;
}

/**
 * What deleting one phase takes with it, or the whole Tournament with no `phaseId` (UX U20). A phase of
 * another Tournament counts nothing: the caller was judged on this one.
 */
export async function removalCounts(
  db: SupabaseClient,
  tournamentId: string,
  phaseId?: string,
): Promise<RemovalCounts> {
  const { data, error } = await db.from('phases').select('id').eq('tournament_id', tournamentId);
  if (error) throw databaseFailed('the read of phases', error);
  const all = ((data ?? []) as Array<{ id: string }>).map((phase) => phase.id);
  const phases = phaseId ? all.filter((id) => id === phaseId) : all;
  const [entries, pools, bouts, timedBouts, onPools, onBouts] = await Promise.all([
    phaseId ? 0 : entriesOf(db, tournamentId),
    countOf('pools', db.from('pools').select('id', number).in('phase_id', phases)),
    countOf('matches', db.from('matches').select('id', number).in('phase_id', phases)),
    countOf(
      'matches',
      db
        .from('matches')
        .select('id', number)
        .in('phase_id', phases)
        .not('scheduled_at', 'is', null),
    ),
    countOf(
      'referee_assignments',
      db
        .from('referee_assignments')
        .select('id, pools!inner(phase_id)', number)
        .in('pools.phase_id', phases),
    ),
    countOf(
      'referee_assignments',
      db
        .from('referee_assignments')
        .select('id, matches!inner(phase_id)', number)
        .in('matches.phase_id', phases),
    ),
  ]);
  return {
    ...{ entries, pools, bouts, timedBouts },
    duties: onPools + onBouts,
  };
}
