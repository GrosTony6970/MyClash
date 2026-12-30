import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { swapCountdown, type SwapCountdown, type TeamSwapRule } from '@myclash/types/team-swap';
import { describe, expect, it } from 'vitest';
import type { ClockEvent, ExchangeRow, MatchScoreCorrection, Penalty } from '../types/match-events';
import { tvAnswers, tvCorners, tvCounters } from './answers';
import type { TvBout, TvRows } from './bout';
import { positionAt } from './places';

/**
 * The TV's "Swap now" and countdown (slice 4, call 24; ruling 1251), rebuilt from the clock rows
 * and the hits at each read. Lyon (red) meets Paris (blue), team bouts of 3:00. A clock row and a
 * hit's `recorded_at` are on the server's clock, given here in seconds from the bout's start; a
 * hit's clock position is the tablet's fold, in seconds of the bout clock.
 */
const T0 = Date.parse('2026-12-04T10:00:00.000Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const ev = (type: string, s: number, more: Partial<ClockEvent> = {}): ClockEvent => ({
  type,
  occurredAt: iso(s),
  ...more,
});

const team = (size: number) => ({ size, members: [] });
const format = (teamSwap: TeamSwapRule, more: Partial<MatchFormatConfig> = {}) => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap,
  ...more,
});
const bout = (teamSwap: TeamSwapRule, more: Partial<TvBout> = {}): TvBout => ({
  matchFormat: format(teamSwap),
  phaseType: 'pool',
  matchNumberLabel: '1',
  currentRound: 1,
  bestOf: 1,
  redSideId: 'lyon',
  blueSideId: 'paris',
  redTeam: team(3),
  blueTeam: team(3),
  lineups: [],
  ...more,
});

let n = 0;
/** Lyon's hit of `points`, at clock second `at` (null: not known), recorded at `rec`. */
function hit(at: number | null, rec: number, points = 1, more: Partial<ExchangeRow> = {}) {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: iso(rec),
    clockTimeMs: at === null ? null : Math.round(at * 1000),
    recorded_at: iso(rec),
    round_number: 1,
    scoringSide: 'red',
    scoreDelta: points,
    defenderDelta: null,
    first_striker_color: 'red',
    red_score_delta: points,
    blue_score_delta: 0,
    ...more,
  } satisfies ExchangeRow;
}

/** What the red corner reads at `elapsed` seconds, from these rows alone. */
function red(b: TvBout, events: ClockEvent[], exchanges: ExchangeRow[], elapsed: number) {
  const rows: TvRows = { events, exchanges, cards: [], corrections: [] };
  return redOf(b, rows, elapsed);
}
function redOf(b: TvBout, rows: TvRows, elapsed: number): SwapCountdown | null {
  const corners = tvCorners(b);
  const counters = tvCounters(b, rows, elapsed * 1000)!;
  return swapCountdown(b.matchFormat!, corners[0]!, counters, tvAnswers(b, corners, rows));
}
const NOW: SwapCountdown = { kind: 'now' };
const secs = (s: number): SwapCountdown => ({ kind: 'seconds', msLeft: s * 1000 });
const left = (k: number): SwapCountdown => ({ kind: 'exchanges', left: k });

describe('positionAt: the bout chart fold, at a server time', () => {
  it('counts the runs, honours a correction and a step of extra time', () => {
    const events = [
      ev('start', 0),
      ev('halt', 30),
      ev('adjust_time', 35, { adjustmentMs: -5000 }),
      ev('resume', 40),
      ev('halt', 50),
      ev('level_resolution', 55, { adjustmentMs: -10000 }),
      ev('resume', 60),
    ];
    expect(positionAt(events, iso(20))).toBe(20_000);
    expect(positionAt(events, iso(38))).toBe(25_000);
    expect(positionAt(events, iso(50))).toBe(35_000);
    expect(positionAt(events, iso(65))).toBe(30_000);
  });
});

