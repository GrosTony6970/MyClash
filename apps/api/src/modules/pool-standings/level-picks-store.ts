import type { SupabaseClient } from '@supabase/supabase-js';
import type { LevelPick } from '@myclash/types/level-picks';
import { databaseFailed } from '../../common/database-failed';

/** One group as stored: a Tournament seats Fighters or teams, never both, and the archive maps each. */
interface StoredGroup {
  registrationIds?: string[];
  teamIds?: string[];
}

/** What the organiser answered about sides exactly level (0359), newest first. */
export async function levelPicksOf(db: SupabaseClient, tournamentId: string): Promise<LevelPick[]> {
  const { data, error } = await db
    .from('level_picks')
    .select('kind, groups')
    .eq('tournament_id', tournamentId)
    .order('picked_at', { ascending: false });
  if (error) throw databaseFailed('the read of level_picks', error);
  return ((data ?? []) as Array<{ kind: LevelPick['kind']; groups: StoredGroup[] }>).map((row) => ({
    kind: row.kind,
    groups: row.groups.map((group) => [...(group.registrationIds ?? []), ...(group.teamIds ?? [])]),
  }));
}

export async function saveLevelPick(
  db: SupabaseClient,
  tournamentId: string,
  entrants: 'individual' | 'team',
  { kind, groups }: LevelPick,
): Promise<void> {
  const stored = groups.map((ids): StoredGroup =>
    entrants === 'team' ? { teamIds: [...ids] } : { registrationIds: [...ids] },
  );
  const { error } = await db
    .from('level_picks')
    .insert({ tournament_id: tournamentId, kind, groups: stored });
  if (error) throw databaseFailed('the write of level_picks', error);
}
