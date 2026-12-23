/**
 * `platform_activity` hands the ops dashboard every figure of its Activity page (migration 0349,
 * operator rulings 1606 to 1613). It reads the `auth` schema, so it runs with its owner's rights,
 * and PostgREST serves every function of `public` at `/rpc/<name>`.
 *
 * This reads the migrations in order and pins the LAST definition on what the text can show: the
 * argument the API sends, the rights it runs with, an empty search path, the language that lets it
 * land before GoTrue's first boot, and every grant or revoke that names it. What it counts, and that
 * the web roles are refused, is proven on a replayed Postgres by `scripts/db-rls-probe.mjs`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const migrationsDir = join(__dirname, '..', 'migrations');
const NAME = 'platform_activity';
const SIGNATURE = `public.${NAME}(timestamptz)`;
const OPENER = new RegExp(`create\\s+or\\s+replace\\s+function\\s+public\\.${NAME}\\s*\\(`, 'i');
const NAMED = new RegExp(`\\b${NAME}\\b`);

const sqlOf = (file: string) =>
  readFileSync(join(migrationsDir, file), 'utf8').replace(/--[^\n]*/g, '');
const flat = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

const migrations = readdirSync(migrationsDir)
  .filter((name) => /^\d{4}_.+\.sql$/.test(name))
  .sort();
const defining = migrations.map((file) => OPENER.test(sqlOf(file))).lastIndexOf(true);

describe(`public.${NAME} (the ops dashboard's Activity page)`, () => {
  // The defining migration and every later one: a grant can come back in either.
  const sql = defining < 0 ? '' : flat(migrations.slice(defining).map(sqlOf).join('\n'));
  const start = sql.search(OPENER);
  const head = start < 0 ? '' : sql.slice(start, sql.indexOf('as $$', start));
  const statements = (verb: string) =>
    sql
      .split(';')
      .map((statement) => statement.trim())
      .filter((statement) => statement.startsWith(verb) && NAMED.test(statement));

  it('is defined by a migration, with the one argument the API sends', () => {
    expect(defining, `no migration defines public.${NAME}`).toBeGreaterThan(-1);
    expect(head).toContain(`public.${NAME}(p_now timestamptz) returns jsonb`);
  });

  it('is plpgsql: a sql body names auth.sessions before GoTrue has made it', () => {
    expect(head).toContain('language plpgsql');
  });

  it('runs with its owner’s rights, on names it spells out in full', () => {
    expect(head).toContain('security definer');
    expect(head).toContain("set search_path = ''");
  });

  it('every grant and revoke that names it: the service role only, the public roles by name', () => {
    expect(statements('revoke')).toEqual([
      `revoke all on function ${SIGNATURE} from public`,
      `revoke execute on function ${SIGNATURE} from anon, authenticated`,
    ]);
    expect(statements('grant')).toEqual([`grant execute on function ${SIGNATURE} to service_role`]);
    expect(statements('alter')).toEqual([]);
  });
});
