/**
 * A hit the server took, not yet in its list, counts only in the swap cue's counter of Exchanges
 * (ruling 1294; review FX2 I-A). There it keeps the light on, and "Change fighter" and Resume read
 * the swap due (spec 53). Everything else on the bout screen reads what it read before the fix: the
 * board and the round's tally lag together after a send, so no decision mixes an exact count with
 * a lagging board. How the counter counts it (once, in its round, until its list lands) is
 * `offline/sent-rows.test.ts`.
 *
 * The four stories of the review, each a moment just after a send, drawn through the rounds hook
 * with the screen's whole scoring data, the kept hits included (`MatchView` hands `scoring` to
 * `usePadRounds` whole). Before this fix the kept hit counted in the venues won and made the tablet
 * go ahead: (a) a round closed for the wrong Fighter, (b) red's score went gold and "End match"
 * skipped "End early?", (c) round 2 showed 0-0, (d) a drain closed a round for blue.
 *
 * web-staff has no React test setup: the hook is drawn once on the server renderer, which runs its
 * memos and its state (no effect), as in `usePadRounds.test.ts`.
 */
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  EDITION_2026_10,
  bestOfPlan,
  type MatchFormatConfig,
} from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it, vi } from 'vitest';
import { decidedSide, endIsEarly, endRefusedOnPad, pressedOn } from '../components/end-guard';
import type { MatchInfo } from '../components/MatchView';
import type { SwapQuestion } from '../lib/fighter-picker';
import {
  survivorCueTally,
  swapBoutOf,
  swapCountsOf,
  swapExchanges,
  swapLight,
  type SwapRows,
} from '../lib/swap-cue';
import type { OutboxEntry } from '../offline/db';
import type { PadSeries } from '../offline/pad-series';
import { showSeries } from '../offline/pad-series-memory';
import { FORMAT, closedRound, hit, start } from '../offline/pad-series.fixtures';
import type { SentRow } from '../offline/sent-rows';
import { askSwapThen, changeOccasion } from './useFighterPicker';
import type { MatchScoringData } from './useMatchScoringData';
import { usePadRounds } from './usePadRounds';
import { TEAM_BOUT } from './who-starts.fixtures';

/** Venues, 4 a round, the round stops once decided (the Pool's format of stories a and b). */
const VENUES_4: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  scoringUnit: 'venues',
  venuesPerRound: { pool: 4, bracket: 4, finals: 4 },
  stopWhenDecided: true,
};

/** A Fighter's bout, its row as the server last gave it. */
const boutRow = (over: Partial<MatchInfo>): MatchInfo => ({
  id: 'm1',
  matchNumberLabel: 'L1-P1-M01',
  status: 'running',
  redRegistrationId: 'red',
  blueRegistrationId: 'blue',
  redScore: 0,
  blueScore: 0,
  phaseType: 'pool',
  eventOver: false,
  decisionEdition: EDITION_2026_10,
  ...over,
});

let next = 1;
/** A clean hit of 1 to `side` in `round`, as the server lists it. */
const listed = (side: 'red' | 'blue', round = 1): ExchangeRow => ({
  id: `srv-${next}`,
  client_uuid: `listed-${next++}`,
  sequence: next,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-03T10:00:00.000Z',
  scoringSide: side,
  scoreDelta: 1,
  defenderDelta: null,
  round_number: round,
});

/** A clean hit to `side` the server took in `round`, not in the list yet: the tablet keeps its round. */
const kept = (_side: 'red' | 'blue', round = 1): SentRow => ({
  clientUuid: `kept-${next++}`,
  hit: { round },
  at: 150,
});

/** The rows of the screen, as the swap cue reads them (`SwapRows`). */
const rowsOf = (screen: Screen): SwapRows => ({
  activeExchanges: screen.list ?? [],
  pendingExchanges: screen.queued ?? [],
  sentExchanges: screen.sent ?? [],
  boutHeld: false,
});

