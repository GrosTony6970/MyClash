/**
 * A reserve takes a seat of a pool round (migration 0316), read from the migrations as one text: who
 * may run its two functions, the writer's locks, and its answers. What a real database does with
 * them, two writers at once included, is `pnpm db:cascade-probe`'s
 * (`scripts/lib/pool-seat-reserve-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

const SIGNATURES = [
  'pool_seat_replace_refusal(uuid, uuid)',
  'replace_pool_seat(uuid, uuid, uuid, uuid)',
];

describe('a reserve takes a seat of a pool round', () => {
  it.each(SIGNATURES)('%s is closed to the web roles and granted to the service role', (sig) => {
    expect(text).toContain(
      `revoke execute on function public.${sig} from public, anon, authenticated`,
    );
    expect(text).toContain(`grant execute on function public.${sig} to service_role`);
  });

  it.each(['pool_seat_replace_refusal', 'replace_pool_seat'])(
    '%s runs as its caller, its search_path pinned',
    (name) => {
      const body = functionStatement(sql, name);
      expect(body).toContain('security invoker');
      expect(body).toContain('set search_path = public, pg_catalog');
    },
  );

  it('replace_pool_seat locks the round, then her bouts, before it reads her seat', () => {
    const body = functionStatement(sql, 'replace_pool_seat');
    const phaseLock = body.indexOf('for no key update');
    const boutLock = body.indexOf(
      // Both kinds of side since 0328 (a team's seat too).
      'where phase_id = p_phase and p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id) for update',
    );
    const seat = body.indexOf('into seat_id');
    const refusal = body.indexOf('refusal := public.pool_seat_replace_refusal(p_phase, p_out)');
    expect(phaseLock).toBeGreaterThan(0);
    expect(boutLock).toBeGreaterThan(phaseLock);
    expect(seat).toBeGreaterThan(boutLock);
    expect(refusal).toBeGreaterThan(seat);
    for (const answer of ['gone', 'taken', 'done']) expect(body).toContain(`return '${answer}'`);
  });

  it('the new bout keeps the mark of a hand, as it keeps the piste and the time (0355)', () => {
    const body = functionStatement(sql, 'replace_pool_seat');
    expect(body).toContain(
      'old.lice_id, old.scheduled_at, old.planned_duration_override_minutes, old.pinned)',
    );
  });

  it('a forfeit MyClash made is no refusal; one by hand, or a card not voided, is', () => {
    const body = functionStatement(sql, 'pool_seat_replace_refusal');
    expect(body).toContain('when exists (select 1 from live where not live.auto_created)');
    expect(body).toContain('where c.match_id in (select id from hers) and not c.voided');
    expect(body).toContain("then 'started'");
    expect(body).toContain("then 'forfeit_recorded'");
  });
});
