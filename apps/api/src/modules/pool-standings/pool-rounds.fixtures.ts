/**
 * A Tournament of one or two pool rounds, for the standings tests (0313). Round 1 had Anna and Ben
 * in Pool 1, Chloé and Dan in Pool 2; Anna and Chloé won. Round 2 is Pool 3: Chloé beat Anna.
 */
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { PoolStandingsService } from './pool-standings.service';

const registry = createRulesetRegistry();
const resolver = { resolve: async (code: string, version: string) => registry.get(code, version) };

const seat = (id: string): SupabaseRow => ({
  registration_id: id,
  team_id: null,
  registrations: { id, persons: { id: `p-${id}`, given_name: id, family_name: '', clubs: null } },
  teams: null,
});
const pool = (id: string, phase: string, sort: number, seats: string[]): SupabaseRow => ({
  id,
  name: `Pool ${sort + 1}`,
  phase_id: phase,
  sort_order: sort,
  pool_members: seats.map(seat),
});
const win = (id: string, phase: string, poolId: string, red: string, blue: string) => ({
  id,
  phase_id: phase,
  pool_id: poolId,
  status: 'completed',
  red_registration_id: red,
  blue_registration_id: blue,
  red_team_id: null,
  blue_team_id: null,
  red_score: 5,
  blue_score: 2,
  winner_registration_id: red,
  winner_team_id: null,
  end_reason: null,
});

/** Round 2 drawn at `round2DrawnAt`, prepared (null), or not made at all (`'none'`). */
export function standings(round2DrawnAt: string | null | 'none') {
  const two = round2DrawnAt !== 'none';
  const supabase = mockSupabase({
    tournaments: {
      rows: [{ id: 't-1', ruleset_code: 'TF_v1', ruleset_version: '1.0.0', ruleset_config: {} }],
    },
    phases: {
      rows: [
        ...(two
          ? [{ id: 'r2', tournament_id: 't-1', type: 'pool', round: 2, drawn_at: round2DrawnAt }]
          : []),
        { id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
      ],
    },
    pools: {
      rows: [
        pool('pool-1', 'r1', 0, ['anna', 'ben']),
        pool('pool-2', 'r1', 1, ['chloe', 'dan']),
        ...(two ? [pool('pool-3', 'r2', 2, ['chloe', 'anna'])] : []),
      ],
    },
    matches: {
      rows: [
        win('m1', 'r1', 'pool-1', 'anna', 'ben'),
        win('m2', 'r1', 'pool-2', 'chloe', 'dan'),
        ...(two ? [win('m3', 'r2', 'pool-3', 'chloe', 'anna')] : []),
      ],
    },
    exchanges: { rows: [] },
    match_forfeits: { rows: [] },
  });
  return new PoolStandingsService(supabase as never, resolver as never);
}
