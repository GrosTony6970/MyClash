/**
 * What a list of people would do at an Event, before Marie's yes (slice S6, ruling 1061): who is
 * added, who is skipped and why, whose name is there already, and what to say of the clubs.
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
      knownClubs: [],
    });
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(
      new Set(['id, email, given_name, family_name']),
    );
    expect(filtersFor(db.from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(db.writes).toEqual([]);
  });

  // Léa is on the Event with no address. The list gives hers, so the rule adds her a second time.
  it.each([
    ['with no address', 'Léa', 'Martin', null],
    ['with another address', 'Léa', 'Martin', 'other@example.org'],
    ['family name first', 'MARTIN', 'Léa', null],
    ['without its accent', 'Lea', 'Martin', null],
  ])('says that the name is on the Event already, %s', async (_, given, family, email) => {
    const { preview } = atEvent([onRoster('p-1', given, family, email)]);
    expect(await preview(LEA)).toMatchObject({ people: [{ ...LEA, sameName: true }], skipped: [] });
  });

  it('says it of a person with no address too, whom a double space hides from the skip rule', async () => {
    const jean: PersonToAdd = { givenName: 'Jean  Paul', familyName: 'Petit' };
    const { preview } = atEvent([onRoster('p-1', 'Jean Paul', 'Petit')]);
    expect((await preview(jean)).people).toEqual([{ ...jean, sameName: true }]);
  });

  it('says that a name is in the list twice, on the second one', async () => {
    const withAddress = { ...TOM, email: 'tom@example.org' };
    expect((await atEvent().preview(TOM, withAddress)).people).toEqual([
      TOM,
      { ...withAddress, sameName: true },
    ]);
  });

  it('says it of nobody else: a brother, a longer name, a name of no word', async () => {
    const noWord: PersonToAdd = { givenName: '-', familyName: '.', email: 'dash@example.com' };
    const { preview } = atEvent([
      onRoster('p-1', 'Léo', 'Martin'),
      onRoster('p-2', 'Léa', 'Martin-Roux'),
      onRoster('p-3', '.', '-'),
      { ...onRoster('p-4', 'Léa', 'Martin'), event_id: 'ev-other' },
    ]);
    expect((await preview(LEA, noWord, TOM)).people).toEqual([LEA, noWord, TOM]);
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

  it('says which Club an abbreviation is, once, and nothing of one given by its own name', async () => {
    const { preview } = atEvent([], {
      LAMHE: found({ ...LYON, confidence: 'exact_abv' }),
      'lyon  amhé': found({ ...LYON, confidence: 'exact_abv' }),
    });
    const { newClubs, knownClubs } = await preview(inClub(LEA, 'LAMHE'), inClub(TOM, 'lamhe'), {
      givenName: 'Paul',
      familyName: 'Petit',
      club: 'lyon  amhé',
    });
    expect(newClubs).toEqual([]);
    expect(knownClubs).toEqual([{ name: 'LAMHE', is: 'Lyon AMHE' }]);
  });

  it.each(['-', ' — ', '?', '...'])(
    'reads "%s" as no Club: none looked for, none said',
    async (dash) => {
      const { db, preview } = atEvent();
      const { people, newClubs, knownClubs } = await preview(inClub(TOM, dash));
      expect({ people, newClubs, knownClubs }).toEqual({
        people: [TOM],
        newClubs: [],
        knownClubs: [],
      });
      expect(db.rpc).not.toHaveBeenCalled();
    },
  );

  it('never looks for the Club of a person who is skipped', async () => {
    const { db, preview } = atEvent([onRoster('p-1', 'Tom', 'Roux')]);
    await preview(inClub(TOM, 'Salle Test'));
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it.each(['club@example.com', 'Club 3f2a0000-0000-4000-8000-000000000001'])(
    'never shows a known Club named "%s"',
    async (name) => {
      const { preview } = atEvent([], { 'Salle Test': found({ ...LYON, name }) });
      expect((await preview(inClub(TOM, 'Salle Test'))).newClubs).toEqual([{ name: 'Salle Test' }]);
      const known = { ST: found({ ...LYON, name, confidence: 'exact_abv' }) };
      const { knownClubs } = await atEvent([], known).preview(inClub(TOM, 'ST'));
      expect(knownClubs).toEqual([{ name: 'ST' }]);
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
