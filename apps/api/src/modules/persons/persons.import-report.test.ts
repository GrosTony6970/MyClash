/**
 * What the roster import tells the organiser about the rows it skips or refuses (O17): the
 * file's own line, and a reason CODE the page words in her language. The preview and the
 * import word one row the same way, because both ask `importDuplicateReason`.
 */
import { BadRequestException, Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type TableSeed } from '../../common/testing/supabase-chain';
import { CsvImportService } from './csv-import.service';
import { PersonsService } from './persons.service';

vi.mock('../auth/claimed-person-sync', () => ({
  freeRowOfAnotherAddress: vi.fn(),
  syncRowsOfClaimedProfile: vi.fn(),
}));

const EVENT = 'ev-open';
const resolver = { resolveOrCreateGlobalPerson: vi.fn() };

function service(seed: Record<string, TableSeed>): PersonsService {
  return new PersonsService(
    mockSupabase(seed) as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
}

/** Léa is on the roster before the import. */
const ROSTER: Record<string, TableSeed> = {
  persons: {
    rows: [
      {
        id: 'p-lea',
        event_id: EVENT,
        email: 'lea@example.com',
        given_name: 'Léa',
        family_name: 'Martin',
      },
    ],
    returning: (row) => ({ id: `p-${String(row['given_name']).toLowerCase()}` }),
  },
  global_persons: { rows: [] },
  clubs: { rows: [] },
};

// Line 2: Léa again (on the roster). Line 3: Paul. Line 4: blank. Line 5: Paul again
// (an earlier row of this file). Line 6: a bad address.
const FILE = Buffer.from(
  [
    'given_name,family_name,email',
    'Léa,Martin,lea@example.com',
    'Paul,Petit,paul@example.com',
    '',
    'Paul,Petit,paul@example.com',
    'Tom,Roux,tom@',
  ].join('\n'),
);

beforeEach(() => {
  resolver.resolveOrCreateGlobalPerson
    .mockReset()
    .mockResolvedValue({ id: 'gp-x', created: true, mintReason: null });
});

describe('the preview of a roster file', () => {
  it('says why each row is skipped, at its own line', async () => {
    const preview = await service(ROSTER).previewImport(EVENT, FILE);
    const skipped = preview.rows
      .filter((row) => row.status !== 'ok')
      .map(({ line, status, reason, value }) => ({ line, status, reason, value }));
    expect(skipped).toEqual([
      { line: 6, status: 'invalid', reason: 'invalid_email', value: 'tom@' },
      { line: 2, status: 'duplicate', reason: 'already_on_roster', value: undefined },
      { line: 5, status: 'duplicate', reason: 'repeated_in_file', value: undefined },
    ]);
    expect(preview.rows.find((row) => row.status === 'ok')).toMatchObject({ index: 1, line: 3 });
    expect(preview.unknownColumns).toEqual([]);
  });

  it('names a new club once, however many of its people the file holds', async () => {
    const file = Buffer.from(
      [
        'given_name,family_name,club',
        'Paul,Petit,Cercle Exemple',
        'Anna,Roy,Cercle  exemple',
        'Tom,Roux,Les Lames',
      ].join('\n'),
    );
    // No club of either name exists.
    const db = mockSupabase(ROSTER);
    Object.assign(db.service, {
      rpc: () => ({ limit: async () => ({ data: [], error: null }) }),
    });
    const preview = await new PersonsService(
      db as never,
      new CsvImportService(),
      {} as never,
      resolver as never,
    ).previewImport(EVENT, file);
    expect(preview.summary.toCreate).toBe(3);
    expect(preview.newClubs).toEqual(['Cercle Exemple', 'Les Lames']);
  });

  it('names the columns the roster import does not read (O18)', async () => {
    const file = Buffer.from('Prénom;Nom;is_referee\nPaul;Petit;1\n');
    const preview = await service(ROSTER).previewImport(EVENT, file);
    expect(preview.unknownColumns).toEqual(['is_referee']);
    expect(preview.rows).toEqual([expect.objectContaining({ status: 'ok', givenName: 'Paul' })]);
  });
});

describe('the import of a roster file', () => {
  it('lists each skipped and refused row with its line and its reason', async () => {
    const report = await service(ROSTER).importCsv(EVENT, FILE, 'u-claire');
    expect(report).toEqual({
      created: 1,
      entered: [],
      notEntered: [],
      duplicates: [
        {
          line: 2,
          name: 'Léa Martin',
          reason: 'already_on_roster',
          existingEmail: 'l***@e***.com',
        },
        { line: 5, name: 'Paul Petit', reason: 'repeated_in_file', existingEmail: null },
      ],
      invalid: [{ line: 6, reason: 'invalid_email', value: 'tom@', raw: 'Tom,Roux,tom@' }],
      withoutProfile: [],
      newClubsForReview: [],
      unmatchableIdentities: [],
    });
  });

  // UX U21: the list of the Sabre holds people the list of the Longsword brought in.
  it('hands on everybody of the file who is on the roster now, with the cell of each', async () => {
    const file = Buffer.from(
      [
        'given_name,family_name,email,Tournoi',
        'Léa,Martin,lea@example.com,Sabre',
        'Paul,Petit,paul@example.com,Sabre|Rapier',
        'Paul,Petit,paul@example.com,Messer',
        'Tom,Roux,tom@,Sabre',
      ].join('\n'),
    );
    const enter = vi.fn(async () => ({
      entered: [{ tournamentId: 't-sabre', tournament: 'Sabre', count: 2 }],
      notEntered: [],
    }));
    const report = await service(ROSTER).importCsv(EVENT, file, 'u-claire', [], enter);
    expect(enter).toHaveBeenCalledWith(
      [
        { line: 2, name: 'Léa Martin', personId: 'p-lea', tournaments: 'Sabre' },
        { line: 3, name: 'Paul Petit', personId: 'p-paul', tournaments: 'Sabre|Rapier' },
        // One line per Tournament: the second one is a repeat, and enters its Tournament too.
        { line: 4, name: 'Paul Petit', personId: 'p-paul', tournaments: 'Messer' },
      ],
      true,
    );
    expect(report.entered).toEqual([{ tournamentId: 't-sabre', tournament: 'Sabre', count: 2 }]);
    const preview = await service(ROSTER).previewImport(EVENT, file, async (cells) =>
      cells.flatMap((cell) => (cell === 'Messer' ? [cell] : [])),
    );
    expect(preview).toMatchObject({ namesTournaments: true, unknownTournaments: ['Messer'] });
  });

  it("says a row was not saved, and keeps the database's words off the page", async () => {
    const seed = { ...ROSTER, persons: [{ data: [] }, { error: { message: 'violates check' } }] };
    const file = Buffer.from('given_name,family_name\nPaul,Petit\n');
    const report = await service(seed).importCsv(EVENT, file, 'u-claire');
    expect(report.invalid).toEqual([{ line: 2, reason: 'not_saved', raw: 'Paul,Petit,' }]);
    expect(JSON.stringify(report)).not.toContain('violates');
  });
});

/**
 * A row saved without its fighter profile (operator ruling 1273): a blip of the server left person 12
 * with no profile, and the import said "60 created" and nothing else. It counts her, and names her.
 */
describe('a person saved without her profile', () => {
  const TWO = Buffer.from('given_name,family_name\nPaul,Petit\nTom,Roux\n');
  const PAUL = { line: 2, name: 'Paul Petit', reason: 'saved_without_profile' };
  const DOWN = { data: null, error: { code: '57014', message: 'Marker' } };
  const saved = (id: string) => ({ data: { id } });
  const LINKED = { data: null };
  const NO_ROSTER = { data: [] };
  beforeEach(() => quietFailedCalls());
  afterEach(() => vi.restoreAllMocks());

  it('names her when the profile cannot be found or made', async () => {
    resolver.resolveOrCreateGlobalPerson.mockRejectedValueOnce(new Error('down'));
    const report = await service(ROSTER).importCsv(EVENT, TWO, 'u-claire');
    expect(report).toMatchObject({ created: 2, invalid: [], withoutProfile: [PAUL] });
  });

  it('names her when the link to it is not written, and nobody else', async () => {
    resolver.resolveOrCreateGlobalPerson.mockResolvedValue({
      id: 'gp-x',
      created: true,
      mintReason: 'unmatchable',
    });
    const persons = [NO_ROSTER, saved('p-paul'), DOWN, saved('p-tom'), LINKED];
    const report = await service({ ...ROSTER, persons }).importCsv(EVENT, TWO, 'u-claire');
    expect(report).toMatchObject({
      created: 2,
      withoutProfile: [PAUL],
      // Paul is told of once: what he has to do is another thing.
      unmatchableIdentities: ['Tom Roux'],
    });
    expect(JSON.stringify(report)).not.toContain('Marker');
  });

  it.each([
    ['the names', [DOWN, NO_ROSTER]],
    ['the surnames', [NO_ROSTER, DOWN]],
  ])('names her when a link was asked and %s cannot be looked up', async (_, globalPersons) => {
    const seed = { ...ROSTER, global_persons: globalPersons };
    const report = await service(seed).importCsv(EVENT, TWO, 'u-claire', [
      { rowIndex: 0, action: 'link', globalPersonId: 'gp-paul' },
    ]);
    // Not resolved instead: that would mint a second profile for the one she was linked to.
    expect(report).toMatchObject({ created: 2, withoutProfile: [PAUL] });
    expect(resolver.resolveOrCreateGlobalPerson).toHaveBeenCalledOnce();
  });

  it('gives a profile made for her its weapons, whatever becomes of the link', async () => {
    resolver.resolveOrCreateGlobalPerson.mockResolvedValue({
      id: 'gp-x',
      created: true,
      mintReason: 'first_sighting',
    });
    const tables = {
      ...ROSTER,
      persons: [NO_ROSTER, saved('p-paul'), DOWN],
      weapon_catalog: { rows: [{ id: 'w-ls', name: 'Longsword', slug: 'longsword' }] },
    };
    const db = mockSupabase(tables, {
      replace_fighter_weapons: () => ({ data: null, error: null }),
    });
    const file = Buffer.from('given_name,family_name,weapons\nPaul,Petit,Longsword\n');
    const csv = new CsvImportService();
    const persons = new PersonsService(db as never, csv, {} as never, resolver as never);
    const report = await persons.importCsv(EVENT, file, 'u-claire');
    expect(report.withoutProfile).toEqual([PAUL]);
    expect(db.rpc.mock.calls).toEqual([
      [
        'replace_fighter_weapons',
        { p_global_person_id: 'gp-x', p_weapons: [expect.objectContaining({ weapon_id: 'w-ls' })] },
      ],
    ]);
  });

  it('the preview offers nobody when the names cannot be looked up, and says so in the log', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const seed = { ...ROSTER, global_persons: DOWN };
    const preview = await service(seed).previewImport(EVENT, TWO);
    expect(preview.rows.map((row) => [row.status, row.globalPersonMatch])).toEqual([
      ['ok', undefined],
      ['ok', undefined],
    ]);
    expect(warn.mock.calls.flat().join(' ')).toContain('import: names not looked up');
  });
});

