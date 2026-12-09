/**
 * The spellings of a gender, in the database and in the code, are one list (Call 48).
 *
 * Migration 0305 mapped the free text stored before 7b through its own copy of the spellings
 * (`pg_temp.gender_category_of`); the API reads a CSV cell and an older archive through
 * `GENDER_SPELLINGS`. Story: a spelling added to the TS list only is read in a CSV, but 0305 had
 * already nulled the same word in the old data: one organiser's "Dames" stays, another's is gone.
 * This reads 0305's function, takes each `in (…) then '<value>'` list, and holds it equal to the
 * code's list of that value.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENDER_SPELLINGS } from './gender-category';

const MIGRATION = path.resolve(
  __dirname,
  '../../../../../packages/db/migrations/0305_gender_categories.sql',
);
const LIST = /in\s*\(([^)]*)\)\s*then\s*'([a-z]+)'/giu;

/** The spellings of each value in the `gender_category_of` function of `sql`. */
function sqlSpellings(sql: string): Record<string, string[]> {
  const body = /create function pg_temp\.gender_category_of[\s\S]*?\$\$([\s\S]*?)\$\$/iu.exec(
    sql.replace(/--[^\n]*/gu, ''),
  )?.[1];
  if (body === undefined) throw new Error('0305 holds no gender_category_of function');
  return Object.fromEntries(
    [...body.matchAll(LIST)].map((hit) => [
      hit[2]!,
      [...hit[1]!.matchAll(/'([^']*)'/gu)].map((spelling) => spelling[1]!),
    ]),
  );
}

describe('the spellings of a gender (Call 48)', () => {
  const sql = sqlSpellings(readFileSync(MIGRATION, 'utf8'));

  it('0305 names the three values, and no other', () => {
    expect(Object.keys(sql).sort()).toEqual(Object.keys(GENDER_SPELLINGS).sort());
  });

  it.each(Object.entries(GENDER_SPELLINGS))('0305 spells %s as the code does', (value, list) => {
    expect([...(sql[value] ?? [])].sort()).toEqual([...list].sort());
  });
});

/** The characters 0305's `gender_trim` strips: its `btrim(p, E'…')` set, with its escapes read. */
function sqlTrimSet(sql: string): string[] {
  const set = /create function pg_temp\.gender_trim[\s\S]*?btrim\(p, E'([^']*)'\)/iu.exec(sql)?.[1];
  if (set === undefined) throw new Error('0305 holds no gender_trim function');
  const ESCAPES: Record<string, string> = { t: '\t', n: '\n', f: '\f', r: '\r' };
  const read = set.replace(/\\(u[0-9a-f]{4}|[tnfr])/giu, (_, esc: string) =>
    esc.length === 1 ? ESCAPES[esc]! : String.fromCharCode(Number.parseInt(esc.slice(1), 16)),
  );
  return [...read].sort();
}

describe('the trim of a gender (part 1 m3)', () => {
  // Story: an old entry said "F" and a tab, pasted from a spreadsheet. `btrim(p)` strips spaces
  // only, so 0305 nulled it, while an old archive holding the same text restores as `woman`.
  it('0305 strips exactly what JS `trim()` strips, as `genderCategoryOf` reads', () => {
    const jsTrim = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code))
      .filter((ch) => ch.trim() === '')
      .sort();
    expect(sqlTrimSet(readFileSync(MIGRATION, 'utf8'))).toEqual(jsTrim);
  });
});

describe('the reader of the SQL lists', () => {
  it('reads each list with the value it maps to, across lines', () => {
    const sql = `create function pg_temp.gender_category_of(p text) returns text as $$
      select case when lower(btrim(p)) in ('f',
        'dames') then 'woman' when lower(btrim(p)) in ('x') then 'other' else null end $$;`;
    expect(sqlSpellings(sql)).toEqual({ woman: ['f', 'dames'], other: ['x'] });
  });
});