describe('tvAnswers: "every 30 s", nobody halts at 0:30 (ruling 1251)', () => {
  const B = bout({ who: 'together', count: 'seconds', every: 30 });
  const RUN = [ev('start', 0)];
  const HALT = [...RUN, ev('halt', 41)];
  const RESUMED = [...HALT, ev('resume', 51)];

  it('"Swap now" from 0:30, through the halt at 0:41, to the resume; then the count to 1:00', () => {
    expect(red(B, RUN, [], 29)).toEqual(secs(1));
    expect(red(B, RUN, [], 35)).toEqual(NOW);
    expect(red(B, HALT, [], 41)).toEqual(NOW);
    expect(red(B, RESUMED, [], 45)).toEqual(secs(15));
    expect(red(B, RESUMED, [], 60)).toEqual(NOW);
  });

  it('keeps no memory: a reload during the halt and after the resume answers as a TV that watched', () => {
    const rows = { events: RESUMED, exchanges: [], cards: [], corrections: [] };
    const first = tvAnswers(B, tvCorners(B), rows);
    expect(tvAnswers(B, tvCorners(B), rows)).toEqual(first);
    expect(first).toEqual({ 'lyon:r1:s0': 1, 'paris:r1:s0': 1 });
    expect(tvAnswers(B, tvCorners(B), { ...rows, events: HALT })).toEqual({});
  });
});

describe('tvAnswers: "every 3 exchanges", the third entered at a halt', () => {
  const B = bout({ who: 'together', count: 'exchanges', every: 3 });
  const EVENTS = [
    ev('start', 0),
    ev('halt', 10),
    ev('resume', 15),
    ev('halt', 25),
    ev('resume', 30),
    ev('halt', 40),
  ];
  const TWO = () => [hit(10, 12), hit(20, 27)];

  it.each([
    ['at its halt', 30],
    ['200 ms before its halt, by the tablet', 29.8],
    ['200 ms after its halt, by the tablet', 30.2],
  ])('%s: "Swap now" during that halt, the count after the resume', (_, at) => {
    const rows = [...TWO(), hit(at, 42)];
    expect(red(B, EVENTS, rows, 30)).toEqual(NOW);
    expect(red(B, [...EVENTS, ev('resume', 45)], rows, 31)).toEqual(left(3));
  });

  it('a row with no clock position: "Swap now" until the next resume, never a count before', () => {
    const rows = [...TWO(), hit(null, 42)];
    expect(red(B, EVENTS, rows, 30)).toEqual(NOW);
    expect(red(B, [...EVENTS, ev('resume', 45)], rows, 31)).toEqual(left(3));
  });
});

describe('tvAnswers: periods', () => {
  it('a resume of round 1 answers nothing in round 2', () => {
    const B = bout(
      { who: 'together', count: 'seconds', every: 30 },
      { bestOf: 3, currentRound: 2 },
    );
    const events = [
      ev('start', 0),
      ev('halt', 41),
      ev('resume', 51),
      ev('halt', 100),
      ev('reset_clock', 110, { opensRound: true }),
      ev('resume', 120),
    ];
    expect(red(B, events, [], 29)).toEqual(secs(1));
    expect(red(B, events, [], 30)).toEqual(NOW);
  });

  it('a clock reset mid-period: the swap answered at 0:41 stays answered (as the pad)', () => {
    const B = bout({ who: 'together', count: 'seconds', every: 30 });
    const events = [
      ev('start', 0),
      ev('halt', 41),
      ev('resume', 51),
      ev('halt', 60),
      ev('reset_clock', 65),
      ev('resume', 70),
    ];
    expect(red(B, events, [], 30)).toEqual(secs(30));
    expect(red(B, events, [], 60)).toEqual(NOW);
  });

  it('a clock reset mid-period: rows are placed in the segment the server recorded them in', () => {
    const B = bout({ who: 'together', count: 'exchanges', every: 3 });
    const events = [
      ev('start', 0),
      ev('halt', 40),
      ev('resume', 45),
      ev('halt', 55),
      ev('reset_clock', 60),
      ev('resume', 65),
      ev('halt', 75),
    ];
    // Two before the reset, at high positions; the third after it, at a low one.
    const rows = [hit(40, 42), hit(50, 57), hit(10, 77)];
    expect(red(B, events, rows, 10)).toEqual(NOW);
    const resumed = [...events, ev('resume', 80)];
    expect(red(B, resumed, rows, 20)).toEqual(left(3));
    expect(red(B, [...resumed, ev('halt', 115)], rows, 45)).toEqual(left(3));
  });
});

