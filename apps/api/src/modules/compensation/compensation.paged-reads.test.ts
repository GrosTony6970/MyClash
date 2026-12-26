/**
 * The pay report reads every duty and every bout, page after page (ruling 1138). PostgREST can cut a
 * read at 1000 rows and says nothing; here it cuts at one, so a report that stopped at its first
 * page would pay less. A bout pays whoever refereed it, once: the Pool's referee is not paid for the
 * bouts somebody else took in their role.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { CompensationService } from './compensation.service';

const duty = (
  id: string,
  person: string,
  on: Record<string, string>,
  event = 'event-1',
  role: string | null = 'arbitre_declarant',
) => ({
  id,
  event_id: event,
  person_id: person,
  role,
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

const DUTIES = [
  duty('d1', 'gp-pool', { pool_id: 'pool-1' }),
  duty('d2', 'gp-lice', { lice_id: 'lice-1' }),
  duty('d3', 'gp-bouts', { match_id: 'm1' }),
  duty('d4', 'gp-bouts', { match_id: 'm2' }),
  duty('d5', 'gp-elsewhere', { match_id: 'm2' }, 'event-9'),
];

function world(duties = DUTIES) {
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
      rows: duties,
      maxRows: 1,
    },
    matches: {
      rows: [
        bout('m1', { pool_id: 'pool-1' }),
        bout('m2', { pool_id: 'pool-1', lice_id: 'lice-1' }),
        bout('m3', { pool_id: 'pool-1', lice_id: 'lice-1' }),
        bout('m4', { pool_id: 'pool-1', lice_id: 'lice-1' }, 'scheduled'),
        bout('m5', { pool_id: 'pool-1' }),
        bout('m6', { lice_id: 'lice-1' }),
        bout('m7', { lice_id: 'lice-1' }),
        bout('m8', { lice_id: 'lice-1' }),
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
      ['gp-lice', 3],
      ['gp-pool', 2],
    ]);
    expect(new Set(selectsFor(supabase.from, 'referee_assignments'))).toEqual(
      new Set(['id, person_id, scope_type, role, pool_id, lice_id, match_id']),
    );
    expect(filtersFor(supabase.from, 'referee_assignments', 'in')[0]).toEqual([
      'event_id',
      ['event-1'],
    ]);
    expect(new Set(selectsFor(supabase.from, 'matches'))).toEqual(
      new Set(['id, pool_id, lice_id, match_number_label, phases(type)']),
    );
  });

  it('pays a whole Pool what it always paid: each completed bout, once', async () => {
    const { from } = world([
      duty('d1', 'gp-pool', { pool_id: 'pool-1' }),
      // The same person twice on one bout is paid once.
      duty('d2', 'gp-pool', { match_id: 'm1' }),
      duty('d3', 'gp-table', { pool_id: 'pool-1' }, 'event-1', 'arbitre_table'),
      // A duty with no role is paid as the table.
      duty('d4', 'gp-none', { match_id: 'm1' }, 'event-1', null),
    ]);
    const report = await new CompensationService({ service: { from } } as never).computeReport(
      'event-1',
    );
    const paid = report.referees.map((r) => [r.personId, r.breakdown[0]?.role, r.breakdown[0]]);
    expect(paid.sort()).toEqual([
      ['gp-none', 'arbitre_table', expect.objectContaining({ phase: 'pool', matchCount: 1 })],
      ['gp-pool', 'arbitre_declarant', expect.objectContaining({ phase: 'pool', matchCount: 4 })],
      ['gp-table', 'arbitre_table', expect.objectContaining({ phase: 'pool', matchCount: 4 })],
    ]);
  });
});
