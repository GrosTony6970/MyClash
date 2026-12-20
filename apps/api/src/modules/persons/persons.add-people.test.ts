/**
 * `addPeople`: the people Claude adds from a list (slice S6; rulings 1053, 1061.4, 1061.6). Marie
 * gives Claude fighters for the Lyon Open, some with an address. Each is written the import's way;
 * a Club is the one of that name or a new one, never a look-alike; whatever stops one person never
 * stops the next; and the report names people only, never an address.
 */
import { Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';
import type { PersonToAdd } from './roster-rows';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };
const LYON = { id: 'club-lyon', name: 'Lyon AMHE', confidence: 'medium' };
const LEA: PersonToAdd = { givenName: 'Léa', familyName: 'Martin', email: 'lea@example.com' };
const TOM: PersonToAdd = { givenName: 'Tom', familyName: 'Roux' };
const PAUL: PersonToAdd = { givenName: 'Paul', familyName: 'Petit' };

type Answer = { data: unknown; error: unknown };
/** The Event's roster, and what `find_club_by_name` answers for each name; none by default. */
function atEvent(roster: SupabaseRow[] = [], clubs: Record<string, Answer | Error> = {}) {
  const db = mockSupabase({
    persons: { rows: roster, returning: (row) => ({ id: `p-${String(row['given_name'])}` }) },
    clubs: { rows: [], returning: { id: 'club-new' } },
  });
  db.rpc.mockImplementation(((_name: string, args: { search_name: string }) => ({
    limit: async () => {
      const answer = clubs[args.search_name] ?? { data: [], error: null };
      if (answer instanceof Error) throw answer;
      return answer;
    },
  })) as never);
  const service = new PersonsService(
    db as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
  return { db, add: (...people: PersonToAdd[]) => service.addPeople(EVENT, people, 'u-marie') };
}

const found = (...clubs: object[]): Answer => ({ data: clubs, error: null });
const onRoster = (id: string, over: SupabaseRow): SupabaseRow => ({
  id,
  event_id: EVENT,
  email: null,
  given_name: 'Anna',
  family_name: 'Petit',
  ...over,
});
const inserted = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'persons')
    .filter((write) => write.op === 'insert')
    .map((write) => write.row as Record<string, unknown>);

let warned: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  quietFailedCalls();
  warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-x', created: true, mintReason: 'first_sighting' });
});
afterEach(() => vi.restoreAllMocks());

describe('the people of a list', () => {
  it('are written as an import writes them, with their address, number and Club', async () => {
    const { db, add } = atEvent([], { 'Lyon AMHE': found(LYON) });
    const report = await add(
      {
        givenName: ' Léa ',
        familyName: 'Martin ',
        email: ' Lea@Example.com ',
        club: 'Lyon AMHE',
        hemaRatingsId: ' 1234 ',
      },
      TOM,
    );

    const nothingElse = {
      event_id: EVENT,
      date_of_birth: null,
      gender_category: null,
      notes: null,
      claim_status: 'unclaimed',
      created_by_user_id: 'u-marie',
    };
    expect(inserted(db)).toEqual([
      {
        ...nothingElse,
        given_name: 'Léa',
        family_name: 'Martin',
        email: 'lea@example.com',
        club_id: 'club-lyon',
        hema_ratings_id: '1234',
      },
      {
        ...nothingElse,
        given_name: 'Tom',
        family_name: 'Roux',
        email: null,
        club_id: null,
        hema_ratings_id: null,
      },
    ]);
    expect(resolver.resolveOrCreateGlobalPerson.mock.calls[0]).toEqual([
      {
        givenName: 'Léa',
        familyName: 'Martin',
        clubId: 'club-lyon',
        hemaRatingsId: '1234',
        dateOfBirth: null,
        email: 'lea@example.com',
      },
    ]);
    expect(report).toEqual({ done: ['Léa Martin', 'Tom Roux'], skipped: [], notSaved: [] });
  });

  it('are skipped when the Event has them, or the list gives them twice: no address is told', async () => {
    const { db, add } = atEvent([
      onRoster('p-1', { email: 'Lea@example.com', given_name: 'Léa', family_name: 'Martin' }),
      onRoster('p-2', { given_name: 'Tom', family_name: 'Roux' }),
    ]);
    const report = await add(LEA, TOM, PAUL, PAUL);

    expect(report).toEqual({
      done: ['Paul Petit'],
      skipped: [
        { name: 'Léa Martin', reason: 'already_on_roster' },
        { name: 'Tom Roux', reason: 'already_on_roster' },
        { name: 'Paul Petit', reason: 'repeated_in_list' },
      ],
      notSaved: [],
    });
    expect(inserted(db)).toHaveLength(1);
    expect(JSON.stringify(report)).not.toContain('@');
  });

  it('whose profile was not linked, or who will match nobody elsewhere, are named', async () => {
    resolver.resolveOrCreateGlobalPerson
      .mockRejectedValueOnce(new NotFoundException('gone'))
      .mockResolvedValueOnce({ id: 'gp-tom', created: true, mintReason: 'unmatchable' });
    const report = await atEvent().add(LEA, TOM);
    expect(report).toEqual({
      done: ['Léa Martin', 'Tom Roux'],
      skipped: [],
      notSaved: [],
      withoutProfile: ['Léa Martin'],
      unmatchable: ['Tom Roux'],
    });
    // The log says the list it came from, as it does for a person not saved.
    expect(warned).toHaveBeenCalledWith(
      'people draft: person 1 of the list: no profile for person p-Léa: NotFoundException',
    );
  });
});

