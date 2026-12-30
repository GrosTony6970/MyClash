import type { OnPisteRow } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { ClockEvent, ExchangeRow, Penalty } from '../types/match-events';
import type { TvBout, TvRows } from './bout';
import { legOf } from './leg';

/**
 * The leg (slice 4, call 30): Lyon (red: Anna 1, Ben 2) meets Rome (blue: Xavier 1). Clock rows,
 * line-up rows and a hit's `recorded_at` are on the server's clock, in seconds from the start; a
 * hit's clock position is in seconds of the bout clock. "Anna 3 – 1 Xavier" counts only the hits
 * since the last change of either side.
 */
const T0 = Date.parse('2026-12-04T10:00:00.000Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const ev = (type: string, s: number, more: Partial<ClockEvent> = {}): ClockEvent => ({
  type,
  occurredAt: iso(s),
  ...more,
});

const LYON = {
  size: 2,
  members: [
    { teamSlotId: 'anna', position: 1, name: 'Anna' },
    { teamSlotId: 'ben', position: 2, name: 'Ben' },
  ],
};
const ROME = { size: 2, members: [{ teamSlotId: 'xavier', position: 1, name: 'Xavier' }] };

let turns = 0;
/** `teamId` puts `who` on at number `position`, at server second `s`. */
function on(teamId: string, who: string, position: number, s: number): OnPisteRow {
  turns += 1;
  return {
    teamId,
    turn: turns,
    position,
    teamSlotId: who,
    name: who,
    removed: false,
    occurredAt: iso(s),
    voided: false,
  };
}
const START = [on('lyon', 'anna', 1, -5), on('rome', 'xavier', 1, -5)];

const bout = (lineups: OnPisteRow[], more: Partial<TvBout> = {}): TvBout => ({
  matchFormat: null,
  phaseType: 'pool',
  matchNumberLabel: '1',
  currentRound: 1,
  bestOf: 1,
  redSideId: 'lyon',
  blueSideId: 'rome',
  redTeam: LYON,
  blueTeam: ROME,
  lineups,
  ...more,
});

let n = 0;
/** A red hit of `points` by `red` on Xavier, at clock second `at`, recorded at `rec`. */
function hit(
  red: [slot: string, position: number],
  at: number | null,
  rec: number,
  points: number,
  more: Partial<ExchangeRow> = {},
): ExchangeRow {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: iso(rec),
    clockTimeMs: at === null ? null : at * 1000,
    recorded_at: iso(rec),
    round_number: 1,
    scoringSide: 'red',
    red_score_delta: points,
    blue_score_delta: 0,
    red_team_slot_id: red[0],
    red_position: red[1],
    blue_team_slot_id: 'xavier',
    blue_position: 1,
    ...more,
  };
}
/** The rows the TV reads: the clock's, the hits, and the cards (none unless given). */
const rows = (events: ClockEvent[], exchanges: ExchangeRow[], cards: Penalty[] = []): TvRows => ({
  events,
  exchanges,
  cards,
  corrections: [],
});
const ANNA: [string, number] = ['anna', 1];
const BEN: [string, number] = ['ben', 2];

