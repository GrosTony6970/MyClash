/**
 * Who is on the piste for each team of a Match (migration 0296, team Tournaments, slice 2a).
 *
 * The table is read as `match_protests` is read: by anyone, for a bout of a public Event and a
 * public Tournament. Only the API writes it. Live updates carry it. Read from the migrations as one
 * text: what 0296 wrote is still written, and a later migration that adds a second rule or a web
 * write grant reds here. A later drop (the rule, RLS) does not: what the running database holds is
 * `pnpm db:rls-probe`'s (the seeded line-ups in VERDICTS and API_ONLY_WRITES) and
 * `pnpm db:cascade-probe`'s (the write, its keys and its deletes). The publication and the old row
 * are 0296's own DO block's.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches } from './migration-sql';

const sql = allSql();
const text = flat(sql);

/** The `create table … match_lineups (…);` statement, flattened. */
function tableStatement(): string {
  const found = matches(
    sql,
    String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?match_lineups\s*\([\s\S]*?\);`,
  );
  expect(found).toHaveLength(1);
  return found[0]!.text;
}

describe('match_lineups', () => {
  it('turns RLS on', () => {
    expect(text).toContain('alter table match_lineups enable row level security');
  });

  it('has exactly one rule, a read rule for the public bout, with no club-member branch', () => {
    const policies = matches(
      sql,
      String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?match_lineups\b[^;]*;`,
    );
    expect(policies).toHaveLength(1);
    const policy = policies[0]!.text;
    expect(policy).toContain(' for select ');
    expect(policy).toContain("e.status in ('published','running','completed')");
    expect(policy).toContain("t.status in ('published','running','completed')");
    expect(policy).not.toContain('is_org_member');
    expect(policy).not.toContain(' to ');
  });

  it('carries live updates: the old row on each change, and the publication, guarded', () => {
    // With no `public.` prefix: the realtime gate reads the first word of the name.
    expect(text).toContain('alter table match_lineups replica identity full');
    const guarded = matches(sql, String.raw`do\s+\$\$[\s\S]*?\$\$`).filter((block) =>
      block.text.includes('alter publication supabase_realtime add table match_lineups'),
    );
    expect(guarded).toHaveLength(1);
    expect(guarded[0]!.text).toContain("tablename = 'match_lineups'");
  });

  it('gives no web role a write', () => {
    const grants = matches(
      sql,
      String.raw`grant\s+[^;]*?\son\s+(?:table\s+)?(?:public\.)?match_lineups\b[^;]*;`,
    );
    expect(grants.filter((grant) => /\b(insert|update|delete|all)\b/.test(grant.text))).toEqual([]);
  });

  it('lets every key follow its parent, but the Slot, checked at commit', () => {
    const keys = [...tableStatement().matchAll(/references ([a-z_]+)\s*\([a-z_]+\)[^,)]*/g)].map(
      (hit) => [hit[1], hit[0]] as const,
    );
    expect(keys.map(([table]) => table)).toEqual([
      'matches',
      'teams',
      'team_slots',
      'event_staff_accounts',
    ]);
    for (const [table, key] of keys)
      if (table === 'team_slots') expect(key).toMatch(/deferrable initially deferred\s*$/);
      else expect(key).toMatch(/on delete (cascade|set null)/);
  });

  // 0302 (slice 6, Call 15): the duel a pick is for, 1 to 10 and the extra one; null for a relay
  // row and an old pad.
  it('holds the duel of a row, null or 1 to 11, with no default', () => {
    const added = matches(
      sql,
      String.raw`alter\s+table\s+(?:public\.)?match_lineups\s+add\s+column[^;]*;`,
    );
    expect(added.map((statement) => statement.text)).toEqual([
      'alter table public.match_lineups add column if not exists duel smallint, add constraint match_lineups_duel_check check (duel between 1 and 11);',
    ]);
  });

  it('holds one row per pad id, and one live row per turn of a team in a Match', () => {
    expect(tableStatement()).toContain('client_uuid uuid not null unique');
    expect(text).toContain(
      'create unique index if not exists match_lineups_turn_key on match_lineups (match_id, team_id, turn) where not voided',
    );
  });
});
