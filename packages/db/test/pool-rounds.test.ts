/**
 * A Tournament's format and a Pool phase's round (migration 0313). Read from the migrations as one
 * text: the shape checks, the one Pool phase per round, the two triggers and who may run them. What
 * a real database does with them, two writers at once included, is `pnpm db:cascade-probe`'s
 * (`scripts/lib/pool-rounds-probe.mjs`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement, triggerStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

describe('the stored format', () => {
  it('is null or an object of one, two or three pool rounds', () => {
    expect(text).toContain(
      'add constraint tournaments_format_shape check (format_json is null or (' +
        "jsonb_typeof(format_json) = 'object' and format_json ->> 'poolrounds' in ('1', '2', '3')))",
    );
  });

  // The team rule grew into `tournaments_team_format` (0322, `format-phases.test.ts`).
  it('gave a team Tournament one pool round, a CHECK 0322 replaced', () => {
    expect(text).toContain(
      'add constraint tournaments_team_one_pool_round check (' +
        "entrant_kind <> 'team' or coalesce(format_json ->> 'poolrounds', '1') = '1')",
    );
    expect(text).toContain(
      'alter table public.tournaments drop constraint if exists tournaments_team_one_pool_round;',
    );
  });
});

describe("a Pool phase's round", () => {
  it('is 1 to 3, and 1 for any other phase', () => {
    expect(text).toContain(
      'alter table public.phases add column if not exists round smallint not null default 1',
    );
    expect(text).toContain(
      'alter table public.phases add column if not exists drawn_at timestamptz',
    );
    expect(text).toContain(
      "add constraint phases_round_known check (round between 1 and 3 and (type = 'pool' or round = 1))",
    );
  });

  it('is held by one Pool phase per Tournament', () => {
    expect(text).toContain(
      'create unique index if not exists phases_one_pool_phase_per_round ' +
        "on public.phases (tournament_id, round) where type = 'pool'",
    );
  });
});

describe('phase_fits_entrant_kind', () => {
  const body = functionStatement(sql, 'phase_fits_entrant_kind');

  it("reads the Tournament's kind and format in one read, FOR SHARE", () => {
    expect(body).toContain(
      "select t.entrant_kind, t.format_json, coalesce((t.format_json ->> 'poolrounds')::integer, 1) " +
        'into v_kind, v_format, v_rounds from public.tournaments t where t.id = new.tournament_id for share;',
    );
  });

  // 0322 adds a phase outside the format, AFTER the team check: a team still hears the kind first.
  it('refuses, each by its name and in this order, a team bracket, a round above the format, a Swiss phase beside rounds, a phase outside the format', () => {
    const steps = [
      "if v_kind = 'team' and new.type in ('double_elim', 'swiss') then",
      "raise exception 'phase_fits_entrant_kind:",
      "if new.type = 'pool' and new.round > v_rounds then",
      "raise exception 'pool_round_above_format:",
      "if new.type = 'swiss' and v_rounds > 1 then",
      "raise exception 'swiss_with_pool_rounds:",
      'if new.type <> all(public.format_phase_types(v_format)) then',
      "raise exception 'phase_not_in_format:",
    ];
    const at = steps.map((step) => body.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('fires on a change of round too', () => {
    expect(triggerStatement(sql, 'phase_fits_entrant_kind')).toContain(
      'before insert or update of tournament_id, type, round on public.phases',
    );
  });
});

describe('format_fits_phases', () => {
  const body = functionStatement(sql, 'format_fits_phases');

  it('refuses a format below the highest Pool round, and several rounds beside a Swiss phase', () => {
    expect(body).toContain(
      "select max(p.round) into v_highest from public.phases p where p.tournament_id = new.id and p.type = 'pool';",
    );
    expect(body).toContain("if v_highest > v_rounds then raise exception 'format_below_rounds:");
    expect(body).toContain(
      "if v_rounds > 1 and exists (select 1 from public.phases p where p.tournament_id = new.id and p.type = 'swiss') then " +
        "raise exception 'swiss_with_pool_rounds:",
    );
  });

  it('fires only when the format changes', () => {
    expect(triggerStatement(sql, 'format_fits_phases')).toContain(
      'before update of format_json on public.tournaments for each row ' +
        'when (old.format_json is distinct from new.format_json)',
    );
  });
});

describe('who may run the two trigger functions', () => {
  it.each(['phase_fits_entrant_kind', 'format_fits_phases'])(
    '%s: SECURITY INVOKER, pinned, closed to the web roles',
    (name) => {
      expect(functionStatement(sql, name)).toContain(
        'security invoker set search_path = public, pg_catalog',
      );
      expect(text).toContain(
        `revoke execute on function public.${name}() from public, anon, authenticated`,
      );
      expect(text).toContain(`grant execute on function public.${name}() to service_role`);
    },
  );
});
