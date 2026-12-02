/**
 * An entry is never linked to, nor offered, a profile that is erased, merged away or deleted (operator
 * ruling 1272). Its person gets a visible one, when nobody picked: a pick that is not live any more (an
 * id from a page opened before the erasure) is refused by a code, and nothing is written. The import
 * (preview and commit), and the organiser's own pick.
 */
import { Logger } from '@nestjs/common';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const FILE = Buffer.from('given_name,family_name\nMarc,Roux\n');
const MARC = {
  id: 'gp-marc',
  club_id: null,
  given_name: 'Marc',
  family_name: 'Roux',
  display_name: 'Marc Roux',
  clubs: null,
  merged_into_id: null,
  deleted_at: null,
  account_deleted_at: null,
};
/** Live too, and of another name: a read that asks no id meets two. */
const ANNA = { ...MARC, id: 'gp-anna', given_name: 'Anna', family_name: 'Petit' };
const NOT_LIVE: Array<[string, Partial<Record<keyof typeof MARC, string>>]> = [
  ['erased', { account_deleted_at: '2026-01-01T00:00:00Z' }],
  ['merged away', { merged_into_id: 'gp-x' }],
  ['deleted', { deleted_at: '2026-01-01T00:00:00Z' }],
];
const LIVE_FILTERS = [
  ['deleted_at', null],
  ['merged_into_id', null],
  ['account_deleted_at', null],
];
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };
let db: ReturnType<typeof mockSupabase>;

function service(globalPersons: TableSeed) {
  db = mockSupabase({
    persons: { rows: [], returning: { id: 'p-marc', clubs: null } },
    global_persons: globalPersons,
  });
  return new PersonsService(db as never, new CsvImportService(), {} as never, resolver as never);
}
/** The ids the by-id reads of `global_persons` asked, in call order. */
const askedIds = () =>
  filtersFor(db.from, 'global_persons', 'eq').flatMap(([column, id]) =>
    column === 'id' ? [id] : [],
  );
const linkedTo = (op: 'insert' | 'update') =>
  writesTo(db, 'persons')
    .filter((write) => write.op === op)
    .map((write) => (write.row as { global_person_id?: string }).global_person_id);

beforeEach(() => {
  vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-new', created: true, mintReason: null });
});
afterEach(() => vi.restoreAllMocks());

describe('the import', () => {
  const offered = async (rows: object[]) => {
    const preview = await service({ rows: rows as never }).previewImport(EVENT, FILE);
    return preview.rows.map((row) => row.globalPersonMatch?.id);
  };
  const linking = (rows: object[], globalPersonId: string, file = FILE) =>
    service({ rows: rows as never }).importCsv(EVENT, file, 'u-claire', [
      { rowIndex: 0, action: 'link', globalPersonId },
    ]);
  const REFUSED = { line: 2, reason: PROFILE_NOT_LIVE_CODE, raw: 'Marc,Roux,' };

  describe.each([
    ['both halves of the name', MARC],
    // The second read: the first asks both halves of the name, and finds nobody.
    ['the surname', { ...MARC, given_name: '', family_name: 'Marc Roux' }],
  ])('a profile found by %s', (_, profile) => {
    it('is offered and linked when it is live', async () => {
      expect(await offered([profile])).toEqual([MARC.id]);
      await linking([profile], MARC.id);
      expect(linkedTo('update')).toEqual([MARC.id]);
    });

    it.each(NOT_LIVE)('is neither when it is %s: its row is not saved', async (_state, over) => {
      expect(await offered([{ ...profile, ...over }])).toEqual([undefined]);
      const report = await linking([{ ...profile, ...over }, ANNA], MARC.id);
      expect(report).toMatchObject({ created: 0, invalid: [REFUSED], withoutProfile: [] });
      expect(db.writes).toEqual([]);
      expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
      expect(askedIds()).toEqual([MARC.id]);
      expect(selectsFor(db.from, 'global_persons').at(-1)).toBe('id');
    });
  });

  it('refuses an id of no profile the same way, and before it makes the Club of the row', async () => {
    // The double refuses the Club's lookup, a function it does not know.
    const file = Buffer.from('given_name,family_name,club\nMarc,Roux,Lyon\n');
    const report = await linking([ANNA], MARC.id, file);
    expect(report).toMatchObject({ created: 0, invalid: [REFUSED] });
    expect(db.writes).toEqual([]);
  });

  it('a refused row does not stop the next one, nor count as a person of the file', async () => {
    const file = Buffer.from('given_name,family_name\nMarc,Roux\nMarc,Roux\n');
    const report = await linking([ANNA], MARC.id, file);
    expect(report).toMatchObject({ created: 1, invalid: [REFUSED], duplicates: [] });
  });

  it('a live profile the row does not match is no refusal: the row is resolved (O7)', async () => {
    const report = await linking([MARC, ANNA], ANNA.id);
    expect(report).toMatchObject({ created: 1, invalid: [] });
    expect(linkedTo('update')).toEqual(['gp-new']);
  });

  it('a failed look at a pick nobody offers leaves the row saved, with no profile (1273)', async () => {
    quietFailedCalls();
    const nobody = { data: [], error: null };
    const down = { data: null, error: { code: '57014', message: 'x' } };
    const report = await service([nobody, nobody, down]).importCsv(EVENT, FILE, 'u-claire', [
      { rowIndex: 0, action: 'link', globalPersonId: MARC.id },
    ]);
    expect(report).toMatchObject({
      created: 1,
      invalid: [],
      withoutProfile: [{ line: 2, name: 'Marc Roux', reason: 'saved_without_profile' }],
    });
    expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
  });

  it('asks the three columns of both reads', async () => {
    await offered([]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual([...LIVE_FILTERS, ...LIVE_FILTERS]);
  });
});

describe('the profile the organiser picked', () => {
  const adding = (globalPersons: TableSeed, more: object = {}) =>
    service(globalPersons).createPerson(
      EVENT,
      { givenName: 'Marc', familyName: 'Roux', globalPersonId: MARC.id, ...more } as never,
      'u-claire',
    );
  const REFUSAL = {
    status: 409,
    response: {
      code: PROFILE_NOT_LIVE_CODE,
      message: 'This profile is no longer available. Pick again.',
    },
  };

  it('is linked when it is live', async () => {
    await adding({ rows: [ANNA, MARC] });
    expect(linkedTo('insert')).toEqual([MARC.id]);
    expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'global_persons')[0]).toBe('id');
    expect(askedIds()[0]).toBe(MARC.id);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual(LIVE_FILTERS);
  });

  // The Club is a new one: the double refuses its lookup, a function it does not know.
  const GONE: typeof NOT_LIVE = [...NOT_LIVE, ['no profile at all', { id: 'gp-x' }]];
  it.each(GONE)(
    'is refused when it is %s, and nothing is written, not even the Club',
    async (_state, over) => {
      const row = { ...MARC, ...over };
      const run = adding({ rows: [row, ANNA] }, { newClubName: 'Lyon' });
      await expect(run).rejects.toMatchObject(REFUSAL);
      expect(db.writes).toEqual([]);
      expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
    },
  );

  it('a failed read is no "not live": nothing is saved', async () => {
    quietFailedCalls();
    await expect(
      adding({ data: null, error: { code: '57014', message: 'x' } }),
    ).rejects.toBeInstanceOf(OwnWordsError);
    expect(writesTo(db, 'persons')).toEqual([]);
  });
});
