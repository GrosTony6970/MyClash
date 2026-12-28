/**
 * The super admin's bulk import of global profiles (`commitGlobalPersonsImport`): a profile it
 * creates is made outside a roster, so it stays public whatever its draft entries (ruling 176a).
 * An overwrite edits an existing profile and leaves that fact as it was. Its preview and its
 * report say which line of the file a row is and why it was refused, by a code (O17).
 */
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, scopedTo, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { CsvImportService } from '../persons/csv-import.service';
import { FightersService } from './fighters.service';

const decision = (over: Record<string, unknown>) => ({
  index: 0,
  givenName: 'Jean',
  familyName: 'Dupont',
  isFighter: true,
  ...over,
});

function importing(decisions: Array<Record<string, unknown>>) {
  const db = mockSupabase({
    global_persons: { rows: [{ id: 'gp-other' }, { id: 'gp-old' }], returning: { id: 'gp-new' } },
  });
  const service = new FightersService(db as never, {} as never);
  return { db, run: service.commitGlobalPersonsImport(decisions as never) };
}

describe('the bulk import marks what it creates as made outside a roster (ruling 176a)', () => {
  it('creates the profile made outside a roster', async () => {
    const { db, run } = importing([decision({ action: 'create' })]);
    expect(await run).toMatchObject({ created: 1, failed: [] });
    expect(writesTo(db, 'global_persons')).toEqual([
      expect.objectContaining({
        op: 'insert',
        row: expect.objectContaining({ given_name: 'Jean', made_outside_roster: true }),
      }),
    ]);
  });

  it('leaves an overwritten profile as it was made', async () => {
    const { db, run } = importing([
      decision({ action: 'overwrite', targetGlobalPersonId: 'gp-old' }),
    ]);
    expect(await run).toMatchObject({ updated: 1, failed: [] });
    const [write] = writesTo(db, 'global_persons');
    expect(write).toMatchObject({ op: 'update' });
    expect(scopedTo(write, 'id')).toBe('gp-old');
    expect(write?.row).not.toHaveProperty('made_outside_roster');
  });
});

// Closing review 7b, part 1 m2. Story: Zoé set "Woman" on her profile. The platform team imports
// the Global Profiles template, which has no gender column, and overwrites her row to fix her Club.
describe('an overwrite writes a gender only when the file says one', () => {
  it("a row with no gender leaves the profile's own as it is", async () => {
    const { db, run } = importing([
      decision({ action: 'overwrite', targetGlobalPersonId: 'gp-old' }),
    ]);
    expect(await run).toMatchObject({ updated: 1, failed: [] });
    expect(writesTo(db, 'global_persons')[0]?.row).not.toHaveProperty('gender_category');
  });

  it('a row that says one writes it', async () => {
    const { db, run } = importing([
      decision({ action: 'overwrite', targetGlobalPersonId: 'gp-old', genderCategory: 'woman' }),
    ]);
    expect(await run).toMatchObject({ updated: 1, failed: [] });
    expect(writesTo(db, 'global_persons')[0]?.row).toMatchObject({ gender_category: 'woman' });
  });
});

// O17: the admin page words each refused row from a code; the database's own words are logged.
describe('the bulk import says why a row failed, by a code', () => {
  it('names each refusal by its code', async () => {
    const { run } = importing([
      decision({ index: 2, action: 'create', givenName: ' ' }),
      decision({ index: 3, action: 'create', familyName: '' }),
      decision({ index: 4, action: 'create', dateOfBirth: '15/03/1990' }),
      decision({ index: 5, action: 'overwrite' }),
    ]);
    expect((await run).failed).toEqual([
      { index: 2, reason: 'missing_given_name' },
      { index: 3, reason: 'missing_family_name' },
      { index: 4, reason: 'invalid_date_of_birth', value: '15/03/1990' },
      { index: 5, reason: 'no_profile_to_overwrite' },
    ]);
  });

  it('says "not saved" when the database refuses, and keeps its words off the page', async () => {
    const db = mockSupabase({ global_persons: { error: { message: 'violates unique' } } });
    const service = new FightersService(db as never, {} as never);
    const report = await service.commitGlobalPersonsImport([
      decision({ index: 7, action: 'create' }),
      decision({ index: 8, action: 'overwrite', targetGlobalPersonId: 'gp-old' }),
    ] as never);
    expect(report.failed).toEqual([
      { index: 7, reason: 'not_saved' },
      { index: 8, reason: 'not_saved' },
    ]);
    expect(JSON.stringify(report)).not.toContain('violates');
  });

  // Postgres quotes the value it refused, and a profile row carries a birth date: the log names
  // the code only. The ops agent reads these logs.
  it('logs a refused row by its code, without the value Postgres quotes', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const refused = { code: '22007', message: 'invalid input syntax for type date: "Marker-1990"' };
    const db = mockSupabase({ global_persons: { error: refused } });
    const service = new FightersService(db as never, {} as never);

    await service.commitGlobalPersonsImport([
      decision({ index: 7, action: 'create' }),
      decision({ index: 8, action: 'overwrite', targetGlobalPersonId: 'gp-old' }),
    ] as never);

    const line = warn.mock.calls.flat().join(' ');
    expect(line).toContain('line 7 not saved: row not saved: invalid_datetime_format (22007)');
    expect(line).toContain('line 8 not saved: row not saved: invalid_datetime_format (22007)');
    expect(line).not.toContain('Marker-1990');
    warn.mockRestore();
  });
});

