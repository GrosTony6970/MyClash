/**
 * A new Tournament and a club ruleset's swap rule (slice 3 plan, calls 3 and 8; ruling 1288). The
 * club's rule seeds the Tournament (`settingsOfSeed`). The create is judged under the kind it
 * writes: a team Tournament is refused a points rule on venues, an individual one never is.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { assertOrgRole, seedHarness } from './create-tournament.fixtures';

const POINTS = { count: 'points', every: 5, who: 'together' };

/** A club formula ruleset whose own format holds a points rule. */
const CLUB_WITH_RULE = {
  customRow: {
    is_system: false,
    base_code: null,
    tf_config: null,
    match_format_defaults: { teamSwap: POINTS },
    double_penalty_formula: null,
    targets: [{ name: 'Hit', value: 1 }],
    has_afterblow: false,
    afterblow_mode: null,
    afterblow_valuation: null,
  },
};

const create = (over: Record<string, unknown>) =>
  ({
    slug: 's',
    name: 'T',
    rulesetCode: 'custom_relay',
    rulesetVersion: '1.0.0',
    ...over,
  }) as never;

const formatOf = (config: Record<string, unknown> | undefined) =>
  config?.['matchFormat'] as Record<string, unknown> | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe("a club ruleset's swap rule on a new Tournament", () => {
  it('seeds the rule, with the settings sent on top', async () => {
    const { svc, rulesetConfig } = seedHarness(CLUB_WITH_RULE);
    const dto = create({ entrantKind: 'team', rulesetConfig: { matchFormat: { pointCap: 7 } } });
    await svc.createTournament('e1', dto, 'u1');
    expect(formatOf(rulesetConfig())).toMatchObject({ pointCap: 7, teamSwap: POINTS });
  });

  it('refuses venues on a team Tournament (ruling 1288), and inserts nothing', async () => {
    const { svc, inserted } = seedHarness(CLUB_WITH_RULE);
    const venues = { rulesetConfig: { matchFormat: { scoringUnit: 'venues' } } };
    const answer = svc.createTournament('e1', create({ entrantKind: 'team', ...venues }), 'u1');
    await expect(answer).rejects.toBeInstanceOf(BadRequestException);
    await expect(answer).rejects.toMatchObject({
      response: { code: 'swap_points_with_venues' },
    });
    expect(inserted()).toBeNull();
  });

  it('takes venues on an individual Tournament, and keeps the rule as stored', async () => {
    const { svc, rulesetConfig } = seedHarness(CLUB_WITH_RULE);
    const venues = { rulesetConfig: { matchFormat: { scoringUnit: 'venues' } } };
    await svc.createTournament('e1', create(venues), 'u1');
    expect(formatOf(rulesetConfig())).toMatchObject({ scoringUnit: 'venues', teamSwap: POINTS });
  });
});

describe('a team Tournament created on TF_v1, a coded pair', () => {
  it('is refused a points rule sent with venues (ruling 1288), and inserts nothing', async () => {
    const { svc, inserted } = seedHarness();
    const matchFormat = { scoringUnit: 'venues', teamSwap: POINTS };
    const dto = create({
      rulesetCode: 'TF_v1',
      entrantKind: 'team',
      rulesetConfig: { matchFormat },
    });
    const answer = svc.createTournament('e1', dto, 'u1');
    await expect(answer).rejects.toMatchObject({
      response: { code: 'swap_points_with_venues' },
    });
    expect(inserted()).toBeNull();
  });

  it('is refused a swap rule sent with a series of duels (slice 6, call 20), and inserts nothing', async () => {
    const { svc, inserted } = seedHarness();
    const teamDuels = {
      pool: { count: 4, fightAll: true },
      bracket: { count: 3, fightAll: false },
      finals: { count: 3, fightAll: false },
    };
    const matchFormat = { teamDuels, teamSwap: { count: 'seconds', every: 30, who: 'together' } };
    const dto = create({
      rulesetCode: 'TF_v1',
      entrantKind: 'team',
      rulesetConfig: { matchFormat },
    });
    const answer = svc.createTournament('e1', dto, 'u1');
    await expect(answer).rejects.toBeInstanceOf(BadRequestException);
    await expect(answer).rejects.toMatchObject({ response: { code: 'swap_with_duels' } });
    expect(inserted()).toBeNull();
  });
});
