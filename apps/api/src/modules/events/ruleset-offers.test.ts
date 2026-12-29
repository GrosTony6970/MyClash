/**
 * What a ruleset does not offer is refused at every door that writes a Tournament's settings: the
 * draws of a Pool bout on "Wessex League (wins only)", which has none.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wessexDefaultConfig } from '@myclash/rulesets';
import type * as MatchRuleset from '../phases/match-ruleset';
import { seedHarness } from './create-tournament.fixtures';
import { assertRulesetOffers } from './ruleset-offers';
import {
  assertOrgRole,
  CLUB,
  expectedOf,
  FORK,
  harness,
  ON_CLUB_1_0_0,
  ON_TF_1_0_0,
  type Row,
} from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const WINS = 'Wessex_League_Wins';
const DRAW = { kind: 'draw' };
const EXTRA = { kind: 'extra_time', seconds: 60 };
const POOL_DRAW = { matchFormat: { levelAtTime: { pool: [DRAW] } } };

/** The start settings of wins only, with `format` in place of their own keys. */
function settings(format: Record<string, unknown> = {}): Record<string, unknown> {
  const { matchFormat } = wessexDefaultConfig(WINS);
  return { matchFormat: { ...matchFormat, ...format } };
}
const levels = (chains: Record<string, unknown>) =>
  settings({ levelAtTime: { ...wessexDefaultConfig(WINS).matchFormat.levelAtTime, ...chains } });

const REFUSED: Array<[string, Record<string, unknown>, string]> = [
  ['a draw at the end of a Pool bout', levels({ pool: [EXTRA, DRAW] }), 'level_pool_draw'],
  ['a draw at the end of a Swiss bout', levels({ swiss: [DRAW] }), 'level_pool_draw'],
  ['doubles that draw', settings({ maxDoubleHitOutcome: 'draw_zero_scores' }), 'doubles_pool_draw'],
  [
    'doubles that let a level board stand',
    settings({ maxDoubleHitOutcome: 'result_stands' }),
    'doubles_pool_draw',
  ],
  // The engine's own Pool chain is a draw, and that is what an absent format plays.
  ['no match format at all', {}, 'level_pool_draw'],
];

/** The body of the 400 `write` throws. */
function refusalOf(write: () => void): unknown {
  try {
    write();
  } catch (error) {
    return (error as { getResponse?: () => unknown }).getResponse?.();
  }
  return null;
}

describe('assertRulesetOffers', () => {
  it.each(REFUSED)('refuses %s where the ruleset has no draws', (_what, held, code) => {
    const offers = { hasPoolDraws: false, hasPerBout: true };
    expect(refusalOf(() => assertRulesetOffers(offers, held))).toMatchObject({ code });
  });

  it.each(REFUSED)('accepts %s where it has them', (_what, held) => {
    expect(() => assertRulesetOffers({ hasPoolDraws: true, hasPerBout: true }, held)).not.toThrow();
  });

  it('accepts what a new Tournament on wins only starts from', () => {
    const offers = { hasPoolDraws: false, hasPerBout: true };
    expect(() => assertRulesetOffers(offers, settings())).not.toThrow();
  });
});

