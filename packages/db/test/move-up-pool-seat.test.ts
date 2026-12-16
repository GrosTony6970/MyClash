/**
 * Move-up (migration 0321, `move_up_pool_seat`; S2 part 3, decision 59), read from the migrations as
 * one text: who may run it, its lock, and the block that makes its two steps one. What a real
 * database does with it, two move-ups at once included, is `pnpm db:cascade-probe`'s
 * (`scripts/lib/pool-move-up-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const SIG = 'move_up_pool_seat(uuid, uuid, uuid, uuid, uuid)';

describe('an Upper seat goes to a Lower Fighter, and her seat to a reserve', () => {
  it('is closed to the web roles and granted to the service role', () => {
    expect(text).toContain(
      `revoke execute on function public.${SIG} from public, anon, authenticated`,
    );
    expect(text).toContain(`grant execute on function public.${SIG} to service_role`);
  });

  it('runs as its caller, its search_path pinned', () => {
    const body = functionStatement(sql, 'move_up_pool_seat');
    expect(body).toContain('security invoker');
    expect(body).toContain('set search_path = public, pg_catalog');
  });

  it("takes the round's lock before it reads a seat, and before its block", () => {
    const body = functionStatement(sql, 'move_up_pool_seat');
    const lock = body.indexOf("pg_advisory_xact_lock(hashtextextended('pool_rounds:'");
    const seat = body.indexOf('into out_tier');
    const block = body.indexOf(
      'answer := public.replace_pool_seat(p_phase, p_up, p_in, p_match_rules)',
    );
    expect(lock).toBeGreaterThan(0);
    expect(seat).toBeGreaterThan(lock);
    expect(block).toBeGreaterThan(seat);
  });

  it('catches its own refusal only: any other fault still fails the call', () => {
    const body = functionStatement(sql, 'move_up_pool_seat');
    // `functionStatement` reads the SQL lower-cased.
    expect(body).toContain("exception when sqlstate 'mu001' then");
    expect(body).not.toContain('when others');
  });
});
