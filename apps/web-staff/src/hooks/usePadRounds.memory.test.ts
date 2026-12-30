// @vitest-environment jsdom
/**
 * The rounds hook hands the screen's one plan to its memory (review B5, Minor 5): a series the
 * tablet closed is remembered across a draw, and the remembered view is counted under that plan.
 *
 * Lyon (red) meets Paris (blue) in Pool A, 3 duels fought all. Lyon won duels 1 and 2 on the
 * tablet: the break of duel 2. The wifi is back: duel 1's hit and "Start duel 2" are taken, the
 * bout is not read again. Drawn again, the screen keeps the break of duel 2, 2–0 of 3, not decided.
 * A best-of-3 memory (the summary's count) would call the series for Lyon.
 */
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { boutPlanOf, type SeriesPlan } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { OutboxEntry } from '../offline/db';
import { hit } from '../offline/pad-series.fixtures';
import { DUELS, POOL_BOUT, wonOnTablet } from '../offline/pad-series.duels.fixtures';
import { usePadRounds, type PadRounds } from './usePadRounds';
import { TEAM_BOUT } from './who-starts.fixtures';

const POOL_DUEL: MatchInfo = {
  ...TEAM_BOUT,
  status: 'running',
  bestOf: 3,
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M2',
};
const POOL_PLAN = boutPlanOf(POOL_BOUT, DUELS);

/** What the tablet holds at one draw. */
interface Held {
  queued: ExchangeRow[];
  presses: OutboxEntry[];
}

let root: Root;
let answer: PadRounds | null = null;
const seen = (rounds: PadRounds) => {
  answer = rounds;
};

function Probe({ plan, held, onDraw }: { plan: SeriesPlan; held: Held; onDraw: typeof seen }) {
  const rounds = usePadRounds({
    askWhoStarts: () => Promise.resolve(),
    plan,
    match: POOL_DUEL,
    matchFormat: DUELS,
    afterblowMode: 'full',
    scoring: {
      activeExchanges: [],
      activeCorrections: [],
      activePenalties: [],
      pendingExchanges: held.queued,
      pendingCorrections: [],
      pendingPenalties: [],
      queuedRoundPresses: held.presses,
    },
    clockState: null,
    held: false,
    syncEngine: null,
    pressed: () => undefined,
    setError: () => undefined,
    readBout: () => undefined,
    t: (key) => key,
  });
  onDraw(rounds);
  return null;
}

const draw = (held: Held) =>
  act(() => root.render(createElement(Probe, { plan: POOL_PLAN, held, onDraw: seen })));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  answer = null;
  root = createRoot(document.createElement('div'));
});
afterEach(() => act(() => root.unmount()));

describe('the rounds hook remembers a series under the screen’s plan', () => {
  it('a Pool duel bout closed at 2–0 of 3 on the tablet stays at the break after a send', () => {
    const atTheBreak = wonOnTablet(['red', 'red']);
    draw({ queued: [...atTheBreak.queued], presses: atTheBreak.roundPresses });
    expect(answer!.series).toMatchObject({ round: 2, awaitingStart: true, by: 'tablet' });

    // Duel 1's hit and "Start duel 2" are taken; duel 2's hit is still queued; the row is old.
    draw({ queued: [hit('red', 4, 2)], presses: [] });

    expect(answer!.series).toMatchObject({
      round: 2,
      redRoundWins: 2,
      awaitingStart: true,
      decided: null,
    });
  });
});
