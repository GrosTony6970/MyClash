import { describe, expect, it } from 'vitest';
import { Generic_PointsCap } from './index';
import type { Exchange, Match } from '../types';

/**
 * Generic_PointsCap's priced list (slice 4 plan, call 14): Generic reprices every hit to its
 * `pointValues.hit` before it calls the scorer, so "who scored" adds up to Generic's board. Paris
 * (red) fights Lyon (blue), teams of 3; a hit is worth 2 here.
 */
const CONFIG = { pointValues: { hit: 2 } };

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

function ex(id: string, over: Partial<Exchange>): Exchange {
  return {
    id,
    clientUuid: `u-${id}`,
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: '2026-12-04T10:00:00.000Z',
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    afterblowValue: null,
    noExchangeReason: null,
    voided: false,
    ...over,
  };
}

describe('Generic_PointsCap prices a team bout at its pointValues.hit', () => {
  it('an afterblow and a 3-point button are each the hit value to the first striker', () => {
    const afterblow = ex('e1', {
      type: 'afterblow',
      firstStrikerColor: 'red',
      firstStrikeValue: 3,
      afterblowValue: 2,
    });
    const threePoints = ex('e2', { firstStrikerColor: 'blue', firstStrikeValue: 3 });
    const score = Generic_PointsCap.computeMatchScore(
      TEAM_BOUT,
      [afterblow, threePoints],
      'full',
      CONFIG,
    );
    expect(score.priced).toEqual([
      { id: 'e1', red: 2, blue: 0 },
      { id: 'e2', red: 0, blue: 2 },
    ]);
    expect(score).toMatchObject({ redScore: 2, blueScore: 2 });
  });
});
