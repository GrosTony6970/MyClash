/**
 * The pay report reads every duty and every bout, page after page (ruling 1138). PostgREST cuts a
 * read at 1000 rows and says nothing; here it cuts at one, so a report that stopped at its first
 * page would pay less.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { CompensationService } from './compensation.service';

const duty = (id: string, person: string, on: Record<string, string>, event = 'event-1') => ({
  id,
  event_id: event,
  person_id: person,
  role: 'arbitre_declarant',
  scope_type: Object.keys(on)[0]!.replace('_id', ''),
  pool_id: null,
  lice_id: null,
  match_id: null,
  ...on,
});
const bout = (id: string, on: Record<string, string>, status = 'completed') => ({
  id,
  status,
  match_number_label: `L1-P1-${id}`,
  phases: { type: 'pool' },
  pool_id: null,
  lice_id: null,
  ...on,
});

function world() {
  const plan = {
    id: 'plan-1',
    name: 'P',
    referee_compensation_role_rates: [
      {
        id: 'rate-1',
        referee_role: 'arbitre_declarant',
        compensation_phase: 'pool',
        tokens_per_match: 1,
      },
    ],
    referee_compensation_tiers: [],
  };
  return mockSupabase({
    referee_compensation_event_settings: {
      data: { event_id: 'event-1', plan_id: 'plan-1', referee_compensation_plans: { name: 'P' } },
      error: null,
    },
    referee_compensation_plans: { data: plan, error: null },
    referee_assignments: {
      rows: [
        duty('d1', 'gp-pool', { pool_id: 'pool-1' }),
        duty('d2', 'gp-lice', { lice_id: 'lice-1' }),
        duty('d3', 'gp-bouts', { match_id: 'm1' }),
        duty('d4', 'gp-bouts', { match_id: 'm2' }),
        duty('d5', 'gp-elsewhere', { match_id: 'm2' }, 'event-9'),
      ],
      maxRows: 1,
    },
    matches: {
      rows: [
        bout('m1', { pool_id: 'pool-1' }),
        bout('m2', { pool_id: 'pool-1', lice_id: 'lice-1' }),
        bout('m3', { pool_id: 'pool-1', lice_id: 'lice-1' }),
        bout('m4', { pool_id: 'pool-1', lice_id: 'lice-1' }, 'scheduled'),
      ],
      maxRows: 1,
    },
    global_persons: { rows: [] },
    referee_compensation_payments: { rows: [] },
  });
}

describe('the pay report past the cut of a read', () => {
  it('pays every completed bout of a Pool, of a piste, and each bout given one by one', async () => {
    const supabase = world();
    const report = await new CompensationService(supabase as never).computeReport('event-1');

    expect(report.referees.map((r) => [r.personId, r.totalTokens]).sort()).toEqual([
      ['gp-bouts', 2],
      ['gp-lice', 2],
      ['gp-pool', 3],
    ]);
    expect(new Set(selectsFor(supabase.from, 'referee_assignments'))).toEqual(
      new Set(['id, person_id, scope_type, role, pool_id, lice_id, match_id']),
    );
    expect(filtersFor(supabase.from, 'referee_assignments', 'in')[0]).toEqual([
      'event_id',
      ['event-1'],
    ]);
    expect(new Set(selectsFor(supabase.from, 'matches'))).toEqual(
      new Set([
        'id, pool_id',
        'id, lice_id, match_number_label, phases(type)',
        'id, match_number_label, status, phases(type)',
      ]),
    );
  });
});
