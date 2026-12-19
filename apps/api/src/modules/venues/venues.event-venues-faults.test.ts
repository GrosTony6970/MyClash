import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  supabaseChain,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { VenuesService } from './venues.service';

/**
 * Ruling 1162: the Event's venues are saved as a list. A venue left out is unlinked and its pistes
 * deleted, unless a bout or a Workshop session is there. Each read dropped its error: a blip read as
 * "no bouts, no sessions", and the pistes of a venue in use went, with the referee duties on them.
 *
 * The Event has the Hall (two pistes, one bout on the first) and the Gym (a Workshop session); the
 * Arena is the club's third venue, with one piste in its catalogue.
 */
const EVENT = { id: 'event-1', organization_id: 'org-1' };
const VENUES: SupabaseRow[] = ['hall', 'gym', 'arena'].map((id) => ({
  id,
  organization_id: 'org-1',
  hosts_tournament: id !== 'gym',
}));
const piste = (id: string): SupabaseRow => ({ id, event_id: 'event-1', venue_id: 'hall' });

const FAILED = { data: null, count: null, error: { code: '', message: 'TypeError: fetch failed' } };

/** `failing`: the call that fails, by its table and its number on that table. */
function makeService(
  failing?: [table: string, call: number],
  rows: Record<string, SupabaseRow[]> = {},
) {
  const supabase = mockSupabase({
    events: { rows: [EVENT] },
    venues: { rows: VENUES },
    event_venues: { rows: [{ event_id: 'event-1', venue_id: 'hall' }] },
    lices: { rows: [piste('lice-1'), piste('lice-2')] },
    matches: { rows: [{ id: 'm-1', lice_id: 'lice-1' }] },
    workshop_sessions: {
      rows: [{ id: 's-1', venue_id: 'gym', 'workshops.event_id': 'event-1' }],
    },
    venue_lices: { rows: [{ venue_id: 'arena', name: 'A', sort_order: 1 }] },
    ...Object.fromEntries(Object.entries(rows).map(([table, seed]) => [table, { rows: seed }])),
  });
  const real = supabase.service.from;
  const calls = new Map<string, number>();
  supabase.service.from = vi.fn((table: string) => {
    const call = (calls.get(table) ?? 0) + 1;
    calls.set(table, call);
    return failing?.[0] === table && failing[1] === call ? supabaseChain(FAILED) : real(table);
  }) as never;
  const orgs = { assertOrgRole: vi.fn(() => Promise.resolve()) };
  return { supabase, service: new VenuesService(supabase as never, orgs as never) };
}

beforeEach(quietFailedCalls);

describe("the Event's venues", () => {
  it('keeps the venues in use, and drops one with no bout (the fixture the cases break)', async () => {
    const { service, supabase } = makeService(undefined, { matches: [] });

    await expect(service.setEventVenues('event-1', [], 'user-1')).resolves.toEqual({
      blocked: [{ venueId: 'gym', reason: 'workshop sessions' }],
    });
    expect(supabase.writes.map((write) => [write.table, write.op])).toEqual([
      ['event_venues', 'delete'],
      ['lices', 'delete'],
    ]);
  });

  it.each<[string, [string, number], string]>([
    ["the club's venues", ['venues', 1], 'the read of venues'],
    ['the links', ['event_venues', 1], 'the read of event_venues'],
    ['the venues of the pistes', ['lices', 1], 'the read of lices'],
    ['the venues of the sessions', ['workshop_sessions', 1], 'the read of workshop_sessions'],
    ['the pistes of a venue left out', ['lices', 2], 'the read of lices'],
    ['its bouts', ['matches', 1], 'the read of matches'],
    ['its sessions', ['workshop_sessions', 2], 'the read of workshop_sessions'],
  ])('a failed read of %s is a fault, and nothing is deleted', async (_, failing, what) => {
    const { service, supabase } = makeService(failing, { matches: [] });

    await expect(service.setEventVenues('event-1', [], 'user-1')).rejects.toEqual(
      new OwnWordsError(`${what}: no code`),
    );
    expect(supabase.writes).toEqual([]);
  });

  it.each<[string, [string, number], string]>([
    ['the unlink', ['event_venues', 2], 'the write of event_venues'],
    ['the delete of its pistes', ['lices', 3], 'the write of lices'],
  ])('a failed write (%s) is a fault, not "saved"', async (_, failing, what) => {
    const { service } = makeService(failing, { matches: [] });

    await expect(service.setEventVenues('event-1', [], 'user-1')).rejects.toEqual(
      new OwnWordsError(`${what}: no code`),
    );
  });

  it.each<[string, [string, number], string]>([
    ['the link', ['event_venues', 2], 'the write of event_venues'],
    ['its pistes', ['lices', 2], 'the read of lices'],
    ['its catalogue', ['venue_lices', 1], 'the read of venue_lices'],
    ['the copy of its catalogue', ['lices', 3], 'the write of lices'],
  ])('a venue added: a failed call on %s is a fault', async (_, failing, what) => {
    const { service, supabase } = makeService(failing);

    await expect(
      service.setEventVenues('event-1', ['hall', 'gym', 'arena'], 'user-1'),
    ).rejects.toEqual(new OwnWordsError(`${what}: no code`));
    // Not linked, so the next save copies its catalogue.
    expect(writesTo(supabase, 'event_venues')).toEqual([]);
  });

  it('a venue another save linked meanwhile is linked, with its pistes', async () => {
    const { service, supabase } = makeService();
    const real = supabase.service.from;
    supabase.service.from = vi.fn((table: string) => {
      const chain = real(table);
      if (table === 'event_venues') {
        chain.insert = vi.fn(() =>
          supabaseChain({ data: null, error: { code: '23505', message: 'duplicate key' } }),
        ) as never;
      }
      return chain;
    }) as never;

    await service.setEventVenues('event-1', ['hall', 'gym', 'arena'], 'user-1');

    expect(writesTo(supabase, 'lices').map((write) => write.op)).toEqual(['insert']);
  });

  it('a link that cannot be read is a fault, and no link is written', async () => {
    const { service, supabase } = makeService(['event_venues', 1]);

    await expect(service.ensureEventVenueLinked('event-1', 'arena')).rejects.toEqual(
      new OwnWordsError('the read of event_venues: no code'),
    );
    // The pistes are copied first; the next call finds them, so it copies none again.
    expect(supabase.writes.map((write) => [write.table, write.op])).toEqual([['lices', 'insert']]);
  });

  // Ruling 1057, review m2: Claude's venue link, and a phase's venue, copy the pistes first.
  it.each<[string, [string, number], string]>([
    ['its pistes', ['lices', 1], 'the read of lices'],
    ['its catalogue', ['venue_lices', 1], 'the read of venue_lices'],
    ['the copy of its catalogue', ['lices', 2], 'the write of lices'],
  ])('one venue linked: a failed call on %s writes no link', async (_, failing, what) => {
    const { service, supabase } = makeService(failing);

    await expect(service.ensureEventVenueLinked('event-1', 'arena')).rejects.toEqual(
      new OwnWordsError(`${what}: no code`),
    );
    // Not linked, so the next call copies its catalogue.
    expect(writesTo(supabase, 'event_venues')).toEqual([]);
  });
});
