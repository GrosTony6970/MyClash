/**
 * What a list of people would do at an Event, before Marie's yes (slice S6, ruling 1061): who is
 * added, who is skipped and why, who has the name of somebody else, and which clubs are new.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { previewPeople } from './people-preview';
import type { PersonToAdd } from './roster-rows';

const EVENT = 'ev-open';
const LEA: PersonToAdd = { givenName: 'Léa', familyName: 'Martin', email: 'lea@example.com' };
const TOM: PersonToAdd = { givenName: 'Tom', familyName: 'Roux' };
const LYON = { id: 'club-lyon', name: 'Lyon AMHE', confidence: 'medium' };

const onRoster = (id: string, given: string, family: string, email: string | null = null) => ({
  id,
  event_id: EVENT,
  given_name: given,
  family_name: family,
  email,
});

function atEvent(roster: SupabaseRow[] = [], clubs: Record<string, unknown> = {}, maxRows = 1000) {
  const db = mockSupabase({ persons: { rows: roster, maxRows } });
  const limit = vi.fn();
  db.rpc.mockImplementation(((_name: string, args: { search_name: string }) => ({
    limit: async (n: number) => {
      limit(n);
      return clubs[args.search_name] ?? { data: [], error: null };
    },
  })) as never);
  const preview = (...people: PersonToAdd[]) => previewPeople(db as never, EVENT, people);
  return { db, limit, preview };
}
const found = (...clubs: object[]) => ({ data: clubs, error: null });

afterEach(() => vi.restoreAllMocks());

describe('who is added, and who is skipped', () => {
  it('skips who the Event has, by address or else by name, and who the list gives twice', async () => {
    const { db, preview } = atEvent([
      onRoster('p-1', 'Léa', 'Martin', 'LEA@example.com'),
      onRoster('p-2', 'Tom', 'Roux', 'tom@example.org'),
      // Another Event's Paul is nobody here.
      { ...onRoster('p-3', 'Paul', 'Petit'), event_id: 'ev-other' },
    ]);
    const paul: PersonToAdd = { givenName: 'Paul', familyName: 'Petit' };

    expect(await preview(LEA, TOM, paul, { ...paul, givenName: 'PAUL' })).toEqual({
      people: [paul],
      skipped: [
        { name: 'Léa Martin', reason: 'already_on_roster' },
        { name: 'Tom Roux', reason: 'already_on_roster' },
        { name: 'PAUL Petit', reason: 'repeated_in_list' },
      ],
      newClubs: [],
    });
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(
      new Set(['id, email, given_name, family_name']),
    );
    expect(filtersFor(db.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(db.writes).toEqual([]);
  });

  it('adds a person whose address is new, though somebody else has the name, and says so', async () => {
    const { preview } = atEvent([onRoster('p-1', 'Léa', 'Martin', 'other@example.org')]);
    expect(await preview(LEA)).toEqual({
      people: [{ ...LEA, sameName: true }],
      skipped: [],
      newClubs: [],
    });
  });

  it('sees the people past the cut of one read', async () => {
    const roster = [onRoster('p-1', 'Anna', 'Petit'), onRoster('p-2', 'Tom', 'Roux')];
    expect((await atEvent(roster, {}, 1).preview(TOM)).people).toEqual([]);
  });
});

describe('the clubs', () => {
  const inClub = (person: PersonToAdd, club: string) => ({ ...person, club });

  it('names each new one once, with the known one it looks like, and no known one', async () => {
    const { db, limit, preview } = atEvent([], {
      'AMHE Lyon': found(LYON),
      LAMHE: found({ ...LYON, confidence: 'exact_abv' }),
    });
    const { newClubs } = await preview(
      inClub(LEA, 'AMHE Lyon'),
      inClub(TOM, 'amhe  lyon'),
      { givenName: 'Paul', familyName: 'Petit', club: 'LAMHE' },
      { givenName: 'Anna', familyName: 'Blanc', club: 'Salle Test' },
    );

    expect(newClubs).toEqual([{ name: 'AMHE Lyon', like: 'Lyon AMHE' }, { name: 'Salle Test' }]);
    expect(db.rpc.mock.calls).toEqual(
      ['AMHE Lyon', 'LAMHE', 'Salle Test'].map((name) => [
        'find_club_by_name',
        { search_name: name, threshold: 0.4 },
      ]),
    );
    expect(limit.mock.calls).toEqual([[5], [5], [5]]);
  });

  it('never looks for the Club of a person who is skipped', async () => {
    const { db, preview } = atEvent([onRoster('p-1', 'Tom', 'Roux')]);
    await preview(inClub(TOM, 'Salle Test'));
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(['club@example.com', 'Club 3f2a0000-0000-4000-8000-000000000001'])(
    'never shows a look-alike named "%s"',
    async (name) => {
      const { preview } = atEvent([], { 'Salle Test': found({ ...LYON, name }) });
      expect((await preview(inClub(TOM, 'Salle Test'))).newClubs).toEqual([{ name: 'Salle Test' }]);
    },
  );

  it('a look that failed is a fault, never a new Club', async () => {
    quietFailedCalls();
    const { preview } = atEvent([], { 'Lyon AMHE': LOST });
    await expect(preview(inClub(TOM, 'Lyon AMHE'))).rejects.toThrow(
      lostOf('the call of find_club_by_name'),
    );
  });
});
