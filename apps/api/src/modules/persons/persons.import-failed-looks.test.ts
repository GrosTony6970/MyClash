/**
 * A look the roster import asks before it saves a row: is this Club there, and the Club of the
 * profile the row is linked to. A look that failed is no "no": read as one, the import made a
 * second "Lyon AMHE", or saved the row without its profile's Club. That row is a failed row of the
 * report, not saved; the rest of the file goes on, and the next import of the file saves it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };
const LYON = { id: 'club-lyon', name: 'Lyon AMHE', confidence: 'high' };
const NOT_SAVED = { line: 2, reason: 'not_saved' };

/** What each look for a Club answers, in call order: a list of Clubs, or `LOST`. */
type Look = Array<typeof LYON> | typeof LOST;

function importer(looks: Look[], roster: SupabaseRow[] = []) {
  const db = mockSupabase({
    persons: { rows: roster, returning: (row) => ({ id: `p-${String(row['given_name'])}` }) },
    global_persons: {
      rows: [
        {
          id: 'gp-paul',
          club_id: 'club-lyon',
          given_name: 'Paul',
          family_name: 'Petit',
          display_name: 'Paul Petit',
          clubs: null,
        },
      ],
    },
    clubs: { rows: [], returning: { id: 'club-new' } },
  });
  const answers = [...looks];
  // Each look's `.limit()` argument, in call order: the first Club found, one.
  const limits: unknown[] = [];
  db.rpc.mockImplementation(((name: string) => {
    const look = answers.shift() ?? [LYON];
    const answer = Array.isArray(look) ? { data: look, error: null } : look;
    if (name !== 'find_club_by_name') throw new Error(`unexpected call of ${name}`);
    return { limit: (n: unknown) => (limits.push(n), Promise.resolve(answer)) };
  }) as never);
  const service = new PersonsService(
    db as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
  return { db, service, limits };
}

/** Who each roster insert saved. */
const saved = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'persons')
    .filter((write) => write.op === 'insert')
    .map((write) => (write.row as { given_name: string }).given_name);

beforeEach(() => {
  quietFailedCalls();
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-x', created: true, mintReason: null });
});
afterEach(() => vi.restoreAllMocks());

describe('a failed look for a Club fails its row, and the import goes on', () => {
  const FILE = Buffer.from('given_name,family_name,club\nPaul,Petit,Lyon AMHE\nTom,Roux,\n');

  it('the look by the name in the file: Paul is not saved, Tom is, no Club is made', async () => {
    const { db, service } = importer([LOST]);
    const report = await service.importCsv(EVENT, FILE, 'u-claire');

    expect(report).toMatchObject({ created: 1, newClubsForReview: [] });
    expect(report.invalid).toEqual([{ ...NOT_SAVED, raw: 'Paul,Petit,' }]);
    expect(saved(db)).toEqual(['Tom']);
    expect(writesTo(db, 'clubs')).toEqual([]);
  });

  it('the second look, by the name after the abbreviation', async () => {
    const file = Buffer.from('given_name,family_name,club,club_abv\nPaul,Petit,Lyon AMHE,LA\n');
    const { db, service, limits } = importer([[], LOST]);
    const report = await service.importCsv(EVENT, file, 'u-claire');

    expect(db.rpc.mock.calls).toEqual([
      ['find_club_by_name', { search_name: 'LA', threshold: 0.4 }],
      ['find_club_by_name', { search_name: 'Lyon AMHE', threshold: 0.4 }],
    ]);
    expect(limits).toEqual([1, 1]);
    expect(report.invalid).toEqual([{ ...NOT_SAVED, raw: 'Paul,Petit,' }]);
    expect(saved(db)).toEqual([]);
    expect(writesTo(db, 'clubs')).toEqual([]);
  });

  it('a failed insert of the new Club: Paul is not saved, not counted, Tom is', async () => {
    // Read as "no Club", Paul was saved with none and counted in "created" (review R7/T18, M2).
    const { db, service } = importer([[]]);
    const asked = failCall(db.from, { table: 'clubs', verb: 'insert' });
    const report = await service.importCsv(EVENT, FILE, 'u-claire');

    expect(asked()).toBe(true);
    expect(report).toMatchObject({ created: 1, newClubsForReview: [] });
    expect(report.invalid).toEqual([{ ...NOT_SAVED, raw: 'Paul,Petit,' }]);
    expect(saved(db)).toEqual(['Tom']);
  });

  it('the next import of the file saves Paul: he is no duplicate', async () => {
    const tom = {
      id: 'p-Tom',
      event_id: EVENT,
      email: null,
      given_name: 'Tom',
      family_name: 'Roux',
    };
    const { db, service } = importer([[LYON]], [tom]);
    const report = await service.importCsv(EVENT, FILE, 'u-claire');

    expect(report).toMatchObject({ created: 1, invalid: [] });
    expect(report.duplicates.map((row) => row.name)).toEqual(['Tom Roux']);
    expect(saved(db)).toEqual(['Paul']);
    expect(writesTo(db, 'persons')[0]?.row).toMatchObject({ club_id: 'club-lyon' });
  });
});

describe("a failed read of the linked profile's Club fails its row", () => {
  const FILE = Buffer.from('given_name,family_name\nPaul,Petit\nTom,Roux\n');
  const LINK_PAUL = [{ rowIndex: 0, action: 'link' as const, globalPersonId: 'gp-paul' }];

  it('Paul, linked to his profile with no Club in the file, is not saved; Tom is', async () => {
    const { db, service } = importer([]);
    const asked = failCall(db.from, {
      table: 'global_persons',
      verb: 'select',
      columns: 'club_id',
    });
    const report = await service.importCsv(EVENT, FILE, 'u-claire', LINK_PAUL);

    expect(asked()).toBe(true);
    expect(report).toMatchObject({ created: 1, withoutProfile: [] });
    expect(report.invalid).toEqual([{ ...NOT_SAVED, raw: 'Paul,Petit,' }]);
    expect(saved(db)).toEqual(['Tom']);
  });

  it("read, the profile's Club goes on the row with the link", async () => {
    const { db, service } = importer([]);
    const report = await service.importCsv(EVENT, FILE, 'u-claire', LINK_PAUL);

    expect(report).toMatchObject({ created: 2, invalid: [] });
    const link = writesTo(db, 'persons').find((write) => write.op === 'update');
    expect(link?.row).toEqual({ global_person_id: 'gp-paul', club_id: 'club-lyon' });
  });
});
