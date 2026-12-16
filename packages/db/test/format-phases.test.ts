/**
 * A phase must be in its Tournament's format, and a format keeps the phases that exist (migration
 * 0322, S3). Read from the migrations as one text. What a real database does with each card is the
 * cascade probe's (`scripts/lib/format-cards-probe.mjs`, which reads the card fixture of
 * `@myclash/types`).
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat, functionStatement } from './migration-sql';

const sql = allSql();
const text = flat(sql);

describe('format_phase_types', () => {
  const body = functionStatement(sql, 'format_phase_types');

  it('is immutable, invoker, pinned, and closed to the web roles', () => {
    expect(body).toContain('immutable security invoker set search_path = public, pg_catalog');
    expect(text).toContain(
      'revoke execute on function public.format_phase_types(jsonb) from public, anon, authenticated',
    );
  });

  it('reads an absent start as Pools and an absent ending as single elimination', () => {
    expect(body).toContain("coalesce(p_format ->> 'start', 'pools') in ('pools', 'pools-swiss')");
    expect(body).toContain("coalesce(p_format ->> 'start', 'pools') in ('swiss', 'pools-swiss')");
    expect(body).toContain("nullif(coalesce(p_format ->> 'ending', 'single_elim'), 'none')");
  });
});

describe('format_fits_phases', () => {
  const body = functionStatement(sql, 'format_fits_phases');

  it('refuses, after its two 0313 checks, a format that drops a phase that exists', () => {
    const steps = [
      "raise exception 'format_below_rounds:",
      "raise exception 'swiss_with_pool_rounds:",
      'and p.type <> all(public.format_phase_types(new.format_json))',
      "raise exception 'format_drops_phase:",
    ];
    const at = steps.map((step) => body.indexOf(step));
    for (const [index, step] of steps.entries()) expect(at[index], step).toBeGreaterThan(-1);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
});

describe('the stored format, after 0322', () => {
  it('knows its start and ending, and two or three rounds only with Pools', () => {
    expect(text).toContain(
      "coalesce(format_json ->> 'start', 'pools') in ('pools', 'swiss', 'pools-swiss', 'none')",
    );
    expect(text).toContain(
      "coalesce(format_json ->> 'ending', 'single_elim') in ('none', 'single_elim', 'double_elim')",
    );
    expect(text).toContain(
      "(format_json ->> 'poolrounds' = '1' or coalesce(format_json ->> 'start', 'pools') = 'pools')",
    );
  });

  it('gives a team Tournament one round, no Swiss start and no double elimination', () => {
    const at = text.indexOf('add constraint tournaments_team_format check');
    expect(at).toBeGreaterThan(-1);
    const check = text.slice(at, text.indexOf(';', at));
    for (const rule of [
      "entrant_kind <> 'team' or",
      "coalesce(format_json ->> 'poolrounds', '1') = '1'",
      "and coalesce(format_json ->> 'start', 'pools') in ('pools', 'none')",
      "and coalesce(format_json ->> 'ending', 'single_elim') <> 'double_elim'",
    ]) {
      expect(check, rule).toContain(rule);
    }
  });
});
