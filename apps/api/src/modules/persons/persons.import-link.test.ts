/**
 * An import's "link" decision (O7). The preview offers each row the profile the matcher finds;
 * the organiser's page sends back `{ rowIndex, action: 'link', globalPersonId }`. The id comes
 * from the request: taken as sent, a row was attached to ANY profile it named, and that
 * profile's holder took the row and its address. The commit links a row only to a profile the
 * matcher offers that row now; any other id is resolved as a new row would be.
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

const FILE = Buffer.from('given_name,family_name,email\nLéa,Martin,lea@example.com\n');
const profile = (id: string, givenName: string, familyName: string) => ({
  id,
  club_id: null,
  given_name: givenName,
  family_name: familyName,
  display_name: `${givenName} ${familyName}`,
  clubs: null,
});
const LEA = profile('gp-lea', 'Léa', 'Martin');
const TOM = profile('gp-tom', 'Tom', 'Durand');
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };
let db: ReturnType<typeof mockSupabase>;

function service(globalPersons: TableSeed) {
  db = mockSupabase({
    persons: { rows: [], returning: { id: 'p-lea' } },
    global_persons: globalPersons,
  });
  return new PersonsService(db as never, new CsvImportService(), {} as never, resolver as never);
}

const importing = (
  globalPersonId: string,
  file = FILE,
  globalPersons: TableSeed = { rows: [LEA, TOM] },
) =>
  service(globalPersons).importCsv('ev-open', file, 'u-claire', [
    { rowIndex: 0, action: 'link', globalPersonId },
  ]);

/** The profile each roster write attached the row to. */
const linkedTo = () =>
  writesTo(db, 'persons')
    .map((write) => (write.row as { global_person_id?: string }).global_person_id)
    .filter(Boolean);

beforeEach(() => {
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-resolved', created: false, mintReason: null });
});

describe('PersonsService.importCsv — a "link" decision', () => {
  it('links the row to the profile the matcher offers it', async () => {
    expect((await importing('gp-lea')).created).toBe(1);

    expect(linkedTo()).toEqual(['gp-lea']);
    expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
  });

  it('never links the row to a profile the matcher does not offer it: it is resolved instead', async () => {
    expect((await importing('gp-tom')).created).toBe(1);

    expect(linkedTo()).toEqual(['gp-resolved']);
    expect(resolver.resolveOrCreateGlobalPerson).toHaveBeenCalledOnce();
  });

  // Ruling 1270: the number is public, so Eve may have typed Léa's on her own profile.
  describe('a row with a HEMA Ratings number', () => {
    // The file writes the number with zeros in front; a profile holds it without.
    const NUMBERED = Buffer.from('given_name,family_name,hema_ratings_id\nLéa,Martin,001234\n');
    const eve = { ...profile('gp-eve', 'Eve', 'Blanc'), hema_ratings_id: '1234' };
    const offered = async (globalPersons: TableSeed) => {
      const preview = await service(globalPersons).previewImport('ev-open', NUMBERED);
      return preview.rows.map(({ globalPersonMatch, defaultAction }) => [
        globalPersonMatch?.id,
        defaultAction,
      ]);
    };
    afterEach(() => vi.restoreAllMocks());

    it("never offers nor links the number's profile under another name", async () => {
      expect(await offered({ rows: [eve] })).toEqual([[undefined, 'create_new']]);

      expect((await importing('gp-eve', NUMBERED, { rows: [eve, TOM] })).created).toBe(1);
      expect(linkedTo()).toEqual(['gp-resolved']);
    });

    it('offers her own profile by its name, past it', async () => {
      expect(await offered({ rows: [eve, LEA] })).toEqual([['gp-lea', 'link']]);
    });

    it('offers and links the live profile of the number and the name, over a namesake', async () => {
      const lea2 = { ...profile('gp-lea-2', 'MARTIN', 'Lea'), hema_ratings_id: '1234' };
      expect(await offered({ rows: [LEA, lea2] })).toEqual([['gp-lea-2', 'link']]);
      const isFilters = filtersFor(db.from, 'global_persons', 'is');
      for (const column of ['merged_into_id', 'deleted_at', 'account_deleted_at'])
        expect(isFilters).toContainEqual([column, null]);

      await importing('gp-lea-2', NUMBERED, { rows: [LEA, lea2] });
      expect(linkedTo()).toEqual(['gp-lea-2']);
      expect(resolver.resolveOrCreateGlobalPerson).not.toHaveBeenCalled();
    });

    it('offers the names, and says so, when the number cannot be looked up', async () => {
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const down = { data: null, error: { code: '57014', message: 'Marker' } };
      expect(await offered([down, { data: [LEA], error: null }])).toEqual([['gp-lea', 'link']]);
      expect(warn.mock.calls).toEqual([['import: number not looked up: query_canceled (57014)']]);
    });
  });

  it('matches on the names it reads', async () => {
    await importing('gp-lea');

    const reads = selectsFor(db.from, 'global_persons').join(' ');
    expect(reads).toMatch(/\bgiven_name\b/);
    expect(reads).toMatch(/\bfamily_name\b/);
  });
});
