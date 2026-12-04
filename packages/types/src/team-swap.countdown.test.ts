import { describe, expect, it } from 'vitest';
import {
  swapCountdown,
  swapDue,
  type SurvivorCue,
  type SwapAnswers,
  type SwapCorner,
  type SwapCountdown,
  type SwapCounters,
  type SwapFormat,
  type TeamSwapRule,
} from './team-swap';

/**
 * "When is the next swap" (slice 4 plan, call 25; rulings 1229, 1230, 1233, 1251, 1258, 1284): the
 * TV's countdown reads `swapDue`'s own rule forward. Lyon is red, Paris blue; a bout of 3:00.
 */
const RED: SwapCorner = { color: 'red', teamId: 'lyon' };
const BLUE: SwapCorner = { color: 'blue', teamId: 'paris' };
const S = 1000;

const format = (rule: TeamSwapRule): SwapFormat => ({ teamSwap: rule, scoringUnit: 'points' });
const rule = (who: TeamSwapRule['who'], count: TeamSwapRule['count'], every: number) =>
  format({ who, count, every });

/** Round 1 of a bout of 3:00 in regulation, nothing counted: each case moves what it names. */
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

/** One step of extra time of 60 s on 3:00: the clock was put back to 2:00. */
const EXTRA_60 = { levelSteps: 1, appliedStep: { kind: 'extra_time', seconds: 60 } } as const;
const SUDDEN = { levelSteps: 2, appliedStep: { kind: 'sudden_death' } } as const;

const both = (swapFormat: SwapFormat, now: SwapCounters, answers: SwapAnswers = {}) => ({
  red: swapCountdown(swapFormat, RED, now, answers),
  blue: swapCountdown(swapFormat, BLUE, now, answers),
});
/** A table's case: the counters, what is answered, and what red (and blue) read. */
interface Case {
  name: string;
  now: SwapCounters;
  answers: SwapAnswers;
  red: SwapCountdown | null;
}
type RedCase = Case & { swapFormat: SwapFormat };
type BothCase = Case & { blue: SwapCountdown | null };
const NOW: SwapCountdown = { kind: 'now' };
const secs = (s: number): SwapCountdown => ({ kind: 'seconds', msLeft: s * S });

describe('swapCountdown: one rule with swapDue', () => {
  /** Each shape walks its counter one unit a step, from `from`; each step's counters. */
  const shapes: {
    name: string;
    swapFormat: SwapFormat;
    from: number;
    to: number;
    step: (n: number) => SwapCounters;
  }[] = [];
  for (const who of ['together', 'alternating'] as const) {
    shapes.push(
      // 40 s on 3:00: a limit that is no multiple of `every`, the last swap at 2:40; past 3:20.
      ...[30, 40].map((every) => ({
        name: `${who}, every ${every} s`,
        swapFormat: rule(who, 'seconds', every),
        from: 0,
        to: 210,
        step: (n: number) => at(n),
      })),
      {
        name: `${who}, every 30 s, extra time of 60 s`,
        swapFormat: rule(who, 'seconds', 30),
        from: 120,
        to: 190,
        step: (n) => at(n, EXTRA_60),
      },
      {
        name: `${who}, every 20 s, no time limit`,
        swapFormat: rule(who, 'seconds', 20),
        from: 0,
        to: 130,
        step: (n) => at(n, { limitMs: null }),
      },
      {
        name: `${who}, every 3 exchanges`,
        swapFormat: rule(who, 'exchanges', 3),
        from: 0,
        to: 25,
        step: (n) => counters({ exchanges: n }),
      },
      {
        name: `${who}, every 5 points`,
        swapFormat: rule(who, 'points', 5),
        from: 0,
        to: 40,
        step: (n) => counters({ points: n }),
      },
    );
  }

  /** How far a countdown says the next due step is, in steps from `n`; null: never. */
  function stepsLeft(countdown: SwapCountdown | null, n: number): number | null {
    if (countdown === null) return null;
    if (countdown.kind === 'seconds') return countdown.msLeft / S;
    if (countdown.kind === 'exchanges') return countdown.left;
    if (countdown.kind === 'points') return countdown.at - n;
    throw new Error(`no count to walk: ${countdown.kind}`);
  }

  it.each(shapes)(
    '$name: "now" exactly while due, and each count ends where due turns',
    ({ swapFormat, from, to, step }) => {
      for (const corner of [RED, BLUE]) {
        const answers: Record<string, number> = {};
        let checked = 0;
        for (let n = from; n <= to; n += 1) {
          const due = swapDue(swapFormat, corner, step(n), answers);
          expect({
            n,
            now: swapCountdown(swapFormat, corner, step(n), answers)?.kind === 'now',
          }).toEqual({
            n,
            now: due !== null,
          });
          if (due) answers[due.key] = due.k;
          const countdown = swapCountdown(swapFormat, corner, step(n), answers);
          expect(countdown?.kind).not.toBe('now');
          let next: number | null = null;
          for (let m = n + 1; m <= to && next === null; m += 1) {
            if (swapDue(swapFormat, corner, step(m), answers)) next = m - n;
          }
          const left = stepsLeft(countdown, n);
          // A count that ends past the walk is checked by the walk's own end, not here.
          if (left !== null && n + left > to) continue;
          expect({ n, left }).toEqual({ n, left: next });
          checked += 1;
        }
        expect(checked).toBeGreaterThan((to - from) / 2);
      }
    },
  );
});

