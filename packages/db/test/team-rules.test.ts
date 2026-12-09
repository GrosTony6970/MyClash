/**
 * Team rules (migration 0304, team Tournaments, slice 7a): the two new tables are closed, and the
 * roster write is made again with two more parameters.
 *
 * `team_member_ratings` and `team_rule_exceptions` have RLS on and NO rule: only the API reads and
 * writes them (hard rule 4). Read from the migrations as one text: a later migration that adds a
 * rule or a web grant on either goes red here. What the running database holds is 0304's own DO
 * block's, `pnpm db:rls-probe`'s (the two seeded rows hidden from anon, no web write) and
 * `pnpm db:cascade-probe`'s (`team-rules-probe.mjs`, `team-ratings-refresh-probe.mjs`).
 *
 * The roster write is read by `lastFunctionParams` (apps/api), which finds the FIRST
 * `create or replace function public.<name>(` of each file, comments included. So 0304 spells that
 * phrase once per function, in the statement itself, and names the five-parameter signature in
 * every comment, revoke and grant: 0298's three-parameter one is dropped.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches, routine } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const own = readFileSync(join(__dirname, '..', 'migrations', '0304_team_rules.sql'), 'utf8');
const ownText = flat(own.replace(/--[^\n]*/g, ''));
const TABLES = ['team_member_ratings', 'team_rule_exceptions'] as const;
const ROSTER = 'public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb)';
const REFRESH = 'public.refresh_team_member_ratings(uuid, jsonb)';
const RELEASE = 'public.release_person_team_rows(uuid)';

/** Each occurrence of `phrase` in the raw file, comments included, as the helper reads it. */
const occurrences = (phrase: string) => own.toLowerCase().split(phrase).length - 1;

describe('the two tables of team rules', () => {
  it.each(TABLES)('%s turns RLS on', (table) => {
    expect(text).toContain(`alter table public.${table} enable row level security`);
  });

  it.each(TABLES)('%s has no rule: closed, the API reads it', (table) => {
    const policies = matches(
      sql,
      String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?${table}\b[^;]*;`,
    );
    expect(policies).toEqual([]);
  });

  it.each(TABLES)('%s grants nothing to anyone', (table) => {
    const grants = matches(
      sql,
      String.raw`grant\s+[^;]*?\son\s+(?:table\s+)?(?:public\.)?${table}\b[^;]*;`,
    );
    expect(grants).toEqual([]);
  });

  it('revokes every write of both tables from both web roles and PUBLIC', () => {
    expect(ownText).toContain(
      'revoke insert, update, delete on table public.team_member_ratings, public.team_rule_exceptions from anon, authenticated, public;',
    );
  });

  it('holds team rules on the Tournament as a list, none by default', () => {
    expect(ownText).toContain(
      "alter table public.tournaments add column if not exists team_rules jsonb not null default '[]';",
    );
    expect(ownText).toContain(
      "add constraint tournaments_team_rules_is_list check (jsonb_typeof(team_rules) = 'array');",
    );
  });
});

describe('the roster write of 0304', () => {
  it('drops the three-parameter signature, then makes the write with two defaulted parameters', () => {
    const drop = ownText.indexOf(
      'drop function if exists public.replace_team_members(uuid, integer, jsonb);',
    );
    const create = ownText.indexOf(
      "create or replace function public.replace_team_members(p_team_id uuid, p_size integer, p_members jsonb, p_ratings jsonb default '[]'::jsonb, p_accepts jsonb default '[]'::jsonb)",
    );
    expect(drop).toBeGreaterThanOrEqual(0);
    expect(create).toBeGreaterThan(drop);
  });

  it.each(['replace_team_members', 'refresh_team_member_ratings', 'release_person_team_rows'])(
    'spells "create or replace function public.%s(" once, comments included',
    (name) => {
      expect(occurrences(`create or replace function public.${name}(`)).toBe(1);
    },
  );

  it('names the five-parameter signature in every comment, revoke and grant, never the old one', () => {
    const named = (verb: string) =>
      matches(
        own.replace(/--[^\n]*/g, ''),
        String.raw`${verb}\s+[^;]*?${routine('replace_team_members')}[^;]*;`,
      ).map((statement) => statement.text);
    expect(named('comment on')).toEqual([
      expect.stringMatching(
        /^comment on function public\.replace_team_members\(uuid, integer, jsonb, jsonb, jsonb\) is /,
      ),
    ]);
    expect(named('revoke')).toEqual([
      `revoke all on function ${ROSTER} from public;`,
      `revoke execute on function ${ROSTER} from anon, authenticated;`,
    ]);
    expect(named('grant')).toEqual([`grant execute on function ${ROSTER} to service_role;`]);
  });

  it('the refresh write: the service role only, the web roles revoked by name', () => {
    const named = (verb: string) =>
      matches(
        own.replace(/--[^\n]*/g, ''),
        String.raw`${verb}\s+[^;]*?${routine('refresh_team_member_ratings')}[^;]*;`,
      ).map((statement) => statement.text);
    expect(named('revoke')).toEqual([
      `revoke all on function ${REFRESH} from public;`,
      `revoke execute on function ${REFRESH} from anon, authenticated;`,
    ]);
    expect(named('grant')).toEqual([`grant execute on function ${REFRESH} to service_role;`]);
  });

  it("the force delete's release, made again: 0298's posture, and it deletes the Person's ratings", () => {
    const named = (verb: string) =>
      matches(
        own.replace(/--[^\n]*/g, ''),
        String.raw`${verb}\s+[^;]*?${routine('release_person_team_rows')}[^;]*;`,
      ).map((statement) => statement.text);
    expect(named('revoke')).toEqual([
      `revoke all on function ${RELEASE} from public;`,
      `revoke execute on function ${RELEASE} from anon, authenticated;`,
    ]);
    expect(named('grant')).toEqual([`grant execute on function ${RELEASE} to service_role;`]);
    expect(ownText).toContain(
      'delete from public.team_member_ratings where person_id = p_person_id; end; $$;',
    );
  });
});
