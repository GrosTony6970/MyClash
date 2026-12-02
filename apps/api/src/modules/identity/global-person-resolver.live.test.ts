/**
 * Every tier links a LIVE profile only (operator ruling 1272).
 *
 * Marc erased his account. His hidden profile keeps his name and his Club. An organiser adds a Marc
 * Roux of the same Club: the entry was put on the hidden profile, so it had no page and no results.
 * It gets a new visible profile. A merged-away or deleted profile is the same.
 *
 * Tier 1 and the roster tiers have their cases beside this file (`hema-name`, `roster`, `email-name`).
 */
import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import {
  GLOBAL_PERSON_EMAIL_KEY,
  GlobalPersonResolverService,
  type ResolveGlobalPersonInput,
} from './global-person-resolver.service';

const BORN = '1990-01-01';
const MARC = {
  id: 'gp-marc',
  given_name: 'Marc',
  family_name: 'Roux',
  club_id: 'club-1',
  date_of_birth: BORN,
  email: null as string | null,
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
};
const ADDRESS = 'marc@example.com';
const NOT_LIVE: Array<[string, Partial<Record<keyof typeof MARC, string>>]> = [
  ['erased', { account_deleted_at: '2026-01-01T00:00:00Z' }],
  ['merged away', { merged_into_id: 'gp-x' }],
  ['deleted', { deleted_at: '2026-01-01T00:00:00Z' }],
];
const MINTED = { id: 'gp-new', created: true, mintReason: 'first_sighting' };
const linked = (id: string) => ({ id, created: false, mintReason: null });

function resolve(globalPersons: TableSeed, typed: Partial<ResolveGlobalPersonInput>) {
  const db = mockSupabase({ global_persons: globalPersons, persons: { rows: [] } });
  const answer = new GlobalPersonResolverService(db as never).resolveOrCreateGlobalPerson({
    givenName: 'Marc',
    familyName: 'Roux',
    clubId: null,
    hemaRatingsId: null,
    dateOfBirth: null,
    email: null,
    genderCategory: null,
    ...typed,
  });
  return { db, answer };
}
const seeded = (...rows: object[]) => ({ rows: rows as never, returning: { id: 'gp-new' } });
const emailsMinted = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'global_persons').map(({ row }) => (row as { email: string | null }).email);

const logged = () => vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
afterEach(() => vi.restoreAllMocks());

describe.each([
  ['Tier 3, name and Club', null],
  ['Tier 2, and the date of birth', BORN],
])('%s', (_, dateOfBirth) => {
  it.each(NOT_LIVE)(
    'a profile that is %s is not linked: a new one is made',
    async (_state, over) => {
      const { answer } = resolve(seeded({ ...MARC, ...over }), { clubId: 'club-1', dateOfBirth });
      await expect(answer).resolves.toEqual(MINTED);
    },
  );

  it.each(NOT_LIVE)(
    'a namesake that is %s does not hide the live profile',
    async (_state, over) => {
      const rows = seeded({ ...MARC, ...over }, { ...MARC, id: 'gp-live' });
      const { answer } = resolve(rows, { clubId: 'club-1', dateOfBirth });
      await expect(answer).resolves.toEqual(linked('gp-live'));
    },
  );
});

it('asks the three columns of Tier 2 and of Tier 3', async () => {
  const { db, answer } = resolve(seeded(), { clubId: 'club-1', dateOfBirth: BORN });
  await answer;
  const live = [
    ['deleted_at', null],
    ['merged_into_id', null],
    ['account_deleted_at', null],
  ];
  expect(filtersFor(db.from, 'global_persons', 'is')).toEqual([...live, ...live]);
});

describe('the email tier', () => {
  const erased = { ...MARC, email: ADDRESS, account_deleted_at: '2026-01-01T00:00:00Z' };
  const REFUSED =
    'email link refused: global_persons gp-marc holds the address and is erased or deleted';

  // 0075's index counts it: the new profile leaves the address out, as for another name's.
  it.each([
    ['erased', erased],
    ['deleted', { ...erased, account_deleted_at: null, deleted_at: '2026-01-01T00:00:00Z' }],
  ])('a profile that is %s is not linked: the new one has no address', async (_state, held) => {
    const log = logged();
    const { db, answer } = resolve(seeded(held), { email: ADDRESS });
    await expect(answer).resolves.toEqual(MINTED);
    expect(emailsMinted(db)).toEqual([null]);
    expect(log.mock.calls).toEqual([[REFUSED]]);
    expect(selectsFor(db.from, 'global_persons')[0]).toBe(
      'id, email, given_name, family_name, deleted_at, merged_into_id, account_deleted_at',
    );
  });

  it('nor when the index refused the mint, and the read that follows finds it', async () => {
    const log = logged();
    const taken = { code: '23505', message: `violates "${GLOBAL_PERSON_EMAIL_KEY}"` };
    const { db, answer } = resolve(
      [
        { data: [], error: null },
        { data: null, error: taken },
        { data: [erased], error: null },
        { data: { id: 'gp-new' }, error: null },
      ],
      { email: ADDRESS },
    );
    await expect(answer).resolves.toEqual(MINTED);
    expect(emailsMinted(db)).toEqual([ADDRESS, null]);
    expect(log.mock.calls).toEqual([[REFUSED]]);
  });

  it('a live profile of the address and the name is linked', async () => {
    const { answer } = resolve(seeded({ ...MARC, email: ADDRESS }), { email: ADDRESS });
    await expect(answer).resolves.toEqual(linked('gp-marc'));
  });
});
