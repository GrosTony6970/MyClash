/**
 * Somebody taken off the Event's referee list (migration 0339). Read from the migrations as one text:
 * what the function is asked and answers, that it looks before it writes, and who may call it. What a
 * real database does with it is `pnpm db:cascade-probe`'s (`scripts/lib/referee-off-list-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const SIGNATURE = 'public.remove_event_referee(uuid, uuid)';

describe('remove_event_referee', () => {
  const body = functionStatement(sql, 'remove_event_referee');

  it('takes the Event and the person, and answers one word', () => {
    expect(body).toContain('p_event_id uuid, p_person_id uuid) returns text');
  });

  it('takes the lock, then looks, then writes', () => {
    const steps = [
      "pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0))",
      'for share',
      "in ('running', 'paused', 'completed')",
      "return 'has_refereed'",
      "return 'locked'",
      'delete from public.referee_assignments',
      'delete from public.event_referees',
      "return 'done'",
    ];
    const at = steps.map((step) => body.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('only the service role may call it, the public roles revoked by name', () => {
    expect(text).toContain(`revoke all on function ${SIGNATURE} from public`);
    expect(text).toContain(`revoke execute on function ${SIGNATURE} from anon, authenticated`);
    expect(text).toContain(`grant execute on function ${SIGNATURE} to service_role`);
    expect(body).toContain('security invoker set search_path = public, pg_catalog');
  });
});
