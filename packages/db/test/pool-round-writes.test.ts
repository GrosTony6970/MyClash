/**
 * The writers of a pool round (migration 0315), read from the migrations as one text: who may run
 * them, their lock, and their answers. What a real database does with them, two writers at once
 * included, is `pnpm db:cascade-probe`'s (`scripts/lib/pool-round-draw-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

const SIGNATURES = [
  'prepare_pool_round(uuid, integer, jsonb, uuid)',
  'write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)',
  'renumber_prepared_rounds(uuid)',
];

describe('the writers of a pool round', () => {
  it.each(SIGNATURES)('%s is closed to the web roles and granted to the service role', (sig) => {
    expect(text).toContain(
      `revoke execute on function public.${sig} from public, anon, authenticated`,
    );
    expect(text).toContain(`grant execute on function public.${sig} to service_role`);
  });

  it.each(['prepare_pool_round', 'write_pool_round', 'renumber_prepared_rounds'])(
    '%s runs as its caller, its search_path pinned',
    (name) => {
      const body = functionStatement(sql, name);
      expect(body).toContain('security invoker');
      expect(body).toContain('set search_path = public, pg_catalog');
    },
  );

  it('write_pool_round locks the round, then its bouts, before it reads them', () => {
    const body = functionStatement(sql, 'write_pool_round');
    const phaseLock = body.indexOf('for no key update');
    const boutLock = body.indexOf('from public.matches where phase_id = p_phase for update');
    const read = body.indexOf('into now_pools');
    expect(phaseLock).toBeGreaterThan(0);
    expect(boutLock).toBeGreaterThan(phaseLock);
    expect(read).toBeGreaterThan(boutLock);
    expect(body).toContain("return 'already_drawn'");
    expect(body).toContain("return 'stale'");
    expect(body).toContain('perform public.renumber_prepared_rounds(ph.tournament_id)');
  });

  it.each(['write_pool_round', 'renumber_prepared_rounds'])(
    "%s takes the Tournament's round lock before any row lock (0318): two writers queue",
    (name) => {
      const body = functionStatement(sql, name);
      const roundLock = body.indexOf("pg_advisory_xact_lock(hashtextextended('pool_rounds:' ||");
      expect(roundLock).toBeGreaterThan(0);
      expect(body.indexOf('for no key update')).toBeGreaterThan(roundLock);
    },
  );

  it('renumber_prepared_rounds goes on after the highest number before, and leaves a drawn round', () => {
    const body = functionStatement(sql, 'renumber_prepared_rounds');
    expect(body).toContain('if ph.round > 1 and ph.drawn_at is null then');
    expect(body).toContain('select max(sort_order) + 1 from public.pools where phase_id = ph.id');
  });
});
