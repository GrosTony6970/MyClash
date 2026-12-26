/**
 * The club's list of Events says which phases each Event's Tournaments use (S3, Task 10): the
 * organiser's menu hides Pools, Swiss or Bracket when no Tournament of the Event uses it.
 *
 * The story: Lyon's Open holds a Longsword with no format stored (Pools, then single elimination)
 * and 1000 more Tournaments; its 1001st, "Rapier", is Swiss then single elimination. Lyon's Cup
 * holds one "Pools only". The club's Workshop day holds no Tournament.
 *
 * Simulated tables (`{ rows }`): filters, order and limit apply, so a read that stopped at
 * PostgREST's 1000 rows would never see the Rapier.
 */
import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { EventsService } from './events.service';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';

vi.mock('./workshop-totals', () => ({
  readWorkshopTotals: vi.fn(() => Promise.resolve(null)),
}));

const assertOrgRole = vi.fn();

const tournament = (id: string, event_id: string, format_json: unknown) => ({
  id,
  event_id,
  entrant_kind: 'individual',
  format_json,
});
// t-0000 … t-0999 sort before t-1000, the Rapier.
const MANY = Array.from({ length: 1000 }, (_, at) =>
  tournament(`t-${String(at).padStart(4, '0')}`, 'open', null),
);

function seeded(extra: Array<ReturnType<typeof tournament>> = []) {
  const db = mockSupabase({
    events: {
      rows: [
        { id: 'open', organization_id: 'org-1', status: 'draft', created_at: '2026-12-03' },
        { id: 'cup', organization_id: 'org-1', status: 'draft', created_at: '2026-12-02' },
        { id: 'day', organization_id: 'org-1', status: 'draft', created_at: '2026-12-01' },
      ],
    },
    tournaments: {
      rows: [
        ...MANY,
        tournament('t-1000', 'open', withCard(DEFAULT_FORMAT, 'swiss-single')),
        tournament('t-cup', 'cup', withCard(DEFAULT_FORMAT, 'pools-only')),
        ...extra,
      ],
      // A PostgREST with a row cap (ours has none, `READ_PAGE`): a read with no page of its own stops here.
      maxRows: 1000,
    },
    registrations: { rows: [] },
    phases: { rows: [] },
  });
  const service = new EventsService(
    db as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
    undefined,
    {} as never,
  );
  return { db, service };
}

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('the phases each Event of the club uses', () => {
  it('any Tournament that uses a phase shows it; an Event with none hides nothing', async () => {
    const { db, service } = seeded();

    const events = (await service.listOrgEvents('org-1', 'u1')) as Array<Record<string, unknown>>;

    expect(events.map((e) => [e['id'], e['phaseUses']])).toEqual([
      // The 1001st Tournament's Swiss counts.
      ['open', { pools: true, swiss: true, bracket: true }],
      ['cup', { pools: true, swiss: false, bracket: false }],
      ['day', null],
    ]);
    expect([...new Set(selectsFor(db.from, 'tournaments'))]).toEqual([
      'id, event_id, entrant_kind, format_json',
    ]);
  });

  // Ruling 69: one damaged format fails its own row, never the club's list.
  it('a damaged format counts as every phase, is logged by its Tournament, and the list loads', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service } = seeded([tournament('t-broken', 'cup', { poolRounds: 9 })]);

    const events = (await service.listOrgEvents('org-1', 'u1')) as Array<Record<string, unknown>>;

    expect(events.map((e) => [e['id'], e['phaseUses']])).toEqual([
      ['open', { pools: true, swiss: true, bracket: true }],
      ['cup', { pools: true, swiss: true, bracket: true }],
      ['day', null],
    ]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('Tournament t-broken'));
  });
});
