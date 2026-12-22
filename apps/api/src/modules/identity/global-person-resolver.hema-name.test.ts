/**
 * A HEMA Ratings number alone no longer links a roster row to a profile of another NAME (operator
 * ruling 1270).
 *
 * The number is public: Eve types Léa's on her own profile. An organiser then imports Léa with her
 * number, and the resolver put Léa's entry on Eve's profile: her results counted there. The number
 * links a profile of the same name only; under another name the next tiers are asked, and a minted
 * profile leaves the number out. The accepted cost: a Fighter whose name changed is not found by her
 * number alone, and gets a second profile, which an admin merge joins.
 *
 * Tables are seeded (the filters narrow them), except where a read has to fail: a queue then.
 */
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import {
  GLOBAL_PERSON_EMAIL_KEY,
  GlobalPersonResolverService,
} from './global-person-resolver.service';
import { GLOBAL_PERSON_HEMA_KEY } from './hema-ratings-number';

const NUMBER = '1234';
const LEA = { givenName: 'Léa', familyName: 'Roux' };

const profile = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  given_name: 'Léa',
  family_name: 'Roux',
  email: null,
  club_id: null,
  date_of_birth: null,
  hema_ratings_id: null,
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
  ...over,
});
/** Eve's own profile, with Léa's number typed on it. */
const EVE = profile('gp-eve', { given_name: 'Eve', family_name: 'Blanc', hema_ratings_id: NUMBER });
/** Eve, with no number. */
const BYSTANDER = profile('gp-eve', { given_name: 'Eve', family_name: 'Blanc' });
const rowOn = (globalPersonId: string) => ({
  global_person_id: globalPersonId,
  hema_ratings_id: NUMBER,
});

interface Typed {
  givenName?: string;
  familyName?: string;
  clubId?: string | null;
  dateOfBirth?: string | null;
  email?: string | null;
  hemaRatingsId?: string | null;
}

function resolveIn(globalPersons: TableSeed, persons: TableSeed, typed: Typed = {}) {
  const db = mockSupabase({ global_persons: globalPersons, persons });
  const answer = new GlobalPersonResolverService(db as never).resolveOrCreateGlobalPerson({
    ...LEA,
    clubId: null,
    hemaRatingsId: NUMBER,
    dateOfBirth: null,
    email: null,
    ...typed,
  });
  return { db, answer, inserted: () => writesTo(db, 'global_persons').map(({ row }) => row) };
}
const resolve = (profiles: object[], rows: object[] = [], typed: Typed = {}) =>
  resolveIn(
    { rows: profiles as never, returning: { id: 'gp-new' } },
    { rows: rows as never },
    typed,
  );

