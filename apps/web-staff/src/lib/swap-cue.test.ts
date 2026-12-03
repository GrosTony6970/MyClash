/**
 * The swap cue on the pad (slice 3a, calls 10, 11, 15-17; rulings 1227, 1229, 1287), pure. Lyon
 * (Anna, Ben, Chloé) meet Paris (no names), a bracket bout of 3:00. The live proof that the screen
 * wires it is `components/swap-cue.screens.test.ts`; its sound is `swap-tone.test.ts`; "is a swap
 * due" itself is `swapDue`'s (`packages/types/src/team-swap.due.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam } from '@myclash/types/lineups';
import type { SwapAnswers } from '@myclash/types/team-swap';
import type { MatchInfo } from '../components/MatchView';
import type { ClockState } from '../components/scoreboard-clock';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import {
  NO_BEEPS,
  NO_LIGHT,
  nextBeep,
  swapBoutOf,
  swapDoneCorners,
  swapLight,
  swapPoints,
  type SwapBout,
  type SwapBoutArgs,
} from './swap-cue';

const S = 1000;
const LYON = 'team-lyon';
const PARIS = 'team-paris';
const seat = (n: number, name: string) => ({ teamSlotId: `slot-${n}`, position: n, name });
const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [seat(1, 'Anna'), seat(2, 'Ben'), seat(3, 'Chloé')],
};
const PARIS_TEAM: BoutTeam = { size: 3, members: [] };
const MATCH: MatchInfo = {
  ...TEAM_BOUT,
  redTeamId: LYON,
  blueTeamId: PARIS,
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
  phaseType: 'single_elim',
  matchNumberLabel: 'R16-1',
};

/** A bracket bout of 3:00: level at time, a minute of extra time, then sudden death. */
const formatWith = (teamSwap: MatchFormatConfig['teamSwap']): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  pointCap: 15,
  timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
  teamSwap,
});
const TOGETHER_30S = formatWith({ count: 'seconds', every: 30, who: 'together' });
const ALTERNATING_30S = formatWith({ count: 'seconds', every: 30, who: 'alternating' });
const EVERY_3_EXCHANGES = formatWith({ count: 'exchanges', every: 3, who: 'together' });
const EVERY_5_POINTS = formatWith({ count: 'points', every: 5, who: 'together' });

const series = (more: Partial<SwapBoutArgs['series']> = {}): SwapBoutArgs['series'] => ({
  round: 1,
  redScore: 0,
  blueScore: 0,
  exchanges: 0,
  awaitingStart: false,
  ...more,
});
const boutOf = (more: Partial<SwapBoutArgs> = {}) =>
  swapBoutOf({
    match: MATCH,
    matchFormat: TOGETHER_30S,
    series: series(),
    levelSteps: 0,
    answers: {},
    ...more,
  });
const clock = (status: ClockState['status'], seconds: number, startedAt: string | null = '10:00') =>
  ({
    matchId: 'm1',
    status,
    activeMs: seconds * S,
    runningFrom: null,
    totalActiveMs: seconds * S,
    startedAt: status === 'idle' ? null : startedAt,
  }) satisfies ClockState;
const lightAt = (bout: SwapBout | null, seconds: number) =>
  swapLight(bout, { boutStatus: 'paused', clock: clock('halted', seconds), locked: false });

describe('the counters (call 10)', () => {
  it('points: the higher score on a board that counts up', () => {
    expect(swapPoints({ redScore: 7, blueScore: 4 }, EVERY_5_POINTS)).toBe(7);
    const bout = boutOf({
      matchFormat: EVERY_5_POINTS,
      series: series({ redScore: 4, blueScore: 5 }),
    });
    expect(lightAt(bout, 10).red).toEqual({ key: `${LYON}:r1`, k: 1 });
  });

  it('points: the points earned on a board that counts down from the cap', () => {
    const down = { ...EVERY_5_POINTS, scoringDirection: 'reverse_zero_loses' as const };
    expect(swapPoints({ redScore: 10, blueScore: 12 }, down)).toBe(5);
    const bout = boutOf({ matchFormat: down, series: series({ redScore: 15, blueScore: 11 }) });
    expect(bout?.counts.points).toBe(4);
    expect(lightAt(bout, 10)).toEqual(NO_LIGHT);
  });

  it('seconds: the time of a halted clock', () => {
    expect(lightAt(boutOf(), 29)).toEqual(NO_LIGHT);
    expect(lightAt(boutOf(), 31)).toEqual({
      red: { key: `${LYON}:r1:s0`, k: 1 },
      blue: { key: `${PARIS}:r1:s0`, k: 1 },
    });
  });

  it('exchanges: the series count of the open round', () => {
    const at = (exchanges: number) =>
      lightAt(boutOf({ matchFormat: EVERY_3_EXCHANGES, series: series({ exchanges }) }), 10);
    expect(at(2)).toEqual(NO_LIGHT);
    expect(at(3).red).toEqual({ key: `${LYON}:r1`, k: 1 });
  });
});

