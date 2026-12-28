/**
 * A voided bout is in no exchange statistic of a Tournament (migration 0361). The page left the bout
 * out of its bouts and kept its blows. This pins the LAST definition of each function.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migrationsDir = join(__dirname, '..', 'migrations');
const files = readdirSync(migrationsDir)
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .sort();

/** The last definition of a function, comments out, on one line. */
function lastDefinition(name: string): string {
  const opener = new RegExp(
    `create\\s+(or\\s+replace\\s+)?function\\s+(public\\.)?${name}\\s*\\(`,
    'i',
  );
  const definitions = files
    .map((file) => readFileSync(join(migrationsDir, file), 'utf8').replace(/--[^\n]*/g, ''))
    .filter((sql) => opener.test(sql))
    .map((sql) => {
      const start = sql.search(opener);
      return sql.slice(start, sql.indexOf('$$;', start));
    });
  return definitions.at(-1)!.replace(/\s+/g, ' ').toLowerCase();
}

describe.each([
  'fighter_exchange_stats',
  'fighter_blow_value_stats',
  'tournament_target_value_stats',
])('%s', (name) => {
  it('reads neither a voided exchange nor a voided bout', () => {
    const body = lastDefinition(name);
    expect(body).toContain('and e.voided = false');
    expect(body).toContain("and m.status <> 'voided'");
  });
});
