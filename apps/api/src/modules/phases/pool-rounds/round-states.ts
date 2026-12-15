import type { SupabaseClient } from '@supabase/supabase-js';
import type { PoolRound, PoolRoundState } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../../common/database-failed';
import { roundCodeFromMatchRow } from '../../matches/round-code.helper';
import { countActiveRegistrations } from '../entrant-reads';
import {
  formatOfTournament,
  isDrawn,
  phaseOfRound,
  poolPhasesOf,
  type PoolPhase,
} from '../pool-phases';
import { plannedFighters } from './round-field';

/** The bout statuses that end a bout. */
const ENDED = '(completed,voided)';

interface PoolRow {
  sort_order: number | null;
  pool_members: Array<{ registration_id: string | null }> | null;
  matches: Array<{ match_number_label: string | null; scheduled_at: string | null }> | null;
}

/**
 * Each pool round of the format as the Pools page shows it (S2 part 2, Task 10): missing, prepared
 * or drawn, its Fighters and Pools, the bouts left in the round before, and the codes of its bouts
 * with no time. The tie, the agreement and the repeated bouts come with the draw (Task 11).
 */
export async function poolRoundStates(
  db: SupabaseClient,
  tournamentId: string,
): Promise<PoolRoundState[]> {
  const [format, phases, stillIn, weapon] = await Promise.all([
    formatOfTournament(db, tournamentId),
    poolPhasesOf(db, tournamentId),
    countActiveRegistrations(db, tournamentId),
    weaponOf(db, tournamentId),
  ]);
  const rounds = Array.from({ length: format.poolRounds }, (_, i) => (i + 1) as PoolRound);
  return Promise.all(
    rounds.map(async (round): Promise<PoolRoundState> => {
      const phase = phaseOfRound(phases, round);
      const before = round === 1 ? undefined : phaseOfRound(phases, (round - 1) as PoolRound);
      const [pools, boutsLeftBefore] = await Promise.all([
        phase ? poolsOf(db, phase.id) : Promise.resolve([]),
        round === 1 ? Promise.resolve(null) : boutsLeft(db, before),
      ]);
      const drawn = phase !== undefined && isDrawn(phase);
      return {
        round,
        state: !phase ? 'missing' : drawn ? 'drawn' : 'prepared',
        fighters: drawn
          ? pools.reduce((n, pool) => n + (pool.pool_members ?? []).length, 0)
          : plannedFighters(format, stillIn, round),
        pools: pools.length,
        boutsLeftBefore,
        ties: [],
        agrees: null,
        repeatedBouts: null,
        boutsWithoutTime: withoutTime(pools, weapon),
      };
    }),
  );
}

async function weaponOf(db: SupabaseClient, tournamentId: string): Promise<string | null> {
  const { data, error } = await db
    .from('tournaments')
    .select('weapon')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return (data as { weapon?: string | null } | null)?.weapon ?? null;
}

/** One round's Pools, with their seats and bouts: a round holds a few dozen Pools. */
async function poolsOf(db: SupabaseClient, phaseId: string): Promise<PoolRow[]> {
  const { data, error } = await db
    .from('pools')
    .select('sort_order, pool_members(registration_id), matches(match_number_label, scheduled_at)')
    .eq('phase_id', phaseId)
    .order('sort_order', { ascending: true });
  if (error) throw databaseFailed('the read of pools', error);
  return (data ?? []) as PoolRow[];
}

/** The bouts of the round before neither completed nor voided; counted, never cut at 1000. */
async function boutsLeft(db: SupabaseClient, before: PoolPhase | undefined): Promise<number> {
  if (!before) return 0;
  const { count, error } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('phase_id', before.id)
    .not('status', 'in', ENDED);
  if (error) throw databaseFailed('the read of matches', error);
  return count ?? 0;
}

/** The codes of the round's bouts with no time, as every screen names a bout. */
function withoutTime(pools: readonly PoolRow[], weapon: string | null): string[] {
  return pools.flatMap((pool) =>
    (pool.matches ?? [])
      .filter((bout) => bout.scheduled_at === null)
      .map((bout) =>
        roundCodeFromMatchRow({
          match_number_label: bout.match_number_label,
          pools: { sort_order: pool.sort_order },
          phases: { config_json: null, tournaments: { weapon: weapon ?? undefined } },
        }),
      )
      .sort(),
  );
}
