/**
 * The writes of a Pool's crew (migration 0336). Read from the migrations as one text: what each
 * function is asked and answers, that it looks before it writes, and who may call it. What a real
 * database does with them, over every start and state of the bouts, is `pnpm db:cascade-probe`'s
 * (`scripts/lib/referee-role-write-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, createOf, flat, functionStatement, lastIndex, routine } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const LOCK = "pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0))";
const FOUGHT = "('running', 'paused', 'completed'";

const inOrder = (body: string, steps: string[]) => {
  const at = steps.map((step) => body.indexOf(step));
  for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
};

describe('write_referee_role', () => {
  const body = functionStatement(sql, 'write_referee_role');

  it('takes its arguments and answers one word', () => {
    expect(body).toContain(
      'p_event_id uuid, p_role text, p_other_roles text[], p_pool_id uuid, p_match_ids uuid[], ' +
        'p_waiting_only boolean, p_person_id uuid, p_replaced_person_ids uuid[], ' +
        'p_seen_row_ids uuid[], p_conflicts jsonb) returns text',
    );
  });

  it('takes the lock, then looks, then writes', () => {
    inOrder(body, [
      LOCK,
      "return 'locked'",
      'for share',
      `not in ${FOUGHT}`,
      "return 'changed'",
      'delete from public.referee_assignments',
      'insert into public.referee_assignments',
    ]);
  });
});

describe('write_referee_role_through_lock (0365)', () => {
  const body = functionStatement(sql, 'write_referee_role_through_lock');

  it('opens the locked duties, writes, and locks them again, under one lock', () => {
    inOrder(body, [
      LOCK,
      // The update itself names the duties it opened: read before it, they could be another moment's.
      "set status = 'assigned' where r.event_id = p_event_id and r.status = 'confirmed' returning r.id",
      'into v_locked from opened o',
      'r.id <> all (v_locked)',
      'v_said := public.write_referee_role(',
      "set status = 'confirmed'",
      'return v_said',
    ]);
  });
});

describe('take_off_referees', () => {
  const body = functionStatement(sql, 'take_off_referees');

  it('takes the rows and answers what went and what stayed', () => {
    expect(body).toContain('p_event_id uuid, p_row_ids uuid[]) returns jsonb');
    expect(body).toContain(
      "jsonb_build_object('said', 'done', 'gone', v_gone, 'stayed', v_stayed)",
    );
  });

  it('takes the lock, then looks, then writes', () => {
    inOrder(body, [
      LOCK,
      "'said', 'locked'",
      'for share',
      `in ${FOUGHT}`,
      'perform public.spread_pool_referees',
      'delete from public.referee_assignments',
    ]);
  });
});

it('replace_match_referee_role, which wrote bout rows beside the Pool row, is gone (0337)', () => {
  const made = lastIndex(sql, createOf('replace_match_referee_role'));
  const dropped = lastIndex(
    sql,
    `drop\\s+function\\s+if\\s+exists\\s+public\\.replace_match_referee_role\\s*\\(uuid, text, uuid, uuid\\[\\], jsonb\\)`,
  );
  expect(made).toBeGreaterThan(-1);
  expect(dropped).toBeGreaterThan(made);
  expect(
    lastIndex(sql, `grant\\s+execute\\s+on\\s+${routine('replace_match_referee_role')}`),
  ).toBeLessThan(dropped);
});

it.each([
  'public.spread_pool_referees(uuid, uuid, text)',
  'public.write_referee_role(uuid, text, text[], uuid, uuid[], boolean, uuid, uuid[], uuid[], jsonb)',
  'public.take_off_referees(uuid, uuid[])',
])('only the service role may call %s, the public roles revoked by name', (signature) => {
  expect(text).toContain(`revoke all on function ${signature} from public`);
  expect(text).toContain(`revoke execute on function ${signature} from anon, authenticated`);
  expect(text).toContain(`grant execute on function ${signature} to service_role`);
  const name = /public\.(\w+)/.exec(signature)![1]!;
  expect(functionStatement(sql, name)).toContain(
    'security invoker set search_path = public, pg_catalog',
  );
});
