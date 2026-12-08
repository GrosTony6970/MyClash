/**
 * The swap cue's count of Exchanges, from the rows (`swapExchanges`; review FX3 I-B). A hit the
 * server took leaves the queue at once, and the screen can keep showing the round view it drew while
 * the hit was queued (`pad-series-memory.ts`). That view already counts the hit, so a count put on
 * top of it counted the hit twice: the light came on one Exchange early, and "Change fighter" wrote
 * an answer for a swap not due yet. The count reads rows instead: the server's list, the queue and
 * the hits the server took, each hit in one of them only.
 */
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_MATCH_FORMAT_CONFIG, bestOfPlan, type MatchFormatConfig } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { changeOccasion } from '../hooks/fighter-picker-taps';
import { useSwapCue, type SwapCue } from '../hooks/useSwapCue';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import type { OutboxEntry } from '../offline/db';
import { padSeries, type PadSeries } from '../offline/pad-series';
import { showSeries, type SeriesMemory } from '../offline/pad-series-memory';
import {
  FORMAT,
  bout,
  closedRound,
  double,
  end,
  hit,
  row,
  start,
} from '../offline/pad-series.fixtures';
import type { SentRow } from '../offline/sent-rows';
import { NO_LIGHT, swapCountsOf, swapExchanges, type SwapRows } from './swap-cue';

let next = 1;
/** A clean hit of 1 to `side` in `round`, as the server lists it. */
const listed = (side: 'red' | 'blue', round: number, uuid = `listed-${next++}`): ExchangeRow => ({
  id: `srv-${uuid}`,
  client_uuid: uuid,
  sequence: next++,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-03T10:00:00.000Z',
  scoringSide: side,
  scoreDelta: 1,
  defenderDelta: null,
  round_number: round,
});

/** A hit the server took in `round`, not in the list on screen yet. */
const kept = (round: number, clientUuid = `kept-${next++}`): SentRow => ({
  clientUuid,
  hit: { round },
  at: 150,
});

/** A "no exchange" the tablet still holds. */
const noExchange = (round?: number) => ({ ...row('no_exchange', round), pending: true });

/** What the screen holds at one draw. */
interface Screen {
  list?: ExchangeRow[];
  queued?: ExchangeRow[];
  presses?: OutboxEntry[];
  sent?: SentRow[];
  held?: boolean;
}

const rowsOf = (screen: Screen): SwapRows => ({
  activeExchanges: screen.list ?? [],
  pendingExchanges: screen.queued ?? [],
  sentExchanges: screen.sent ?? [],
  boutHeld: screen.held ?? false,
});

/** The round view computed at one draw, from the bout's row as `usePadRounds` reads it. */
const viewNow = (match: MatchInfo, matchFormat: MatchFormatConfig, screen: Screen): PadSeries =>
  padSeries(
    bout({
      bestOf: match.bestOf ?? 1,
      phaseType: match.phaseType ?? undefined,
      matchNumberLabel: match.matchNumberLabel,
      matchFormat,
      server: {
        currentRound: match.currentRound ?? 1,
        awaitingRoundAdvance: !!match.awaitingRoundAdvance,
        over: match.status === 'completed' || match.status === 'voided',
        roundsJson: match.roundsJson,
        redScore: match.redScore,
        blueScore: match.blueScore,
      },
      exchanges: screen.list ?? [],
      queued: screen.queued ?? [],
      roundPresses: screen.presses ?? [],
      held: screen.held ?? false,
    }),
  );

/** Two draws: the first with the hit queued, the second once it was sent, the row still old. */
function twoDraws(match: MatchInfo, format: MatchFormatConfig, first: Screen, second: Screen) {
  const at = { held: false, plan: bestOfPlan(match.bestOf ?? 1), read: match };
  const memory: SeriesMemory = showSeries(viewNow(match, format, first), null, at);
  return showSeries(viewNow(match, format, second), memory, at).view;
}

const HALTED = {
  boutStatus: 'paused',
  clock: {
    matchId: 'm1',
    status: 'halted' as const,
    activeMs: 20_000,
    runningFrom: null,
    totalActiveMs: 20_000,
    startedAt: '10:00',
  },
  locked: false,
};

