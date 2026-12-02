/**
 * The lists a profile is picked from hold live profiles only (operator ruling 1272): the roster's and
 * the Workshops' picker, which is the super admin's list too, and the Global Profiles import, whose
 * overwrite put a name and an address back on an erased profile.
 */
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { CsvImportService } from '../persons/csv-import.service';
import { FightersService } from './fighters.service';

const MARC = {
  id: 'gp-marc',
  given_name: 'Marc',
  family_name: 'Roux',
  display_name: 'Marc Roux',
  hema_ratings_id: '1234',
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
};
/** Live too: a read or a write that asks no id meets two. */
const ANNA = { ...MARC, id: 'gp-anna', given_name: 'Anna', hema_ratings_id: '9' };
const GONE = [
  { ...MARC, id: 'gp-erased', account_deleted_at: '2026-01-01T00:00:00Z' },
  { ...MARC, id: 'gp-merged', merged_into_id: 'gp-x' },
  { ...MARC, id: 'gp-deleted', deleted_at: '2026-01-01T00:00:00Z' },
];
const LIVE_FILTERS = [
  ['deleted_at', null],
  ['merged_into_id', null],
  ['account_deleted_at', null],
];

function over(globalPersons: TableSeed) {
  const db = mockSupabase({
    global_persons: globalPersons,
    workshop_enrollments: { rows: [] },
  });
  return { db, service: new FightersService(db as never, new CsvImportService()) };
}

/** The refusal of a profile that is not live, by its status and its code. */
const notLive = (status: number) => ({ status, response: { code: PROFILE_NOT_LIVE_CODE } });

afterEach(() => vi.restoreAllMocks());

describe('the picker of profiles', () => {
  it.each([{}, { includeContactPii: true }])('lists live profiles only (%j)', async (opts) => {
    const { db, service } = over({ rows: [...GONE, MARC] });
    const listed = (await service.listGlobalPersons({} as never, opts)) as unknown as Array<{
      id: string;
    }>;
    expect(listed.map(({ id }) => id)).toEqual(['gp-marc']);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(LIVE_FILTERS);
  });
});

