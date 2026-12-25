/**
 * The writers of a pool round (migrations 0315 and 0353), read from the migrations as one text: who may
 * run them, their lock, and their answers. What a real database does with them, two writers at once
 * included, is `pnpm db:cascade-probe`'s (`scripts/lib/pool-round-draw-probe.mjs`, and
 * `pool-round-again-probe.mjs` for the same call sent twice).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

const SIGNATURES = [
  'prepare_pool_round(uuid, integer, jsonb, uuid)',
  'write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb, uuid, uuid)',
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

  // The same call sent again (ruling 1089): the first one drew the round, so `already_drawn` would come first.
  it('write_pool_round looks for its own write under its locks, before every other answer', () => {
    const body = functionStatement(sql, 'write_pool_round');
    const steps = [
      "pg_advisory_xact_lock(hashtextextended('pool_rounds:' ||",
      "config_json ->> 'drawwrite' as draw_write into ph from public.phases where id = p_phase and type = 'pool' for no key update;",
      "if p_write is not null and ph.draw_write = p_write::text then return 'done'; end if;",
      "return 'already_drawn'",
      "return 'not_over'",
      "return 'count_changed'",
      "return 'stale'",
      'delete from public.pools',
    ].map((step) => {
      expect(body, step).toContain(step);
      return body.indexOf(step);
    });
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('a draw stores its write and its history line together; a preparation stores neither', () => {
    const body = functionStatement(sql, 'write_pool_round');
    expect(body).toContain(
      "if p_draw is not null then update public.phases set drawn_at = now(), config_json = coalesce(config_json, '{}'::jsonb) || " +
        "jsonb_build_object('draw', p_draw, 'drawwrite', p_write) where id = p_phase; " +
        'insert into public.audit_log (actor_user_id, action, entity_type, entity_id, payload_json) ' +
        "values (p_actor, 'phase.pool_round_drawn', 'phase', p_phase::text, " +
        "jsonb_build_object('round', ph.round, 'again', ph.drawn_at is not null) || p_draw); end if;",
    );
    expect(body.split('insert into public.audit_log')).toHaveLength(2);
    expect(body.split('update public.phases')).toHaveLength(2);
  });

  it('a bout remade in its place keeps the mark of a hand (0355)', () => {
    expect(functionStatement(sql, 'write_pool_round')).toContain(
      'old.planned_duration_override_minutes, old.pinned)',
    );
  });

  it('write_pool_round is the one function of its name: the old signature is dropped', () => {
    expect(text).toContain(
      'drop function if exists public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb);',
    );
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
