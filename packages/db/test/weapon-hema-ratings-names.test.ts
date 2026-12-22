/**
 * Each weapon of the catalogue holds the names HEMA Ratings writes it by (migration 0342).
 *
 * This reads the migrations in order and asserts the LAST word on the column and on each seed, so a
 * later migration that drops the column, lets it be empty of a value, or seeds other names reds here.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const migrationsDir = join(__dirname, '..', 'migrations');

const statements = readdirSync(migrationsDir)
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .sort()
  .map((file) => readFileSync(join(migrationsDir, file), 'utf8').replace(/--[^\n]*/g, ''))
  .join('\n')
  .split(';')
  .map((text) => text.replace(/\s+/g, ' ').trim())
  // One spelling of the table, with its schema or without it.
  .map((text) => text.replace(/^(alter table|update) public\./i, '$1 '))
  .filter((text) => text !== '');

const last = (match: (statement: string) => boolean) => statements.filter(match).at(-1);

describe('weapon_catalog.hema_ratings_names', () => {
  it('is a list of texts, empty by default and never null', () => {
    expect(
      last(
        (s) => /^alter table weapon_catalog /i.test(s) && s.includes('hema_ratings_names'),
      )?.toLowerCase(),
    ).toBe("alter table weapon_catalog add column hema_ratings_names text[] not null default '{}'");
  });

  it.each([
    ['longsword', '{Longsword}'],
    ['sabre', '{Sabre}'],
    ['rapier', '{Single Rapier}'],
    ['rapier-dagger', '{Rapier and Dagger}'],
    ['sword-buckler', '{Sword and Buckler,Arming Sword & Buckler}'],
    ['sidesword', '{Sidesword,Single Sidesword}'],
  ])('%s starts as %s', (slug, names) => {
    expect(
      last(
        (s) =>
          /^update weapon_catalog set hema_ratings_names /i.test(s) &&
          s.endsWith(`where slug = '${slug}'`),
      ),
    ).toBe(`update weapon_catalog set hema_ratings_names = '${names}' where slug = '${slug}'`);
  });
});