describe('the switch that compares Pools of different sizes', () => {
  const ON = { rulesetConfig: { comparePerBout: true } };
  const onCode = (code: string, config: object): Row => ({
    ...ON_TF_1_0_0,
    ruleset_code: code,
    ruleset_config: config,
  });
  const ON_WESSEX = onCode('Wessex_League', wessexDefaultConfig('Wessex_League'));
  const refusal = { response: { code: 'per_bout_not_offered' }, status: 400 };

  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  it.each([
    ['a Wessex League ruleset', ON_WESSEX, {}],
    ['Wins only', onCode('Generic_PointsCap', {}), {}],
    ['a club formula', { ...ON_CLUB_1_0_0, ruleset_config: {} }, CLUB],
  ])('is stored on %s, on and off', async (_name, row, custom) => {
    const on = harness(row, custom);
    await on.svc.updateTournament('t1', ON as never, 'u1');
    expect(on.settings()).toEqual({ ...(row['ruleset_config'] as object), comparePerBout: true });
    const off = harness({ ...row, ruleset_config: on.settings() }, custom);
    await off.svc.updateTournament(
      't1',
      { rulesetConfig: { comparePerBout: false } } as never,
      'u1',
    );
    expect(off.settings()).toHaveProperty('comparePerBout', false);
  });

  it.each([
    ['TF_v1', ON_TF_1_0_0, {}],
    ['a "Customise" fork of it', onCode('custom_fork', {}), FORK],
  ])('is refused on %s, and nothing is written; off is no change', async (_name, row, custom) => {
    const h = harness(row, custom);
    await expect(h.svc.updateTournament('t1', ON as never, 'u1')).rejects.toMatchObject(refusal);
    expect(h.written()).toBeUndefined();
    const off = { rulesetConfig: { comparePerBout: false } };
    await expect(h.svc.updateTournament('t1', off as never, 'u1')).resolves.toBeDefined();
  });

  it('is refused by a create on TF_v1', async () => {
    const { svc, rulesetConfig } = seedHarness();
    const dto = { slug: 's', name: 'T', rulesetCode: 'TF_v1', ...ON };
    await expect(svc.createTournament('e1', dto as never, 'u1')).rejects.toMatchObject(refusal);
    expect(rulesetConfig()).toBeUndefined();
  });

  it('does not follow a move to TF_v1', async () => {
    const on = { ...wessexDefaultConfig('Wessex_League'), comparePerBout: true };
    const { svc, settings } = harness(onCode('Wessex_League', on));
    await svc.updateTournament('t1', { rulesetCode: 'TF_v1' } as never, 'u1');
    expect(settings()).toHaveProperty('winBonus');
    expect(settings()).not.toHaveProperty('comparePerBout');
  });
});

describe('a Pool draw on wins only', () => {
  const ON_WINS: Row = {
    ...ON_TF_1_0_0,
    ruleset_code: WINS,
    ruleset_config: wessexDefaultConfig(WINS),
  };
  const refusal = { response: { code: 'level_pool_draw' }, status: 400 };

  beforeEach(() => {
    vi.clearAllMocks();
    assertOrgRole.mockResolvedValue(undefined);
  });

  it('is refused by the create, and nothing is written', async () => {
    const { svc, rulesetConfig } = seedHarness();
    const dto = { slug: 's', name: 'T', rulesetCode: WINS, rulesetConfig: POOL_DRAW };
    await expect(svc.createTournament('e1', dto as never, 'u1')).rejects.toMatchObject(refusal);
    expect(rulesetConfig()).toBeUndefined();
  });

  it('is refused by a settings save, and nothing is written', async () => {
    const { svc, written } = harness(ON_WINS);
    const save = svc.updateTournament('t1', { rulesetConfig: POOL_DRAW } as never, 'u1');
    await expect(save).rejects.toMatchObject(refusal);
    expect(written()).toBeUndefined();
  });

  it('is refused beside a move to the ruleset, and nothing is written', async () => {
    const { svc, written } = harness();
    const move = { rulesetCode: WINS, rulesetConfig: POOL_DRAW };
    await expect(svc.updateTournament('t1', move as never, 'u1')).rejects.toMatchObject(refusal);
    expect(written()).toBeUndefined();
  });

  it('is refused by an audited re-pin whose ruleset row would start it with one', async () => {
    const row = { id: 'cr-w', code: WINS, is_system: true, tf_config: POOL_DRAW };
    const { svc, written } = harness(ON_TF_1_0_0, { rulesets: [row] });
    const dto = {
      rulesetCode: WINS,
      justification: 'The league plays its own rules from today.',
      confirm: 'sabre',
      expected: expectedOf(ON_TF_1_0_0),
    };
    const move = svc.repinTournamentRuleset('t1', dto as never, 'u1');
    await expect(move).rejects.toMatchObject(refusal);
    expect(written()).toBeUndefined();
  });
});