describe('the Club of a person of a list (ruling 1061.4)', () => {
  it('"Lille AMHE" beside "Lyon AMHE" is a new Club, in the report to review', async () => {
    const { db, add } = atEvent([], { 'Lille AMHE': found(LYON) });
    const report = await add({ ...TOM, club: ' Lille AMHE ' });

    expect(db.rpc.mock.calls).toEqual([
      ['find_club_by_name', { search_name: 'Lille AMHE', threshold: 0.4 }],
    ]);
    expect(writesTo(db, 'clubs').map((write) => write.row)).toMatchObject([
      { name: 'Lille AMHE', unverified: 'true' },
    ]);
    expect(inserted(db)).toMatchObject([{ club_id: 'club-new' }]);
    expect(report.newClubs).toEqual(['Lille AMHE']);
  });

  it.each([
    ['lyon  amhé', LYON],
    ['LAMHE', { ...LYON, confidence: 'exact_abv' }],
  ])('"%s" is the known Club: none is made, none to review', async (typed, club) => {
    const { db, add } = atEvent([], { [typed]: found(club) });
    const report = await add({ ...TOM, club: typed });

    expect(inserted(db)).toMatchObject([{ club_id: 'club-lyon' }]);
    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(report).not.toHaveProperty('newClubs');
  });
});

describe('a club with no letter and no digit', () => {
  it('is no Club: the person has none, and none is made', async () => {
    const { db, add } = atEvent();
    const report = await add({ ...TOM, club: ' - ' });

    expect(inserted(db)).toMatchObject([{ club_id: null }]);
    expect(db.rpc).not.toHaveBeenCalled();
    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(report).toEqual({ done: ['Tom Roux'], skipped: [], notSaved: [] });
  });
});

/** Review M6: a throw in the middle would read as "nothing was written", with half the list in. */
describe('what stops one person never stops the next', () => {
  const inClub = (person: PersonToAdd, club: string) => ({ ...person, club });

  it.each([
    ['a 404', new NotFoundException('Club 1 not found')],
    ['a 500', new Error('lost while saving Tom Roux')],
    ['a failed call of the database', LOST],
  ])('%s in the middle of the list', async (_, failure) => {
    const { db, add } = atEvent([], { 'Club Tom': failure });
    const report = await add(LEA, inClub(TOM, 'Club Tom'), PAUL);

    expect(report).toEqual({
      done: ['Léa Martin', 'Paul Petit'],
      skipped: [],
      notSaved: ['Tom Roux'],
    });
    expect(inserted(db).map((row) => row['given_name'])).toEqual(['Léa', 'Paul']);
    const lines = warned.mock.calls.map(([line]: unknown[]) => String(line));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^people draft: person 2 of the list not saved: /);
    expect(lines[0]).not.toContain('Tom');
  });

  it('the insert of one refused by the database', async () => {
    const { db, add } = atEvent();
    const asked = failCall(db.from, { table: 'persons', verb: 'insert', nth: 2 });
    const report = await add(LEA, TOM, PAUL);

    expect(asked()).toBe(true);
    expect(report).toEqual({
      done: ['Léa Martin', 'Paul Petit'],
      skipped: [],
      notSaved: ['Tom Roux'],
    });
    expect(warned).toHaveBeenCalledWith(
      'people draft: person 2 of the list not saved: connection_failure (08006)',
    );
  });
});