/** The cue at a halt (its count and its light), through the hook as `MatchView` calls it. */
function cueOf(match: MatchInfo, matchFormat: MatchFormatConfig, series: PadSeries, s: Screen) {
  const drawn: { cue?: SwapCue } = {};
  function Probe() {
    const scoring = { ...rowsOf(s), lineups: [] };
    const args = { match, matchFormat, series, levelSteps: 0, answers: {}, scoring };
    drawn.cue = useSwapCue({
      ...args,
      ...HALTED,
      afterblowMode: 'full',
      tapRef: { current: null },
    });
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const { bout, light } = drawn.cue!;
  return { exchanges: bout?.counts.exchanges, light };
}

/** What "Change fighter" carries for red, from the numbers of that draw. */
const changeAt = (match: MatchInfo, matchFormat: MatchFormatConfig, series: PadSeries, s: Screen) =>
  changeOccasion(
    match,
    {
      matchFormat,
      counters: {
        ...swapCountsOf({
          match,
          matchFormat,
          series,
          exchanges: swapExchanges(match, series, rowsOf(s)),
          survivor: null,
          levelSteps: 0,
        }),
        elapsedMs: 20_000,
      },
    },
    'red',
    null,
  );

describe('with no memory, the count is the round shown’s rows, placed as `padSeries` places them', () => {
  const ROUND_1_CLOSED = { awaitingRoundAdvance: true, roundsJson: [closedRound(1, 5, 0)] };
  const cases: [string, Partial<MatchInfo>, Screen, { round: number; exchanges: number }][] = [
    [
      'a bout of one round: every listed and queued row',
      {},
      { list: [listed('red', 1), listed('red', 1)], queued: [hit('red', 1)], sent: [kept(1)] },
      { round: 1, exchanges: 4 },
    ],
    [
      'best of 3, the server’s view: the listed rows of the open round',
      { bestOf: 3, currentRound: 2, roundsJson: [closedRound(1, 5, 0)] },
      { list: [listed('red', 1), listed('red', 2)], sent: [kept(1), kept(2)] },
      { round: 2, exchanges: 2 },
    ],
    [
      'best of 3, the tablet ahead: a row queued in round 2',
      { bestOf: 3, ...ROUND_1_CLOSED },
      { list: [listed('red', 1)], queued: [hit('red', 1, 2)], presses: [start(2)] },
      { round: 2, exchanges: 1 },
    ],
    [
      'best of 3: a queued row of no round or an earlier one counts in the server’s round',
      { bestOf: 3, currentRound: 2, roundsJson: [closedRound(1, 5, 0)] },
      { queued: [hit('red', 1), hit('blue', 1, 1)], sent: [kept(2)] },
      { round: 2, exchanges: 3 },
    ],
    [
      'best of 3, a row held: the queue counts in the server’s round',
      { bestOf: 3, ...ROUND_1_CLOSED },
      { queued: [hit('red', 1, 2)], presses: [start(2)], held: true, sent: [kept(1)] },
      { round: 1, exchanges: 2 },
    ],
    [
      'best of 3, the bout over: the queue counts in the server’s round',
      { bestOf: 3, status: 'completed' },
      { list: [listed('red', 1)], queued: [hit('red', 1, 2)], presses: [start(2)] },
      { round: 1, exchanges: 2 },
    ],
    [
      'a "no exchange" counts, listed or queued',
      {},
      { list: [row('clean'), row('double'), row('no_exchange')], queued: [noExchange()] },
      { round: 1, exchanges: 4 },
    ],
    [
      'best of 3: only the open round’s rows',
      { bestOf: 3, currentRound: 2, roundsJson: [closedRound(1, 5, 0)] },
      {
        list: [row('clean', 1), row('double', 1), row('no_exchange', 2)],
        queued: [hit('blue', 1, 2), double(2)],
      },
      { round: 2, exchanges: 3 },
    ],
    [
      'best of 3: 0 in a new round the tablet opened',
      { bestOf: 3 },
      {
        list: [row('clean', 1), row('no_exchange', 1)],
        queued: [hit('red', 1, 1), noExchange(1)],
        presses: [end(1, 1, 0), start(2)],
      },
      { round: 2, exchanges: 0 },
    ],
  ];

  it.each(cases)('%s', (_case, over, screen, expected) => {
    const match: MatchInfo = { ...TEAM_BOUT, status: 'running', ...over };
    const series = viewNow(match, FORMAT, screen);

    expect(series.round).toBe(expected.round);
    expect(swapExchanges(match, series, rowsOf(screen))).toBe(expected.exchanges);
  });

  it('a card is no Exchange: the rows the counter reads hold no card', () => {
    expectTypeOf<keyof SwapRows>().toEqualTypeOf<
      'activeExchanges' | 'pendingExchanges' | 'sentExchanges' | 'boutHeld'
    >();
  });
});

describe('the memory stands: a sent hit counts once (review FX3 I-B)', () => {
  // Lyon meet Paris, best of 3, "swap every 2 exchanges". Round 1 is closed.
  const EVERY_2: MatchFormatConfig = {
    ...FORMAT,
    teamSwap: { count: 'exchanges', every: 2, who: 'together' },
  };
  const MATCH: MatchInfo = {
    ...TEAM_BOUT,
    status: 'running',
    bestOf: 3,
    currentRound: 1,
    awaitingRoundAdvance: true,
    roundsJson: [closedRound(1, 5, 0)],
    redScore: 5,
  };
  // "Start round 2" and a red hit, sent in one pass; the bout's row still says "round 1, waiting".
  const FIRST = { queued: [hit('red', 1, 2)], presses: [start(2)] };
  const SENT = { sent: [kept(2, 'hit-1')] };

  it('after one Exchange of round 2: no light, and "Change fighter" answers no swap', async () => {
    const shown = twoDraws(MATCH, EVERY_2, FIRST, SENT);
    // The view shown is the memory, drawn while the hit was queued: it holds the hit.
    expect(shown).toMatchObject({ round: 2, redScore: 1, by: 'tablet' });

    expect(swapExchanges(MATCH, shown, rowsOf(SENT))).toBe(1);
    expect(cueOf(MATCH, EVERY_2, shown, SENT)).toEqual({ exchanges: 1, light: NO_LIGHT });
    expect(await changeAt(MATCH, EVERY_2, shown, SENT)).toEqual({ kind: 'change', corner: 'red' });
  });

  it('the true 2nd Exchange of round 2 lights k = 1', async () => {
    // The list brings the 1st back; the 2nd is queued; the bout's row is still the old one.
    const second = { list: [listed('red', 2, 'hit-1')], queued: [hit('blue', 1, 2)] };
    const shown = twoDraws(MATCH, EVERY_2, SENT, second);

    expect(swapExchanges(MATCH, shown, rowsOf(second))).toBe(2);
    expect(cueOf(MATCH, EVERY_2, shown, second)).toMatchObject({
      exchanges: 2,
      light: { red: { k: 1 }, blue: { k: 1 } },
    });
    expect(await changeAt(MATCH, EVERY_2, shown, second)).toMatchObject({ answer: { k: 1 } });
  });

  it('a round the tablet closed: the taps at the round break count the closing hit once', async () => {
    // 4 venues a round, no stop. Red took 3; blue's hit, the 4th, closed round 1 on the tablet.
    const VENUES_EVERY_5: MatchFormatConfig = {
      ...DEFAULT_MATCH_FORMAT_CONFIG,
      scoringUnit: 'venues',
      venuesPerRound: { pool: 4, bracket: 4, finals: 4 },
      stopWhenDecided: false,
      teamSwap: { count: 'exchanges', every: 5, who: 'together' },
    };
    const match: MatchInfo = { ...TEAM_BOUT, status: 'running', bestOf: 3, phaseType: 'pool' };
    const list = [listed('red', 1), listed('red', 1), listed('red', 1)];
    const shown = twoDraws(
      match,
      VENUES_EVERY_5,
      { list, queued: [hit('blue', 1, 1)] },
      { list, sent: [kept(1)] },
    );
    // The view shown holds the closing hit: three venues do not close the round, the 4th does.
    expect(shown).toMatchObject({ round: 1, awaitingStart: true, by: 'tablet' });

    expect(swapExchanges(match, shown, rowsOf({ list, sent: [kept(1)] }))).toBe(4);
    expect(await changeAt(match, VENUES_EVERY_5, shown, { list, sent: [kept(1)] })).toEqual({
      kind: 'change',
      corner: 'red',
    });
  });
});
