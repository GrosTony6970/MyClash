import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { venueCopies } from './venue-copies';

/**
 * `venueCopies` (slice S4, review m3): the pistes the Gymnase Jean Moulin's link copies into the
 * Lyon Open. The venues' owner copies what it answers, and Claude's venue draft shows it.
 */

const EVENT = 'event-1';
const GYM = 'venue-gym';

function run(pistes: SupabaseRow[], hostsTournament = true) {
  const db = mockSupabase({
    lices: { rows: pistes },
    venue_lices: {
      rows: [
        { venue_id: GYM, name: 'Gym 2', sort_order: 1 },
        { venue_id: GYM, name: 'Gym 1', sort_order: 0 },
        { venue_id: 'venue-other', name: 'Elsewhere', sort_order: 0 },
      ],
    },
  });
  const copies = venueCopies(db.service as never, EVENT, { id: GYM, hostsTournament });
  return { db, copies };
}

describe('venueCopies', () => {
  it("answers the venue's catalogue in its order, when the Event has none of its pistes", async () => {
    const { db, copies } = run([{ id: 'p1', event_id: EVENT, venue_id: null }]);

    expect(await copies).toEqual([
      { venue_id: GYM, name: 'Gym 1', sort_order: 0 },
      { venue_id: GYM, name: 'Gym 2', sort_order: 1 },
    ]);
    expect(selectsFor(db.from, 'lices')).toEqual(['id']);
    expect(filtersFor(db.from, 'lices', 'eq')).toEqual([
      ['event_id', EVENT],
      ['venue_id', GYM],
    ]);
    expect(selectsFor(db.from, 'venue_lices')).toEqual(['name, sort_order']);
    expect(filtersFor(db.from, 'venue_lices', 'eq')).toEqual([['venue_id', GYM]]);
    // One order every read: Apply compares the copies in order (review m1).
    expect(filtersFor(db.from, 'venue_lices', 'order')).toEqual([
      ['sort_order', { ascending: true }],
      ['name', { ascending: true }],
    ]);
  });

  it('answers none when the Event has a piste of the venue: it was copied once', async () => {
    const { db, copies } = run([{ id: 'p1', event_id: EVENT, venue_id: GYM }]);
    expect(await copies).toEqual([]);
    expect(queriedTables(db.from)).toEqual(['lices']);
  });

  it('answers none, reading nothing, for a venue that hosts no Tournament', async () => {
    const { db, copies } = run([], false);
    expect(await copies).toEqual([]);
    expect(queriedTables(db.from)).toEqual([]);
  });
});
