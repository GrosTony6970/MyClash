import { describe, expect, it } from 'vitest';
import { Generic_PointsCap } from './index';
import type { Exchange, Match } from '../types';

/**
 * Generic_PointsCap under survivor (slice 3 plan, S3): its end asks "is a team out?" before the
 * cap, as the shared end does. Paris (red) hits Lyon (blue), teams of 3, "each team on its own,
 * 5 points"; every hit is worth 1 here. The cap of 10 is hidden under survivor.
 */
const CONFIG = {
  matchFormat: { pointCap: 10, teamSwap: { count: 'points', every: 5, who: 'own' } },
};

const TEAM_BOUT: Match = {
  id: 'm1',
  redSideId: 'team-paris',
  blueSideId: 'team-lyon',
  rulesetCode: 'Generic_PointsCap',
  rulesetVersion: '1.0.0',
  status: 'running',
  phaseType: 'pool',
  matchNumberLabel: 'M1',
  redTeamSize: 3,
  blueTeamSize: 3,
};

/** Paris's `count` hits, each on Lyon's Fighter number `position`. */
function parisHits(count: number, position: number, from = 1): Exchange[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `e${from + i}`,
    clientUuid: `u${from + i}`,
    matchId: 'm1',
    sequence: from + i,
    type: 'clean',
    occurredAt: '2026-12-03T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    redPosition: null,
    bluePosition: position,
  }));
}

const overAfter = (exchanges: Exchange[]) =>
  Generic_PointsCap.isMatchOver(
    TEAM_BOUT,
    Generic_PointsCap.computeMatchScore(TEAM_BOUT, exchanges, 'full', CONFIG),
    CONFIG,
  );

describe('Generic_PointsCap under survivor', () => {
  it('plays on past the hidden cap while nobody is out: 14 on Lyon, its number 3 at 4', () => {
    const hits = [...parisHits(5, 1), ...parisHits(5, 2, 6), ...parisHits(4, 3, 11)];
    expect(overAfter(hits)).toEqual({ isOver: false, reason: null });
  });

  it('ends the bout team_out on the hit that puts Lyon out', () => {
    const hits = [...parisHits(5, 1), ...parisHits(5, 2, 6), ...parisHits(5, 3, 11)];
    expect(overAfter(hits)).toEqual({ isOver: true, reason: 'team_out' });
  });
});