// Nothing keeps two Clubs from one name. The look-up asked for one row, was refused two, and the
// refusal was dropped: each import made a third Club, a fourth…
describe('the Club a row names', () => {
  const withClub = (index: number) =>
    decision({ index, action: 'create', clubLabel: 'Lyon AMHE', clubAbbreviation: 'LYO' });
  const over = (clubs: unknown) => {
    const db = mockSupabase({
      clubs: clubs as never,
      global_persons: { rows: [], returning: { id: 'gp-new' } },
    });
    return { db, service: new FightersService(db as never, {} as never) };
  };

  it('is the one made first when two carry the name, and no Club is made', async () => {
    const { db, service } = over({
      rows: [
        { id: 'second', name: 'Lyon AMHE', abbreviation: 'LYO', created_at: '2026-05-02' },
        { id: 'first', name: 'Lyon AMHE', abbreviation: 'LYO', created_at: '2026-01-02' },
      ],
    });
    const report = await service.commitGlobalPersonsImport([withClub(2)] as never);
    expect(report).toMatchObject({ created: 1, newClubs: [] });
    expect(writesTo(db, 'clubs')).toEqual([]);
    expect(writesTo(db, 'global_persons')[0]?.row).toMatchObject({ club_id: 'first' });
  });

  it('that could not be read refuses this row alone, never saves it with no Club', async () => {
    const { db, service } = over({ data: null, error: { code: '57014' } });
    const report = await service.commitGlobalPersonsImport([
      withClub(2),
      decision({ index: 3, action: 'create' }),
    ] as never);
    expect(report).toMatchObject({ created: 1, failed: [{ index: 2, reason: 'not_saved' }] });
    expect(writesTo(db, 'clubs')).toEqual([]);
  });
});

describe('the preview of a Global Profiles file', () => {
  it("gives each row its line in the file, and a refused row's code", async () => {
    const db = mockSupabase({ global_persons: { rows: [] } });
    const service = new FightersService(db as never, new CsvImportService());
    const file = 'given_name,family_name,email,notes\n\nAda,Lovelace,,\nBob,Jones,bob@,\n';
    const preview = await service.previewGlobalPersonsImport(Buffer.from(file));
    expect(preview.rows.map(({ index, status, problem }) => ({ index, status, problem }))).toEqual([
      { index: 3, status: 'ok', problem: null },
      { index: 4, status: 'invalid', problem: { reason: 'invalid_email', value: 'bob@' } },
    ]);
    // O18: this import reads no notes, and says so.
    expect(preview.unknownColumns).toEqual(['notes']);
  });
});

// Ruling 703: the preview names each row's weapons that are not on the list; the commit skips them.
describe("the preview names a row's weapons that are not on the list", () => {
  const file =
    'given_name,family_name,weapons\nAda,Lovelace,Longsword|Longsowrd\nBob,Jones,Longsword\n';

  it('marks the unknown names, row by row, from ONE read of the catalog', async () => {
    const db = mockSupabase({
      global_persons: { rows: [] },
      weapon_catalog: { rows: [{ id: 'w-ls', name: 'Longsword', slug: 'longsword' }] },
    });
    const service = new FightersService(db as never, new CsvImportService());
    const preview = await service.previewGlobalPersonsImport(Buffer.from(file));
    expect(preview.rows.map(({ index, unknownWeapons }) => ({ index, unknownWeapons }))).toEqual([
      { index: 2, unknownWeapons: ['Longsowrd'] },
      { index: 3, unknownWeapons: [] },
    ]);
    expect(selectsFor(db.from, 'weapon_catalog')).toEqual(['id, name, slug']);
  });

  it('still loads, marking nothing, when the catalog cannot be read', async () => {
    const db = mockSupabase({
      global_persons: { rows: [] },
      weapon_catalog: { error: { message: 'down' } },
    });
    const service = new FightersService(db as never, new CsvImportService());
    const preview = await service.previewGlobalPersonsImport(Buffer.from(file));
    expect(preview.rows.map((row) => row.unknownWeapons)).toEqual([[], []]);
  });
});
