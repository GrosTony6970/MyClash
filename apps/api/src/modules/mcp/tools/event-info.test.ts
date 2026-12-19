import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../../common/testing/supabase-chain';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { eventInfo } from './event-info';

const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };
const EVENT_ID = '00000001-aaaa-4bbb-8ccc-000000000001';

const eventRow = {
  id: EVENT_ID,
  name: 'FAL 2026',
  slug: 'fal-2026',
  start_date: '2026-03-14',
  end_date: '2026-03-15',
  status: 'published',
  timezone: 'Europe/Paris',
  city: 'Lyon',
  country: 'FR',
  organization_id: '00000003-aaaa-4bbb-8ccc-000000000003',
  event_kind: 'real',
};

const piste = (n: number, name: string, sortOrder: number, eventId = EVENT_ID) => ({
  id: `00000004-aaaa-4bbb-8ccc-00000000000${n}`,
  event_id: eventId,
  name,
  sort_order: sortOrder,
});

/**
 * FAL 2026's pistes, stored out of order: Arène and Piste 2 share an order, told apart by id; a
 * name that holds an id, made in MyClash; another Event's piste.
 */
const PISTES = [
  piste(5, 'Piste 3', 2),
  piste(3, 'Piste 2', 1),
  piste(2, 'Arène', 1),
  piste(1, 'Main Hall', 0),
  piste(6, `Piste ${EVENT_ID}`, 3),
  piste(7, 'Elsewhere', 0, '00000009-aaaa-4bbb-8ccc-000000000009'),
];

function depsFor(events: unknown[], listTournaments = vi.fn().mockResolvedValue([])) {
  const supabase = mockSupabase({
    events: { rows: events as never },
    lices: { rows: PISTES },
  });
  return {
    deps: { supabase, orgs: {}, events: { listTournaments } } as never,
    supabase,
    listTournaments,
  };
}

describe('event_info', () => {
  it('answers the Event, its pistes and its visible Tournaments, with no id at any depth', async () => {
    const listTournaments = vi.fn().mockResolvedValue([
      {
        id: '00000002-aaaa-4bbb-8ccc-000000000002',
        name: 'Longsword',
        slug: 'longsword',
        weapon: 'longsword',
        status: 'published',
        color: 'red',
        registered: 12,
      },
    ]);
    const d = depsFor([eventRow], listTournaments);
    const result = await eventInfo('fal-2026', caller, d.deps);
    // The reader is the connector's person, with no staff session.
    expect(listTournaments).toHaveBeenCalledWith(EVENT_ID, { userId: 'user-1', staff: null });
    expect(result).toEqual({
      name: 'FAL 2026',
      slug: 'fal-2026',
      startDate: '2026-03-14',
      endDate: '2026-03-15',
      status: 'published',
      timezone: 'Europe/Paris',
      city: 'Lyon',
      country: 'FR',
      pistes: ['Main Hall', 'Arène', 'Piste 2', 'Piste 3'],
      tournaments: [
        { name: 'Longsword', slug: 'longsword', weapon: 'longsword', status: 'published' },
      ],
    });
    expectNoRawIds(result);
    expect(selectsFor(d.supabase.from, 'lices')).toEqual(['name']);
    expect(filtersFor(d.supabase.from, 'lices', 'eq')).toEqual([['event_id', EVENT_ID]]);
    expect(filtersFor(d.supabase.from, 'lices', 'order')).toEqual([
      ['sort_order', { ascending: true }],
      ['id', { ascending: true }],
    ]);
  });

  it('refuses an Event the caller cannot read as unknown', async () => {
    const d = depsFor([]);
    expect(await eventInfo('nope', caller, d.deps)).toEqual({
      refusal: 'No Event "nope" that you can see.',
    });
    expect(d.listTournaments).not.toHaveBeenCalled();
  });
});