it('imports nobody when the roster cannot be read: everybody on it would come twice', async () => {
  quietFailedCalls();
  const down = { data: null, error: { code: '57014', message: 'x' } };
  const db = mockSupabase({ ...ROSTER, persons: down });
  const persons = new PersonsService(
    db as never,
    new CsvImportService(),
    {} as never,
    resolver as never,
  );
  await expect(persons.importCsv(EVENT, FILE, 'u-claire')).rejects.toBeInstanceOf(OwnWordsError);
  await expect(persons.previewImport(EVENT, FILE)).rejects.toBeInstanceOf(OwnWordsError);
  expect(db.writes).toEqual([]);
  vi.restoreAllMocks();
});

/**
 * The log names the database's code, never its words: Postgres quotes the value it refused, and
 * on a roster row that value can be a birth date. The ops agent reads these logs.
 */
describe('the import log', () => {
  function warned(spy: ReturnType<typeof vi.spyOn>): string {
    return spy.mock.calls.flat().join(' ');
  }

  it('logs a refused row by its code, without the value Postgres quotes', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const refused = {
      error: { code: '22007', message: 'invalid input syntax for type date: "Marker-1990"' },
    };
    const seed = { ...ROSTER, persons: [{ data: [] }, refused] };
    const file = Buffer.from('given_name,family_name\nPaul,Petit\n');

    await service(seed).importCsv(EVENT, file, 'u-claire');

    expect(warned(warn)).toContain('invalid_datetime_format (22007)');
    expect(warned(warn)).not.toContain('Marker-1990');
    warn.mockRestore();
  });

  it('logs a failed identity resolve by its kind, without its message', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    resolver.resolveOrCreateGlobalPerson.mockRejectedValue(
      new BadRequestException('invalid input syntax for type date: "Marker-1990"'),
    );

    await service(ROSTER).importCsv(EVENT, FILE, 'u-claire');

    expect(warned(warn)).toContain('import: row on line 3: no profile for person p-paul');
    expect(warned(warn)).toContain('BadRequestException');
    expect(warned(warn)).not.toContain('Marker-1990');
    warn.mockRestore();
  });
});