describe('swapCountdown: decision 4 (3:00, every 30 s, one team at a time)', () => {
  const ALTERNATING_30S = rule('alternating', 'seconds', 30);
  const answered = (red: number, blue: number) => ({ 'lyon:r1:s0': red, 'paris:r1:s0': blue });
  it.each<BothCase>([
    { name: "before red's first", now: at(12), answers: {}, red: secs(18), blue: secs(48) },
    { name: 'red at 0:30, nobody halts', now: at(30), answers: {}, red: NOW, blue: secs(30) },
    { name: 'red still due at 0:41', now: at(41), answers: {}, red: NOW, blue: secs(19) },
    {
      name: 'red answered: red to 1:30, blue to 1:00',
      now: at(41),
      answers: answered(1, 0),
      red: secs(49),
      blue: secs(19),
    },
    { name: 'blue at 1:00', now: at(60), answers: answered(1, 0), red: secs(30), blue: NOW },
    {
      name: 'blue answered: blue to 2:00',
      now: at(61),
      answers: answered(1, 2),
      red: secs(29),
      blue: secs(59),
    },
    { name: 'red at 2:30, the last', now: at(150), answers: answered(3, 4), red: NOW, blue: null },
    { name: 'nothing past 2:30', now: at(151), answers: answered(5, 4), red: null, blue: null },
    { name: 'nothing at the limit', now: at(180), answers: answered(5, 4), red: null, blue: null },
  ])('$name', ({ now, answers, red, blue }) => {
    expect(both(ALTERNATING_30S, now, answers)).toEqual({ red, blue });
  });
});

describe('swapCountdown: an answered swap is never counted again', () => {
  it.each<RedCase>([
    {
      name: 'the clock taken back to 0:28 after the swap at 0:30: to 1:00',
      swapFormat: rule('together', 'seconds', 30),
      now: at(28),
      answers: { 'lyon:r1:s0': 1 },
      red: secs(32),
    },
    {
      name: 'an Exchange voided after the swap at 6: to 9',
      swapFormat: rule('together', 'exchanges', 3),
      now: counters({ exchanges: 5 }),
      answers: { 'lyon:r1': 2 },
      red: { kind: 'exchanges', left: 4 },
    },
    {
      name: 'a hit voided after the swap at 5: at 10',
      swapFormat: rule('together', 'points', 5),
      now: counters({ points: 4 }),
      answers: { 'lyon:r1': 1 },
      red: { kind: 'points', at: 10 },
    },
    {
      name: 'one team at a time, red answered 1 at 0:30, taken back to 0:20: red to 1:30',
      swapFormat: rule('alternating', 'seconds', 30),
      now: at(20),
      answers: { 'lyon:r1:s0': 1 },
      red: secs(70),
    },
  ])('$name', ({ swapFormat, now, answers, red }) => {
    expect(swapCountdown(swapFormat, RED, now, answers)).toEqual(red);
  });
});

describe('swapCountdown: extra time, sudden death, best-of (rulings 1229, 1233)', () => {
  const TOGETHER_30S = rule('together', 'seconds', 30);
  const EVERY_3 = rule('together', 'exchanges', 3);
  it.each<RedCase>([
    {
      name: 'regulation, last swap answered at 2:30',
      swapFormat: TOGETHER_30S,
      now: at(175),
      answers: { 'lyon:r1:s0': 5 },
      red: null,
    },
    {
      name: 'a step of 60 s restarts the count at 2:00',
      swapFormat: TOGETHER_30S,
      now: at(120, EXTRA_60),
      answers: { 'lyon:r1:s0': 5 },
      red: secs(30),
    },
    {
      name: '0:05 into the step',
      swapFormat: TOGETHER_30S,
      now: at(125, EXTRA_60),
      answers: { 'lyon:r1:s0': 5 },
      red: secs(25),
    },
    {
      name: 'sudden death: a time rule says nothing',
      swapFormat: TOGETHER_30S,
      now: at(180, SUDDEN),
      answers: {},
      red: null,
    },
    {
      name: 'an exchange rule, regulation',
      swapFormat: EVERY_3,
      now: counters({ exchanges: 7 }),
      answers: { 'lyon:r1': 2 },
      red: { kind: 'exchanges', left: 2 },
    },
    {
      name: 'an exchange rule keeps counting across a step',
      swapFormat: EVERY_3,
      now: counters({ exchanges: 7, elapsedMs: 130 * S, ...EXTRA_60 }),
      answers: { 'lyon:r1': 2 },
      red: { kind: 'exchanges', left: 2 },
    },
    {
      name: 'an exchange rule keeps counting in sudden death',
      swapFormat: EVERY_3,
      now: counters({ exchanges: 7, elapsedMs: 180 * S, ...SUDDEN }),
      answers: { 'lyon:r1': 2 },
      red: { kind: 'exchanges', left: 2 },
    },
  ])('$name', ({ swapFormat, now, answers, red }) => {
    expect(swapCountdown(swapFormat, RED, now, answers)).toEqual(red);
  });

  it("round 2 of a best-of restarts, red first: round 1's answers count for nothing", () => {
    const roundOne = { 'lyon:r1:s0': 5, 'paris:r1:s0': 4, 'lyon:r1': 3, 'paris:r1': 4 };
    expect(both(rule('alternating', 'seconds', 30), at(10, { round: 2 }), roundOne)).toEqual({
      red: secs(20),
      blue: secs(50),
    });
    expect(both(rule('alternating', 'seconds', 30), at(30, { round: 2 }), roundOne)).toEqual({
      red: NOW,
      blue: secs(30),
    });
    expect(both(rule('alternating', 'exchanges', 3), counters({ round: 2 }), roundOne)).toEqual({
      red: { kind: 'exchanges', left: 3 },
      blue: { kind: 'exchanges', left: 6 },
    });
  });
});