const logged = () => vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
const REFUSED =
  'HEMA Ratings link refused: global_persons gp-eve holds the number under another name';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the number links only a profile of the same name (ruling 1270)', () => {
  it.each([
    ['as it is', LEA],
    ['in the other order, in capitals, with no accent', { givenName: 'ROUX', familyName: 'Lea' }],
  ])("links Léa's own profile, her name typed %s", async (_, name) => {
    const log = logged();
    const own = profile('gp-lea', { hema_ratings_id: NUMBER });
    const { answer, inserted } = resolve([BYSTANDER, own], [], name);

    await expect(answer).resolves.toEqual({ id: 'gp-lea', created: false, mintReason: null });
    expect(inserted()).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it('finds the profile of a number typed with a zero in front', async () => {
    const own = profile('gp-lea', { hema_ratings_id: NUMBER });
    const { answer } = resolve([BYSTANDER, own], [], { hemaRatingsId: `0${NUMBER}` });
    await expect(answer).resolves.toMatchObject({ id: 'gp-lea', created: false });
  });

  // A roster row keeps the number as it was typed, and a second Event is often the same file.
  it('finds her through a roster row typed with the same zero in front', async () => {
    logged();
    const typed = `0${NUMBER}`;
    const row = { ...rowOn('gp-lea'), hema_ratings_id: typed };
    const { answer } = resolve([BYSTANDER, profile('gp-lea')], [row], { hemaRatingsId: typed });
    await expect(answer).resolves.toMatchObject({ id: 'gp-lea', created: false });
  });

  it("gives Léa her own profile, without the number that is on Eve's, and says so", async () => {
    const log = logged();
    const { answer, inserted } = resolve([EVE]);

    // Her row carries the number: the next one finds this profile through it.
    await expect(answer).resolves.toEqual({
      id: 'gp-new',
      created: true,
      mintReason: 'first_sighting',
    });
    expect(inserted()).toMatchObject([
      { given_name: 'Léa', family_name: 'Roux', hema_ratings_id: null },
    ]);
    // The trace: the profile's id, no name and no number.
    expect(log.mock.calls).toEqual([[REFUSED]]);
  });

  it('mints with the number when no live profile holds it', async () => {
    const { answer, inserted } = resolve([BYSTANDER]);

    await expect(answer).resolves.toMatchObject({ created: true });
    expect(inserted()).toMatchObject([{ hema_ratings_id: NUMBER }]);
  });

  it.each<[string, Typed, Record<string, unknown>]>([
    [
      'name, Club and date of birth',
      { clubId: 'c', dateOfBirth: '1990-01-01' },
      { club_id: 'c', date_of_birth: '1990-01-01' },
    ],
    ['name and Club', { clubId: 'c' }, { club_id: 'c' }],
    ['the email', { email: 'lea@example.com' }, { email: 'lea@example.com' }],
  ])('asks the next tiers: %s', async (_, typed, her) => {
    logged();
    const { answer, inserted } = resolve([EVE, profile('gp-lea', her)], [], typed);

    await expect(answer).resolves.toEqual({ id: 'gp-lea', created: false, mintReason: null });
    expect(inserted()).toEqual([]);
  });

  it.each([
    ['merged away', { merged_into_id: 'gp-x' }],
    ['deleted', { deleted_at: '2026-01-01T00:00:00Z' }],
    ['erased', { account_deleted_at: '2026-01-01T00:00:00Z' }],
  ])('a profile of her name that is %s is not the holder', async (_, over) => {
    const gone = profile('gp-gone', { hema_ratings_id: NUMBER, ...over });
    const { answer, inserted } = resolve([gone, profile('gp-decoy')]);

    await expect(answer).resolves.toMatchObject({ id: 'gp-new', created: true });
    expect(inserted()).toMatchObject([{ hema_ratings_id: NUMBER }]);
  });

  it('asks for the name of the holder: the double ignores a projection', async () => {
    const own = profile('gp-lea', { hema_ratings_id: NUMBER });
    const { db, answer } = resolve([own]);

    await answer;

    expect(selectsFor(db.from, 'global_persons')).toEqual(['id, given_name, family_name']);
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([['hema_ratings_id', NUMBER]]);
  });
});

/** Her profile was minted without the number: her roster rows carry it, and find it again. */
describe('the roster rows of the number, of the same name', () => {
  it("finds Léa's profile at her second Event, while Eve still holds the number", async () => {
    const log = logged();
    const { db, answer, inserted } = resolve(
      [EVE, profile('gp-lea')],
      [rowOn('gp-eve'), rowOn('gp-lea')],
    );

    await expect(answer).resolves.toEqual({ id: 'gp-lea', created: false, mintReason: null });
    expect(inserted()).toEqual([]);
    expect(log.mock.calls[0]).toEqual([REFUSED]);
    expect(selectsFor(db.from, 'persons')).toEqual(['global_person_id']);
    expect(selectsFor(db.from, 'global_persons')[1]).toBe('id, given_name, family_name');
    expect(filtersFor(db.from, 'global_persons', 'in')).toEqual([['id', ['gp-eve', 'gp-lea']]]);
  });

  it('never follows a row onto a profile of another name, and says so', async () => {
    const log = logged();
    // Bob typed Léa's number on a row he linked to his own profile.
    const bob = profile('gp-bob', { given_name: 'Bob', family_name: 'Noir' });
    const { answer, inserted } = resolve([bob], [rowOn('gp-bob')]);

    await expect(answer).resolves.toMatchObject({ id: 'gp-new', created: true });
    expect(inserted()).toMatchObject([{ hema_ratings_id: NUMBER }]);
    expect(log.mock.calls).toEqual([
      [
        'HEMA Ratings link refused: global_persons gp-bob is on rows of the number under another name',
      ],
    ]);
  });
});

