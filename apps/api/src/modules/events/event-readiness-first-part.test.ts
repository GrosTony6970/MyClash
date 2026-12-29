import { describe, expect, it } from 'vitest';
import { computeEventReadiness, type ReadinessTournamentSnapshot } from './event-readiness';
import { firstPartOf } from './event-readiness-first-part';

/**
 * Ruling 83: Marie's Swiss-only Tournament has nothing generated yet. Its readiness row "Phases"
 * says so, and its Fix opens the Swiss page, where the first phase is made, not the Pools page.
 */
const FORMAT = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: null,
  bracketSize: null,
};

describe('firstPartOf', () => {
  it.each([
    ['none stored (the default: Pools first)', null, 'pools'],
    ['Pools, then Swiss', { ...FORMAT, start: 'pools-swiss', ending: 'none' }, 'pools'],
    ['Swiss only', { ...FORMAT, start: 'swiss', ending: 'none' }, 'swiss'],
    ['a bracket only', { ...FORMAT, start: 'none' }, 'bracket'],
  ])('%s: %s', (_l, formatJson, firstPart) => {
    expect(firstPartOf(formatJson)).toEqual({ firstPart });
  });

  it('a damaged format names none: the Fix opens the Format tab', () => {
    expect(firstPartOf({ poolRounds: 7 })).toEqual({});
  });
});

describe('the row of no phase generated carries it', () => {
  const nothingGenerated = (formatJson: unknown): ReadinessTournamentSnapshot => ({
    id: 't1',
    name: 'Longsword',
    rulesetCode: 'TF_v1',
    activeFighterCount: 16,
    entrantKind: 'individual',
    formatJson,
    teamCount: 0,
    hasPoolPhase: false,
    hasSwissPhase: false,
    hasElimPhase: false,
    poolCount: 0,
    swissRoundCount: 0,
    poolsShortOfReferees: 0,
    emptyRefereePlaces: 0,
    fightersInNoPool: 0,
    boutCount: 0,
    unplacedBoutCount: 0,
  });
  const rowOf = (formatJson: unknown) =>
    computeEventReadiness({
      liceCount: 2,
      licesWithoutScorer: 0,
      pendingReviewCount: 0,
      tournaments: [nothingGenerated(formatJson)],
      roster: {
        activeFighterCount: 16,
        withoutClub: 0,
        withoutRatingsId: 0,
        withoutGlobalIdentity: 0,
      },
    }).checks.find((check) => check.key === 'phases_generated');

  it('a Swiss-only format: the Swiss page', () => {
    expect(rowOf({ ...FORMAT, start: 'swiss', ending: 'none' })).toMatchObject({
      level: 'warn',
      tournamentId: 't1',
      firstPart: 'swiss',
    });
  });

  it('a damaged format: no first part', () => {
    expect(rowOf({ poolRounds: 7 })).not.toHaveProperty('firstPart');
  });
});