describe('tvAnswers: one source for the points counter (review pass 1, MINOR 9)', () => {
  const EVERY_5 = { who: 'together', count: 'points', every: 5 } as const;
  const EVENTS = [ev('start', 0), ev('halt', 20), ev('resume', 25), ev('halt', 40)];

  it("Generic: the stored points decide, not the board's numeral", () => {
    // The server's numeral reads 6 (Generic repriced the hits); the stored points read 4.
    const B = { ...bout(EVERY_5), redScore: 6, blueScore: 0 } as TvBout;
    const rows = [hit(20, 22, 2), hit(35, 42, 2)];
    expect(red(B, EVENTS, rows, 35)).toEqual({ kind: 'points', at: 5 });
    const crossing = [...rows, hit(35, 43, 1)];
    expect(red(B, EVENTS, crossing, 35)).toEqual(NOW);
    expect(red(B, [...EVENTS, ev('resume', 50)], crossing, 36)).toEqual({ kind: 'points', at: 10 });
  });

  it('a card moves the board (ruling 1284): it crosses the threshold, and is answered at the resume', () => {
    const B = bout(EVERY_5);
    const card: Penalty = {
      id: 'c1',
      sequence: 99,
      registration_id: null,
      team_id: 'lyon',
      card: 'yellow',
      source: 'direct',
      short_name: null,
      reason: null,
      score_delta: 1,
      round_number: 1,
      causes_match_forfeit: false,
      voided: false,
      occurred_at: iso(41),
      clock_time_ms: 35_000,
      recorded_at: iso(41),
    };
    const rows = {
      events: EVENTS,
      exchanges: [hit(20, 22, 4)],
      cards: [card],
      corrections: [],
    };
    expect(redOf(B, rows, 35)).toEqual(NOW);
    const resumed = { ...rows, events: [...EVENTS, ev('resume', 50)] };
    expect(redOf(B, resumed, 36)).toEqual({ kind: 'points', at: 10 });
  });

  it('a score correction moves the board too, and is answered at the resume', () => {
    const B = bout(EVERY_5);
    const correction: MatchScoreCorrection = {
      id: 'k1',
      client_uuid: 'k1',
      match_id: 'm1',
      registration_id: null,
      team_id: 'lyon',
      points: 1,
      sequence: 99,
      round_number: 1,
      clock_time_ms: 35_000,
      occurred_at: iso(41),
      recorded_at: iso(41),
      voided: false,
    };
    const rows = {
      events: EVENTS,
      exchanges: [hit(20, 22, 4)],
      cards: [],
      corrections: [correction],
    };
    expect(redOf(B, rows, 35)).toEqual(NOW);
    const resumed = { ...rows, events: [...EVENTS, ev('resume', 50)] };
    expect(redOf(B, resumed, 36)).toEqual({ kind: 'points', at: 10 });
  });

  it("best-of: the open round's board, not the bout's", () => {
    const B = bout(EVERY_5, { bestOf: 3, currentRound: 2 });
    const events = [ev('reset_clock', -10, { opensRound: true }), ...EVENTS];
    const rows = [hit(50, -20, 6, { round_number: 1 }), hit(20, 22, 2, { round_number: 2 })];
    expect(red(B, events, rows, 35)).toEqual({ kind: 'points', at: 5 });
  });
});

describe('tvAnswers: a time rule across a step of extra time (rulings 1229, 1233)', () => {
  it("regulation's answers count for nothing in the step: a swap 0:30 into it is due", () => {
    const rule = { who: 'together', count: 'seconds', every: 30 } as const;
    const chain = { pool: [{ kind: 'extra_time', seconds: 60 }, { kind: 'sudden_death' }] };
    const levelAtTime = { ...DEFAULT_MATCH_FORMAT_CONFIG.levelAtTime, ...chain };
    const B = bout(rule, { matchFormat: format(rule, { levelAtTime } as never) });
    const events = [
      ev('start', 0),
      ev('halt', 155),
      // Swap 5 answered at 2:35; the clock runs out; a step of 60 s puts it back to 2:00.
      ev('resume', 160),
      ev('halt', 185),
      ev('level_resolution', 190, { adjustmentMs: -60_000 }),
      ev('resume', 195),
    ];
    expect(red(B, events, [], 149)).toEqual(secs(1));
    expect(red(B, events, [], 150)).toEqual(NOW);
  });
});

