import { describe, expect, it } from 'vitest';
import type { BoutTeam } from './lineups';
import {
  canSwap,
  swapDue,
  swapPeriod,
  type SwapAnswers,
  type SwapCorner,
  type SwapCounters,
  type SwapFormat,
  type TeamSwapRule,
} from './team-swap';

/**
 * "Is a swap due" (slice 3 plan, calls 4, 9-11, 14, 15; rulings 1229, 1230, 1233). The counters
 * are numbers the caller holds: the light, the beep and the question at Resume all ask `swapDue`.
 */
const RED: SwapCorner = { color: 'red', teamId: 'lyon' };
const BLUE: SwapCorner = { color: 'blue', teamId: 'paris' };
const S = 1000;

const format = (rule: TeamSwapRule): SwapFormat => ({ teamSwap: rule, scoringUnit: 'points' });
const ALTERNATING_30S = format({ count: 'seconds', every: 30, who: 'alternating' });
const TOGETHER_30S = format({ count: 'seconds', every: 30, who: 'together' });

/** A bout of 3:00 in regulation, round 1, nothing counted: each case moves what it names. */
function counters(more: Partial<SwapCounters> = {}): SwapCounters {
  return {
    exchanges: 0,
    points: 0,
    elapsedMs: 0,
    limitMs: 180 * S,
    round: 1,
    levelSteps: 0,
    appliedStep: null,
    survivor: null,
    ...more,
  };
}

const at = (seconds: number, more: Partial<SwapCounters> = {}) =>
  counters({ elapsedMs: seconds * S, ...more });

/** Due for both corners, as `{ red, blue }` of k (null when nothing is due). */
function dueKs(swapFormat: SwapFormat, now: SwapCounters, answers: SwapAnswers) {
  return {
    red: swapDue(swapFormat, RED, now, answers)?.k ?? null,
    blue: swapDue(swapFormat, BLUE, now, answers)?.k ?? null,
  };
}

/** Walks the clock; at each stop, checks what is due, then answers it as the official would. */
function walk(swapFormat: SwapFormat, stops: [number, number | null, number | null][]) {
  const answers: Record<string, number> = {};
  for (const [seconds, red, blue] of stops) {
    expect({ at: seconds, ...dueKs(swapFormat, at(seconds), answers) }).toEqual({
      at: seconds,
      red,
      blue,
    });
    for (const corner of [RED, BLUE]) {
      const due = swapDue(swapFormat, corner, at(seconds), answers);
      if (due) answers[due.key] = due.k;
    }
  }
}

describe('swapDue: decision 4 (3:00, every 30 s)', () => {
  it('one team at a time: red 0:30, blue 1:00, red 1:30, blue 2:00, red 2:30, nothing at 3:00', () => {
    walk(ALTERNATING_30S, [
      [29, null, null],
      [30, 1, null],
      [60, null, 2],
      [90, 3, null],
      [120, null, 4],
      [150, 5, null],
      [179, null, null],
      [180, null, null],
      [185, null, null],
    ]);
  });

  it('together: both sides at every 30 s, nothing at 3:00', () => {
    walk(TOGETHER_30S, [
      [30, 1, 1],
      [60, 2, 2],
      [90, 3, 3],
      [120, 4, 4],
      [150, 5, 5],
      [180, null, null],
    ]);
  });

  it("keys the answer by the team and the period: a time rule's period is the round and the step", () => {
    expect(swapDue(ALTERNATING_30S, RED, at(30), {})).toEqual({ key: 'lyon:r1:s0', k: 1 });
    expect(swapDue(ALTERNATING_30S, BLUE, at(60), {})).toEqual({ key: 'paris:r1:s0', k: 2 });
  });
});

describe('swapDue: points and exchanges', () => {
  // The counter is the caller's (call 10): the higher score on a board that counts up, the points
  // the other side earned on one that counts down. Both reach `swapDue` as one number.
  it('together, every 5 points: legs at 5, 10 and 15', () => {
    const rule = format({ count: 'points', every: 5, who: 'together' });
    const answers: Record<string, number> = {};
    const steps: [number, number | null][] = [
      [4, null],
      [5, 1],
      [9, null],
      [10, 2],
      [15, 3],
    ];
    for (const [points, k] of steps) {
      expect({ points, ...dueKs(rule, counters({ points }), answers) }).toEqual({
        points,
        red: k,
        blue: k,
      });
      for (const corner of [RED, BLUE]) {
        const due = swapDue(rule, corner, counters({ points }), answers);
        if (due) answers[due.key] = due.k;
      }
    }
    expect(swapDue(rule, RED, counters({ points: 5 }), {})?.key).toBe('lyon:r1');
  });

  it('every 3 exchanges: due at the 3rd entry, from the counter the caller gives', () => {
    const rule = format({ count: 'exchanges', every: 3, who: 'together' });
    expect(swapDue(rule, RED, counters({ exchanges: 2 }), {})).toBeNull();
    expect(swapDue(rule, RED, counters({ exchanges: 3 }), {})).toEqual({ key: 'lyon:r1', k: 1 });
  });
});

