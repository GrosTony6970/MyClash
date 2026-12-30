/**
 * A team bout's declared orders (`match_orders`, 0301) in the personal export: the orders the
 * subject recorded, and the ones of the subject's own bouts, both in exchanges.csv, as the line-ups.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { SubjectExportService } from './subject-export.service';

type Files = Map<string, { rows: Array<{ id: string }>; tables: string[] }>;
type Internals = Record<string, (...args: unknown[]) => unknown>;

/** The bundle of a subject with one bout, its rows read for real from `match_orders` only. */
async function bundle(matchIds: string[]) {
  const supabase = mockSupabase({
    match_events: { rows: [] },
    match_score_corrections: { rows: [] },
    match_penalties: { rows: [] },
    match_protests: { rows: [] },
    match_forfeits: { rows: [] },
    match_lineups: { rows: [] },
    match_orders: {
      rows: [
        { id: 'order-recorded', match_id: 'm-other', by_user_id: 'u-1' },
        { id: 'order-of-mine', match_id: 'm-mine', by_user_id: 'u-9' },
        { id: 'order-of-others', match_id: 'm-other', by_user_id: 'u-9' },
      ],
    },
  });
  const service = new SubjectExportService(supabase as never);
  const internals = service as unknown as Internals;
  const anchors = { uid: 'u-1', globalPersonIds: [], personIds: [], registrationIds: [], matchIds };
  const fetchDirect = internals['fetchDirect']!.bind(service);
  internals['resolveAnchors'] = async () => anchors;
  internals['fetchDirect'] = async (table, ...rest) =>
    table === 'match_orders' ? fetchDirect(table, ...rest) : [];
  internals['fetchOwnMatches'] = async () => [];
  let packed: Files = new Map();
  internals['pack'] = (_uid, _anchors, files) => {
    packed = files as Files;
    return { filename: 'x.zip', buffer: Buffer.alloc(0) };
  };
  await service.buildBundle('u-1');
  return { packed, supabase };
}

describe('the personal export and the declared orders', () => {
  it('puts the orders the subject recorded in exchanges.csv', async () => {
    const { packed, supabase } = await bundle([]);
    expect(packed.get('exchanges.csv')).toEqual({
      rows: [expect.objectContaining({ id: 'order-recorded', _table: 'match_orders' })],
      tables: ['match_orders'],
    });
    expect(selectsFor(supabase.from, 'match_orders')).toEqual(['*']);
    expect(filtersFor(supabase.from, 'match_orders', 'in')).toEqual([['by_user_id', ['u-1']]]);
  });

  it("puts the orders of the subject's own bouts in exchanges.csv, whoever recorded them", async () => {
    const { packed, supabase } = await bundle(['m-mine']);
    expect(packed.get('exchanges.csv')?.rows.map((row) => row.id)).toEqual([
      'order-recorded',
      'order-of-mine',
    ]);
    expect(selectsFor(supabase.from, 'match_orders')).toEqual(['*', '*']);
    expect(filtersFor(supabase.from, 'match_orders', 'in')).toEqual([
      ['by_user_id', ['u-1']],
      ['match_id', ['m-mine']],
    ]);
  });
});
