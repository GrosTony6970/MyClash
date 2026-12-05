/**
 * The declared orders of a team Match (migration 0301, team Tournaments, slice 5 "blind line-up").
 *
 * The table is read as `match_lineups` is read: by anyone, for a bout of a public Event and a public
 * Tournament, once the server holds the pair (ruling 1252). Only the API writes it, through
 * `record_match_orders`, which no web role runs. Read from the migrations as one text: what 0301
 * wrote is still written, and a later migration that adds a second rule, a web write grant or a
 * grant of the function reds here. A later drop (the rule, RLS) does not: what the running database
 * holds is `pnpm db:rls-probe`'s (the seeded orders in VERDICTS and API_ONLY_WRITES) and
 * `pnpm db:cascade-probe`'s (the write, its keys and its deletes). The publication, the old row and
 * the function's posture are 0301's own DO block's.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, matches, routine } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const SIGNATURE = 'public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)';

/** The `create table … match_orders (…);` statement, flattened. */
function tableStatement(): string {
  const found = matches(
    sql,
    String.raw`create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?match_orders\s*\([\s\S]*?\);`,
  );
  expect(found).toHaveLength(1);
  return found[0]!.text;
}

describe('match_orders', () => {
  it('turns RLS on', () => {
    expect(text).toContain('alter table match_orders enable row level security');
  });

  it('has exactly one rule, a read rule for the public bout, with no club-member branch', () => {
    const policies = matches(
      sql,
      String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?match_orders\b[^;]*;`,
    );
    expect(policies).toHaveLength(1);
    const policy = policies[0]!.text;
    expect(policy).toContain(' for select ');
    expect(policy).toContain('where m.id = match_orders.match_id');
    expect(policy).toContain("e.status in ('published','running','completed')");
    expect(policy).toContain("t.status in ('published','running','completed')");
    expect(policy).not.toContain('is_org_member');
    expect(policy).not.toContain(' to ');
  });

  it('carries live updates: the old row on each change, and the publication, guarded', () => {
    // With no `public.` prefix: the realtime gate reads the first word of the name.
    expect(text).toContain('alter table match_orders replica identity full');
    const guarded = matches(sql, String.raw`do\s+\$\$[\s\S]*?\$\$`).filter((block) =>
      block.text.includes('alter publication supabase_realtime add table match_orders'),
    );
    expect(guarded).toHaveLength(1);
    expect(guarded[0]!.text).toContain("tablename = 'match_orders'");
  });

  it('gives no web role a write', () => {
    const grants = matches(
      sql,
      String.raw`grant\s+[^;]*?\son\s+(?:table\s+)?(?:public\.)?match_orders\b[^;]*;`,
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

  it('names a pair by its pad id on every row, and holds one live row per place and per number', () => {
    // Not unique: a pair has up to twenty rows.
    expect(tableStatement()).toContain('client_uuid uuid not null,');
    expect(text).toContain(
      'create unique index if not exists match_orders_place_key on match_orders (match_id, team_id, place) where not voided',
    );
    expect(text).toContain(
      'create unique index if not exists match_orders_position_key on match_orders (match_id, team_id, position) where not voided',
    );
  });

  it('every grant and revoke of record_match_orders: the service role only, the web roles by name', () => {
    const named = (verb: string) =>
      matches(sql, String.raw`${verb}\s+[^;]*?${routine('record_match_orders')}[^;]*;`).map(
        (statement) => statement.text,
      );
    expect(named('revoke')).toEqual([
      `revoke all on function ${SIGNATURE} from public;`,
      `revoke execute on function ${SIGNATURE} from anon, authenticated;`,
    ]);
    expect(named('grant')).toEqual([`grant execute on function ${SIGNATURE} to service_role;`]);
  });
});
