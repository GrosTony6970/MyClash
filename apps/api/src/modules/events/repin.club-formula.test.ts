/**
 * The "Ranking" lamp of a re-pin between two versions of a club FORMULA ruleset. It read the win bonus and
 * the double-hit penalty of the Tournament's settings, which a club formula does not rank by: a new
 * formula left it green, beside a list of changes that named it. It compares the formulas now, and a
 * Tournament from before migration 0373 still holds a copy of the penalty nobody ranks by.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { assertOrgRole, CLUB, harness, ON_CLUB_1_0_0 } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const [first, second] = CLUB.versions;
const RANKS = {
  score_formula: { type: 'var', name: 'victories' },
  constants: { pointsPerVictory: 3 },
  tiebreakers: [{ variable: 'doubleHits', direction: 'asc' }],
  double_penalty_formula: 'n',
};

/** The lamp of a move from 1.0.0, which ranks by `RANKS`, to 1.0.1, which ranks by `next` over it. */
async function lampOf(next: object, storedSettings: object = {}) {
  const versions = [
    { ...first!, ...RANKS },
    { ...second!, ...RANKS, ...next },
  ];
  const on = { ...ON_CLUB_1_0_0, ruleset_config: storedSettings };
  const { svc } = harness(on, { rulesets: CLUB.rulesets, versions });
  const to = { rulesetCode: 'custom_club', rulesetVersion: '1.0.1' };
  const { diff } = await svc.previewRepinBucketDiff('t1', to as never, 'u1');
  return [diff.ranking, diff.rankingCompatible];
}

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('a re-pin from one club formula to another', () => {
  it.each([
    ['the score formula', { score_formula: { type: 'var', name: 'hitsFor' } }],
    ['a constant', { constants: { pointsPerVictory: 2 } }],
    ['a tie-breaker', { tiebreakers: [{ variable: 'hitDifference', direction: 'desc' }] }],
    ['the penalty, now bout by bout', { double_penalty_formula: { perBout: 'n' } }],
  ])('says the ranking changes with %s', async (_what, next) => {
    expect(await lampOf(next)).toEqual(['changed', false]);
  });

  it('says it does not when both rank the same, whatever the Tournament copied', async () => {
    expect(await lampOf({})).toEqual(['unchanged', true]);
    expect(await lampOf({}, { doublePenaltyFormula: 'n', winBonus: 3 })).toEqual([
      'unchanged',
      true,
    ]);
  });
});
