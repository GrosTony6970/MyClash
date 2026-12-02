import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { ARCHIVE_IMAGE_COLUMNS } from './archive-images';
import {
  FK_COLUMNS_NOT_REMAPPED,
  JSON_COLUMNS_WITHOUT_IDS,
} from './archive.migration-coverage.fixtures';
import {
  ARCHIVE_COLLECTED_TABLES,
  ARCHIVE_EXCLUDED_TABLES,
  ARCHIVE_TABLES,
  JSON_ID_PATHS,
  SHARED_FK_COLUMNS,
  readOrderFor,
  type ArchiveTableName,
} from './archive.tables';

/**
 * Anti-rot guard for the organizer archive, in two layers.
 *
 * 1. TABLE coverage — every event/tournament/phase-scoped table is either
 *    collected or consciously excluded.
 * 2. COLUMN coverage — on a collected table, every `*_id`/`*_ids` column is
 *    either remapped by `remapRow` or consciously listed as not-remapped, and
 *    every JSON column either declares its nested ids in `JSON_ID_PATHS` or is
 *    consciously listed as id-free.
 *
 * Layer 2 is the one that would have caught `exchanges.corrected_exchange_id`
 * (a plain column nobody ever listed) and `tournament_penalty_reviews.
 * payload_json` (penalty ids inside a JSON blob, found by writing this test).
 * Both had satisfied FKs — the source rows still exist — so a restore succeeded
 * and produced a copy quietly referencing another event.
 *
 * WHAT NEITHER LAYER CAN CATCH: a new KEY added inside a JSON column that is
 * already declared or already allowlisted. `swiss_rounds.pairing_meta_json` is
 * covered by ten paths; an eleventh id added to that blob tomorrow is invisible
 * here, because nothing in the schema records what lives inside a `jsonb`. The
 * sentinel sweep in `archive.service.test.ts` is the partial answer — it
 * deep-walks a restored fixture and refuses any surviving source id — but it
 * only sees shapes the fixture contains. Adding an id to a JSON column still
 * needs a human to add its path.
 *
 * `phase_id` counts in layer 1 because the guard was blind to it and that
 * blindness was load-bearing: `swiss_rounds` and `swiss_entrants` are
 * phase-scoped and carry every pairing a Swiss phase ever produced, yet neither
 * would have been flagged. The three tables that were already phase-scoped
 * (pools, bracket_slots, matches) were all archived, so widening the scan costs
 * nothing and closes the hole for the next one.
 */

function findMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), '../../packages/db/migrations'), // cwd = apps/api
    path.resolve(process.cwd(), 'packages/db/migrations'), // cwd = repo root
    path.resolve(__dirname, '../../../../packages/db/migrations'),
    path.resolve(__dirname, '../../../../../packages/db/migrations'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Could not locate packages/db/migrations (looked in: ${candidates.join(', ')})`);
}

function loadMigrationSql(): string {
  const dir = findMigrationsDir();
  return readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .map((file) => readFileSync(path.join(dir, file), 'utf8'))
    .join('\n');
}

/** Table names with an event_id, tournament_id or phase_id column (CREATE or ALTER). */
function scopedTablesFromMigrations(sql: string): { scoped: Set<string>; all: Set<string> } {
  const scoped = new Set<string>();
  const all = new Set<string>();

  // CREATE TABLE [IF NOT EXISTS] [public.]"name" ( ...body... \n);
  const createRe =
    /CREATE TABLE(?:\s+IF NOT EXISTS)?\s+(?:public\.)?"?(\w+)"?\s*\(([\s\S]*?)\n\s*\);/gi;
  let match: RegExpExecArray | null;
  while ((match = createRe.exec(sql)) !== null) {
    const name = match[1]!.toLowerCase();
    const body = match[2]!;
    all.add(name);
    if (/\bevent_id\b/.test(body) || /\btournament_id\b/.test(body) || /\bphase_id\b/.test(body)) {
      scoped.add(name);
    }
  }

  // ALTER TABLE name ... ADD COLUMN [IF NOT EXISTS] event_id|tournament_id
  for (const statement of sql.split(';')) {
    const alter = /ALTER TABLE\s+(?:public\.)?"?(\w+)"?/i.exec(statement);
    if (
      alter &&
      /ADD COLUMN(?:\s+IF NOT EXISTS)?\s+(?:event_id|tournament_id|phase_id)\b/i.test(statement)
    ) {
      scoped.add(alter[1]!.toLowerCase());
    }
  }

  return { scoped, all };
}

describe('archive migration coverage', () => {
  const sql = loadMigrationSql();
  const { scoped, all } = scopedTablesFromMigrations(sql);

  it('finds a meaningful set of scoped tables (sanity check on the scanner)', () => {
    // If the regex breaks, this catches it before the real assertion misleads.
    expect(all.has('events')).toBe(true);
    expect(all.has('tournaments')).toBe(true);
    expect(scoped.has('registrations')).toBe(true);
    expect(scoped.size).toBeGreaterThan(15);
  });

  it('every event/tournament-scoped table is either archived or explicitly excluded', () => {
    const unbucketed = [...scoped]
      .filter(
        (table) => !ARCHIVE_COLLECTED_TABLES.has(table) && !ARCHIVE_EXCLUDED_TABLES.has(table),
      )
      .sort();

    expect(
      unbucketed,
      `These scoped tables are neither collected by the archive nor listed in ` +
        `ARCHIVE_EXCLUDED_TABLES. Add each to the archive (TABLE_TO_ARCHIVE_KEY + ` +
        `collect* + INSERT_ORDER) or, if it must not be copied, to ARCHIVE_EXCLUDED_TABLES:\n` +
        unbucketed.map((t) => `  - ${t}`).join('\n'),
    ).toEqual([]);
  });

  it('excluded tables are real tables (guards against typos / dead entries)', () => {
    const unknown = [...ARCHIVE_EXCLUDED_TABLES].filter((table) => !all.has(table)).sort();
    expect(unknown, `ARCHIVE_EXCLUDED_TABLES names tables that no migration creates`).toEqual([]);
  });

  it('no table is both collected and excluded', () => {
    const overlap = [...ARCHIVE_COLLECTED_TABLES].filter((table) =>
      ARCHIVE_EXCLUDED_TABLES.has(table),
    );
    expect(overlap).toEqual([]);
  });
});

/**
 * The columns `remapRow` touches on a given table, read off the registry.
 *
 * This USED to regex-scan `archive.service.ts` for `mapFk(next, 'x'` and
 * `next['x'] =`, with a docstring arguing against an exported list because "the
 * second one always rots". That argument no longer applies, and the reason is
 * worth stating rather than leaving for the next reader to re-derive: the
 * registry is not a second list. It is the record `remapRow` iterates to DO the
 * remapping, so it cannot disagree with the behaviour it describes — where a
 * regex over source could, and silently did.
 *
 * It is also strictly sharper, because it is per-table where the scan was
 * global. The scan gathered every remapped column NAME anywhere in the file and
 * waved through that name on EVERY table, so one table nulling `venue_id`
 * excused `venue_id` on all the others. Re-pointing it surfaced exactly that:
 * `workshops.venue_id` had never been handled by anything.
 */
function remappedColumnsFor(table: string): Set<string> {
  const spec = ARCHIVE_TABLES[table];
  const handled = new Set<string>(Object.keys(SHARED_FK_COLUMNS));
  if (!spec) return handled;
  for (const column of Object.keys(spec.fk ?? {})) handled.add(column);
  for (const column of Object.keys(spec.set ?? {})) handled.add(column);
  for (const column of spec.skillIdColumns ?? []) handled.add(column);
  if (spec.crossOrg && spec.crossOrg !== 'drop') {
    for (const column of spec.crossOrg.null) handled.add(column);
  }
  return handled;
}

/** The COLUMN each declared JSON path starts at — `a.b[].c` → `a`. */
function jsonColumnsWithDeclaredPaths(table: string): Set<string> {
  const declared = (JSON_ID_PATHS as Record<string, readonly { path: string }[]>)[table] ?? [];
  return new Set(declared.map((entry) => entry.path.split(/[.[]/)[0]!));
}

/** Link columns of archived tables the archive carries as links only (rulings 403, 406). */
// Empty since 2.6b: `workshop_instructors.photo_url` was here until its upload route; now carried.
const URL_COLUMNS_NOT_CARRIED = new Set<string>([]);

describe('archive column coverage', () => {
  const { columns, jsonColumns } = buildMigrationSchema();

  it('resolves a meaningful set of remapped columns (sanity check on the registry)', () => {
    // The floor the source scan needed, kept: a registry that stopped exporting
    // its columns would otherwise make the assertions below scream about every
    // column, or — inverted — quietly stop testing anything at all.
    const shared = remappedColumnsFor('matches');
    expect(shared.has('event_id')).toBe(true);
    expect(shared.size).toBeGreaterThan(20);
    // Per-table declarations reach the set too, not just the shared sweep.
    expect(remappedColumnsFor('exchanges').has('corrected_exchange_id')).toBe(true);
    expect(remappedColumnsFor('referee_assignments').has('role')).toBe(true);
    expect(remappedColumnsFor('match_penalties').has('ruleset_id')).toBe(true);
    // …and do NOT leak onto a table that never declared them. This is the
    // false pass the global source scan was giving.
    expect(remappedColumnsFor('matches').has('corrected_exchange_id')).toBe(false);
  });

  it('pages every archived table in columns it has', () => {
    // A read is paged in `readOrderFor` (`id` unless declared). A table with no `id` that does not
    // declare its key 400s on every archive, so it is caught here, not at an organiser's download.
    const missing = [...ARCHIVE_COLLECTED_TABLES]
      .flatMap((table) =>
        readOrderFor(table as ArchiveTableName)
          .filter((column) => !columns.get(table)?.has(column))
          .map((column) => `${table}.${column}`),
      )
      .sort();
    expect(missing, 'declare the primary key as `readOrder` in archive.tables.ts').toEqual([]);
  });

  it('sees the archived tables in the replayed schema (sanity check on the replay)', () => {
    const missing = [...ARCHIVE_COLLECTED_TABLES].filter((table) => !columns.has(table)).sort();
    expect(missing, 'every archived table must exist in the migrations').toEqual([]);
    expect(jsonColumns.get('phases')?.has('config_json')).toBe(true);
  });

  it('every id-bearing column on an archived table is remapped or consciously not', () => {
    const unhandled: string[] = [];
    for (const table of [...ARCHIVE_COLLECTED_TABLES].sort()) {
      const declaredJsonColumns = jsonColumnsWithDeclaredPaths(table);
      const remapped = remappedColumnsFor(table);
      for (const column of [...(columns.get(table) ?? [])].sort()) {
        if (!/_id$|_ids$/.test(column)) continue;
        // A `*_ids` column is usually JSON, and is then handled by a declared
        // path rather than by the FK sweep.
        if (remapped.has(column) || declaredJsonColumns.has(column)) continue;
        if (FK_COLUMNS_NOT_REMAPPED.has(`${table}.${column}`)) continue;
        unhandled.push(`${table}.${column}`);
      }
    }

    expect(
      unhandled,
      `These id columns are on archived tables and nothing remaps them, so a ` +
        `restored copy keeps pointing at the SOURCE event's rows — with the FK ` +
        `satisfied, because those rows still exist. Add each to remapRow, or, if ` +
        `it names something outside the archive (an auth user, an org-level ` +
        `catalogue, an external system), to FK_COLUMNS_NOT_REMAPPED with the ` +
        `reason:\n` +
        unhandled.map((entry) => `  - ${entry}`).join('\n'),
    ).toEqual([]);
  });

  it('empties on restore every key to a row that is deleted with its Event (ruling 1274)', () => {
    // A table left out of the archive that names an Event or a Tournament loses its rows with
    // them. A carried row that kept a key to one restores into a row that no longer exists
    // (23503), or names the source Event's row: the restore empties it (`set`).
    const { references } = buildMigrationSchema();
    const deletedWithItsEvent = (table: string) =>
      ARCHIVE_EXCLUDED_TABLES.has(table) &&
      [...(references.get(table)?.values() ?? [])].some((to) =>
        ['events', 'tournaments'].includes(to.table),
      );
    const checked: string[] = [];
    const kept: string[] = [];
    for (const table of [...ARCHIVE_COLLECTED_TABLES].sort()) {
      for (const [column, to] of references.get(table) ?? []) {
        if (!deletedWithItsEvent(to.table)) continue;
        checked.push(`${table}.${column}`);
        if (ARCHIVE_TABLES[table]?.set?.[column] !== null) kept.push(`${table}.${column}`);
      }
    }
    expect(checked, 'sanity: the scan reaches the PIN tablet of a hit').toContain(
      'exchanges.staff_account_id',
    );
    expect(kept, 'add `set: { <column>: null }` to the table in archive.tables.ts').toEqual([]);
  });

  it('every JSON column on an archived table declares its ids or is declared id-free', () => {
    const unbucketed: string[] = [];
    for (const table of [...ARCHIVE_COLLECTED_TABLES].sort()) {
      const declaredJsonColumns = jsonColumnsWithDeclaredPaths(table);
      for (const column of [...(jsonColumns.get(table) ?? [])].sort()) {
        if (declaredJsonColumns.has(column)) continue;
        if (JSON_COLUMNS_WITHOUT_IDS.has(`${table}.${column}`)) continue;
        unbucketed.push(`${table}.${column}`);
      }
    }

    expect(
      unbucketed,
      `These JSON columns are on archived tables and nobody has said whether they ` +
        `hold ids. \`mapFk\` cannot see inside a JSON column, so any id in one ` +
        `survives a restore verbatim. Read what writes the column, then either add ` +
        `its paths to JSON_ID_PATHS or list it in JSON_COLUMNS_WITHOUT_IDS:\n` +
        unbucketed.map((entry) => `  - ${entry}`).join('\n'),
    ).toEqual([]);
  });

  it('every link column on an archived table is a carried image or consciously not', () => {
    const carried = new Set(ARCHIVE_IMAGE_COLUMNS.map((spec) => `${spec.table}.${spec.column}`));
    const unbucketed: string[] = [];
    for (const table of [...ARCHIVE_COLLECTED_TABLES].sort()) {
      for (const column of [...(columns.get(table) ?? [])].sort()) {
        if (!/_url$/.test(column)) continue;
        const name = `${table}.${column}`;
        if (!carried.has(name) && !URL_COLUMNS_NOT_CARRIED.has(name)) unbucketed.push(name);
      }
    }
    expect(carried.size, 'sanity: the carried list reaches this test').toBe(6);
    expect(
      [...URL_COLUMNS_NOT_CARRIED].filter((name) => carried.has(name)),
      'a link column is carried AND listed as not carried: one of the two lists is wrong',
    ).toEqual([]);
    expect(
      unbucketed,
      `These link columns are on archived tables and nobody has said whether they hold an ` +
        `image this server stores. If one does, a restore on another server shows a dead image. ` +
        `Add it to ARCHIVE_IMAGE_COLUMNS (archive-images.ts), or list it in ` +
        `URL_COLUMNS_NOT_CARRIED with the reason:\n` +
        unbucketed.map((entry) => `  - ${entry}`).join('\n'),
    ).toEqual([]);
  });

  it('the allowlists name real columns (guards against typos / dead entries)', () => {
    const stale = [
      ...JSON_COLUMNS_WITHOUT_IDS,
      ...FK_COLUMNS_NOT_REMAPPED,
      ...URL_COLUMNS_NOT_CARRIED,
      ...ARCHIVE_IMAGE_COLUMNS.map((spec) => `${spec.table}.${spec.column}`),
    ]
      .filter((entry) => {
        const [table, column] = entry.split('.') as [string, string];
        return !columns.get(table)?.has(column);
      })
      .sort();
    expect(stale, 'allowlist entries that no migration creates').toEqual([]);
  });
});
