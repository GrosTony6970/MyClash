import { describe, expect, it } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { PoolStandingsService } from './pool-standings.service';

/**
 * An out team's standings row carries its word (slice 8, ruling 1348; Calls 93, 100). Pool 1 of
 * Team Longsword: Marc withdrew Lyon Blades; Paris Fers is still in. Lyon beat Paris 5-3 before it
 * went out. A Fighter's row stays as it was: Anna withdrew from the Longsword Open, and her row
 * says nothing of it (the standings never read a Fighter's status).
 */

const registry = createRulesetRegistry();
const resolver = {
  resolve: async (code: string, version: string) =>
    registry.has(code, version) ? registry.get(code, version) : null,
};

const POOLS_SELECT =
  'id, name, tier, phase_id, pool_members(registration_id, team_id, registrations(id, persons(id, given_name, family_name, clubs(id, name, abbreviation))), teams(id, name, color, logo_url, out_status))';

const team = (id: string, name: string, outStatus: unknown): SupabaseRow => ({
  registration_id: null,
  team_id: id,
  registrations: null,
  teams: { id, name, color: null, logo_url: null, out_status: outStatus },
});
const fighter = (id: string, given: string, status: string): SupabaseRow => ({
  registration_id: id,
  team_id: null,
  // `status` is here as the database holds it: the standings must not read it.
  registrations: {
    id,
    status,
    persons: { id: `p-${id}`, given_name: given, family_name: 'Martin', clubs: null },
  },
  teams: null,
});
const bout = (red: SupabaseRow, blue: SupabaseRow, winner: 'red' | 'blue'): SupabaseRow => {
  const sideOf = (seat: SupabaseRow, column: 'registration_id' | 'team_id') =>
    (seat[column] as string | null) ?? null;
  const won = winner === 'red' ? red : blue;
  return {
    id: 'm-1',
    pool_id: 'pool-1',
    phase_id: 'phase-1',
    status: 'completed',
    red_registration_id: sideOf(red, 'registration_id'),
    blue_registration_id: sideOf(blue, 'registration_id'),
    red_team_id: sideOf(red, 'team_id'),
    blue_team_id: sideOf(blue, 'team_id'),
    red_score: 5,
    blue_score: 3,
    winner_registration_id: sideOf(won, 'registration_id'),
    winner_team_id: sideOf(won, 'team_id'),
    end_reason: null,
  };
};

function world(seats: SupabaseRow[]) {
  const supabase = mockSupabase({
    tournaments: {
      rows: [{ id: 't-1', ruleset_code: 'TF_v1', ruleset_version: '1.0.0', ruleset_config: {} }],
    },
    phases: { rows: [{ id: 'phase-1', tournament_id: 't-1', type: 'pool' }] },
    pools: {
      rows: [
        { id: 'pool-1', name: 'Pool 1', phase_id: 'phase-1', sort_order: 0, pool_members: seats },
      ],
    },
    matches: { rows: [bout(seats[0]!, seats[1]!, 'red')] },
    exchanges: { rows: [] },
    match_forfeits: { rows: [] },
  });
  return { service: new PoolStandingsService(supabase as never, resolver as never), supabase };
}

const LYON_OUT = team('team-lyon', 'Lyon Blades', 'withdrawn');
const PARIS_IN = team('team-paris', 'Paris Fers', null);
const outOf = (rows: Array<{ entrantId: string; outStatus: unknown }>) =>
  Object.fromEntries(rows.map((row) => [row.entrantId, row.outStatus]));

describe('getPoolStandings — an out team (ruling 1348)', () => {
  it('Lyon withdrawn, Paris in: by Pool and overall, each row its word; the reads as before', async () => {
    const { service, supabase } = world([LYON_OUT, PARIS_IN]);

    const byPool = await service.getPoolStandings('t-1', 'by-pool', 1);
    const pool = 'pools' in byPool ? byPool.pools[0]! : null;
    expect(outOf(pool!.rows)).toEqual({ 'team-lyon': 'withdrawn', 'team-paris': null });

    const overall = await service.getPoolStandings('t-1', 'overall', 1);
    const rows = 'rows' in overall ? overall.rows : [];
    expect(outOf(rows)).toEqual({ 'team-lyon': 'withdrawn', 'team-paris': null });

    // The team embed gains `out_status`; the Registration embed does not change.
    expect(selectsFor(supabase.from, 'pools')).toEqual([POOLS_SELECT, POOLS_SELECT]);
    // No new read: the base's tables, once each per call (a completed bout: exchanges and forfeits).
    const once = ['tournaments', 'phases', 'pools', 'matches', 'exchanges', 'match_forfeits'];
    expect(queriedTables(supabase.from)).toEqual([...once, ...once]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('Disqualified is said as Disqualified', async () => {
    const { service } = world([team('team-lyon', 'Lyon Blades', 'disqualified'), PARIS_IN]);
    const overall = await service.getPoolStandings('t-1', 'overall', 1);
    expect(outOf('rows' in overall ? overall.rows : [])).toEqual({
      'team-lyon': 'disqualified',
      'team-paris': null,
    });
  });

  it('a stored word the code does not know reads as in (the one total reader)', async () => {
    const { service } = world([team('team-lyon', 'Lyon Blades', 'banana'), PARIS_IN]);
    const overall = await service.getPoolStandings('t-1', 'overall', 1);
    expect(outOf('rows' in overall ? overall.rows : [])).toEqual({
      'team-lyon': null,
      'team-paris': null,
    });
  });

  it('a Fighter stays as she is: Anna withdrawn, her row says nothing of it', async () => {
    const { service, supabase } = world([
      fighter('reg-anna', 'Anna', 'withdrawn'),
      fighter('reg-ben', 'Ben', 'active'),
    ]);

    const overall = await service.getPoolStandings('t-1', 'overall', 1);
    const rows = 'rows' in overall ? overall.rows : [];
    expect(outOf(rows)).toEqual({ 'reg-anna': null, 'reg-ben': null });
    expect(rows.map((row) => row.kind)).toEqual(['individual', 'individual']);
    // The Registration embed reads no `status` column.
    expect(selectsFor(supabase.from, 'pools')).toEqual([POOLS_SELECT]);
  });
});