describe('swapDue: one swap per side (rulings 1230, call 14)', () => {
  it('0:20 to 1:10 with no halt and no answer: k = 2 once; answered 2, nothing', () => {
    expect(swapDue(TOGETHER_30S, RED, at(20), {})).toBeNull();
    expect(swapDue(TOGETHER_30S, RED, at(70), {})).toEqual({ key: 'lyon:r1:s0', k: 2 });
    expect(swapDue(TOGETHER_30S, RED, at(70), { 'lyon:r1:s0': 2 })).toBeNull();
  });

  it('one team at a time, both thresholds passed with no halt: red and blue each due', () => {
    expect(dueKs(ALTERNATING_30S, at(65), {})).toEqual({ red: 1, blue: 2 });
  });
});

describe('swapDue: extra time and sudden death (ruling 1229, call 11)', () => {
  const EXTRA_60: SwapCounters['appliedStep'] = { kind: 'extra_time', seconds: 60 };
  const REGULATION_ANSWERED = { 'lyon:r1:s0': 5, 'paris:r1:s0': 4 };
  // A 60 s step on a 3:00 limit puts the clock back to 2:00: extra time runs from 120 s.
  const extra = (seconds: number) => at(120 + seconds, { levelSteps: 1, appliedStep: EXTRA_60 });

  it('a 60 s step opens a period of its own: 0:30 of extra time is k = 1 for red', () => {
    expect(swapDue(ALTERNATING_30S, RED, extra(30), REGULATION_ANSWERED)).toEqual({
      key: 'lyon:r1:s1',
      k: 1,
    });
    expect(swapDue(ALTERNATING_30S, BLUE, extra(30), REGULATION_ANSWERED)).toBeNull();
    expect(swapDue(ALTERNATING_30S, RED, extra(29), REGULATION_ANSWERED)).toBeNull();
  });

  it('a 60 s period has no swap at 60 s', () => {
    const answered = { ...REGULATION_ANSWERED, 'lyon:r1:s1': 1, 'paris:r1:s1': 1 };
    expect(dueKs(TOGETHER_30S, extra(60), answered)).toEqual({ red: null, blue: null });
  });

  it('sudden death: no period of time, no time swap', () => {
    const sudden = at(180, { levelSteps: 1, appliedStep: { kind: 'sudden_death' } });
    expect(swapPeriod({ count: 'seconds', ...sudden })).toEqual({
      key: 'r1:s1',
      periodMs: null,
      periodLimitMs: null,
    });
    expect(dueKs(TOGETHER_30S, sudden, {})).toEqual({ red: null, blue: null });
  });

  it('an exchange rule keeps one key across the step: its count goes on', () => {
    const rule = format({ count: 'exchanges', every: 3, who: 'together' });
    const stepped = counters({ exchanges: 6, levelSteps: 1, appliedStep: EXTRA_60 });
    expect(swapDue(rule, RED, stepped, { 'lyon:r1': 1 })).toEqual({ key: 'lyon:r1', k: 2 });
    expect(swapDue(rule, RED, stepped, { 'lyon:r1': 2 })).toBeNull();
  });

  it('sudden death: an exchange rule still counts (ruling 1229)', () => {
    const rule = format({ count: 'exchanges', every: 3, who: 'together' });
    const sudden = counters({
      exchanges: 6,
      levelSteps: 1,
      appliedStep: { kind: 'sudden_death' },
    });
    expect(swapDue(rule, RED, sudden, { 'lyon:r1': 1 })).toEqual({ key: 'lyon:r1', k: 2 });
  });

  it('a step longer than the limit: the clock goes back to 0, the period ends at the limit', () => {
    const long = counters({
      elapsedMs: 30 * S,
      limitMs: 60 * S,
      levelSteps: 1,
      appliedStep: { kind: 'extra_time', seconds: 90 },
    });
    expect(swapPeriod({ count: 'seconds', ...long })).toEqual({
      key: 'r1:s1',
      periodMs: 30 * S,
      periodLimitMs: 60 * S,
    });
  });

  it('no time limit: a step opens no new period, and the key is unchanged', () => {
    const before = counters({ elapsedMs: 200 * S, limitMs: null });
    const after = { ...before, levelSteps: 1, appliedStep: EXTRA_60 };
    const expected = { key: 'r1:s0', periodMs: 200 * S, periodLimitMs: null };
    expect(swapPeriod({ count: 'seconds', ...before })).toEqual(expected);
    expect(swapPeriod({ count: 'seconds', ...after })).toEqual(expected);
  });
});

