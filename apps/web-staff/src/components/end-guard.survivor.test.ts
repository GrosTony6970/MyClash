/**
 * "End match" and the gold under survivor (slice 3 plan, S1 and S6; rulings 726, 1231, 1232,
 * 1236, 1289, 1290, 1298). Paris (red) fights Lyon (blue), teams of 3, "each team on its own, 5
 * points", 3:00 in every phase. `survivorEnd` is the End's own reading (both team ids set,
 * `survivorEndOf`); the board's `survivor` is the pad's tally, absent when a size is not known.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  EDITION_2026_10,
  type MatchFormatConfig,
} from '@myclash/types';
import type { MatchInfo } from './MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { endRefusalMessage } from '../lib/end-refusal-copy';
import { heldRowNotice } from '../lib/held-hit';
import { heldReason } from '../lib/refusal-copy';
import { survivorEndOf } from '../lib/swap-cue';
import { padPointCap } from '../lib/venues-pad';
import {
  decidedSide,
  endIsEarly,
  endRefusedOnPad,
  limitEnd,
  pressedOn,
  type EndBoard,
} from './end-guard';

/** "Each team on its own, 5 points". */
const OWN: MatchFormatConfig['teamSwap'] = { count: 'points', every: 5, who: 'own' };
const survivor: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap: OWN,
};
const noLimit: MatchFormatConfig = {
  ...survivor,
  timeLimitsSeconds: { pool: null, swiss: null, bracket: null, finals: null },
};
const POOL = { phaseType: 'pool' as const, matchNumberLabel: null };
const BRACKET = { phaseType: 'single_elim' as const, matchNumberLabel: 'QF1' };
const TIME_LEFT = 30_000;
const AT_TIME = 200_000;

const side = (byNumber: Record<number, number>) => ({ size: 3, byNumber, unnumbered: 0 });
/** A board under survivor: the score, and what each side took. */
function board(
  redScore: number,
  blueScore: number,
  taken: { red: Record<number, number>; blue: Record<number, number> } | null,
): EndBoard {
  const base = { redScore, blueScore, doubles: 0, redVenuesWon: 0, blueVenuesWon: 0 };
  return taken ? { ...base, survivor: { red: side(taken.red), blue: side(taken.blue) } } : base;
}
const ALL_FIVE = { 1: 5, 2: 5, 3: 5 };

/** Paris 15, Lyon 3; Ben used up and Chloé used up after Anna: Lyon is out. */
const lyonOut = board(15, 3, { red: { 1: 3 }, blue: ALL_FIVE });
/** 9-3, nobody out. */
const nineThree = board(9, 3, { red: { 1: 3 }, blue: { 1: 4, 2: 5 } });
/** Both out on one afterblow, level 15-15. */
const bothOutLevel = board(15, 15, { red: ALL_FIVE, blue: ALL_FIVE });

function refused(
  score: EndBoard,
  bout: typeof POOL | typeof BRACKET,
  elapsedMs: number,
  format = survivor,
  survivorEnd = true,
) {
  return endRefusedOnPad({
    matchFormat: format,
    phaseType: bout.phaseType,
    matchNumberLabel: bout.matchNumberLabel,
    elapsedMs,
    score,
    levelStepsTaken: 0,
    survivorEnd,
    edition: EDITION_2026_10,
  });
}
const early = (score: EndBoard, elapsedMs: number, survivorEnd = true) =>
  endIsEarly(survivor, 'pool', null, elapsedMs, score, EDITION_2026_10, survivorEnd);
const gold = (score: EndBoard, bout: typeof POOL | typeof BRACKET = POOL, survivorEnd = true) =>
  decidedSide(score, bout, survivor, EDITION_2026_10, survivorEnd);
const t = (key: string, values?: Record<string, string | number>) =>
  values ? `${key} ${JSON.stringify(values)}` : key;

