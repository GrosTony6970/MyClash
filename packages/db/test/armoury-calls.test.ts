/**
 * The Armoury call's tables (migration 0325, the multi-weapon team Tournament, slice 3): RLS on all
 * four, one read rule (on `match_weapons`, through the bout, as `match_orders`), no web grant, and
 * every key cascading.
 *
 * Read from the migrations as one text: a later migration that adds a rule or a web grant on any of
 * them goes red here. What the running database holds is 0325's own DO block's (the keys, the live
 * keys, RLS, the rule, the grants, the functions' posture), `pnpm db:rls-probe`'s (the seeded rows
 * anon sees and does not, no web write) and `pnpm db:cascade-probe`'s (`armoury-calls-probe.mjs`:
 * the writes, the refusals and the races).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const own = flat(
  readFileSync(join(__dirname, '..', 'migrations', '0325_armoury_calls.sql'), 'utf8').replace(
    /--[^\n]*/g,
    '',
  ),
);
const TABLES = ['armoury_calls', 'armoury_call_matches', 'armoury_rolls', 'match_weapons'] as const;
const CLOSED = ['armoury_calls', 'armoury_call_matches', 'armoury_rolls'] as const;

describe('the tables of the Armoury call', () => {
  it.each(TABLES)('%s turns RLS on', (table) => {
    expect(text).toContain(`alter table ${table} enable row level security`);
  });

  it.each(CLOSED)('%s has no rule: closed, the API reads it', (table) => {
    const policies = matches(
      sql,
      String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?${table}\b[^;]*;`,
    );
    expect(policies).toEqual([]);
  });

  it('match_weapons has one read rule, through its public bout', () => {
    const policies = matches(
      sql,
      String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?match_weapons\b[^;]*;`,
    );
    expect(policies.map((p) => p.text)).toEqual([
      expect.stringContaining(
        "create policy match_weapons_select on match_weapons for select using (exists (select 1 from matches m join phases p on p.id = m.phase_id join tournaments t on t.id = p.tournament_id join events e on e.id = t.event_id where m.id = match_weapons.match_id and e.status in ('published','running','completed') and t.status in ('published','running','completed')));",
      ),
    ]);
  });

  it.each(TABLES)('%s grants nothing to anyone', (table) => {
    const grants = matches(
      sql,
      String.raw`grant\s+[^;]*?\son\s+(?:table\s+)?(?:public\.)?${table}\b[^;]*;`,
    );
    expect(grants).toEqual([]);
  });

  it('cascades every key, so a delete of bouts that hold rolls is never refused (0237)', () => {
    for (const key of [
      'tournament_id uuid not null references tournaments (id) on delete cascade',
      'call_id uuid not null references armoury_calls (id) on delete cascade',
      'match_id uuid not null references matches (id) on delete cascade',
      'team_id uuid not null references teams (id) on delete cascade',
      'roll_id uuid not null references armoury_rolls (id) on delete cascade',
    ])
      expect(own).toContain(key);
    expect(matches(own, String.raw`references\s+\w+\s*\(id\)(?!\s+on\s+delete\s+cascade)`)).toEqual(
      [],
    );
  });

  it('holds one live call per bout and one live weapon per seat', () => {
    expect(own).toContain(
      'create unique index if not exists armoury_call_matches_live_key on armoury_call_matches (match_id) where not replaced;',
    );
    expect(own).toContain(
      'create unique index if not exists match_weapons_live_key on match_weapons (match_id, team_id, number) where not voided;',
    );
  });

  it('closes both writes to the web roles and opens them to the service role', () => {
    for (const signature of [
      'public.armoury_start_call(uuid, uuid[], boolean, uuid)',
      'public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)',
    ]) {
      expect(own).toContain(`revoke all on function ${signature} from public;`);
      expect(own).toContain(`revoke execute on function ${signature} from anon, authenticated;`);
      expect(own).toContain(`grant execute on function ${signature} to service_role;`);
    }
  });

  it('keeps the four tables out of the realtime publication', () => {
    expect(matches(sql, String.raw`add\s+table\s+(?:armoury_\w+|match_weapons)\b`)).toEqual([]);
  });
});
