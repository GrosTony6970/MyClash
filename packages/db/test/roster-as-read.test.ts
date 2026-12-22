/**
 * The roster write that says what it read (migration 0342, `replace_team_members` with
 * `p_expected`): made again with one signature, its compare under the lock and before every other
 * check, both functions closed to the web roles.
 *
 * Read from the migration's text: what the running database holds is 0342's own DO block's (the
 * posture, one signature) and `pnpm db:cascade-probe`'s (`team-roster-expected-probe.mjs`: what is
 * refused, what passes, and the race).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const file = (name: string) =>
  flat(readFileSync(join(__dirname, '..', 'migrations', name), 'utf8').replace(/--[^\n]*/g, ''));
const own = file('0342_roster_as_read.sql');
const WRITE = 'public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb)';
const READ = 'public.team_roster_is(uuid, integer, jsonb)';

/** The write's body in a migration, between its dollar quotes. */
const bodyOf = (text: string) =>
  text.split('create or replace function public.replace_team_members(')[1]!.split('$$')[1]!;
const COMPARE = /if p_expected is not null .*? end if; /;

describe('the roster write of 0342', () => {
  it('drops the five-parameter signature, then makes the write with `p_expected`, null by default', () => {
    const drop = own.indexOf(
      'drop function if exists public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb);',
    );
    const create = own.indexOf(
      "p_accepts jsonb default '[]'::jsonb, p_expected jsonb default null)",
    );
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(drop);
  });

  it('compares under the lock and before every other check, and is 0304’s write but for that', () => {
    const body = bodyOf(own);
    const at = (text: string) => body.indexOf(text);
    expect(at('for update of tm;')).toBeGreaterThan(0);
    expect(at('team_changed:')).toBeGreaterThan(at('for update of tm;'));
    expect(at('team_member_gone:')).toBeGreaterThan(at('team_changed:'));
    expect(body.replace(COMPARE, '')).toBe(bodyOf(file('0304_team_rules.sql')));
  });

  it.each([WRITE, READ])('%s is closed to both web roles and open to the service role', (name) => {
    expect(own).toContain(`revoke all on function ${name} from public;`);
    expect(own).toContain(`revoke execute on function ${name} from anon, authenticated;`);
    expect(own).toContain(`grant execute on function ${name} to service_role;`);
  });

  it('no migration opens either to a web role', () => {
    expect(
      matches(
        allSql(),
        String.raw`grant\s+[^;]*?\b(?:team_roster_is|replace_team_members)\b[^;]*?\bto\s+[^;]*?\b(?:anon|authenticated|public)\b[^;]*;`,
      ),
    ).toEqual([]);
  });
});
