/**
 * One live profile holds a HEMA Ratings number (operator ruling 1270): every door that writes one on a
 * profile stores it trimmed, and answers the index of 0299 by a code. The 409 itself is
 * `unique-violation.sites.test.ts`'s; here: what is written, and the bulk import.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { GLOBAL_PERSON_HEMA_KEY } from '../identity/hema-ratings-number';
import { CsvImportService } from '../persons/csv-import.service';
import { FightersService } from './fighters.service';

const TAKEN = {
  data: null,
  error: { code: '23505', message: `violates unique constraint "${GLOBAL_PERSON_HEMA_KEY}"` },
};
const OWNER = 'u-eve';
const EVE = {
  id: 'gp-eve',
  claimed_by_user_id: OWNER,
  is_fighter: true,
  given_name: 'Eve',
  family_name: 'Blanc',
};

const over = (globalPersons: TableSeed) => {
  const db = mockSupabase({ global_persons: globalPersons, fighter_weapons: { rows: [] } });
  return { db, service: new FightersService(db as never, new CsvImportService()) };
};
const numbersWritten = (db: ReturnType<typeof over>['db']) =>
  writesTo(db, 'global_persons').map(
    ({ row }) => (row as Record<string, unknown>)['hema_ratings_id'],
  );

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a door that writes a number on a profile', () => {
  const NAME = { givenName: 'Eve', familyName: 'Blanc', displayName: 'Eve Blanc' };
  const DOORS: Array<[string, (service: FightersService, hemaRatingsId: string) => unknown]> = [
    ["a super admin's new Fighter", (s, hemaRatingsId) => s.create({ ...NAME, hemaRatingsId })],
    [
      "an owner's edit",
      (s, hemaRatingsId) => s.updateAsClaimedUser('gp-eve', { hemaRatingsId }, OWNER),
    ],
    [
      "a super admin's new profile",
      (s, hemaRatingsId) => s.createGlobalPerson({ ...NAME, hemaRatingsId, isFighter: true }),
    ],
    [
      "a super admin's edit",
      (s, hemaRatingsId) => s.updateGlobalPerson('gp-eve', { hemaRatingsId }),
    ],
  ];

  // "01234" and "1234" are one number, and the index of 0299 compares texts.
  it.each(DOORS)('%s: stores it trimmed, with no zero in front', async (_, press) => {
    for (const [typed, stored] of [
      [' 1234 ', '1234'],
      ['  ', null],
      [' 0990001 ', '990001'],
      ['0', '0'],
      ['000', '0'],
      ['0-old', '0-old'],
    ] as const) {
      const { db, service } = over({ rows: [EVE], returning: { id: 'gp-new' } });
      await press(service, typed);
      expect(numbersWritten(db)).toEqual([stored]);
    }
  });
});

describe("a Fighter's own profile page", () => {
  it('is refused whole when another profile holds the number', async () => {
    const { db, service } = over([{ data: EVE, error: null }, TAKEN]);
    const save = service.updateMyProfile(OWNER, {
      fighterId: 'gp-eve',
      hemaRatingsId: '1234',
      medals: [],
    });

    await expect(save).rejects.toMatchObject({
      status: 409,
      response: { code: HEMA_RATINGS_ID_TAKEN_CODE },
    });
    // Nothing of the page is written after it: no medal, no weapon, no Club.
    expect(db.writes.map(({ table }) => table)).toEqual(['global_persons']);
  });
});

describe('the Global Profiles import', () => {
  const decision = (over: Record<string, unknown>) => ({
    index: 2,
    givenName: 'Léa',
    familyName: 'Roux',
    hemaRatingsId: '1234',
    isFighter: true,
    ...over,
  });

  it.each([
    ['a row that makes a profile', { action: 'create_new' }],
    ['a row that overwrites one', { action: 'overwrite', targetGlobalPersonId: 'gp-lea' }],
  ])('%s: says whose fault, and the next row is imported', async (_, action) => {
    const { service } = over([TAKEN, { data: { id: 'gp-tom' }, error: null }]);
    const report = await service.commitGlobalPersonsImport([
      decision(action),
      decision({ index: 3, action: 'create_new', givenName: 'Tom', hemaRatingsId: undefined }),
    ] as never);

    expect(report).toMatchObject({
      created: 1,
      updated: 0,
      failed: [{ index: 2, reason: HEMA_RATINGS_ID_TAKEN_CODE, value: '1234' }],
    });
  });

  it('a refusal of another constraint is "not saved"', async () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = over({ data: null, error: { code: '23505', message: 'another_key' } });
    const report = await service.commitGlobalPersonsImport([
      decision({ action: 'create_new' }),
    ] as never);
    expect(report.failed).toEqual([{ index: 2, reason: 'not_saved' }]);
  });

  // The file writes the number with zeros in front; a profile holds it without.
  const FILE = Buffer.from('given_name,family_name,hema_ratings_id\nLéa,Roux,001234\n');
  const held = (givenName: string, familyName: string) => ({
    id: 'gp-x',
    given_name: givenName,
    family_name: familyName,
    display_name: `${givenName} ${familyName}`,
    hema_ratings_id: '1234',
    deleted_at: null,
  });

  it.each([
    ['of the same name, in another order', held('ROUX', 'Lea'), 'gp-x'],
    // Overwritten, Eve's profile would take Léa's name and data.
    ['of another name', held('Eve', 'Blanc'), undefined],
  ])('offers to overwrite the profile of the number %s', async (_, existing, offered) => {
    const { db, service } = over({ rows: [existing] });
    const { rows } = await service.previewGlobalPersonsImport(FILE);

    expect(rows.map(({ duplicate }) => duplicate?.id)).toEqual([offered]);
    // A page, then the empty page that ends the read (C-M1).
    expect(selectsFor(db.from, 'global_persons')).toEqual(
      Array(2).fill('id, given_name, family_name, display_name, hema_ratings_id'),
    );
  });

  it('a failed read of the profiles is no "no duplicate"', async () => {
    quietFailedCalls();
    const { service } = over({ data: null, error: { code: '57014', message: 'x' } });
    await expect(service.previewGlobalPersonsImport(FILE)).rejects.toBeInstanceOf(OwnWordsError);
  });
});

describe('the index', () => {
  it('has the name the refusals ask for', () => {
    const migration = join(
      __dirname,
      '../../../../../packages/db/migrations/0299_one_live_profile_per_hema_number.sql',
    );
    expect(readFileSync(migration, 'utf8')).toContain(
      `create unique index if not exists ${GLOBAL_PERSON_HEMA_KEY}\n`,
    );
  });
});
