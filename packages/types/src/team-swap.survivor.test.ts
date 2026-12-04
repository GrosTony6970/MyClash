import { describe, expect, it } from 'vitest';
import {
  swapCountdown,
  swapDue,
  type SurvivorCue,
  type SwapAnswers,
  type SwapCorner,
  type SwapCounters,
  type SwapFormat,
} from './team-swap';

/**
 * Survivor's own cue in `swapDue` (slice 3 plan, call 22; rulings 726, 1188, 1283): each team on
 * its own, 5 points to each Fighter. Lyon (red) has names: Anna 1, Ben 2, Chloé 3. Paris (blue) has
 * none. The cue reads each side's own count, never the board.
 */
const LYON: SwapCorner = { color: 'red', teamId: 'lyon' };
const PARIS: SwapCorner = { color: 'blue', teamId: 'paris' };
const OWN_5: SwapFormat = { teamSwap: { count: 'points', every: 5, who: 'own' } };

/** A side of three: points taken by number, with no number, who is on. */
function side(
  byNumber: Record<number, number>,
  more: Partial<Omit<SurvivorCue, 'taken'>> & { unnumbered?: number; size?: number | null } = {},
): SurvivorCue {
  const { unnumbered = 0, size = 3, onPiste = 1, named = true } = more;
  return { taken: { size, byNumber, unnumbered }, onPiste, named };
}
const nameless = (unnumbered: number) => side({}, { unnumbered, onPiste: null, named: false });

function counters(red: SurvivorCue, blue: SurvivorCue): SwapCounters {
  return {
    exchanges: 0,
    points: 0,
    elapsedMs: 0,
    limitMs: 180_000,
    round: 1,
    levelSteps: 0,
    appliedStep: null,
    survivor: { red, blue },
  };
}

const due = (corner: SwapCorner, now: SwapCounters, answers: SwapAnswers = {}) =>
  swapDue(OWN_5, corner, now, answers);

describe('survivor: a named side is due while the number on the piste has taken N', () => {
  it('Anna (1) at 4 → nothing; at 5 → due, answered per number', () => {
    expect(due(LYON, counters(side({ 1: 4 }), nameless(0)))).toBeNull();
    expect(due(LYON, counters(side({ 1: 5 }), nameless(0)))).toEqual({ key: 'lyon:own:n1', k: 1 });
  });

  it('"Not now" answered number 1: the next point on Anna asks nothing', () => {
    const answers = { 'lyon:own:n1': 1 };
    expect(due(LYON, counters(side({ 1: 6 }), nameless(0)), answers)).toBeNull();
    expect(due(LYON, counters(side({ 1: 9 }), nameless(0)), answers)).toBeNull();
  });

  it('Ben on after the swap: number 2 has taken nothing, so nothing is due', () => {
    expect(due(LYON, counters(side({ 1: 5 }, { onPiste: 2 }), nameless(0)))).toBeNull();
    expect(due(LYON, counters(side({ 1: 5, 2: 5 }, { onPiste: 2 }), nameless(0)))).toEqual({
      key: 'lyon:own:n2',
      k: 1,
    });
  });

  it('nobody known on the piste (ruling 1188): due at each k × N of the total', () => {
    const noLineup = side({}, { unnumbered: 5, onPiste: null });
    expect(due(LYON, counters(noLineup, nameless(0)))).toEqual({ key: 'lyon:own:total', k: 1 });
  });
});

describe('survivor: a side with no names is due at each k × N taken in total', () => {
  it('at 5 and at 10, each its own swap; "Not now" ends that swap, not the next (ruling 1283)', () => {
    const lyon = side({});
    expect(due(PARIS, counters(lyon, nameless(4)))).toBeNull();
    expect(due(PARIS, counters(lyon, nameless(5)))).toEqual({ key: 'paris:own:total', k: 1 });
    const answers = { 'paris:own:total': 1 };
    expect(due(PARIS, counters(lyon, nameless(9)), answers)).toBeNull();
    expect(due(PARIS, counters(lyon, nameless(10)), answers)).toEqual({
      key: 'paris:own:total',
      k: 2,
    });
  });

  it('not at 15: the team is out, the Match ends at once (ruling 726)', () => {
    expect(due(PARIS, counters(side({}), nameless(15)), { 'paris:own:total': 2 })).toBeNull();
    expect(due(PARIS, counters(side({}), nameless(15)))).toBeNull();
  });
});

describe('survivor: no cue once either side is out', () => {
  it('a named side’s last Slot reaching N (Anna 5, Ben 5, Chloé 5) cues nothing', () => {
    const out = side({ 1: 5, 2: 5, 3: 5 }, { onPiste: 3 });
    expect(due(LYON, counters(out, nameless(0)))).toBeNull();
  });

  it('a crossing afterblow that brings the other side to N too: neither side cues', () => {
    // Lyon is out on this hit; Paris's own total reached 5 on the same afterblow.
    const lyonOut = side({ 1: 5, 2: 5, 3: 5 }, { onPiste: 3 });
    expect(due(PARIS, counters(lyonOut, nameless(5)))).toBeNull();
    expect(due(LYON, counters(lyonOut, nameless(5)))).toBeNull();
  });

  it('a side with no size known is read as not out, and keeps its cue', () => {
    const unknown = side({}, { size: null, unnumbered: 20, onPiste: null, named: false });
    expect(due(PARIS, counters(side({}), unknown))).toEqual({ key: 'paris:own:total', k: 4 });
  });
});

describe('survivor: the cue and the countdown count on one number', () => {
  // The TV's countdown (slice 4, call 25) reads the side as the cue does: per number or in total.
  it.each([
    {
      name: 'a named side, Anna on',
      lyon: (n: number) => side({ 1: n }),
      key: 'n1',
      of: 5,
      number: 1,
    },
    {
      name: 'a named side, nobody known on the piste',
      lyon: (n: number) => side({ 1: n }, { onPiste: null }),
      key: 'total',
      of: 15,
      number: null,
    },
    {
      name: 'a side with no names, though number 2 is on',
      lyon: (n: number) => side({ 2: n }, { onPiste: 2, named: false }),
      key: 'total',
      of: 15,
      number: null,
    },
  ])('$name: due on that count, and the countdown reads it', ({ lyon, key, of, number }) => {
    const answers: Record<string, number> = {};
    for (let n = 0; n <= 9; n += 1) {
      const now = counters(lyon(n), nameless(0));
      const cue = due(LYON, now, answers);
      expect({ n, cue }).toEqual({ n, cue: n === 5 ? { key: `lyon:own:${key}`, k: 1 } : null });
      expect(swapCountdown(OWN_5, LYON, now, answers)?.kind === 'now').toBe(cue !== null);
      if (cue) answers[cue.key] = cue.k;
      expect(swapCountdown(OWN_5, LYON, now, answers)).toEqual({
        kind: 'taken',
        taken: n,
        of,
        number,
      });
    }
  });
});

describe('survivor: a rule the format refuses is no rule', () => {
  it.each([
    ['best-of 3', { bestOf: { pool: 3 } }],
    ['a score counting down', { scoringDirection: 'reverse_zero_loses' }],
    ['venues', { scoringUnit: 'venues' }],
  ] as const)('%s: no cue at N', (_, more) => {
    const refused = { ...OWN_5, ...more } as SwapFormat;
    expect(swapDue(refused, LYON, counters(side({ 1: 5 }), nameless(5)), {})).toBeNull();
  });

  it('no survivor input: no cue', () => {
    const none = { ...counters(side({ 1: 5 }), nameless(5)), survivor: null };
    expect(due(LYON, none)).toBeNull();
  });
});