describe('extra time after a hit (call 11)', () => {
  // Regulation is answered: red took 1, 3, 5 and blue 2, 4. A 60 s step put the clock back to 2:00.
  const REGULATION: SwapAnswers = { [`${LYON}:r1:s0`]: 5, [`${PARIS}:r1:s0`]: 4 };
  const extra = (more: Partial<SwapBoutArgs['series']>) =>
    boutOf({
      matchFormat: ALTERNATING_30S,
      series: series(more),
      levelSteps: 1,
      answers: REGULATION,
    });

  it('red scored at 0:10 of extra time: the board is not level, the period is still extra time', () => {
    const bout = extra({ redScore: 6, blueScore: 5 });
    expect(bout?.counts.appliedStep).toEqual({ kind: 'extra_time', seconds: 60 });
    expect(lightAt(bout, 120 + 29)).toEqual(NO_LIGHT);
    expect(lightAt(bout, 120 + 30)).toEqual({ red: { key: `${LYON}:r1:s1`, k: 1 }, blue: null });
  });

  it('sudden death, the board level after a double: no time cue', () => {
    const bout = boutOf({ series: series({ redScore: 5, blueScore: 5 }), levelSteps: 2 });
    expect(bout?.counts.appliedStep).toEqual({ kind: 'sudden_death' });
    expect(lightAt(bout, 185)).toEqual(NO_LIGHT);
  });
});

describe('the light (call 17)', () => {
  it('a side due at a halt', () => {
    expect(lightAt(boutOf(), 31).red).not.toBeNull();
  });

  it('none while the clock runs', () => {
    const running = { boutStatus: 'running', clock: clock('running', 31), locked: false };
    expect(swapLight(boutOf(), running)).toEqual(NO_LIGHT);
  });

  it("none for a Fighter's bout, though its format holds a rule", () => {
    // Two Fighters, as a copy the tablet kept before the bout read carried any team field.
    const fighters: MatchInfo = {
      ...MATCH,
      redRegistrationId: 'reg-anna',
      blueRegistrationId: 'reg-marc',
      redTeamId: undefined,
      blueTeamId: undefined,
      redTeam: undefined,
      blueTeam: undefined,
    };
    expect(boutOf({ match: fighters })).toBeNull();
    expect(lightAt(boutOf({ match: fighters }), 31)).toEqual(NO_LIGHT);
    expect(swapDoneCorners(fighters, TOGETHER_30S)).toEqual([]);
  });

  it('none when the rule is absent, before the answers are read, or while a round waits', () => {
    expect(boutOf({ matchFormat: formatWith(undefined) })).toBeNull();
    expect(boutOf({ answers: null })).toBeNull();
    expect(boutOf({ series: series({ awaitingStart: true }) })).toBeNull();
  });

  it('none for a team with one Slot and no Reserve (call 15)', () => {
    const alone = { ...MATCH, blueTeam: { size: 1, members: [seat(1, 'Marc')] } };
    expect(lightAt(boutOf({ match: alone }), 31)).toEqual({
      red: { key: `${LYON}:r1:s0`, k: 1 },
      blue: null,
    });
  });

  it('the answer key carries the team and the period; an answered side goes dark', () => {
    const light = lightAt(boutOf({ answers: { [`${LYON}:r1:s0`]: 1 } }), 31);
    expect(light).toEqual({ red: null, blue: { key: `${PARIS}:r1:s0`, k: 1 } });
  });
});

describe('a refused rule (call 8): points with venues, kept by a kind switch', () => {
  const refused = { ...EVERY_5_POINTS, scoringUnit: 'venues' as const };
  it('no cue, no light, no "Swap done"', () => {
    const bout = boutOf({ matchFormat: refused, series: series({ redScore: 15 }) });
    expect(bout).toBeNull();
    expect(lightAt(bout, 31)).toEqual(NO_LIGHT);
    expect(swapDoneCorners(MATCH, refused)).toEqual([]);
  });
});

describe('"Swap done" (design decision 2b)', () => {
  it('a team with no names gets it, with a rule; a team with names does not', () => {
    expect(swapDoneCorners(MATCH, TOGETHER_30S)).toEqual(['blue']);
    expect(swapDoneCorners(MATCH, formatWith(undefined))).toEqual([]);
    expect(swapDoneCorners({ ...MATCH, blueTeam: LYON_TEAM }, TOGETHER_30S)).toEqual([]);
  });

  it('is enabled only while a swap is due on its side, at a halt', () => {
    expect(lightAt(boutOf(), 20).blue).toBeNull();
    expect(lightAt(boutOf(), 31).blue).toEqual({ key: `${PARIS}:r1:s0`, k: 1 });
    expect(lightAt(boutOf({ answers: { [`${PARIS}:r1:s0`]: 1 } }), 31).blue).toBeNull();
  });
});

