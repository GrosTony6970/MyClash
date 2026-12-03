/**
 * A bout of one round ends `team_out` through the one end decision (slice 3 plan, S1): the
 * reason `roundOutcome` gives reaches `MatchEndDecision.reason` as it is. Lyon (blue) is out:
 * every one of its 3 Fighters has taken 5.
 */
import { describe, expect, it } from 'vitest';
import type { MatchScore } from './types';
import type { MatchFormatConfig } from './match-format';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  EDITION_2026_10,
  endOnPointCapOrMaxDoubles,
} from './match-format';

/** "Each team on its own, 5 points". A cast: `who: 'own'` joins `TeamSwapRule` in S4, which drops it. */
const OWN = { count: 'points', every: 5, who: 'own' } as unknown as MatchFormatConfig['teamSwap'];
const SURVIVOR: MatchFormatConfig = { ...DEFAULT_MATCH_FORMAT_CONFIG, teamSwap: OWN };
const POOL = { phaseType: 'pool' as const, matchNumberLabel: 'M1' };

const score = (blueByNumber: Record<number, number>): MatchScore => ({
  redScore: 15,
  blueScore: 3,
  redWins: 0,
  blueWins: 0,
  redTargetPoints: 15,
  blueTargetPoints: 3,
  redTimesHit: 0,
  blueTimesHit: 0,
  doubles: 0,
  redVenuesWon: 0,
  blueVenuesWon: 0,
  survivor: {
    red: { size: 3, byNumber: { 1: 3 }, unnumbered: 0 },
    blue: { size: 3, byNumber: blueByNumber, unnumbered: 0 },
  },
});

describe('endOnPointCapOrMaxDoubles under survivor', () => {
  it('ends the bout team_out when one team is out', () => {
    const decision = endOnPointCapOrMaxDoubles(
      POOL,
      score({ 1: 5, 2: 5, 3: 5 }),
      SURVIVOR,
      EDITION_2026_10,
    );
    expect(decision).toEqual({ isOver: true, reason: 'team_out' });
  });

  it('does not end it on the hidden cap while nobody is out', () => {
    const decision = endOnPointCapOrMaxDoubles(
      POOL,
      score({ 1: 5, 2: 5, 3: 4 }),
      SURVIVOR,
      EDITION_2026_10,
    );
    expect(decision).toEqual({ isOver: false, reason: null });
  });
});
