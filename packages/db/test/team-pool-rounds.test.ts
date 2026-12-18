/**
 * Pool rounds for team Tournaments (migration 0327, slice 6 part 1, rulings 1427, 1430). Read from
 * the migrations as one text: the team CHECK without its round term, and the round writer's team
 * columns. What a real database does with them is `pnpm db:cascade-probe`'s
 * (`scripts/lib/pool-round-team-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);
const writer = functionStatement(sql, 'write_pool_round');

describe('tournaments_team_format (0327)', () => {
  it('keeps no Swiss start and no double elimination, and no longer one pool round', () => {
    const at = text.lastIndexOf('add constraint tournaments_team_format check');
    expect(at).toBeGreaterThan(-1);
    const check = text.slice(at, text.indexOf(';', at));
    expect(check).toContain("entrant_kind <> 'team' or");
    expect(check).toContain("coalesce(format_json ->> 'start', 'pools') in ('pools', 'none')");
    expect(check).toContain("coalesce(format_json ->> 'ending', 'single_elim') <> 'double_elim'");
    expect(check).not.toContain('poolrounds');
  });
});

describe('write_pool_round (0327)', () => {
  it("reads the Tournament's kind once", () => {
    expect(writer).toContain(
      "select entrant_kind = 'team' into team from public.tournaments where id = ph.tournament_id;",
    );
  });

  it('seats a team in a team Tournament, a Registration otherwise', () => {
    expect(writer).toContain(
      'insert into public.pool_members (pool_id, registration_id, team_id, seed) select the_pool, ' +
        'case when team then null else seat.value::uuid end, case when team then seat.value::uuid end,',
    );
  });

  it('writes both new bouts with the team columns in a team Tournament', () => {
    const sides =
      "case when team then null else (b ->> 'red')::uuid end, " +
      "case when team then null else (b ->> 'blue')::uuid end, " +
      "case when team then (b ->> 'red')::uuid end, case when team then (b ->> 'blue')::uuid end";
    expect(writer.split(sides).length - 1).toBe(2);
  });

  it('a prepared bout takes its teams in place in a team Tournament', () => {
    expect(writer).toContain(
      "red_team_id = case when team then coalesce((b ->> 'red')::uuid, red_team_id) else red_team_id end, " +
        "blue_team_id = case when team then coalesce((b ->> 'blue')::uuid, blue_team_id) else blue_team_id end",
    );
  });

  it('a bout had names when any of its four sides has one: such a bout is replaced', () => {
    expect(writer).toContain(
      'if p_draw is null or (old.red_registration_id is null and old.blue_registration_id is null ' +
        'and old.red_team_id is null and old.blue_team_id is null) then',
    );
  });
});
