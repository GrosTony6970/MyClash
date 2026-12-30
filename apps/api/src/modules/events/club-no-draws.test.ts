/**
 * A Tournament on a club ruleset with no draws in its Pools (`has_pool_draws`, 0373): what it starts
 * from, and the draws it refuses. Version 1.0.0 has draws and 1.0.1 has none, so a read of the wrong
 * one shows. Its double-hit penalty counts bout by bout, which TF_v1's settings schema refuses.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { RulesetResolver } from '../matches/ruleset-resolver.service';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { resolveRulesetConfigDefaults, resolveRulesetGrammar } from './ruleset-defaults';
import { assertOrgRole, CLUB, harness, ON_CLUB_1_0_0, ON_TF_1_0_0 } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const PER_BOUT = { double_penalty_formula: { perBout: 'floor(n/2)' } };
const [first, second] = CLUB.versions;
const NO_DRAWS = {
  rulesets: CLUB.rulesets.map((row) => ({ ...row, ...PER_BOUT, has_pool_draws: true })),
  versions: [
    { ...first!, ...PER_BOUT, has_pool_draws: true },
    { ...second!, ...PER_BOUT, has_pool_draws: false },
  ],
};
const SUDDEN_DEATH = [{ kind: 'sudden_death' }];
const POOL_DRAW = { matchFormat: { levelAtTime: { pool: [{ kind: 'draw' }] } } };

const database = () =>
  mockSupabase({
    custom_rulesets: { rows: NO_DRAWS.rulesets },
    custom_ruleset_versions: { rows: NO_DRAWS.versions },
  }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('what the version asked says', () => {
  it('is asked of the row and of the version: the double answers a column nobody named', async () => {
    const db = mockSupabase({
      custom_rulesets: { rows: NO_DRAWS.rulesets },
      custom_ruleset_versions: { rows: NO_DRAWS.versions },
    });
    await resolveRulesetGrammar(db as never, createRulesetRegistry(), 'custom_club', '1.0.1');
    for (const table of ['custom_rulesets', 'custom_ruleset_versions']) {
      expect(selectsFor(db.from, table)).toEqual([expect.stringContaining('has_pool_draws')]);
    }
  });

  it.each([
    ['1.0.0', true],
    ['1.0.1', false],
  ])('%s has draws: %s, for the settings and for the scorer', async (version, hasPoolDraws) => {
    const registry = createRulesetRegistry();
    const grammar = await resolveRulesetGrammar(database(), registry, 'custom_club', version);
    expect(grammar.hasPoolDraws).toBe(hasPoolDraws);
    const ruleset = await new RulesetResolver(database(), registry).resolve('custom_club', version);
    expect(ruleset?.metadata?.hasPoolDraws).toBe(hasPoolDraws);
  });

  it('starts a Pool bout level at time on sudden death only where there is no draw', async () => {
    const start = (version: string) =>
      resolveRulesetConfigDefaults(database(), 'custom_club', version);
    expect(await start('1.0.0')).toEqual({ matchFormat: first!.match_format_defaults });
    expect(await start('1.0.1')).toEqual({
      matchFormat: { ...second!.match_format_defaults, levelAtTime: { pool: SUDDEN_DEATH } },
    });
  });
});

describe('a Tournament on it', () => {
  const ON_1_0_1 = { ...ON_CLUB_1_0_0, ruleset_version: '1.0.1' };
  const refusal = { response: { code: 'level_pool_draw' }, status: 400 };

  it('takes its start and a setting sent with the move, its per-bout penalty in the way of none', async () => {
    const { svc, settings } = harness(ON_TF_1_0_0, NO_DRAWS);
    const move = {
      rulesetCode: 'custom_club',
      rulesetVersion: '1.0.1',
      rulesetConfig: { matchFormat: { pointCap: 8 } },
    };
    await svc.updateTournament('t1', move as never, 'u1');
    const { matchFormat } = settings() as { matchFormat: Record<string, unknown> };
    expect(matchFormat).toMatchObject({ pointCap: 8, levelAtTime: { pool: SUDDEN_DEATH } });
    expect(settings()).not.toHaveProperty('doublePenaltyFormula');
  });

  it('refuses a Pool draw, and nothing is written; the version with draws takes it', async () => {
    const start = { matchFormat: { levelAtTime: { pool: SUDDEN_DEATH } } };
    const without = harness({ ...ON_1_0_1, ruleset_config: start }, NO_DRAWS);
    const save = { rulesetConfig: POOL_DRAW } as never;
    await expect(without.svc.updateTournament('t1', save, 'u1')).rejects.toMatchObject(refusal);
    expect(without.written()).toBeUndefined();
    const withDraws = harness({ ...ON_CLUB_1_0_0, ruleset_config: start }, NO_DRAWS);
    await withDraws.svc.updateTournament('t1', save, 'u1');
    expect(withDraws.settings()).toMatchObject(POOL_DRAW);
  });
});