describe('the Global Profiles import', () => {
  const FILE = Buffer.from('given_name,family_name,hema_ratings_id\nMarc,Roux,1234\n');
  const overwriting = async (globalPersons: TableSeed, targetGlobalPersonId: string) => {
    const { db, service } = over(globalPersons);
    const decision = { index: 2, action: 'overwrite', targetGlobalPersonId, isFighter: true };
    const report = await service.commitGlobalPersonsImport([
      { ...decision, givenName: 'Marc', familyName: 'Roux', email: 'marc@example.com' },
    ] as never);
    return { db, report };
  };

  it('offers no profile that is not live, by its name or its number', async () => {
    const { db, service } = over({ rows: GONE });
    const { rows } = await service.previewGlobalPersonsImport(FILE);
    expect(rows.map(({ status, duplicate }) => [status, duplicate])).toEqual([['ok', null]]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(LIVE_FILTERS);
  });

  it('finds a profile past the server cut of 1000 rows: page after page, by id', async () => {
    // Closing review C-M1: one read was cut, and Marc, past it, was offered as "create", twice.
    const rows = [ANNA, { ...ANNA, id: 'gp-bea', given_name: 'Béa', hema_ratings_id: null }, MARC];
    const { db, service } = over({ rows, maxRows: 2 });
    const preview = await service.previewGlobalPersonsImport(FILE);
    expect(preview.rows.map(({ duplicate }) => duplicate?.id)).toEqual(['gp-marc']);
    const reads = selectsFor(db.from, 'global_persons');
    expect(reads).toEqual(
      Array(3).fill('id, given_name, family_name, display_name, hema_ratings_id'),
    );
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(Array(3).fill(LIVE_FILTERS).flat());
    expect(filtersFor(db.from, 'global_persons', 'order')).toEqual(Array(3).fill(['id']));
    expect(filtersFor(db.from, 'global_persons', 'gt')).toEqual([
      ['id', 'gp-bea'],
      ['id', 'gp-marc'],
    ]);
    expect(filtersFor(db.from, 'global_persons', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('offers the live one', async () => {
    const { rows } = await over({ rows: [...GONE, MARC] }).service.previewGlobalPersonsImport(FILE);
    expect(rows.map(({ duplicate }) => duplicate?.id)).toEqual(['gp-marc']);
  });

  it.each(GONE)('overwrites nothing on $id, erased or merged since the preview', async ({ id }) => {
    const { report } = await overwriting({ rows: [...GONE, ANNA] }, id);
    expect(report).toMatchObject({
      updated: 0,
      failed: [{ index: 2, reason: 'no_profile_to_overwrite' }],
    });
  });

  it('overwrites a live profile, and asks for the row it wrote', async () => {
    const { db, report } = await overwriting({ rows: [ANNA, MARC] }, 'gp-marc');
    expect(report).toMatchObject({ updated: 1, failed: [] });
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([['id', 'gp-marc']]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(LIVE_FILTERS);
    expect(selectsFor(db.from, 'global_persons')).toEqual(['id']);
  });
});

describe('the link of a Workshop enrolment', () => {
  const linking = (globalPersons: TableSeed, id: string) => {
    const { db, service } = over(globalPersons);
    vi.spyOn(
      service as unknown as { enrollmentIsTaughtBy: () => Promise<boolean> },
      'enrollmentIsTaughtBy',
    ).mockResolvedValue(false);
    return { db, run: service.linkWorkshopEnrollment('e-1', id) };
  };

  it('links a live profile', async () => {
    const { db, run } = linking({ rows: [ANNA, MARC] }, 'gp-marc');
    await run;
    expect(writesTo(db, 'workshop_enrollments')).toMatchObject([
      { row: { global_person_id: 'gp-marc' } },
    ]);
    expect(selectsFor(db.from, 'global_persons')).toEqual(['id']);
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([['id', 'gp-marc']]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(LIVE_FILTERS);
  });

  it.each([...GONE, { id: 'gp-none' }])('refuses $id', async ({ id }) => {
    const { db, run } = linking({ rows: [...GONE, ANNA] }, id);
    await expect(run).rejects.toMatchObject(notLive(409));
    expect(writesTo(db, 'workshop_enrollments')).toEqual([]);
  });

  it('a failed read links nothing', async () => {
    quietFailedCalls();
    const { db, run } = linking({ data: null, error: { code: '57014', message: 'x' } }, 'gp-marc');
    await expect(run).rejects.toBeInstanceOf(OwnWordsError);
    expect(writesTo(db, 'workshop_enrollments')).toEqual([]);
  });
});

describe("a super admin's edit of a profile", () => {
  const editing = (globalPersons: TableSeed, id: string) => {
    const { db, service } = over(globalPersons);
    const dto = { givenName: 'Marc', email: 'marc@example.com', isFighter: true };
    return { db, run: service.updateGlobalPerson(id, dto as never) };
  };

  it('writes on a live profile: the read and the write ask its id, live', async () => {
    const { db, run } = editing({ rows: [ANNA, MARC] }, 'gp-marc');
    await expect(run).resolves.toMatchObject({ id: 'gp-marc' });
    expect(filtersFor(db.from, 'global_persons', 'eq')).toEqual([
      ['id', 'gp-marc'],
      ['id', 'gp-marc'],
    ]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual([...LIVE_FILTERS, ...LIVE_FILTERS]);
    expect(selectsFor(db.from, 'global_persons')).toEqual([
      '*',
      '*, clubs(id, name, slug, abbreviation, city, country_code)',
    ]);
  });

  it.each([...GONE, { id: 'gp-none' }])('refuses $id, and writes nothing', async ({ id }) => {
    const { db, run } = editing({ rows: [...GONE, ANNA] }, id);
    await expect(run).rejects.toMatchObject(notLive(404));
    expect(db.writes).toEqual([]);
  });

  it('refuses one erased between its read and its write', async () => {
    const { run } = editing(
      [
        { data: MARC, error: null },
        { data: null, error: null },
      ],
      'gp-marc',
    );
    await expect(run).rejects.toMatchObject(notLive(404));
  });
});
