/**
 * The standings count every hit of a big Tournament. A PostgREST with a row cap (ours has none,
 * `READ_PAGE`) cuts a read and says nothing. The Pool and the Swiss standings read the hits of all the bouts in
 * one request: with 40 Fighters in 4 Pools, 180 bouts, the hits after the 1000th would not count,
 * so the scores, the ranks and the bracket's seeds would be wrong.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { loadScoringInputs } from '../swiss/swiss-standings-loader';
import { PoolStandingsService } from './pool-standings.service';

const registry = createRulesetRegistry();
const resolver = { resolve: async (code: string, version: string) => registry.get(code, version) };

/** 250 bouts (more than one `.in()` list holds) of 6 hits: Anna 4, Ben 2. 1500 rows. */
const BOUTS = Array.from({ length: 250 }, (_, i) => `m-${String(i).padStart(3, '0')}`);
const HITS: SupabaseRow[] = BOUTS.flatMap((matchId) =>
  ['red', 'red', 'red', 'red', 'blue', 'blue'].map((color, n) => ({
    id: `${matchId}-${n}`,
    match_id: matchId,
    type: 'clean',
    first_striker_color: color,
    first_strike_value: 1,
    afterblow_value: null,
    voided: false,
  })),
);
const exchanges = { rows: HITS, maxRows: 1000 };

const seat = (id: string, name: string): SupabaseRow => ({
  registration_id: id,
  team_id: null,
  registrations: { id, persons: { id: `p-${id}`, given_name: name, family_name: '', clubs: null } },
  teams: null,
});

describe('1500 hits, in a database that answers 1000 rows at most', () => {
  it('the Pool standings count them all', async () => {
    const supabase = mockSupabase({
      tournaments: {
        rows: [{ id: 't-1', ruleset_code: 'TF_v1', ruleset_version: '1.0.0', ruleset_config: {} }],
      },
      phases: { rows: [{ id: 'phase-1', tournament_id: 't-1', type: 'pool' }] },
      pools: {
        rows: [
          {
            id: 'pool-1',
            name: 'Pool 1',
            phase_id: 'phase-1',
            sort_order: 0,
            pool_members: [seat('anna', 'Anna'), seat('ben', 'Ben')],
          },
        ],
      },
      matches: {
        rows: BOUTS.map((id) => ({
          id,
          phase_id: 'phase-1',
          pool_id: 'pool-1',
          status: 'completed',
          red_registration_id: 'anna',
          blue_registration_id: 'ben',
          red_team_id: null,
          blue_team_id: null,
          red_score: 4,
          blue_score: 2,
          winner_registration_id: 'anna',
          winner_team_id: null,
          end_reason: null,
        })),
      },
      exchanges,
      match_forfeits: { rows: [] },
    });
    const service = new PoolStandingsService(supabase as never, resolver as never);

    const overall = await service.getPoolStandings('t-1', 'overall', 1);

    const rows = 'rows' in overall ? overall.rows : [];
    expect(rows.map((row) => [row.entrantId, row.stats['hitsGiven']])).toEqual([
      ['anna', 1000],
      ['ben', 500],
    ]);
    // The double ignores the projection: the pages need the id.
    expect(new Set(selectsFor(supabase.from, 'exchanges'))).toEqual(
      new Set([
        'id, match_id, type, first_striker_color, first_strike_value, afterblow_value, voided',
      ]),
    );
  });

  it('the Swiss standings count them all', async () => {
    const supabase = mockSupabase({ exchanges, match_forfeits: { rows: [] } });
    const { exchangesByMatch } = await loadScoringInputs(supabase as never, BOUTS);
    expect([...exchangesByMatch.values()].flat()).toHaveLength(1500);
  });
});
