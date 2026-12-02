/**
 * Tiers 2 and 3 of the resolver read a profile by name and Club. The name is whatever an organiser
 * typed, and the read is an `ilike`: a `%`, `_` or `*` in it matched other people, and a trailing
 * backslash made the database refuse the create. Only a profile of the SAME NAME is linked.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { GlobalPersonResolverService } from './global-person-resolver.service';

const CLUB = 'club-1';
const BORN = '1990-01-01';

const profile = (id: string, givenName: string, over: Record<string, unknown> = {}) => ({
  id,
  given_name: givenName,
  family_name: 'Roux',
  club_id: CLUB,
  date_of_birth: BORN,
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
  ...over,
});

function resolve(
  profiles: Array<ReturnType<typeof profile>>,
  givenName: string,
  dateOfBirth: string | null,
  familyName = 'Roux',
) {
  const db = mockSupabase({ global_persons: { rows: profiles, returning: { id: 'gp-new' } } });
  const answer = new GlobalPersonResolverService(db as never).resolveOrCreateGlobalPerson({
    givenName,
    familyName,
    clubId: CLUB,
    hemaRatingsId: null,
    dateOfBirth,
    email: null,
    genderCategory: null,
  });
  return { db, answer };
}

const MINTED = { id: 'gp-new', created: true, mintReason: 'first_sighting' };
const linked = (id: string) => ({ id, created: false, mintReason: null });

afterEach(() => vi.restoreAllMocks());

describe.each([
  ['Tier 3, name and Club', null],
  ['Tier 2, and the date of birth', BORN],
])('%s', (_, dateOfBirth) => {
  // "Lea" is the one profile each of these patterns could reach.
  it.each([
    ['%', 'L%'],
    ['_', 'L_a'],
    ['*', 'L*'],
    ['trailing backslash', 'Lea\\'],
    ['backslash inside', 'L\\ea'],
  ])("a typed %s links nobody else's profile, and is no error", async (_wildcard, typed) => {
    const { db, answer } = resolve([profile('gp-lea', 'Lea')], typed, dateOfBirth);
    await expect(answer).resolves.toEqual(MINTED);
    expect(writesTo(db, 'global_persons')).toMatchObject([
      { op: 'insert', row: { given_name: typed } },
    ]);
  });

  it('links the exact row behind two look-alikes', async () => {
    const rows = [profile('gp-1', 'Lxa'), profile('gp-2', 'Lya'), profile('gp-exact', 'L_a')];
    await expect(resolve(rows, 'L_a', dateOfBirth).answer).resolves.toEqual(linked('gp-exact'));
  });

  it.each([
    ['given', 'L\\a', 'Roux'],
    ['family', 'Léa', 'Roux\\'],
  ])('links a %s name that holds a backslash to itself', async (_half, given, family) => {
    const rows = [profile('gp-own', given, { family_name: family })];
    const { answer } = resolve(rows, given, dateOfBirth, family);
    await expect(answer).resolves.toEqual(linked('gp-own'));
  });

  it('links nobody when two profiles have the name', async () => {
    const rows = [profile('gp-1', 'Léa'), profile('gp-2', 'léa')];
    await expect(resolve(rows, 'Léa', dateOfBirth).answer).resolves.toEqual(MINTED);
  });

  it('a name with no letter and no digit is no name: it links nobody', async () => {
    const rows = [profile('gp-q', '?', { family_name: '?' })];
    await expect(resolve(rows, '?', dateOfBirth, '?').answer).resolves.toEqual(MINTED);
  });
});

it('reads the names, with no limit: it could cut the exact row off', async () => {
  const { db, answer } = resolve([], 'Léa', BORN);
  await answer;
  expect(selectsFor(db.from, 'global_persons').slice(0, 2)).toEqual([
    'id, given_name, family_name',
    'id, given_name, family_name',
  ]);
  expect(filtersFor(db.from, 'global_persons', 'limit')).toEqual([]);
  expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([
    ['club_id', CLUB],
    ['date_of_birth', BORN],
    ['club_id', CLUB],
  ]);
});
