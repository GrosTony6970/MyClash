/**
 * The reads of the clock report, on a server that answers at most two rows a read (PostgREST
 * answers 1000 and says nothing). A big Event's hits and clock presses are read page after page:
 * cut, the report counted part of a tablet's hits and missed the bounds of some bouts.
 */
import { describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { ClockReconciliationService } from './clock-reconciliation.service';

const hit = (id: string, match_id: string, at: string) => ({
  id,
  match_id,
  staff_account_id: 'st-1',
  occurred_at: at,
  recorded_at: at,
});
const press = (id: string, match_id: string, type: string, occurred_at: string) => ({
  id,
  match_id,
  type,
  occurred_at,
});

function reporting() {
  const db = mockSupabase({
    events: { rows: [{ id: 'ev-1', organization_id: 'org-1' }] },
    event_staff_accounts: {
      rows: [
        {
          id: 'st-1',
          event_id: 'ev-1',
          username: 'piste-1',
          clock_skew_ms: null,
          last_seen_at: null,
        },
      ],
    },
    exchanges: {
      rows: [
        hit('ex-1', 'm-1', '2026-12-01T10:02:00Z'),
        hit('ex-2', 'm-2', '2026-12-01T11:20:00Z'),
        hit('ex-3', 'm-1', '2026-12-01T10:08:00Z'),
        hit('ex-4', 'm-2', '2026-12-01T11:07:00Z'),
      ],
      maxRows: 2,
    },
    // Bout 1 was started twice, bout 2 ended twice: the widest bounds have the larger ids.
    match_events: {
      rows: [
        press('me-1', 'm-1', 'end', '2026-12-01T10:10:00Z'),
        press('me-2', 'm-1', 'start', '2026-12-01T10:05:00Z'),
        press('me-3', 'm-2', 'start', '2026-12-01T11:00:00Z'),
        press('me-4', 'm-2', 'end', '2026-12-01T11:10:00Z'),
        press('me-5', 'm-1', 'start', '2026-12-01T10:00:00Z'),
        press('me-6', 'm-2', 'end', '2026-12-01T11:05:00Z'),
      ],
      maxRows: 2,
    },
  });
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const service = new ClockReconciliationService(db as never, orgs as never);
  return { db, report: () => service.getReport('ev-1', 'u-claire') };
}

describe('the clock report reads every row', () => {
  it("counts every hit of a tablet, and each bout's widest bounds", async () => {
    const { db, report } = reporting();
    const { rows } = await report();
    expect(rows).toEqual([
      expect.objectContaining({
        staffAccountId: 'st-1',
        exchangeCount: 4,
        // The hit at 11:20 is after bout 2 ended. The one at 10:02 is after bout 1's first start,
        // the one at 11:07 before bout 2's last end.
        outOfEnvelopeCount: 1,
      }),
    ]);

    expect(selectsFor(db.from, 'exchanges')[0]).toBe(
      'id,match_id,staff_account_id,occurred_at,recorded_at',
    );
    expect(filtersFor(db.from, 'exchanges', 'in')[0]).toEqual(['staff_account_id', ['st-1']]);
    expect(filtersFor(db.from, 'exchanges', 'order')[0]).toEqual(['id', { ascending: true }]);
    expect(selectsFor(db.from, 'match_events')[0]).toBe('id,match_id,type,occurred_at');
    expect(filtersFor(db.from, 'match_events', 'in').slice(0, 2)).toEqual([
      ['match_id', ['m-1', 'm-2']],
      ['type', ['start', 'end']],
    ]);
    expect(filtersFor(db.from, 'match_events', 'order')[0]).toEqual(['id', { ascending: true }]);
  });

  it.each([
    ['exchanges', 'id,match_id,staff_account_id,occurred_at,recorded_at'],
    ['match_events', 'id,match_id,type,occurred_at'],
  ])(
    'a page of %s that failed is a server error, never a shorter report',
    async (table, columns) => {
      quietFailedCalls();
      const { db, report } = reporting();
      const asked = failCall(db.from, { table, verb: 'select', columns, nth: 2 });
      await expect(report()).rejects.toThrow(lostOf(`the read of ${table}`));
      expect(asked()).toBe(true);
    },
  );
});
