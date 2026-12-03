/**
 * "End match" on a survivor board where Lyon (blue) is out (slice 3 plan, S1). `roundOutcome`
 * answers `team_out`, which is no doubles limit: `limitEnd` answers null, and the End keeps the
 * board as it stands. A doubles-limit reason would wipe it to 0-0 (`pressedOn`).
 *
 * The End's winner is not asked here: `decidedSide` learns `team_out` in S6.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  EDITION_2026_10,
  type MatchFormatConfig,
} from '@myclash/types';
import { limitEnd, pressedOn } from './end-guard';

/** "Each team on its own, 5 points". A cast: `who: 'own'` joins the rule's type in S4, which drops it. */
const OWN = { count: 'points', every: 5, who: 'own' } as unknown as MatchFormatConfig['teamSwap'];
const survivor: MatchFormatConfig = { ...DEFAULT_MATCH_FORMAT_CONFIG, teamSwap: OWN };
const POOL = { phaseType: 'pool' as const, matchNumberLabel: null };

/** Paris 15, Lyon 3; every one of Lyon's three Fighters has taken 5. */
const lyonOut = {
  redScore: 15,
  blueScore: 3,
  doubles: 0,
  redVenuesWon: 0,
  blueVenuesWon: 0,
  survivor: {
    red: { size: 3, byNumber: { 1: 3 }, unnumbered: 0 },
    blue: { size: 3, byNumber: { 1: 5, 2: 5, 3: 5 }, unnumbered: 0 },
  },
};

describe('"End match" on a survivor board with a team out', () => {
  it('is no doubles limit', () => {
    expect(limitEnd(lyonOut, POOL, survivor, EDITION_2026_10)).toBeNull();
  });

  it('keeps the board: no 0-0 and no end reason', () => {
    expect(pressedOn(lyonOut, survivor, POOL, EDITION_2026_10)).toEqual({ red: 15, blue: 3 });
  });
});