describe('swapCountdown: survivor, and the rules it cannot read', () => {
  const OWN_5: SwapFormat = { teamSwap: { count: 'points', every: 5, who: 'own' } };
  /** A side of three (Lyon: Anna 1, Ben 2, Chloé 3): points taken by number, who is on. */
  function side(
    byNumber: Record<number, number>,
    more: Partial<Omit<SurvivorCue, 'taken'>> & { unnumbered?: number; size?: number | null } = {},
  ): SurvivorCue {
    const { unnumbered = 0, size = 3, onPiste = 1, named = true } = more;
    return { taken: { size, byNumber, unnumbered }, onPiste, named };
  }
  const nameless = (unnumbered: number, size: number | null = 3) =>
    side({}, { unnumbered, size, onPiste: null, named: false });
  const fight = (red: SurvivorCue, blue: SurvivorCue) => counters({ survivor: { red, blue } });

  it.each<BothCase>([
    {
      name: 'Anna (1) on, 3 taken',
      now: fight(side({ 1: 3 }), nameless(4)),
      answers: {},
      red: { kind: 'taken', taken: 3, of: 5, number: 1 },
      blue: { kind: 'taken', taken: 4, of: 15, number: null },
    },
    {
      name: 'Anna has taken 5: now',
      now: fight(side({ 1: 5 }), nameless(4)),
      answers: {},
      red: NOW,
      blue: { kind: 'taken', taken: 4, of: 15, number: null },
    },
    {
      name: "Anna's swap answered",
      now: fight(side({ 1: 5 }), nameless(4)),
      answers: { 'lyon:own:n1': 1 },
      red: { kind: 'taken', taken: 5, of: 5, number: 1 },
      blue: { kind: 'taken', taken: 4, of: 15, number: null },
    },
    {
      name: 'nobody known on the piste, the swap at 5 answered: the total of size × N',
      now: fight(side({ 1: 3, 2: 4 }, { unnumbered: 1, onPiste: null }), nameless(4)),
      answers: { 'lyon:own:total': 1 },
      red: { kind: 'taken', taken: 8, of: 15, number: null },
      blue: { kind: 'taken', taken: 4, of: 15, number: null },
    },
    {
      name: 'no size known: of null',
      now: fight(side({ 1: 3 }), nameless(4, null)),
      answers: {},
      red: { kind: 'taken', taken: 3, of: 5, number: 1 },
      blue: { kind: 'taken', taken: 4, of: null, number: null },
    },
    {
      name: 'a side out: nothing on both sides',
      now: fight(side({ 1: 5, 2: 5, 3: 6 }), nameless(4)),
      answers: {},
      red: null,
      blue: null,
    },
  ])('$name', ({ now, answers, red, blue }) => {
    expect(both(OWN_5, now, answers)).toEqual({ red, blue });
  });

  it.each([
    {
      name: 'no rule',
      swapFormat: { scoringUnit: 'points' } as SwapFormat,
      now: counters({ points: 3 }),
    },
    {
      name: 'a points rule on venues (ruling 1288)',
      swapFormat: { ...rule('together', 'points', 5), scoringUnit: 'venues' } as SwapFormat,
      now: counters({ points: 3 }),
    },
    {
      name: 'survivor on venues (ruling 1231)',
      swapFormat: { ...OWN_5, scoringUnit: 'venues' } as SwapFormat,
      now: fight(side({ 1: 3 }), nameless(4)),
    },
    {
      name: 'a `who` this pad does not know',
      swapFormat: format({ count: 'seconds', every: 30, who: 'relay' } as unknown as TeamSwapRule),
      now: at(10),
    },
    {
      name: 'a `count` this pad does not know',
      swapFormat: format({
        count: 'touches',
        every: 3,
        who: 'together',
      } as unknown as TeamSwapRule),
      now: at(10),
    },
    {
      name: 'every 0',
      swapFormat: rule('together', 'exchanges', 0),
      now: counters({ exchanges: 3 }),
    },
  ])('$name: null', ({ swapFormat, now }) => {
    expect(both(swapFormat, now)).toEqual({ red: null, blue: null });
  });
});
