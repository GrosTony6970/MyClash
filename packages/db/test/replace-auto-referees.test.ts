/**
 * What auto-assign writes (migration 0338). Read from the migrations as one text: what the function is
 * asked and answers, that it looks before it writes, and who may call it. What a real database does
 * with it is `pnpm db:cascade-probe`'s (`scripts/lib/referee-auto-assign-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const SIGNATURE = 'public.replace_auto_referees(uuid, uuid[], uuid[], uuid[], jsonb)';

describe('replace_auto_referees', () => {
  const body = functionStatement(sql, 'replace_auto_referees');

  it('takes its arguments and answers one word', () => {
    expect(body).toContain(
      'p_event_id uuid, p_seen_row_ids uuid[], p_waiting_match_ids uuid[], ' +
        'p_replaced_row_ids uuid[], p_rows jsonb ) returns text',
    );
  });

  it('takes the lock, then looks, then writes', () => {
    const steps = [
      "pg_advisory_xact_lock(hashtextextended('referee-duties:' || p_event_id::text, 0))",
      "return 'locked'",
      "return 'stale'",
      'for share',
      "not in ('running', 'paused', 'completed', 'voided')",
      "return 'changed'",
      'delete from public.referee_assignments',
      'perform public.spread_pool_referees',
      'insert into public.referee_assignments',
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
