/**
 * Undo and Redo of the day's plan (migration 0357), read from the migrations as one text: who may run
 * it, and its locks before its comparison. What a real database does with it, two presses at once
 * included, is `pnpm db:cascade-probe`'s (`scripts/lib/schedule-changes-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const SIGNATURE = 'public.apply_schedule_change(uuid, uuid, uuid, boolean)';

describe('schedule_changes (0357)', () => {
  it('turns RLS on, has no rule, and takes every write from the web roles', () => {
    expect(text).toContain('alter table public.schedule_changes enable row level security');
    expect(sql).not.toMatch(/create\s+policy[^;]*?\son\s+(?:public\.)?schedule_changes\b/i);
    expect(text).toContain(
      'revoke insert, update, delete on table public.schedule_changes from anon, authenticated, public',
    );
  });
});

describe('apply_schedule_change (0357)', () => {
  const body = functionStatement(sql, 'apply_schedule_change');

  it('is closed to the web roles, granted to the service role, and runs as its caller', () => {
    expect(text).toContain(
      `revoke execute on function ${SIGNATURE} from public, anon, authenticated`,
    );
    expect(text).toContain(`grant execute on function ${SIGNATURE} to service_role`);
    expect(body).toContain('security invoker');
    expect(body).toContain('set search_path = public, pg_catalog');
  });

  it('locks the change, the Event, its bars and its bouts before it compares or writes', () => {
    const steps = [
      'from public.schedule_changes where id = p_change',
      'from public.events where id = p_event for no key update',
      'from public.event_programme_blocks where id = any (bar_ids) order by id for update',
      'from public.matches where id = any (bout_ids) order by id for update',
      "'answer', 'gone'",
      "'answer', 'changed'",
      'delete from public.event_programme_blocks',
      'update public.matches',
      "'answer', 'done'",
    ].map((step) => {
      expect(body, step).toContain(step);
      return body.indexOf(step);
    });
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });
});
