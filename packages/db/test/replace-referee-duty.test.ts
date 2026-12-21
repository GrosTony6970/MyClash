/**
 * The swap of one referee duty and the record of what it did (migrations 0312, 0341). Read from the
 * migrations as one text: the checks the function makes before it writes, what the new rows carry,
 * and who may call it. What a real database does with it, two swaps at once included, is
 * `pnpm db:cascade-probe`'s (`scripts/lib/referee-duty-swap-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, matches } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const body = functionStatement(sql, 'replace_referee_duty');
const SIGNATURE = 'public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text, boolean)';

describe('replace_referee_duty', () => {
  it('takes its arguments and answers one word', () => {
    expect(body).toContain(
      'p_event_id uuid, p_row_ids uuid[], p_person_id uuid, p_seen_row_ids uuid[], ' +
        'p_cause text, p_unit_name text, p_no_place boolean) returns text',
    );
    expect(body).toContain('security invoker set search_path = public, pg_catalog');
  });

  it('takes the lock, then looks, then writes: every answer before the first write', () => {
    const steps = [
      "pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0))",
      "return 'gone'",
      "return 'stale'",
      'insert into public.referee_assignments',
      'delete from public.referee_assignments',
      'insert into public.referee_duty_changes',
      "return 'done'",
    ];
    const at = steps.map((step) => body.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it("gives the new rows the old rows' scope, role and status, as automatic ones", () => {
    expect(body).toContain(
      "select r.event_id, p_person_id, r.scope_type, r.pool_id, r.match_id, r.role, r.status, true, '[]'::jsonb",
    );
  });

  // Ruling 1075: the place left empty because no place takes the role says so, and is never given.
  it('stores no_place when no place takes the role, and refuses a person for such a role', () => {
    expect(body).toContain(
      "case when p_person_id is not null then 'replaced' when p_no_place then 'no_place' else 'empty' end",
    );
    expect(body.indexOf("raise exception 'no_place_with_person'")).toBeLessThan(
      body.indexOf('pg_advisory_xact_lock'),
    );
    expect(body.indexOf("raise exception 'no_place_with_person'")).toBeGreaterThan(-1);
    expect(text).toContain("check (outcome in ('replaced', 'empty', 'no_place', 'started'))");
    expect(text).toContain(
      'drop function public.replace_referee_duty(uuid, uuid[], uuid, uuid[], text, text)',
    );
  });

  it('only the service role may call it, the public roles revoked by name', () => {
    expect(text).toContain(`revoke all on function ${SIGNATURE} from public`);
    expect(text).toContain(`revoke execute on function ${SIGNATURE} from anon, authenticated`);
    expect(text).toContain(`grant execute on function ${SIGNATURE} to service_role`);
  });
});

describe('referee_duty_changes', () => {
  it('turns RLS on, has no rule, and takes every write from the web roles', () => {
    expect(text).toContain('alter table public.referee_duty_changes enable row level security');
    expect(
      matches(
        sql,
        String.raw`create\s+policy[^;]*?\son\s+(?:public\.)?referee_duty_changes\b[^;]*;`,
      ),
    ).toEqual([]);
    expect(text).toContain(
      'revoke insert, update, delete on table public.referee_duty_changes from anon, authenticated, public',
    );
  });

  it('stores one row per duty and outcome: a started duty found again is not stored again', () => {
    expect(text).toContain(
      'constraint referee_duty_changes_one_per_duty unique (first_row_id, outcome)',
    );
  });
});
