import { parseSeed, seedingSourceKind } from '@myclash/rules/results';
import type { PoolTier, TournamentFormat } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { ELIMINATION_PHASES } from '../format-progress/bracket-over';
import { poolStatusOf } from '../pool-standings/pool-status';
import type { SupabaseService } from '../supabase/supabase.service';
import { knownSeedingMode } from './dto/populate-bracket.dto';
import { lastRoundGate, tiersSeatingRefusal } from './last-round-seeding';
import { seatCountOf } from './out-entrants';
import { phaseOfRound, type PoolPhase } from './pool-phases';

type Client = SupabaseService['service'];

/** The rounds of a bracket whose slots hold seeds: the play-in (0) and round 1. */
export const SEED_ROUNDS = [0, 1];

/**
 * The bouts of these slots that started: with one, a fill would seat a bracket under way again. A
 * voided one is no start. A fault throws: read as "none started", it would let the fill through.
 */
export async function startedOf(db: Client, slotIds: readonly string[]) {
  if (slotIds.length === 0) return [];
  const { data, error } = await db
    .from('matches')
    .select('id, bracket_slot_id, status')
    .in('bracket_slot_id', slotIds)
    .not('status', 'eq', 'scheduled')
    .not('status', 'eq', 'voided');
  if (error) throw databaseFailed('the read of matches', error);
  return (data ?? []) as Array<{ id: string }>;
}

/** A Pool bout as the gate reads it, with the status it has now, or will have. */
export interface PoolBout {
  pool_id: string | null;
  status: string;
}

async function seedSlotsOf(db: Client, phaseId: string) {
  const { data, error } = await db
    .from('bracket_slots')
    .select('id, source_a_ref, source_b_ref')
    .eq('phase_id', phaseId)
    .in('round', SEED_ROUNDS);
  if (error) throw databaseFailed('the read of bracket_slots', error);
  return (
    (data ?? []) as Array<{ id: string; source_a_ref: string | null; source_b_ref: string | null }>
  ).map((slot) => ({
    id: slot.id,
    seedA: parseSeed(slot.source_a_ref),
    seedB: parseSeed(slot.source_b_ref),
  }));
}

/**
 * Whether the fill after a Pool bout (`populateBracket`, 'system') would seat the bracket, with the
 * bouts of the last pool round as `bouts` says: asked before a press that ends some of them. The
 * tests are the fill's own: `poolStatusOf` over each Pool, `lastRoundGate`, `tiersSeatingRefusal`
 * for a bracket seeded from the Pools (`seedingSourceKind`), and `startedOf`. The places of the
 * Pools are not read: no gate asks one.
 */
export async function fillsBracket(
  db: Client,
  tournamentId: string,
  {
    format,
    phases,
    bouts,
  }: { format: TournamentFormat; phases: PoolPhase[]; bouts: readonly PoolBout[] },
): Promise<boolean> {
  const last = phaseOfRound(phases, format.poolRounds);
  if (!last) return false;
  const bracket = await db
    .from('phases')
    .select('id, config_json')
    .eq('tournament_id', tournamentId)
    .in('type', [...ELIMINATION_PHASES])
    .maybeSingle();
  if (bracket.error) throw databaseFailed('the read of phases', bracket.error);
  if (!bracket.data) return false;
  const pools = await db.from('pools').select('id, tier').eq('phase_id', last.id);
  if (pools.error) throw databaseFailed('the read of pools', pools.error);
  const after = {
    ...{ format, phases, round: format.poolRounds },
    byPool: ((pools.data ?? []) as Array<{ id: string; tier: PoolTier | null }>).map((pool) => ({
      tier: pool.tier ?? undefined,
      status: poolStatusOf(bouts.filter((bout) => bout.pool_id === pool.id)),
    })),
  };
  if (lastRoundGate(after) !== 'ready') return false;
  const { id, config_json } = bracket.data as {
    id: string;
    config_json: Record<string, unknown> | null;
  };
  const slots = await seedSlotsOf(db, id);
  const seedingMode = knownSeedingMode(config_json?.['populateSeedingMode']) ?? 'overall';
  const strategy = (config_json?.['seedingStrategy'] as string | undefined) ?? 'snake';
  const refused =
    seedingSourceKind(strategy, true) === 'pool' &&
    tiersSeatingRefusal(after, { seatCount: seatCountOf(slots), seedingMode });
  if (refused) return false;
  const started = await startedOf(
    db,
    slots.map((slot) => slot.id),
  );
  return started.length === 0;
}