describe('swapDue: rounds and bounds', () => {
  it('best-of (ruling 1233): round 2 is a new key, red first', () => {
    const answered = { 'lyon:r1:s0': 5, 'paris:r1:s0': 4 };
    const round2 = at(30, { round: 2 });
    expect(swapDue(ALTERNATING_30S, RED, round2, answered)).toEqual({ key: 'lyon:r2:s0', k: 1 });
    expect(swapDue(ALTERNATING_30S, BLUE, round2, answered)).toBeNull();
  });

  it('no time limit: no upper bound', () => {
    expect(dueKs(TOGETHER_30S, at(600, { limitMs: null }), {})).toEqual({ red: 20, blue: 20 });
  });

  it('`every` above the limit: never due', () => {
    const rule = format({ count: 'seconds', every: 90, who: 'together' });
    const now = counters({ elapsedMs: 100 * S, limitMs: 60 * S });
    expect(dueKs(rule, now, {})).toEqual({ red: null, blue: null });
  });
});

describe('swapDue: rules it does not act on', () => {
  it('an unknown count answers no cue and does not throw (a pad copy is spread, not parsed)', () => {
    const laps = {
      teamSwap: { count: 'laps', every: 1, who: 'together' },
    } as unknown as SwapFormat;
    expect(() => swapDue(laps, RED, counters({ exchanges: 9, points: 9 }), {})).not.toThrow();
    expect(dueKs(laps, at(170, { exchanges: 9, points: 9 }), {})).toEqual({
      red: null,
      blue: null,
    });
  });

  // Survivor's own cue reads its per-side input, never the board (`team-swap.survivor.test.ts`).
  it("`who: 'own'` with no survivor input answers null, whatever the board", () => {
    const own: SwapFormat = { teamSwap: { count: 'points', every: 5, who: 'own' } };
    expect(() => swapDue(own, RED, counters({ points: 15 }), {})).not.toThrow();
    expect(dueKs(own, counters({ points: 15 }), {})).toEqual({ red: null, blue: null });
  });

  it('a refused format (points × venues) answers null, whatever the counters', () => {
    const refused: SwapFormat = {
      teamSwap: { count: 'points', every: 5, who: 'together' },
      scoringUnit: 'venues',
    };
    expect(dueKs(refused, counters({ points: 15, exchanges: 15 }), {})).toEqual({
      red: null,
      blue: null,
    });
  });

  it('`every: 0` answers no cue (a rule built by hand, outside the schema)', () => {
    const zero = format({ count: 'seconds', every: 0, who: 'together' });
    expect(dueKs(zero, at(0, { exchanges: 3, points: 3 }), {})).toEqual({ red: null, blue: null });
  });

  it('no rule answers null', () => {
    expect(dueKs({ scoringUnit: 'points' }, at(90, { points: 15 }), {})).toEqual({
      red: null,
      blue: null,
    });
  });
});

describe('canSwap (call 15)', () => {
  const member = (teamSlotId: string, position: number | null) => ({
    teamSlotId,
    position,
    name: teamSlotId,
  });
  const cases: [string, boolean, BoutTeam | 'unknown' | null][] = [
    ['one Slot, no Reserve', false, { size: 1, members: [member('a', 1)] }],
    ['one Slot and a Reserve', true, { size: 1, members: [member('a', 1), member('r', null)] }],
    ['three Slots with no names', true, { size: 3, members: [] }],
    ['a roster that could not be read', true, 'unknown'],
    ['no team', false, null],
  ];
  it.each(cases)('%s → %s', (_, expected, team) => {
    expect(canSwap(team)).toBe(expected);
  });
});