describe('tvAnswers: an edit after a resume moves "now", never what the resume saw', () => {
  const EVERY_5 = { who: 'together', count: 'points', every: 5 } as const;
  const EVENTS = [ev('start', 0), ev('halt', 20), ev('resume', 25), ev('halt', 40)];
  /** The edit of `first` to `points`: a new row with no clock time, recorded at `rec`. */
  const edit = (first: ExchangeRow, points: number, rec: number) => [
    { ...first, voided: true },
    hit(null, rec, points, { corrected_exchange_id: first.id }),
  ];

  it('an edit up (2 → 3) crosses 5 after the resume: "Swap now", as the pad', () => {
    const [h1, h2] = [hit(20, 21, 2), hit(20, 22, 2)];
    const rows = [...edit(h1, 3, 41), h2];
    expect(red(bout(EVERY_5), EVENTS, rows, 35)).toEqual(NOW);
  });

  it('an edit down (3 → 1) after an answered crossing: the swap stays answered', () => {
    const [h1, h2] = [hit(20, 21, 3), hit(20, 22, 2)];
    // 5 at the 0:20 halt, answered at the resume; edited to 1 at 0:35; a hit of 2 makes 5 again.
    const rows = [...edit(h1, 1, 41), h2, hit(35, 42, 2)];
    expect(red(bout(EVERY_5), EVENTS, rows, 35)).toEqual({ kind: 'points', at: 10 });
  });

  it('a root queued offline arrives after the resume, then is edited down: the resume saw the root', () => {
    // Both hits entered at the 0:20 halt on a tablet offline until the next halt: recorded at
    // 0:41, after the resume. 5 at the resume (answered); edited to 1; a hit of 2 makes 5 again.
    const [h1, h2] = [hit(20, 41, 3), hit(20, 41, 2)];
    const rows = [...edit(h1, 1, 42), h2, hit(35, 43, 2)];
    expect(red(bout(EVERY_5), EVENTS, rows, 35)).toEqual({ kind: 'points', at: 10 });
  });

  it('survivor: an edit that brings Anna to 5 after the resume asks the swap', () => {
    const named = {
      size: 3,
      members: [
        { teamSlotId: 'anna', position: 1, name: 'Anna' },
        { teamSlotId: 'ben', position: 2, name: 'Ben' },
      ],
    };
    const annaOn = {
      teamId: 'lyon',
      turn: 1,
      position: 1,
      teamSlotId: 'anna',
      name: 'Anna',
      removed: false,
      occurredAt: iso(-5),
      voided: false,
    };
    const B = bout(
      { who: 'own', count: 'points', every: 5 },
      { redTeam: named, lineups: [annaOn] },
    );
    // Paris's hits on Anna (number 1).
    const onAnna = { scoringSide: 'blue', red_score_delta: 0, red_position: 1 } as const;
    const h1 = hit(20, 21, 2, { ...onAnna, blue_score_delta: 2 });
    const h2 = hit(20, 22, 2, { ...onAnna, blue_score_delta: 2 });
    const [voided, fixed] = edit(h1, 0, 41);
    const rows = [voided!, { ...fixed!, ...onAnna, blue_score_delta: 3 }, h2];
    expect(red(B, EVENTS, rows, 35)).toEqual(NOW);
  });
});

describe('tvCorners', () => {
  it('none for a bout of Fighters, nor with no rule', () => {
    const rule = { who: 'together', count: 'seconds', every: 30 } as const;
    expect(tvCorners(bout(rule, { redTeam: null, blueTeam: null }))).toEqual([]);
    expect(
      tvCorners(bout(rule, { matchFormat: { ...format(rule), teamSwap: undefined } })),
    ).toEqual([]);
    expect(tvCorners(bout(rule)).map((c) => c.color)).toEqual(['red', 'blue']);
  });
});
