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

/**
 * A Tournament as `listTournaments` answers it: every column (its select is `*`), ids included,
 * and the counts it adds.
 */
const listed = (over: Record<string, unknown>) => ({
  id: '00000002-aaaa-4bbb-8ccc-000000000002',
  event_id: EVENT_ID,
  name: 'Longsword',
  slug: 'longsword',
  weapon: 'longsword',
  status: 'published',
  entrant_kind: 'individual',
  team_default_size: null,
  format_json: null,
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  penalty_ruleset_id: '00000005-aaaa-4bbb-8ccc-000000000005',
  max_participants: 48,
  max_waitlist: 10,
  color: '#c0392b',
  registered: 12,
  ...over,
});

/** Pools of 6, two pool rounds (the top 16 go on), then single elimination: a card's format. */
const TWO_ROUNDS = {
  start: 'pools',
  poolRounds: 2,
  cuts: [{ goOn: 16, by: 'overall', tiers: null }],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: 6,
  bracketSize: 16,
};

describe('event_info', () => {
  it('answers the Event, its pistes and its visible Tournaments, with no id at any depth', async () => {
    const listTournaments = vi.fn().mockResolvedValue([listed({})]);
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
        {
          name: 'Longsword',
          slug: 'longsword',
          weapon: 'longsword',
          status: 'published',
          kind: 'individual',
          teamSize: null,
          // No stored format: MyClash's default, Pools then single elimination.
          format: {
            name: 'Pools, then single elimination',
            start: 'pools',
            poolRounds: 1,
            ending: 'single_elim',
            poolSize: null,
            bracketSize: null,
          },
          ruleset: { code: 'TF_v1', version: '1.1.0' },
          maxEntrants: 48,
          maxWaitlist: 10,
          color: '#c0392b',
        },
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

  // Ruling 1059.8: Claude reads a Tournament's settings before it drafts a change; a club member
  // is listed the draft ones too (`listTournaments`), with the same fields.
  it("says each Tournament's settings: a team one, a draft one, a format no card has", async () => {
    const listTournaments = vi.fn().mockResolvedValue([
      listed({
        name: 'Team Longsword',
        slug: 'team-longsword',
        status: 'draft',
        entrant_kind: 'team',
        team_default_size: 3,
        format_json: TWO_ROUNDS,
        max_waitlist: null,
        color: null,
      }),
      listed({
        name: 'Sabre Open',
        slug: 'sabre-open',
        weapon: null,
        format_json: { ...TWO_ROUNDS, ending: 'double_elim' },
        ruleset_code: null,
        ruleset_version: null,
        max_participants: null,
      }),
    ]);
    const result = await eventInfo('fal-2026', caller, depsFor([eventRow], listTournaments).deps);
    if ('refusal' in result) throw new Error(result.refusal);
    expect(result.tournaments).toEqual([
      {
        name: 'Team Longsword',
        slug: 'team-longsword',
        weapon: 'longsword',
        status: 'draft',
        kind: 'team',
        teamSize: 3,
        format: {
          name: 'Two pool rounds, then single elimination',
          start: 'pools',
          poolRounds: 2,
          ending: 'single_elim',
          poolSize: 6,
          bracketSize: 16,
        },
        ruleset: { code: 'TF_v1', version: '1.1.0' },
        maxEntrants: 48,
        maxWaitlist: null,
        color: null,
      },
      {
        name: 'Sabre Open',
        slug: 'sabre-open',
        weapon: null,
        status: 'published',
        kind: 'individual',
        teamSize: null,
        format: {
          name: 'Custom',
          start: 'pools',
          poolRounds: 2,
          ending: 'double_elim',
          poolSize: 6,
          bracketSize: 16,
        },
        ruleset: { code: null, version: null },
        maxEntrants: null,
        maxWaitlist: 10,
        color: '#c0392b',
      },
    ]);
    expectNoRawIds(result);
  });

  // Review n2: a name made in MyClash can hold an id; the Tournament stays listed, by its slug.
  it('says a Tournament name that holds an id as null, and still lists the Tournament', async () => {
    const named = listed({ name: `Longsword ${EVENT_ID}` });
    const listTournaments = vi.fn().mockResolvedValue([named]);
    const result = await eventInfo('fal-2026', caller, depsFor([eventRow], listTournaments).deps);
    if ('refusal' in result) throw new Error(result.refusal);
    expect(result.tournaments).toHaveLength(1);
    expect(result.tournaments[0]).toMatchObject({ name: null, slug: 'longsword' });
    expectNoRawIds(result);
  });

  // Review n3: the version as the rulesets registry names it, the one normaliser's.
  it('says a stored shorthand ruleset version as the registry names it', async () => {
    const shorthand = listed({ ruleset_version: '1' });
    const listTournaments = vi.fn().mockResolvedValue([shorthand]);
    const result = await eventInfo('fal-2026', caller, depsFor([eventRow], listTournaments).deps);
    if ('refusal' in result) throw new Error(result.refusal);
    expect(result.tournaments[0]?.ruleset).toEqual({ code: 'TF_v1', version: '1.0.0' });
  });

  it('says a stored format MyClash cannot read as null, and still lists the Tournament', async () => {
    const damaged = listed({ format_json: { poolRounds: 7 } });
    const listTournaments = vi.fn().mockResolvedValue([damaged]);
    const result = await eventInfo('fal-2026', caller, depsFor([eventRow], listTournaments).deps);
    if ('refusal' in result) throw new Error(result.refusal);
    expect(result.tournaments[0]).toMatchObject({ name: 'Longsword', format: null });
  });

  it('refuses an Event the caller cannot read as unknown', async () => {
    const d = depsFor([]);
    expect(await eventInfo('nope', caller, d.deps)).toEqual({
      refusal: 'No Event "nope" that you can see.',
    });
    expect(d.listTournaments).not.toHaveBeenCalled();
  });
});
