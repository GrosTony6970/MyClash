/**
 * The Armoury's stock (migration 0324, the multi-weapon team Tournament, slice 2): one column of
 * the Tournament and two checks, nothing else.
 *
 * Read from the migrations as text: this pins what 0324 writes, and that no other migration adds
 * the column. What the running database holds is 0324's own DO block's (the column, both checks'
 * deparsed text and their answers), and `pnpm db:rls-probe`'s: its check 1 reads every column anon
 * may read, and checks 5 and 20 hold that no web role writes `tournaments`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const own = flat(
  readFileSync(join(__dirname, '..', 'migrations', '0324_armoury_stock.sql'), 'utf8').replace(
    /--[^\n]*/g,
    '',
  ),
);

describe('the Armoury on the Tournament (0324)', () => {
  it('adds a nullable list column: null is "no Armoury"', () => {
    expect(own).toContain('alter table public.tournaments add column if not exists armoury jsonb;');
  });

  it('holds the shape: no Armoury, or 1 to 20 weapon types', () => {
    expect(own).toContain(
      "add constraint tournaments_armoury_shape check (armoury is null or case when jsonb_typeof(armoury) = 'array' then jsonb_array_length(armoury) between 1 and 20 else false end);",
    );
  });

  it('refuses an Armoury beside a weapon per seat', () => {
    expect(own).toContain(
      'add constraint tournaments_one_weapon_source check (armoury is null or cardinality(array_remove(seat_weapons, null)) = 0);',
    );
  });

  it('adds no rule and no grant', () => {
    expect(matches(own, String.raw`create\s+policy[^;]*;`)).toEqual([]);
    expect(matches(own, String.raw`\bgrant\s+[^;]*;`)).toEqual([]);
  });

  it('is the only migration that adds the column', () => {
    expect(
      matches(allSql(), String.raw`add\s+column\s+if\s+not\s+exists\s+armoury\b`),
    ).toHaveLength(1);
  });
});
