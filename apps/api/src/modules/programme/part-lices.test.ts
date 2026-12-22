import { describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { readPartLices } from './part-lices';

/**
 * An Event in two halls. Hall A holds pistes 1 and 2, Hall B pistes 3 and 4, and piste 5 is in no
 * hall. The Longsword Pools of round 1 are in Hall A, round 2 in Hall B; its bracket is in Hall B.
 * The Sabre has no hall at all.
 */
const EVENT = 'event-1';
const piste = (n: number, venue: string | null) => ({
  id: `l${n}`,
  name: `Piste ${n}`,
  sort_order: n - 1,
  venue_id: venue,
  event_id: EVENT,
});
const LICES = [piste(1, 'v-a'), piste(2, 'v-a'), piste(3, 'v-b'), piste(4, 'v-b'), piste(5, null)];
const VENUES = [
  { tournament_id: 'longsword', phase_kind: 'pool', round: 1, venue_id: 'v-a' },
  { tournament_id: 'longsword', phase_kind: 'pool', round: 2, venue_id: 'v-b' },
  { tournament_id: 'longsword', phase_kind: 'bracket', round: 1, venue_id: 'v-b' },
];

function world(lices = LICES, venues = VENUES) {
  return mockSupabase({ lices: { rows: lices }, tournament_phase_venues: { rows: venues } });
}
const ids = (lices: ReadonlyArray<{ id: string }>) => lices.map((l) => l.id);

describe('readPartLices: the pistes a part runs on', () => {
  it("a pool round runs on its own round's hall", async () => {
    const parts = await readPartLices(world().service as never, EVENT, ['longsword', 'sabre']);
    expect(ids(parts.of('longsword', 'pool', 1))).toEqual(['l1', 'l2']);
    expect(ids(parts.of('longsword', 'pool', 2))).toEqual(['l3', 'l4']);
  });

  it("the Finals run at the bracket's hall", async () => {
    const parts = await readPartLices(world().service as never, EVENT, ['longsword']);
    expect(ids(parts.of('longsword', 'bracket', 1))).toEqual(['l3', 'l4']);
    expect(ids(parts.of('longsword', 'finals', 1))).toEqual(['l3', 'l4']);
  });

  it('a part with no hall runs on every piste of the Event', async () => {
    const parts = await readPartLices(world().service as never, EVENT, ['longsword', 'sabre']);
    expect(ids(parts.of('longsword', 'swiss', 1))).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
    expect(ids(parts.of('longsword', 'pool', 3))).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
    expect(ids(parts.of('sabre', 'pool', 1))).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
    expect(ids(parts.all)).toEqual(['l1', 'l2', 'l3', 'l4', 'l5']);
  });

  it('a hall with no piste gives no piste, but a part is sized on one', async () => {
    const empty = [{ tournament_id: 'longsword', phase_kind: 'swiss', round: 1, venue_id: 'v-c' }];
    const parts = await readPartLices(world(LICES, empty).service as never, EVENT, ['longsword']);
    expect(parts.of('longsword', 'swiss', 1)).toEqual([]);
    expect(parts.sizedOn('longsword', 'swiss', 1)).toBe(1);
    expect(parts.sizedOn('longsword', 'pool', 1)).toBe(5);
  });

  it("reads the Event's pistes in order, and the halls of the Tournaments named", async () => {
    const db = world();
    await readPartLices(db.service as never, EVENT, ['longsword', 'sabre']);
    expect(selectsFor(db.from, 'lices')).toEqual(['id, name, sort_order, venue_id']);
    expect(filtersFor(db.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(db.from, 'lices', 'order')).toEqual([['sort_order', { ascending: true }]]);
    expect(selectsFor(db.from, 'tournament_phase_venues')).toEqual([
      'tournament_id, phase_kind, round, venue_id',
    ]);
    expect(filtersFor(db.from, 'tournament_phase_venues', 'in')).toEqual([
      ['tournament_id', ['longsword', 'sabre']],
    ]);
  });

  it('no Tournament: no read of the halls', async () => {
    const db = world();
    const parts = await readPartLices(db.service as never, EVENT, []);
    expect(selectsFor(db.from, 'tournament_phase_venues')).toEqual([]);
    expect(ids(parts.all)).toHaveLength(5);
  });

  it('a failed read is a fault, never "every piste"', async () => {
    quietFailedCalls();
    const down = { data: null, error: { code: '08006', message: 'down' } };
    const noVenues = mockSupabase({ lices: { rows: LICES }, tournament_phase_venues: down });
    await expect(readPartLices(noVenues.service as never, EVENT, ['longsword'])).rejects.toThrow();
    const noLices = mockSupabase({ lices: down, tournament_phase_venues: { rows: VENUES } });
    await expect(readPartLices(noLices.service as never, EVENT, ['longsword'])).rejects.toThrow();
  });
});
