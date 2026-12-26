/**
 * The roster is read whole. PostgREST can cut one read at 1000 rows and says nothing: at an Event of
 * 1001 people the 1001st was not seen, and the next import, or an add by name, added them twice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-big';
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };

/** 1000 made-up people, then Zoé, whose id sorts last: past the cut of one read. */
const ROSTER: SupabaseRow[] = [
  ...Array.from({ length: 1000 }, (_, i) => ({
    id: `p-${String(i).padStart(4, '0')}`,
    event_id: EVENT,
    email: `person${i}@example.com`,
    given_name: 'Person',
    family_name: `Number ${i}`,
  })),
  {
    id: 'p-zoe',
    event_id: EVENT,
    email: 'zoe@example.com',
    given_name: 'Zoé',
    family_name: 'Blanc',
  },
];

function atBigEvent() {
  const db = mockSupabase({
    persons: { rows: ROSTER, maxRows: 1000, returning: { id: 'p-new', clubs: null } },
    global_persons: { rows: [] },
    clubs: { rows: [] },
  });
  const service = new PersonsService(
    db as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
  return { db, service };
}

const BY_EMAIL = Buffer.from('given_name,family_name,email\nZoé,Blanc,zoe@example.com\n');
const BY_NAME = Buffer.from('given_name,family_name\nZoé,Blanc\n');

beforeEach(() => {
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-x', created: true, mintReason: null });
});

describe('the 1001st person of an Event', () => {
  it.each([
    ['by address', BY_EMAIL],
    ['by name', BY_NAME],
  ])('is on the roster for the import, %s: nobody is added twice', async (_, file) => {
    const { db, service } = atBigEvent();
    const report = await service.importCsv(EVENT, file, 'u-claire');
    expect(report).toMatchObject({ created: 0, duplicates: [{ reason: 'already_on_roster' }] });
    expect(writesTo(db, 'persons')).toEqual([]);
  });

  it('is on the roster for the preview of the import', async () => {
    const preview = await atBigEvent().service.previewImport(EVENT, BY_EMAIL);
    expect(preview.rows).toMatchObject([{ status: 'duplicate', reason: 'already_on_roster' }]);
  });

  it('is on the roster for the manual add of the same name', async () => {
    const { db, service } = atBigEvent();
    const add = service.createPerson(
      EVENT,
      { givenName: 'Zoé', familyName: 'Blanc' } as never,
      'u-claire',
    );
    await expect(add).rejects.toMatchObject({ status: 409 });
    expect(writesTo(db, 'persons')).toEqual([]);
  });
});

it('asks each page of this Event by id, after the last one read', async () => {
  const { db, service } = atBigEvent();
  await service.importCsv(EVENT, BY_EMAIL, 'u-claire');
  const pages = 3;
  expect(selectsFor(db.from, 'persons')).toEqual(
    Array(pages).fill('id, email, given_name, family_name'),
  );
  expect(filtersFor(db.from, 'persons', 'eq')).toEqual(Array(pages).fill(['event_id', EVENT]));
  expect(filtersFor(db.from, 'persons', 'order')).toEqual(Array(pages).fill(['id']));
  expect(filtersFor(db.from, 'persons', 'gt')).toEqual([
    ['id', 'p-0999'],
    ['id', 'p-zoe'],
  ]);
  expect(filtersFor(db.from, 'persons', 'limit')).toEqual(Array(pages).fill([1000]));
});