describe('"End match" on a survivor board with a team out', () => {
  it('is no doubles limit', () => {
    expect(limitEnd(lyonOut, POOL, survivor, EDITION_2026_10)).toBeNull();
  });

  it('the gold on Paris; the End names Paris, keeps the board, not early, not refused', () => {
    expect(gold(lyonOut)).toBe('red');
    expect(early(lyonOut, TIME_LEFT)).toBe(false);
    expect(refused(lyonOut, POOL, TIME_LEFT)).toBeNull();
    expect(pressedOn(lyonOut, survivor, POOL, EDITION_2026_10, true)).toEqual({
      red: 15,
      blue: 3,
      winner: 'red',
      survivor: true,
    });
  });

  it('both out level in a Pool: a draw, no gold, the End taken', () => {
    expect(gold(bothOutLevel)).toBeNull();
    expect(refused(bothOutLevel, POOL, TIME_LEFT)).toBeNull();
  });
});

describe('both out and level in a bracket (ruling 1298, "Sudden-death words")', () => {
  it('no gold, no "End early?", refused as a level bout with no step, time left or not', () => {
    expect(gold(bothOutLevel, BRACKET)).toBeNull();
    expect(
      endIsEarly(survivor, 'single_elim', 'QF1', TIME_LEFT, bothOutLevel, EDITION_2026_10, true),
    ).toBe(false);
    expect(refused(bothOutLevel, BRACKET, TIME_LEFT)).toEqual({ reason: 'level', step: null });
    // At time the chain's next step is extra time: the words stay the sudden-death ones.
    expect(refused(bothOutLevel, BRACKET, AT_TIME)).toEqual({ reason: 'level', step: null });
    expect(refused(bothOutLevel, BRACKET, TIME_LEFT, noLimit)).toEqual({
      reason: 'level',
      step: null,
    });
  });

  it('the words: "Play on until one fighter leads", never the time or extra-time words', () => {
    const words = endRefusalMessage(refused(bothOutLevel, BRACKET, AT_TIME)!, t);
    expect(words).toBe('scoring.level.refusedSuddenDeath');
  });
});

describe('nobody out (rulings 1289, 1290)', () => {
  it('9-3 with time left: no "End early?" question, refused with survivor’s own words', () => {
    expect(early(nineThree, TIME_LEFT)).toBe(false);
    const refusal = refused(nineThree, POOL, TIME_LEFT);
    expect(refusal).toEqual({ reason: 'survivor_not_over' });
    expect(endRefusalMessage(refusal!, t)).toBe('pad.swap.survivorNotOver');
    expect(gold(nineThree)).toBeNull();
  });

  it('level with time left: survivor’s own words, not "level, but time is not finished"', () => {
    const level = board(7, 7, { red: { 1: 4, 2: 3 }, blue: { 1: 4, 2: 3 } });
    expect(refused(level, BRACKET, TIME_LEFT)).toEqual({ reason: 'survivor_not_over' });
  });

  it('no time limit: 9-3 is refused while nobody is out (ruling 1290)', () => {
    expect(refused(nineThree, POOL, TIME_LEFT, noLimit)).toEqual({ reason: 'survivor_not_over' });
    expect(refused(nineThree, POOL, 10 * AT_TIME, noLimit)).toEqual({
      reason: 'survivor_not_over',
    });
  });

  it('at time the board decides (ruling 1236): the leader is taken, level plays the chain', () => {
    expect(refused(nineThree, POOL, AT_TIME)).toBeNull();
    const level = board(7, 7, { red: { 1: 4, 2: 3 }, blue: { 1: 4, 2: 3 } });
    expect(refused(level, BRACKET, AT_TIME)).toEqual({
      reason: 'level',
      step: { kind: 'extra_time', seconds: 60 },
    });
  });
});

