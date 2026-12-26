/**
 * The planner's save (migration 0356), read from the migrations as one text: who may run it, its locks
 * before its comparison, and the bars it may touch. What a real database does with it, two saves at
 * once included, is `pnpm db:cascade-probe`'s (`scripts/lib/save-programme-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const SIGNATURE = 'save_programme(uuid, jsonb, jsonb)';

describe('save_programme (0356)', () => {
  const body = functionStatement(sql, 'save_programme');

  it('is closed to the web roles, granted to the service role, and runs as its caller', () => {
    const text = flat(sql);
    expect(text).toContain(
      `revoke execute on function public.${SIGNATURE} from public, anon, authenticated`,
    );
    expect(text).toContain(`grant execute on function public.${SIGNATURE} to service_role`);
    expect(body).toContain('security invoker');
    expect(body).toContain('set search_path = public, pg_catalog');
  });

  it('locks the Event, then its bars, before it compares, and compares before it writes', () => {
    const steps = [
      'from public.events where id = p_event for no key update',
      'from public.event_programme_blocks where event_id = p_event order by id for update',
      "return 'changed'",
      'delete from public.event_programme_blocks',
      'insert into public.event_programme_blocks',
      "return 'saved'",
    ].map((step) => {
      expect(body, step).toContain(step);
      return body.indexOf(step);
    });
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it("writes no bar of another Event, and drops only the planner's own", () => {
    expect(body).toContain('where b.event_id = p_event; return');
    expect(body).toContain('b.id in (select s.id from jsonb_to_recordset(p_seen) as s(id uuid))');
  });
});
