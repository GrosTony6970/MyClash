/**
 * The gender of a Person is one of three values (migration 0305, team Tournaments slice 7b).
 *
 * The replay database is EMPTY when 0305 runs, so nothing but this text pins the two repairs: an
 * entry's value mapped by the spellings, every profile's gender cleared (ruling 1327), and the
 * NOTICE that counts them. Each must run after the lock and before the CHECKs, or a production
 * database with old free text stops at the CHECK (or keeps a gender the Fighter never set). What
 * the CHECKs refuse, and the spellings the function reads, are proved by 0305's own DO block on
 * every database; the API's copy of the spellings by `gender-spellings-sql-parity.test.ts`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const own = flat(
  readFileSync(join(__dirname, '..', 'migrations', '0305_gender_categories.sql'), 'utf8').replace(
    /--[^\n]*/g,
    '',
  ),
);

const LOCK = 'lock table public.persons, public.global_persons in access exclusive mode;';
const CREATE_TRIM =
  'create function pg_temp.gender_trim(p text) returns text language sql immutable';
const CREATE =
  'create function pg_temp.gender_category_of(p text) returns text language sql immutable';
const NOTICE =
  "raise notice '0305: % entries held a gender no spelling reads, now not said; % profiles had a gender the fighter never set, now cleared (ruling 1327)', unread, profiles;";
const MAP_ENTRIES =
  'update public.persons set gender_category = pg_temp.gender_category_of(gender_category) where gender_category is distinct from pg_temp.gender_category_of(gender_category);';
const CLEAR_PROFILES =
  'update public.global_persons set gender_category = null where gender_category is not null;';
const CHECKS = [
  "alter table public.persons add constraint persons_gender_category_known check (gender_category in ('woman', 'man', 'other'));",
  "alter table public.global_persons add constraint global_persons_gender_category_known check (gender_category in ('woman', 'man', 'other'));",
];
const DROP =
  'drop function pg_temp.gender_category_of(text); drop function pg_temp.gender_trim(text);';

/** Where `statement` sits in 0305, after checking it is there exactly once. */
function at(statement: string): number {
  expect(own.split(statement).length - 1, statement).toBe(1);
  return own.indexOf(statement);
}

describe('0305, the gender of a Person', () => {
  it('locks both tables in access exclusive mode as its first statement (Race 17)', () => {
    expect(own.startsWith(LOCK)).toBe(true);
  });

  it('makes the trim and the spellings temporary functions, and drops them as its last statements', () => {
    expect(at(CREATE_TRIM)).toBeGreaterThan(at(LOCK));
    expect(at(CREATE)).toBeGreaterThan(at(CREATE_TRIM));
    expect(own.endsWith(DROP)).toBe(true);
  });

  it('counts, maps the entries, then clears every profile, after the lock and before the CHECKs', () => {
    const statements = [LOCK, CREATE_TRIM, CREATE, NOTICE, MAP_ENTRIES, CLEAR_PROFILES, ...CHECKS];
    const order = [...statements, DROP].map(at);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('clears every profile: it maps none through the spellings (ruling 1327)', () => {
    expect(own).not.toMatch(/update public\.global_persons set gender_category = pg_temp/);
  });

  it('writes no rule and grants nothing: both tables stay closed', () => {
    expect(own).not.toMatch(/create policy/);
    expect(own).not.toMatch(/\bgrant\b/);
  });

  it.each(['persons_gender_category_known', 'global_persons_gender_category_known'])(
    'names %s in no later migration, so none drops it',
    (name) => {
      expect(matches(allSql(), `\\b${name}\\b`)).toHaveLength(2);
    },
  );
});
