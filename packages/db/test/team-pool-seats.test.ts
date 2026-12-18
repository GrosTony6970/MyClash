/**
 * Reserves and "move up" for team Tournaments (migration 0328, slice 6 part 2, rulings 1427, 1430).
 * Read from the migrations as one text: each of the three seat writers finds a seat and its bouts in
 * both kinds of column, and takes a team of the Tournament that is in as a reserve. What a real
 * database does with them is `pnpm db:cascade-probe`'s (`scripts/lib/pool-seat-team-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const refusal = functionStatement(sql, 'pool_seat_replace_refusal');
const replace = functionStatement(sql, 'replace_pool_seat');
const moveUp = functionStatement(sql, 'move_up_pool_seat');

const FOUR = 'p_out in (red_registration_id, blue_registration_id, red_team_id, blue_team_id)';

describe('pool_seat_replace_refusal (0328)', () => {
  it("reads a team's bouts as a Fighter's", () => {
    expect(refusal).toContain(
      'p_out in (m.red_registration_id, m.blue_registration_id, m.red_team_id, m.blue_team_id)',
    );
  });
});

describe('replace_pool_seat (0328)', () => {
  it("locks a team's bouts as a Fighter's, then loops over them", () => {
    expect(replace).toContain(`where phase_id = p_phase and ${FOUR} for update`);
    expect(replace).toContain(
      `where phase_id = p_phase and ${FOUR} order by match_number_label, id`,
    );
  });

  it('finds the seat, and a reserve already seated, in both seat columns', () => {
    expect(replace).toContain(
      'where p.phase_id = p_phase and p_out in (pm.registration_id, pm.team_id)',
    );
    expect(replace).toContain(
      'where p.phase_id = p_phase and p_in in (pm.registration_id, pm.team_id)',
    );
  });

  it('takes a team of the Tournament that is in as a reserve', () => {
    expect(replace).toContain(
      'select 1 from public.teams t where t.id = p_in and t.tournament_id = ph.tournament_id and t.out_status is null',
    );
    expect(replace).toContain(
      "where r.id = p_in and r.tournament_id = ph.tournament_id and r.status in ('registered', 'checked_in')",
    );
  });

  it('swaps the leaver for the reserve in whichever side column holds it', () => {
    for (const column of [
      'red_registration_id',
      'blue_registration_id',
      'red_team_id',
      'blue_team_id',
    ]) {
      expect(replace).toContain(`case when old.${column} = p_out then p_in else old.${column} end`);
    }
    expect(replace).toContain(
      'set registration_id = case when registration_id = p_out then p_in else registration_id end, ' +
        'team_id = case when team_id = p_out then p_in else team_id end',
    );
  });
});

describe('move_up_pool_seat (0328)', () => {
  it('finds both seats in both seat columns', () => {
    expect(moveUp).toContain(
      'where p.phase_id = p_phase and p_out in (pm.registration_id, pm.team_id)',
    );
    expect(moveUp).toContain(
      'where p.phase_id = p_phase and p_up in (pm.registration_id, pm.team_id)',
    );
  });
});

describe('the grants after 0328', () => {
  it.each([
    'pool_seat_replace_refusal(uuid, uuid)',
    'replace_pool_seat(uuid, uuid, uuid, uuid)',
    'move_up_pool_seat(uuid, uuid, uuid, uuid, uuid)',
  ])('%s stays closed to the web roles, granted to the service role, as its caller', (sig) => {
    const name = sig.slice(0, sig.indexOf('('));
    const last = text.lastIndexOf(`create or replace function public.${name}(`);
    const after = text.slice(last);
    expect(after).toContain(
      `revoke execute on function public.${sig} from public, anon, authenticated`,
    );
    expect(after).toContain(`grant execute on function public.${sig} to service_role`);
    const body = functionStatement(sql, name);
    expect(body).toContain('security invoker');
    expect(body).toContain('set search_path = public, pg_catalog');
  });
});