describe('a bout copy with team ids and no sizes (S5 review Minor 2; 3b pass 1)', () => {
  // Paris 10-4 on a tablet that could not read Lyon's roster: the pad's tally has no survivor,
  // but the server's End keys on the team ids, and refuses.
  const noTally = board(10, 4, null);

  it('no gold at the hidden cap of 10, no "/ cap", the End refused, no winner named', () => {
    expect(survivor.pointCap).toBe(10);
    expect(gold(noTally)).toBeNull();
    expect(padPointCap(survivor, true)).toBeUndefined();
    expect(early(noTally, TIME_LEFT)).toBe(false);
    expect(refused(noTally, POOL, TIME_LEFT)).toEqual({ reason: 'survivor_not_over' });
    expect(pressedOn(noTally, survivor, POOL, EDITION_2026_10, true)).toEqual({
      red: 10,
      blue: 4,
      survivor: true,
    });
  });

  it('the same board read as no survivor would paint the cap gold: survivorEnd decides', () => {
    expect(gold(noTally, POOL, false)).toBe('red');
    expect(padPointCap(survivor, false)).toBe(10);
  });

  it('`survivorEndOf` keys on the team ids, not the sizes', () => {
    const noMembers: MatchInfo = { ...TEAM_BOUT, redTeam: undefined, blueTeam: undefined };
    expect(survivorEndOf(noMembers, survivor)).toBe(true);
    expect(survivorEndOf({ ...TEAM_BOUT, blueTeamId: null }, survivor)).toBe(false);
  });

  it('a team bout whose rule is not survivor’s prints the cap and paints it gold, as today', () => {
    const TOGETHER: MatchFormatConfig['teamSwap'] = { count: 'points', every: 5, who: 'together' };
    const together: MatchFormatConfig = { ...survivor, teamSwap: TOGETHER };
    const survivorEnd = survivorEndOf(TEAM_BOUT, together);
    expect(survivorEnd).toBe(false);
    expect(padPointCap(together, survivorEnd)).toBe(10);
    expect(decidedSide(noTally, POOL, together, EDITION_2026_10, survivorEnd)).toBe('red');
  });
});

describe('the End of a round (`usePadRounds`) and a refused rule', () => {
  it('best-of 3 holding `own`: survivorEndOf says no, the round ends as today', () => {
    const bestOf3 = { ...survivor, bestOf: { pool: 3, swiss: 3, bracket: 3, finals: 3 } };
    expect(survivorEndOf(TEAM_BOUT, bestOf3)).toBe(false);
    const roundBoard = board(4, 2, null);
    expect(refused(roundBoard, POOL, AT_TIME, bestOf3, false)).toBeNull();
    expect(pressedOn(roundBoard, bestOf3, POOL, EDITION_2026_10, false)).toEqual({
      red: 4,
      blue: 2,
    });
  });
});

describe('a held End the server answers `time_not_finished` (rulings 1289, 1290)', () => {
  const held = (survivorMark: boolean) => ({
    kind: 'press' as const,
    rejectedReason: 'Time is not finished.',
    rejectedCode: 'time_not_finished',
    endScore: { red: 9, blue: 3, ...(survivorMark ? { survivor: true as const } : {}) },
  });

  it('on a survivor bout: the inbox and the notice under the clock say survivor’s words', () => {
    // Built to the notice's declared input: `endScore` is part of it (3b pass 3).
    const row: Parameters<typeof heldRowNotice>[0] = {
      kind: 'press',
      rejectedReason: 'Time is not finished.',
      rejectedCode: 'time_not_finished',
      endScore: { red: 9, blue: 3, survivor: true },
    };
    expect(heldReason(held(true), t)).toBe('pad.swap.survivorNotOver');
    expect(heldRowNotice(row, t)).toBe(
      'scoring.clock.pressHeld pad.swap.survivorNotOver scoring.clock.pressHeldWaits',
    );
  });

  it('on a Fighter’s bout: the level-board words, as before', () => {
    expect(heldReason(held(false), t)).toBe('scoring.level.refusedTimeNotFinished');
  });

  it('the End pressed under survivor carries the mark; with no survivor it does not', () => {
    expect(pressedOn(nineThree, survivor, POOL, EDITION_2026_10, true)).toHaveProperty(
      'survivor',
      true,
    );
    expect(pressedOn(nineThree, survivor, POOL, EDITION_2026_10, false)).not.toHaveProperty(
      'survivor',
    );
  });
});
