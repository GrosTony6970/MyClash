import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { COPIED_COLUMNS, NEVER_COPIED_COLUMNS } from './start-from';

const MIGRATIONS = join(__dirname, '../../../../../packages/db/migrations');

/** The columns `tournaments` has once every migration ran. */
function columnsOfTournaments(): string[] {
  const columns = new Set<string>();
  for (const file of readdirSync(MIGRATIONS).sort()) {
    const sql = readFileSync(join(MIGRATIONS, file), 'utf8').replace(/--.*$/gm, '');
    const made = sql.match(/create table if not exists tournaments \(([\s\S]*?)\n\);/i)?.[1] ?? '';
    for (const [, name] of made.matchAll(/^\s{2}([a-z_]+)\s/gm)) columns.add(name!);
    for (const [, change] of sql.matchAll(
      /alter\s+table\s+(?:only\s+|if\s+exists\s+)*(?:public\.)?tournaments\b([\s\S]*?);/gi,
    )) {
      const named = (verb: string, exists: string) =>
        change!.matchAll(new RegExp(`${verb}\\s+column\\s+(?:${exists}\\s+)?(\\w+)`, 'gi'));
      for (const [, name] of named('add', 'if\\s+not\\s+exists')) columns.add(name!);
      for (const [, name] of named('drop', 'if\\s+exists')) columns.delete(name!);
    }
  }
  return [...columns].sort();
}

/** A new setting of a Tournament says whether "Start from" copies it, or this is red (ruling 1886). */
it('says of every column of a Tournament whether it is copied, once', () => {
  expect([...COPIED_COLUMNS, ...NEVER_COPIED_COLUMNS].sort()).toEqual(columnsOfTournaments());
});