/** Readings of the clock, one per draw: the beeps they ring. */
function listen(readings: [ClockState | null, number, SwapBout | null][]) {
  let memory = NO_BEEPS;
  return readings.map(([reading, seconds, bout]) => {
    const next = nextBeep(memory, bout, reading, seconds * S);
    memory = next.memory;
    return next.beep;
  });
}

describe('the beep (call 16)', () => {
  const bout = boutOf();
  const run = (s: number, b = bout): [ClockState, number, SwapBout | null] => [
    clock('running', s),
    s,
    b,
  ];
  const halt = (s: number, b = bout): [ClockState, number, SwapBout | null] => [
    clock('halted', s),
    s,
    b,
  ];
  const idle = (b = bout): [ClockState, number, SwapBout | null] => [clock('idle', 0), 0, b];
  const resetClock = (b = bout): [ClockState, number, SwapBout | null] => [
    clock('halted', 0, null),
    0,
    b,
  ];

  it('a new k beeps once', () => {
    expect(listen([idle(), run(0), run(29), run(30), run(31), halt(31)])).toEqual([
      false,
      false,
      false,
      true,
      false,
      false,
    ]);
  });

  it('the same k after a dip (a drain) beeps no more', () => {
    const counted = (exchanges: number) =>
      boutOf({ matchFormat: EVERY_3_EXCHANGES, series: series({ exchanges }) });
    expect(
      listen([
        idle(counted(0)),
        run(0, counted(0)),
        halt(5, counted(3)),
        halt(5, counted(2)),
        halt(5, counted(3)),
      ]),
    ).toEqual([false, false, true, false, false]);
  });

  it('opening on a bout past 0:30 beeps nothing; the next swap after a Resume does', () => {
    expect(listen([[null, 0, bout], run(40), run(41), run(59)])).toEqual([
      false,
      false,
      false,
      false,
    ]);
    // Halted at 0:40: the lists land after the first reading, the count jumps, and still no beep.
    const counted = (exchanges: number) =>
      boutOf({ matchFormat: EVERY_3_EXCHANGES, series: series({ exchanges }) });
    expect(listen([halt(40, counted(0)), halt(40, counted(6)), run(40, counted(6))])).toEqual([
      false,
      false,
      false,
    ]);
    expect(listen([halt(40), run(40), run(59), run(60)])).toEqual([false, false, false, true]);
  });

  it('a reading at idle (a Reset) clears it: the restarted bout beeps at its 0:30 again', () => {
    expect(listen([idle(), run(0), run(30), halt(32), idle(), run(0), run(30)])).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
      true,
    ]);
  });

  it('a reset_clock after an answered 0:30 does not beep it again', () => {
    const answered = boutOf({ answers: { [`${LYON}:r1:s0`]: 1, [`${PARIS}:r1:s0`]: 1 } });
    expect(
      listen([
        idle(),
        run(0),
        run(30),
        halt(31, answered),
        resetClock(answered),
        run(0, answered),
        run(30, answered),
      ]),
    ).toEqual([false, false, true, false, false, false, false]);
  });

  it('after a reset_clock, a 0:30 beeped and not answered lights again and does not beep', () => {
    expect(
      listen([idle(), run(0), run(30), halt(31), resetClock(), run(0), run(30), halt(31)]),
    ).toEqual([false, false, true, false, false, false, false, false]);
    expect(lightAt(bout, 31).red).toEqual({ key: `${LYON}:r1:s0`, k: 1 });
  });

  it('is kept by period and side: extra time beeps its own k = 1', () => {
    const extra = boutOf({ levelSteps: 1, series: series({ redScore: 5, blueScore: 5 }) });
    expect(
      listen([idle(), run(0), run(30), halt(120, extra), run(120, extra), run(150, extra)]),
    ).toEqual([false, false, true, false, false, true]);
  });

  it('is kept by period and side: round 2 beeps its own k = 1', () => {
    const round2 = boutOf({ series: series({ round: 2 }) });
    expect(
      listen([idle(), run(0), run(30), halt(0, round2), run(0, round2), run(30, round2)]),
    ).toEqual([false, false, true, false, false, true]);
  });

  it('a new bout on the same screen starts with no memory: opening it beeps nothing', () => {
    const next = boutOf({ match: { ...MATCH, id: 'm2' } });
    expect(listen([idle(), run(0), run(10), run(40, next), run(41, next)])).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  // T7 review Minor 1: a Start that beats the first read of the answers keeps its arming.
  it('a Start before the answers are read: k = 1 still beeps once they land', () => {
    expect(listen([idle(null), run(0, null), run(10, null), run(30)])).toEqual([
      false,
      false,
      false,
      true,
    ]);
    // The same on a bout switched in place: the next bout's answers land after its Start.
    const next = boutOf({ match: { ...MATCH, id: 'm2' } });
    expect(
      listen([idle(), run(0), run(10), idle(null), run(0, null), run(10, null), run(30, next)]),
    ).toEqual([false, false, false, false, false, false, true]);
  });

  it("never on a Fighter's bout", () => {
    expect(listen([idle(null), run(0, null), run(30, null)])).toEqual([false, false, false]);
  });
});
