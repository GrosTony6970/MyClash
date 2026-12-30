/**
 * Whether a club ruleset has draws in its Pools (migration 0373): on the row and on each published
 * version, and true for every ruleset stored before. Read from the migrations as one text.
 */
import { describe, expect, it } from 'vitest';
import { allSql, flat } from './migration-sql';

const text = flat(allSql());

describe('has_pool_draws', () => {
  it.each(['custom_rulesets', 'custom_ruleset_versions'])('is on %s, true by default', (table) => {
    expect(text).toContain(
      `alter table ${table} add column if not exists has_pool_draws boolean not null default true;`,
    );
  });

  it('is false on the row of the built-in with no draws', () => {
    expect(text).toContain(
      `update custom_rulesets set has_pool_draws = false where code = 'wessex_league_wins' and is_system;`,
    );
  });
});