describe('legOf', () => {
  it('leaves out the hit entered at the halt before the swap (same clock, other stamp); a tablet behind the server costs nothing', () => {
    const events = [ev('start', 0), ev('halt', 30), ev('resume', 40), ev('halt', 50)];
    const lineups = [...START, on('lyon', 'ben', 2, 33)];
    // Ben's hit: its tablet's own time is before his `since`; the tablet's clock is never read.
    const hits = [hit(ANNA, 30, 31, 1), hit(BEN, 40, 51, 2, { occurredAt: iso(20) })];
    expect(legOf(bout(lineups), rows(events, hits))).toEqual({ red: 2, blue: 0 });
  });

  it.each([29.8, 30.2])(
    'a hit at the halt of the change, placed at 0:%s by the tablet, is in the new leg',
    (at) => {
      const events = [ev('start', 0), ev('halt', 10), ev('resume', 15), ev('halt', 35)];
      const lineups = [...START, on('lyon', 'ben', 2, 36)];
      const hits = [hit(ANNA, 10, 11, 1), hit(BEN, at, 37, 2)];
      expect(legOf(bout(lineups), rows(events, hits))).toEqual({ red: 2, blue: 0 });
    },
  );

  const STINTS = [
    ev('start', 0),
    ev('halt', 10),
    ev('resume', 15),
    ev('halt', 35),
    ev('resume', 40),
    ev('halt', 70),
    ev('resume', 75),
    ev('halt', 85),
  ];
  const ANNA_BEN_ANNA = [...START, on('lyon', 'ben', 2, 36), on('lyon', 'anna', 1, 71)];

  it("Anna, Ben with no hit, Anna again: only Anna's second stint", () => {
    const hits = [hit(ANNA, 10, 11, 1), hit(ANNA, 70, 86, 3)];
    expect(legOf(bout(ANNA_BEN_ANNA), rows(STINTS, hits))).toEqual({
      red: 3,
      blue: 0,
    });
  });

  it('an edited hit of her first stint stays out: it is placed where its first version stood', () => {
    const first = hit(ANNA, 10, 11, 1, { voided: true });
    // The edit: a new row, no clock time, recorded during the second stint; it keeps its stamps.
    const edit = hit(ANNA, null, 87, 2, { corrected_exchange_id: first.id });
    const hits = [first, hit(ANNA, 70, 86, 3), edit];
    expect(legOf(bout(ANNA_BEN_ANNA), rows(STINTS, hits))).toEqual({
      red: 3,
      blue: 0,
    });
  });

  it('a hit with no clock time counts when its stamps match', () => {
    const hits = [hit(ANNA, null, 86, 2)];
    expect(legOf(bout(ANNA_BEN_ANNA), rows(STINTS, hits))).toEqual({
      red: 2,
      blue: 0,
    });
  });

  it('a colour swap mid-bout: the stamps moved with the sides (0297)', () => {
    const events = [ev('start', 0), ev('halt', 30)];
    // Rome is red now: every hit's colour, points and stamps swapped with it.
    const now = { blue_team_slot_id: 'anna', blue_position: 1 };
    const xavier = hit(['xavier', 1], 10, 31, 2, now);
    const anna = hit(['xavier', 1], 20, 31, 0, {
      ...now,
      scoringSide: 'blue',
      blue_score_delta: 1,
    });
    // A hit still in the old orientation (Anna red, Xavier blue) is no hit of this pair.
    const old = hit(ANNA, 25, 31, 4);
    const b = bout(START, { redSideId: 'rome', blueSideId: 'lyon', redTeam: ROME, blueTeam: LYON });
    expect(legOf(b, rows(events, [xavier, anna, old]))).toEqual({ red: 2, blue: 1 });
  });

  it('round 2 starts a leg', () => {
    const events = [
      ev('start', 0),
      ev('halt', 100),
      ev('reset_clock', 110, { opensRound: true }),
      ev('resume', 120),
      ev('halt', 130),
    ];
    // Round 1's hit came from a tablet that was offline: the server recorded it after round 2's
    // zero, so only the round tells it out.
    const hits = [
      hit(ANNA, 20, 125, 2, { round_number: 1 }),
      hit(ANNA, 10, 131, 1, { round_number: 2 }),
    ];
    const b = bout(START, { bestOf: 3, currentRound: 2 });
    expect(legOf(b, rows(events, hits))).toEqual({ red: 1, blue: 0 });
  });

  it('a step of extra time is no change: the leg runs on across it', () => {
    const events = [
      ev('start', 0),
      ev('halt', 170),
      ev('resume', 175),
      ev('halt', 180),
      ev('level_resolution', 185, { adjustmentMs: -55_000 }),
      ev('resume', 190),
      ev('halt', 195),
    ];
    const lineups = [...START, on('lyon', 'ben', 2, 171)];
    const hits = [hit(BEN, 175, 181, 1), hit(BEN, 125, 196, 2)];
    expect(legOf(bout(lineups), rows(events, hits))).toEqual({ red: 3, blue: 0 });
  });

  it('after a clock reset the leg starts at the reset, whatever the positions before it', () => {
    const events = [
      ev('start', 0),
      ev('halt', 30),
      ev('resume', 35),
      ev('halt', 55),
      ev('reset_clock', 60),
      ev('resume', 65),
      ev('halt', 70),
    ];
    const lineups = [...START, on('lyon', 'ben', 2, 31)];
    const hits = [hit(BEN, 50, 56, 2), hit(BEN, 5, 71, 1)];
    expect(legOf(bout(lineups), rows(events, hits))).toEqual({ red: 1, blue: 0 });
  });

  it("a reset at the halt, Ben on, Anna back at the next halt: Anna's hit of before Ben stays out", () => {
    const events = [
      ev('start', 0),
      ev('halt', 30),
      ev('reset_clock', 32),
      ev('resume', 40),
      ev('halt', 60),
      ev('resume', 65),
      ev('halt', 75),
    ];
    // Her hit at the 0:30 halt is entered after the reset: segment 1 at 0:00. Ben goes on at that
    // halt; Anna is back at the 0:20 halt. The segment has no halt before her start.
    const lineups = [...START, on('lyon', 'ben', 2, 34), on('lyon', 'anna', 1, 62)];
    const hits = [hit(ANNA, 0, 33, 1), hit(ANNA, 30, 76, 3)];
    expect(legOf(bout(lineups), rows(events, hits))).toEqual({ red: 3, blue: 0 });
  });

  it('a card is out (ruling 1249): the leg reads hits only', () => {
    const events = [ev('start', 0), ev('halt', 30)];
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
      clock_time_ms: 25_000,
      recorded_at: iso(31),
    };
    expect(legOf(bout(START), rows(events, [hit(ANNA, 20, 31, 2)], [card]))).toEqual({
      red: 2,
      blue: 0,
    });
  });

  it('nobody recorded on one side, or line-ups not read: no leg', () => {
    const read = rows([ev('start', 0)], [hit(ANNA, 1, 2, 1)]);
    expect(legOf(bout([START[0]!]), read)).toBeNull();
    expect(legOf(bout(START, { lineups: 'unknown' }), read)).toBeNull();
  });
});
