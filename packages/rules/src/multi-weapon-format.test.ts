import { describe, expect, it } from 'vitest';
import type { Exchange, MatchFormatConfig } from './index';
import {
  applyScoringDirection,
  computeMatchFormatScore,
  isPointCapReached,
  leadingColor,
  pendingLevelStep,
  pointCapWinnerColor,
  EDITION_2026_10,
} from './match-format';

/**
 * Lyon AMHE's multi-weapon relay on today's settings (rulings 1402, 1403; armoury plan, Task 1.1):
 * each team starts with 20 hit points, a hit takes points off the other team, zero loses,
 * afterblow counts in full, and at 3:00 the team with more points left wins. Nothing here is new
 * code: the test proves the existing scorer plays the club's rules.
 *
 * The factory is `level-at-time.test.ts`'s (the defaults' level chains), not
 * `countdown-zero.test.ts`'s, whose bracket goes straight to sudden death.
 */
function config(): MatchFormatConfig {
  return {
    pointCap: 20,
    scoringDirection: 'reverse_zero_loses',
    timerMode: 'countdown',
    timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
    softClockLimitSeconds: 5,
    maxDoubleHits: 4,
    maxDoubleHitOutcome: 'double_loss_zero_scores',
    bestOf: { pool: 1, bracket: 1, finals: 1 },
    levelAtTime: {
      pool: [{ kind: 'draw' }],
      bracket: [{ kind: 'extra_time', seconds: 60 }, { kind: 'sudden_death' }],
      finals: [{ kind: 'extra_time', seconds: 60 }, { kind: 'sudden_death' }],
    },
    scoringUnit: 'points',
    venuesPerRound: { pool: 5, bracket: 5, finals: 5 },
    stopWhenDecided: true,
    teamSwap: { who: 'together', count: 'seconds', every: 30 },
  };
}

const POOL_BOUT = { phaseType: 'pool' as const, redTeamSize: 3, blueTeamSize: 3 };

let sequence = 0;
function hit(color: 'red' | 'blue', value: number, afterblow?: number): Exchange {
  sequence += 1;
  return {
    id: `e${sequence}`,
    clientUuid: `c${sequence}`,
    matchId: 'm1',
    sequence,
    type: afterblow === undefined ? 'clean' : 'afterblow',
    occurredAt: '2026-12-17T10:00:00.000Z',
    firstStrikerColor: color,
    firstStrikeValue: value,
    afterblowValue: afterblow ?? null,
    noExchangeReason: null,
    voided: false,
  };
}

describe('the multi-weapon relay: a hit takes points off the other team', () => {
  it('leaves blue 1 point after red earned 19, and the bout goes on', () => {
    const board = applyScoringDirection(config(), 19, 0);
    expect(board).toEqual({ redScore: 20, blueScore: 1 });
    expect(isPointCapReached(board, config())).toBe(false);
  });

  it('ends the bout when blue reaches zero, and red wins', () => {
    const board = applyScoringDirection(config(), 20, 0);
    expect(board).toEqual({ redScore: 20, blueScore: 0 });
    expect(isPointCapReached(board, config())).toBe(true);
    expect(pointCapWinnerColor(board, config(), EDITION_2026_10)).toBe('red');
  });

  it('counts an afterblow in full: both below zero, EDITION_2026_10 gives it to the less far below (red)', () => {
    // Red has 2 left, blue has 3 (blue earned 18, red earned 17). Blue strikes for 3 and red
    // answers with an afterblow of 5: red is at -1, blue at -2. This pins today's answer for the
    // format; it does not change it.
    const exchanges = [hit('blue', 18), hit('red', 17), hit('blue', 3, 5)];
    const score = computeMatchFormatScore(POOL_BOUT, exchanges, config(), 'full');
    expect(score).toMatchObject({ redScore: 0, blueScore: 0, redBelowZero: 1, blueBelowZero: 2 });
    expect(isPointCapReached(score, config())).toBe(true);
    expect(pointCapWinnerColor(score, config(), EDITION_2026_10)).toBe('red');
  });
});

describe('the multi-weapon relay at 3:00', () => {
  it('gives the bout to the team with more points left', () => {
    expect(leadingColor({ redScore: 12, blueScore: 9 })).toBe('red');
  });

  it('is a draw in a Pool and goes to a minute of extra time in a bracket when level', () => {
    expect(pendingLevelStep(config(), 'pool', 'L1-P1-M01', 0)).toEqual({ kind: 'draw' });
    expect(pendingLevelStep(config(), 'single_elim', 'QF1', 0)).toEqual({
      kind: 'extra_time',
      seconds: 60,
    });
  });
});
