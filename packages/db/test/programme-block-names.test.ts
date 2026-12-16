/**
 * A programme block is named at display (S4, ruling 85, migration 0323).
 *
 * Suggest stores no name: a competition block is named from its Tournament, a bar from its kind
 * (`name_kind`). This test reads the migrations as text and asserts the final word on `label` and
 * the three CHECKs, so a later migration cannot quietly make the label required again (every
 * Suggest would then fail) or drop the rule that every block can be named. It cannot see the
 * running database: `pnpm db:migrations:replay` and a read of `pg_constraint` cover that.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(__dirname, '..', 'migrations');

function migrationsInOrder(): Array<{ file: string; sql: string }> {
  return readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort()
    .map((file) => ({
      file,
      sql: readFileSync(join(migrationsDir, file), 'utf8').replace(/--[^\n]*/g, ''),
    }));
}

/** The last migration whose body matches `pattern`, or null. */
function lastMatching(pattern: RegExp): string | null {
  let last: string | null = null;
  for (const { file, sql } of migrationsInOrder()) if (pattern.test(sql)) last = file;
  return last;
}

/** The last CHECK body a migration adds under `name`. */
function lastCheck(name: string): string | null {
  const added = new RegExp(`ADD\\s+CONSTRAINT\\s+${name}\\s+CHECK\\s*\\(([\\s\\S]*?)\\);`, 'gi');
  let body: string | null = null;
  for (const { sql } of migrationsInOrder()) {
    for (const hit of sql.matchAll(added)) body = (hit[1] ?? '').replace(/\s+/g, ' ').trim();
  }
  return body;
}

describe('event_programme_blocks names its blocks at display', () => {
  it('label may be null, and no later migration makes it required again', () => {
    const dropped = lastMatching(/ALTER\s+COLUMN\s+label\s+DROP\s+NOT\s+NULL/i);
    const required = lastMatching(/ALTER\s+COLUMN\s+label\s+SET\s+NOT\s+NULL/i);
    expect(dropped).toBe('0323_programme_block_display_name.sql');
    expect(required === null || required < dropped!).toBe(true);
  });

  it('name_kind is declared, with its four kinds', () => {
    expect(lastMatching(/ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+name_kind\s+text/i)).not.toBeNull();
    expect(lastCheck('event_programme_blocks_name_kind_known')).toBe(
      "name_kind IS NULL OR name_kind IN ('registration', 'referee_meeting', 'lunch', 'break')",
    );
  });

  it('a typed name is never blank, and every block can be named', () => {
    expect(lastCheck('event_programme_blocks_label_not_blank')).toBe(
      "label IS NULL OR btrim(label) <> ''",
    );
    expect(lastCheck('event_programme_blocks_named')).toBe(
      "label IS NOT NULL OR block_type = 'competition' OR name_kind IS NOT NULL",
    );
  });
});
