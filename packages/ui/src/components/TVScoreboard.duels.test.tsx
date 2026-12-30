// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayMatch, ExchangeRow } from '../types/match-events';
import { DuelPill } from './DuelPill';
import { TVScoreboard } from './TVScoreboard';

/**
 * The hall TV on a series of duels (slice 6 plan, D8; calls 30 and 44). Lyon (red) meets Paris
 * (blue): the header's pill says "Duel 2 of 3 · 1–0" on the bout's own plan, the board shows the
 * running duel's points, then the duels won; a best-of and an individual bout keep today's board.
 * The live read is stubbed, so a static render draws the whole board.
 */
const live = vi.hoisted(() => ({
  match: null as unknown,
  exchanges: [] as unknown[],
  clock: null as unknown,
}));
vi.mock('../hooks/useLiveMatch', () => ({
  useLiveMatch: () => ({
    match: live.match,
    penalties: [],
    corrections: [],
    protests: [],
    exchanges: live.exchanges,
    clock: live.clock,
    elapsedMs: 0,
    loadError: null,
    connected: true,
    freshness: { kind: 'live' },
    refresh: async () => {},
  }),
}));

/** Words as their key and values, so a line reads as what it asks for. */
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join()})` : key;

/** Duels per phase: the Pools fight every one; the bracket and the finals stop when decided. */
const duels = (pool: number, bracket: number, finals = bracket): MatchFormatConfig => ({
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: finals, fightAll: false },
  },
});

/** Duel 2 of a Pool of 3 runs: Lyon won duel 1, Paris leads duel 2 by 4–1. */
const duelBout = (more: Partial<DisplayMatch> = {}): DisplayMatch => ({
  id: 'm1',
  status: 'running',
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M02',
  redScore: 1,
  blueScore: 4,
  redSideId: 'lyon',
  blueSideId: 'paris',
  winnerSideId: null,
  redFighterName: 'Lyon',
  blueFighterName: 'Paris',
  redColour: 'green',
  blueColour: 'violet',
  redLogoUrl: null,
  blueLogoUrl: null,
  startedAt: null,
  endedAt: null,
  matchFormat: duels(3, 4),
  bestOf: 3,
  currentRound: 2,
  redRoundWins: 1,
  blueRoundWins: 0,
  ...more,
});

function render(mirror = false): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <TVScoreboard
      matchId="m1"
      apiBaseUrl="http://api.test"
      supabaseClient={{} as SupabaseClient}
      onBoutOver={() => {}}
      teamShow={null}
      presentation={null}
      t={words}
      mirror={mirror}
    />,
  );
  return host;
}

const pill = (host: HTMLElement) =>
  host.querySelector('[data-testid="duel-pill"]')?.textContent ?? null;
const header = (host: HTMLElement) => host.querySelector('header')?.textContent ?? '';

/** The two big numbers, left then right (the board is not mirrored here). */
const scores = (host: HTMLElement) =>
  [...host.querySelectorAll('p.text-stage-score')].map((p) => p.textContent);

/** The chart's own score line, beside its title. */
const chartScore = (host: HTMLElement) =>
  [...host.querySelectorAll('p')]
    .find((p) => p.textContent === 'scoring.boutFlow.title')
    ?.nextElementSibling?.textContent?.replace(/\s/g, '');

let n = 0;
const hit = (side: 'red' | 'blue', points: number, round: number): ExchangeRow => {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: `2026-12-08T10:00:${String(n).padStart(2, '0')}.000Z`,
    clockTimeMs: n * 1000,
    scoringSide: side,
    scoreDelta: points,
    defenderDelta: null,
    round_number: round,
  };
};

beforeEach(() => {
  live.match = duelBout();
  live.exchanges = [];
  live.clock = { status: 'running', activeMs: 0, runningFrom: null, events: [] };
});

describe('the duel pill', () => {
  it('a running duel bout: "Duel 2 of 3 · 1–0", never the round counter', () => {
    const host = render();
    expect(pill(host)).toBe('scoring.rounds.duelCounter(2,3) · 1–0');
    expect(header(host)).not.toContain('scoring.rounds.counter');
  });

  it('past the count: "Extra duel · 2–2" (bracket of 4, duel 5)', () => {
    live.match = duelBout({
      phaseType: 'single_elim',
      matchNumberLabel: 'SF1',
      bestOf: 4,
      currentRound: 5,
      redRoundWins: 2,
      blueRoundWins: 2,
    });
    expect(pill(render())).toBe('scoring.rounds.extraDuel · 2–2');
  });

  it('a bout of one duel shows the pill (a best-of of 1 shows none)', () => {
    live.match = duelBout({
      matchFormat: duels(1, 1),
      bestOf: 1,
      currentRound: 1,
      redRoundWins: 0,
      blueRoundWins: 0,
    });
    expect(pill(render())).toBe('scoring.rounds.duelCounter(1,1) · 0–0');

    live.match = duelBout({ matchFormat: DEFAULT_MATCH_FORMAT_CONFIG, bestOf: 1, currentRound: 1 });
    const bestOf1 = render();
    expect(pill(bestOf1)).toBeNull();
    expect(header(bestOf1)).not.toContain('scoring.rounds.counter');
  });

  it('a mirrored TV reads the tally blue first, as its names and columns: "· 0–1"', () => {
    expect(pill(render(true))).toBe('scoring.rounds.duelCounter(2,3) · 0–1');
  });

  it('a Final of 3 duels in a bracket of 4 reads its own count: "Duel 2 of 3"', () => {
    live.match = duelBout({
      phaseType: 'single_elim',
      matchNumberLabel: 'Final',
      matchFormat: duels(3, 4, 3),
    });
    expect(pill(render())).toBe('scoring.rounds.duelCounter(2,3) · 1–0');
  });

  it('a finished duel bout: no pill', () => {
    live.match = duelBout({ status: 'completed', redRoundWins: 2, blueRoundWins: 1 });
    expect(pill(render())).toBeNull();
  });

  // Closing review 6b, 3 M4: the two counters of one header draw their dash alike, by a token.
  it('its dash is muted, as the best-of counter’s; the pill elsewhere keeps its own ink', () => {
    const dash = render().querySelector('[data-testid="duel-pill"] > span.mx-0\\.5');
    expect(dash?.className).toBe('mx-0.5 text-muted');

    const elsewhere = { current: 2, total: 3, red: 1, blue: 0 };
    const own = renderToStaticMarkup(<DuelPill pill={elsewhere} t={words} />);
    expect(own).toContain('<span class="mx-0.5">–</span>');
  });
});

describe('the board of a duel bout (call 44)', () => {
  it('running: the running duel’s points', () => {
    expect(scores(render())).toEqual(['1', '4']);
  });

  it('completed: the duels won, never the last duel', () => {
    live.match = duelBout({
      status: 'completed',
      redScore: 4,
      blueScore: 5,
      redRoundWins: 2,
      blueRoundWins: 1,
      winnerSideId: 'lyon',
    });
    live.clock = { status: 'ended', activeMs: 0, runningFrom: null, events: [] };
    expect(scores(render())).toEqual(['2', '1']);
  });

  it('the chart draws the open duel only: a bout of one duel in its extra duel', () => {
    live.match = duelBout({
      phaseType: 'single_elim',
      matchNumberLabel: 'SF1',
      matchFormat: duels(1, 1),
      bestOf: 1,
      currentRound: 2,
      redRoundWins: 0,
      blueRoundWins: 0,
      redScore: 0,
      blueScore: 1,
    });
    live.exchanges = [hit('red', 3, 1), hit('blue', 3, 1), hit('blue', 1, 2)];
    expect(chartScore(render())).toBe('0:1');
  });
});

describe('a best-of and an individual bout, as before slice 6', () => {
  const bestOf3 = (more: Partial<DisplayMatch> = {}) =>
    duelBout({ matchFormat: DEFAULT_MATCH_FORMAT_CONFIG, ...more });

  it('a best-of-3: "Round 2/3 · 1–0", and no duel pill', () => {
    live.match = bestOf3();
    const host = render();
    expect(pill(host)).toBeNull();
    expect(header(host)).toContain('scoring.rounds.counter(2,3) · 1–0');
  });

  it('a best-of-3 completed: its scores, the last round’s', () => {
    live.match = bestOf3({ status: 'completed', redScore: 4, blueScore: 5, redRoundWins: 2 });
    live.clock = { status: 'ended', activeMs: 0, runningFrom: null, events: [] };
    expect(scores(render())).toEqual(['4', '5']);
  });

  it('a best-of-3 chart draws the open round; a bout of one round, every row', () => {
    live.exchanges = [hit('red', 3, 1), hit('blue', 1, 2)];
    live.match = bestOf3();
    expect(chartScore(render())).toBe('0:1');
    live.match = bestOf3({ bestOf: 1, currentRound: 1 });
    expect(chartScore(render())).toBe('3:1');
  });

  it('an individual bout: no pill, no counter, its scores', () => {
    live.match = duelBout({
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      bestOf: undefined,
      currentRound: undefined,
      redRoundWins: undefined,
      blueRoundWins: undefined,
      redColour: null,
      blueColour: null,
    });
    const host = render();
    expect(pill(host)).toBeNull();
    expect(header(host)).not.toContain('scoring.rounds.counter');
    expect(scores(host)).toEqual(['1', '4']);
  });
});

/** The board and its line agree at the end (ruling 1967): the double limit wipes the board of a draw too. */
describe('the chart of a bout that its doubles ended', () => {
  const double = (round: number): ExchangeRow => ({
    ...hit('red', 0, round),
    type: 'double',
    scoringSide: null,
    scoreDelta: null,
  });
  const ended = (more: Partial<DisplayMatch>) => {
    live.match = duelBout({
      status: 'completed',
      matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
      bestOf: 1,
      currentRound: 1,
      redScore: 0,
      blueScore: 0,
      redRoundWins: 0,
      blueRoundWins: 0,
      ...more,
    });
    live.clock = { status: 'ended', activeMs: 0, runningFrom: null, events: [] };
    const host = render();
    return { board: scores(host), chart: chartScore(host), said: host.textContent };
  };

  it('as a draw: 0–0 on both, and no "double loss"', () => {
    live.exchanges = [hit('red', 2, 1), double(1)];
    const { board, chart, said } = ended({ endReason: 'max_doubles_draw' });
    expect([board, chart]).toEqual([['0', '0'], '0:0']);
    expect(said).not.toContain('doubleLoss');
  });

  it('as a loss for both, and with its result kept: as before', () => {
    live.exchanges = [hit('red', 2, 1), double(1)];
    const loss = ended({ endReason: 'max_doubles' });
    expect(loss.chart).toBe('0:0');
    expect(loss.said).toContain('scoring.boutFlow.doubleLoss');
    expect(ended({ endReason: 'max_doubles_result_stands', redScore: 2 }).chart).toBe('2:0');
  });

  it('in the last round of a best-of alone: the bout says "rounds spent", its round says why', () => {
    live.exchanges = [hit('red', 3, 1), hit('red', 2, 2), double(2)];
    const { board, chart } = ended({
      bestOf: 2,
      currentRound: 2,
      redRoundWins: 1,
      winnerSideId: 'lyon',
      endReason: 'rounds_spent',
      roundsJson: [
        { round: 1, redScore: 3, blueScore: 0, winnerColor: 'red', endReason: 'time_limit' },
        { round: 2, redScore: 0, blueScore: 0, winnerColor: null, endReason: 'max_doubles_draw' },
      ],
    });
    expect([board, chart]).toEqual([['0', '0'], '0:0']);
  });
});