/** 0299's index: one live profile per number. */
describe('a profile that takes the number while Léa is being minted', () => {
  const NONE = { data: null, error: null };
  const TAKEN = {
    data: null,
    error: { code: '23505', message: `violates unique constraint "${GLOBAL_PERSON_HEMA_KEY}"` },
  };
  const MINTED = { data: { id: 'gp-new' }, error: null };
  const NO_ROWS = { data: [], error: null };
  const racing = (...globalPersons: ChainResult[]) => resolveIn(globalPersons, NO_ROWS);

  it('links it when it has her name: two mints of one person at once', async () => {
    const twin = { data: profile('gp-lea', { hema_ratings_id: NUMBER }), error: null };
    const { answer, inserted } = racing(NONE, TAKEN, twin);

    await expect(answer).resolves.toEqual({ id: 'gp-lea', created: false, mintReason: null });
    expect(inserted()).toHaveLength(1);
  });

  it.each([
    ['it has another name, and says so', { data: EVE, error: null }, [[REFUSED]]],
    ['nobody holds it any more', NONE, []],
  ])('mints again without the number when %s', async (_, holder, said) => {
    const log = logged();
    const { answer, inserted } = racing(NONE, TAKEN, holder, MINTED);

    await expect(answer).resolves.toEqual({
      id: 'gp-new',
      created: true,
      mintReason: 'first_sighting',
    });
    expect(inserted()).toMatchObject([{ hema_ratings_id: NUMBER }, { hema_ratings_id: null }]);
    expect(log.mock.calls).toEqual(said);
  });

  it('keeps the address when only the number is taken, and the number when only the address is', async () => {
    logged();
    const email = 'lea@example.com';
    const number = resolveIn([NONE, NO_ROWS, TAKEN, { data: EVE, error: null }, MINTED], NO_ROWS, {
      email,
    });
    await number.answer;
    expect(number.inserted()).toMatchObject([
      { email, hema_ratings_id: NUMBER },
      { email, hema_ratings_id: null },
    ]);

    const addressTaken = {
      data: null,
      error: { code: '23505', message: `violates "${GLOBAL_PERSON_EMAIL_KEY}"` },
    };
    const tom = { ...profile('gp-tom', { given_name: 'Tom' }), email };
    const address = resolveIn(
      [NONE, NO_ROWS, addressTaken, { data: [tom], error: null }, MINTED],
      NO_ROWS,
      { email },
    );
    await address.answer;
    expect(address.inserted()).toMatchObject([
      { email, hema_ratings_id: NUMBER },
      { email: null, hema_ratings_id: NUMBER },
    ]);
  });
});

describe('a failed read is no answer', () => {
  const DOWN = { data: null, error: { code: '57014', message: 'canceling statement' } };
  const NOBODY = { data: [], error: null };
  const CLUB: Typed = { clubId: 'c', hemaRatingsId: null };

  it.each<[string, TableSeed, TableSeed, Typed]>([
    ['Tier 1', [DOWN], NOBODY, {}],
    ['Tier 2', [DOWN], NOBODY, { ...CLUB, dateOfBirth: '1990-01-01' }],
    ['Tier 3', [DOWN], NOBODY, CLUB],
    ['Tier 3, after Tier 2', [NOBODY, DOWN], NOBODY, { ...CLUB, dateOfBirth: '1990-01-01' }],
    ['the roster rows of the number', [NOBODY], DOWN, {}],
    ['their profiles', [NOBODY, DOWN], { data: [{ global_person_id: 'gp-lea' }], error: null }, {}],
  ])('%s: it throws, and no second profile is minted', async (_, globalPersons, persons, typed) => {
    quietFailedCalls();
    const { db, answer } = resolveIn(globalPersons, persons, typed);

    await expect(answer).rejects.toBeInstanceOf(OwnWordsError);
    expect(writesTo(db, 'global_persons')).toEqual([]);
  });
});