/** What the screen holds at one draw: the server's list, the queue, and the hits kept. */
interface Screen {
  list?: ExchangeRow[];
  queued?: ExchangeRow[];
  presses?: OutboxEntry[];
  sent?: SentRow[];
}

/** The rounds the screen shows at one draw (no memory before it). */
function drawn(match: MatchInfo, matchFormat: MatchFormatConfig, screen: Screen): PadSeries {
  // The screen's scoring data, kept hits included: `MatchView` passes it whole.
  const scoring: Parameters<typeof usePadRounds>[0]['scoring'] &
    Pick<MatchScoringData, 'sentExchanges'> = {
    activeExchanges: screen.list ?? [],
    activeCorrections: [],
    activePenalties: [],
    pendingExchanges: screen.queued ?? [],
    pendingCorrections: [],
    pendingPenalties: [],
    queuedRoundPresses: screen.presses ?? [],
    sentExchanges: screen.sent ?? [],
  };
  let shown: PadSeries | null = null;
  function Probe() {
    shown = usePadRounds({
      askWhoStarts: () => Promise.resolve(),
      plan: bestOfPlan(match.bestOf ?? 1),
      match,
      matchFormat,
      afterblowMode: 'full',
      scoring,
      clockState: null,
      held: false,
      syncEngine: null,
      pressed: () => undefined,
      setError: () => undefined,
      readBout: () => undefined,
      t: (key) => key,
    }).series;
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return shown!;
}

/** The same draw with the kept hits left out: what the screen drew before the fix. */
const withoutKept = (match: MatchInfo, format: MatchFormatConfig, screen: Screen) =>
  drawn(match, format, { ...screen, sent: [] });

// (a) A best-of Pool bout. Red leads 2-0 in venues; blue's 3rd venue is taken and kept.
const A_MATCH = boutRow({ bestOf: 3, currentRound: 1, redScore: 2, blueScore: 0 });
const A_SCREEN: Screen = { list: [listed('red'), listed('red')], sent: [kept('blue')] };

// (b) The same in a bout of one round.
const B_MATCH = boutRow({ bestOf: 1, redScore: 2, blueScore: 0 });
const B_SCREEN = A_SCREEN;

// (c) A best-of bout first to 5: red took round 1 5-0. "Start round 2" and a red hit of 2 in round
// 2 were drawn queued, then both sent; the bout's row is the old one (round 1 closed, waiting).
const C_MATCH = boutRow({
  bestOf: 3,
  currentRound: 1,
  awaitingRoundAdvance: true,
  roundsJson: [closedRound(1, 5, 0)],
  redScore: 5,
  blueScore: 0,
});
const C_QUEUED: Screen = { queued: [hit('red', 2, 2)], presses: [start(2)] };
const C_SENT: Screen = { sent: [kept('red', 2)] };

// (d) A best-of bracket bout, 4 venues, no stop rule. Offline: red, red, blue, blue (2-2, it plays
// on). On reconnect the two reds are taken and kept; the two blues are still queued.
const D_FORMAT: MatchFormatConfig = { ...VENUES_4, stopWhenDecided: false };
const D_MATCH = boutRow({
  bestOf: 3,
  currentRound: 1,
  phaseType: 'single_elim',
  matchNumberLabel: 'QF1',
});
const D_SCREEN: Screen = {
  queued: [hit('blue', 1, 1), hit('blue', 1, 1)],
  sent: [kept('red'), kept('red')],
};

describe('the four stories of review FX2 I-A', () => {
  it('(a) blue’s 3rd venue kept: the round stays open, nobody wins it, no "Start round"', () => {
    const series = drawn(A_MATCH, VENUES_4, A_SCREEN);

    expect(series).toMatchObject({ round: 1, closed: [], awaitingStart: false, decided: null });
    expect(series).toMatchObject({ redScore: 2, blueScore: 0, redVenuesWon: 2, blueVenuesWon: 0 });
  });

  it('(b) in a bout of one round: no gold, "End early?" is asked, the End names no winner', () => {
    const series = drawn(B_MATCH, VENUES_4, B_SCREEN);
    const phase = { phaseType: 'pool' as const, matchNumberLabel: B_MATCH.matchNumberLabel };

    expect(decidedSide(series, phase, VENUES_4, EDITION_2026_10, false)).toBeNull();
    expect(
      endIsEarly(VENUES_4, 'pool', phase.matchNumberLabel, 30_000, series, EDITION_2026_10, false),
    ).toBe(true);
    expect(pressedOn(series, VENUES_4, phase, EDITION_2026_10, false)).toEqual({ red: 2, blue: 0 });
  });

  it('(c) round 2 started and its hit sent, the bout’s row still old: round 2 shows 2-0, not 0-0', () => {
    const at = { held: false, plan: bestOfPlan(3), read: C_MATCH };
    const before = showSeries(drawn(C_MATCH, FORMAT, C_QUEUED), null, at);
    expect(before.view).toMatchObject({ round: 2, redScore: 2, blueScore: 0 });

    const shown = showSeries(drawn(C_MATCH, FORMAT, C_SENT), before, at).view;

    expect(shown).toMatchObject({ round: 2, redScore: 2, blueScore: 0, awaitingStart: false });
    // The view shown is the memory, drawn while the hit was queued: the swap counter reads 1, not 2.
    expect(swapExchanges(C_MATCH, shown, rowsOf(C_SENT))).toBe(1);
  });

  it('(d) a drain, two reds kept and two blues queued: the round stays open', () => {
    const series = drawn(D_MATCH, D_FORMAT, D_SCREEN);

    expect(series).toMatchObject({ round: 1, closed: [], awaitingStart: false, decided: null });
    expect(series).toMatchObject({ redScore: 0, blueScore: 2, redVenuesWon: 0, blueVenuesWon: 2 });
  });
});

describe('the rounds are the same with the kept hits as without them', () => {
  it.each([
    ['(a)', A_MATCH, VENUES_4, A_SCREEN],
    ['(b)', B_MATCH, VENUES_4, B_SCREEN],
    ['(c)', C_MATCH, FORMAT, C_SENT],
    ['(d)', D_MATCH, D_FORMAT, D_SCREEN],
    ['a points bout, the 3rd hit kept', boutRow({ redScore: 2 }), FORMAT, A_SCREEN],
  ] as const)('%s', (_story, match, format, screen) => {
    expect(drawn(match, format, screen)).toEqual(withoutKept(match, format, screen));
  });
});

describe('the swap cue counts the kept hit (the finding of spec 53)', () => {
  // Lyon meet Paris, "every 3 exchanges". Two hits listed; the 3rd taken, not in the list yet.
  const SWAP_EVERY_3: MatchFormatConfig = {
    ...FORMAT,
    pointCap: 15,
    teamSwap: { count: 'exchanges', every: 3, who: 'together' },
  };
  const match: MatchInfo = { ...TEAM_BOUT, status: 'running', redScore: 2 };
  const screen: Screen = { list: [listed('red'), listed('red')], sent: [kept('red')] };
  /** As `useSwapCue` wires it: the series of the rounds hook, and its Exchanges from the rows. */
  const swap = () => {
    const series = drawn(match, SWAP_EVERY_3, screen);
    const exchanges = swapExchanges(match, series, rowsOf(screen));
    return { match, matchFormat: SWAP_EVERY_3, series, exchanges, survivor: null, levelSteps: 0 };
  };
  const counters = () => ({ ...swapCountsOf(swap()), elapsedMs: 20_000 });
  const halted = {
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

  it('the counter of Exchanges reads 3, the board 2', () => {
    expect(swap().series).toMatchObject({ redScore: 2 });
    expect(counters()).toMatchObject({ exchanges: 3, points: 2 });
  });

  it('the light is on at the halt', () => {
    const light = swapLight(swapBoutOf({ ...swap(), answers: {} }), halted);

    expect(light).toMatchObject({ red: { k: 1 }, blue: { k: 1 } });
  });

  it('"Change fighter" answers k = 1', async () => {
    const tap = { matchFormat: SWAP_EVERY_3, counters: counters() };

    expect(await changeOccasion(match, tap, 'red', null)).toMatchObject({
      kind: 'change',
      corner: 'red',
      answer: { k: 1 },
    });
  });

  it('a Resume in that gap asks "Swap due" first, and resumes nothing yet', async () => {
    const proceed = vi.fn(() => Promise.resolve());
    let opened: SwapQuestion | null = null;

    await askSwapThen(match, SWAP_EVERY_3, counters(), proceed, (question) => {
      opened = question;
    });

    expect(opened).not.toBeNull();
    expect(proceed).not.toHaveBeenCalled();
  });
});

describe('survivor: the kept hit feeds the cue and nothing else (rulings 1294, 1295)', () => {
  // Lyon (red) v Paris, own 5 points: Anna 5, Ben 5, Chloé 4 listed; Paris's hit on Chloé kept.
  const OWN = { count: 'points', every: 5, who: 'own' } as const;
  const SURVIVOR = {
    ...FORMAT,
    timeLimitsSeconds: { pool: 180, bracket: 180, finals: 180 },
    teamSwap: OWN,
  };
  const match: MatchInfo = { ...TEAM_BOUT, status: 'running', phaseType: 'pool', bestOf: 1 };
  const on = (n: number, points: number): ExchangeRow => ({
    ...listed('blue'),
    scoreDelta: points,
    first_striker_color: 'blue',
    first_strike_value: points,
    red_position: n,
  });
  const LIST = [on(1, 5), on(2, 5), on(3, 4)];
  const TOOK = { red: { position: 3, points: 1 }, blue: { position: null, points: 0 } };
  const chloe: SentRow = { clientUuid: 'kept-chloe', hit: { round: 1, took: TOOK }, at: 150 };
  const withKept: Screen = { list: LIST, sent: [chloe] };
  const bout = {
    matchFormat: SURVIVOR,
    afterblowMode: 'full' as const,
    redTeamSize: 3,
    blueTeamSize: 3,
  };
  /** Every decision the screen makes on its series, under survivor. */
  const decisions = (series: PadSeries) => ({
    gold: decidedSide(series, match, SURVIVOR, EDITION_2026_10, true),
    early: endIsEarly(SURVIVOR, 'pool', null, 30_000, series, EDITION_2026_10, true),
    refused: endRefusedOnPad({
      matchFormat: SURVIVOR,
      phaseType: 'pool',
      matchNumberLabel: null,
      elapsedMs: 30_000,
      score: series,
      levelStepsTaken: 0,
      survivorEnd: true,
      edition: EDITION_2026_10,
    }),
    pressed: pressedOn(series, SURVIVOR, match, EDITION_2026_10, true),
  });

  it('the cue counts Chloé 5 at once; the series’ tally still reads 4 (one round trip)', () => {
    const series = drawn(match, SURVIVOR, withKept);
    expect(series.survivor?.red.byNumber[3]).toBe(4);
    expect(survivorCueTally(match, series, rowsOf(withKept), bout).red.byNumber[3]).toBe(5);
  });

  it('the board, the series, the gold and the End are the same with the kept hit as without', () => {
    const series = drawn(match, SURVIVOR, withKept);
    expect(series).toEqual(withoutKept(match, SURVIVOR, withKept));
    expect(decisions(series)).toEqual(decisions(withoutKept(match, SURVIVOR, withKept)));
    expect(decisions(series).refused).toEqual({ reason: 'survivor_not_over' });
    // 3a's counter of Exchanges is as it was: it counts the kept hit, as before 1295.
    expect(swapExchanges(match, series, rowsOf(withKept))).toBe(4);
    // Only survivor's cue differs.
    const cue = (screen: Screen) => survivorCueTally(match, series, rowsOf(screen), bout);
    expect(cue(withKept)).not.toEqual(cue({ ...withKept, sent: [] }));
  });
});
