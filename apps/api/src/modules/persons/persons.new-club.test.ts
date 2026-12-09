/**
 * Ruling 1329: an organiser who picks "+ Create new club X" in the add dialog gets the Club X. A
 * Club of the same name (trimmed, inner white space folded, without case or accents: ruling 1330)
 * is that Club; a look-alike is not: "Lille
 * AMHE" was saved in "Lyon AMHE" when the add took the fuzzy look's first answer. A Club whose
 * abbreviation is exactly the typed text is that Club too (ruling 1331). The roster CSV import,
 * where nobody chose, keeps the fuzzy match.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const LYON = { id: 'club-lyon', name: 'Lyon AMHE', confidence: 'medium' };
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };

/** A service whose `find_club_by_name` answers `clubs`, with each `.limit()` argument kept. */
function serviceAnswering(clubs: Array<{ id: string; name: string; confidence: string }>) {
  const db = mockSupabase({
    persons: { rows: [], returning: (row) => ({ id: `p-${String(row['given_name'])}` }) },
    global_persons: { rows: [] },
    clubs: { rows: [], returning: { id: 'club-new' } },
  });
  const limits: unknown[] = [];
  db.rpc.mockImplementation(((name: string) => {
    if (name !== 'find_club_by_name') throw new Error(`unexpected call of ${name}`);
    return {
      limit: (n: unknown) => (limits.push(n), Promise.resolve({ data: clubs, error: null })),
    };
  }) as never);
  const service = new PersonsService(
    db as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
  return { db, service, limits };
}

const personRow = (db: ReturnType<typeof mockSupabase>) =>
  writesTo(db, 'persons').find((write) => write.op === 'insert')?.row;

beforeEach(() => {
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-x', created: true, mintReason: null });
});
afterEach(() => vi.restoreAllMocks());

describe('the add\'s "+ Create new club X" (ruling 1329)', () => {
  const add = (service: PersonsService, newClubName: string) =>
    service.createPerson(
      EVENT,
      { givenName: 'Ines', familyName: 'Roux', newClubName } as never,
      'u-claire',
    );

  it('"Lille AMHE" beside "Lyon AMHE": a new Club named "Lille AMHE", and Ines is in it', async () => {
    const { db, service, limits } = serviceAnswering([LYON]);
    await add(service, 'Lille AMHE');

    expect(db.rpc.mock.calls).toEqual([
      ['find_club_by_name', { search_name: 'Lille AMHE', threshold: 0.4 }],
    ]);
    expect(limits).toEqual([5]);
    const made = writesTo(db, 'clubs');
    expect(made).toHaveLength(1);
    expect(made[0]?.row).toEqual({
      name: 'Lille AMHE',
      slug: expect.stringMatching(/^lille-amhe-[a-z0-9]+$/),
      abbreviation: null,
      city: null,
      unverified: 'true',
    });
    expect(personRow(db)).toMatchObject({ club_id: 'club-new' });
  });

  // Ruling 1330: white space inside the name folds too, a pasted no-break space (U+00A0) included.
  it.each([' lyon amhe ', 'LYON AMHE', 'Lyon Amhé', 'Lyon  AMHE', 'Lyon AMHE', 'Lyon \t AMHE'])(
    '"%s" is the name of "Lyon AMHE": that Club, and no Club is made',
    async (typed) => {
      const { db, service } = serviceAnswering([LYON]);
      await add(service, typed);

      expect(writesTo(db, 'clubs')).toEqual([]);
      expect(personRow(db)).toMatchObject({ club_id: 'club-lyon' });
    },
  );

  it('"LAMHE", Lyon AMHE\'s abbreviation: that Club, and no Club is made (ruling 1331)', async () => {
    const byAbv = { ...LYON, abbreviation: 'LAMHE', confidence: 'exact_abv' };
    const { db, service } = serviceAnswering([byAbv]);
    await add(service, 'LAMHE');

    expect(db.rpc.mock.calls).toEqual([
      ['find_club_by_name', { search_name: 'LAMHE', threshold: 0.4 }],
    ]);
    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(personRow(db)).toMatchObject({ club_id: 'club-lyon' });
  });

  it('the Club of the same name is taken when a look-alike ranks first', async () => {
    const turned = { id: 'club-turned', name: 'AMHE Lyon', confidence: 'high' };
    const { db, service } = serviceAnswering([turned, { ...LYON, confidence: 'high' }]);
    await add(service, 'Lyon AMHE');

    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(personRow(db)).toMatchObject({ club_id: 'club-lyon' });
  });
});

describe('the roster CSV import keeps its fuzzy match', () => {
  it('a row of "Lille AMHE" goes in the first Club the look finds, "Lyon AMHE"', async () => {
    const { db, service, limits } = serviceAnswering([LYON]);
    const file = Buffer.from('given_name,family_name,club\nIres,Petit,Lille AMHE\n');
    const report = await service.importCsv(EVENT, file, 'u-claire');

    expect(db.rpc.mock.calls).toEqual([
      ['find_club_by_name', { search_name: 'Lille AMHE', threshold: 0.4 }],
    ]);
    expect(limits).toEqual([1]);
    expect(report).toMatchObject({ created: 1, newClubsForReview: [] });
    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(personRow(db)).toMatchObject({ club_id: 'club-lyon' });
  });
});
