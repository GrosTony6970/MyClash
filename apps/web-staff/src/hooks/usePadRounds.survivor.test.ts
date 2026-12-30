/**
 * The rounds hook gives survivor's tally what the bout holds (slice 3 plan, S5): each team's size
 * from the bout's teams, and the afterblow mode of the bout's rules. A hit the server took that its
 * list has not brought yet counts nowhere in it (ruling 1294): the tally lags with the board after
 * a send, and only the swap cue counts a kept hit (S6).
 *
 * Lyon (red) fights Paris (blue), teams of 3, "each team on its own, 5 points". web-staff has no
 * React test setup: the hook is drawn once on the server renderer, as in `usePadRounds.test.ts`.
 */
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  bestOfPlan,
  type AfterblowMode,
  type MatchFormatConfig,
} from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { PadSeries } from '../offline/pad-series';
import type { SentRow } from '../offline/sent-rows';
import type { MatchScoringData } from './useMatchScoringData';
import { usePadRounds } from './usePadRounds';
import { LYON_TEAM, TEAM_BOUT } from './who-starts.fixtures';

const SURVIVOR: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamSwap: { count: 'points', every: 5, who: 'own' },
};

const RELAY: MatchInfo = { ...TEAM_BOUT, status: 'running', bestOf: 1, phaseType: 'pool' };

/** Lyon's afterblow on the list: Lyon strikes Paris's Marc (1) first, and Marc hits Anna (1) back. */
const lyonAfterblow = (strike: number, after: number): ExchangeRow => ({
  id: 'srv-1',
  client_uuid: 'listed-1',
  sequence: 1,
  type: 'afterblow',
  voided: false,
  occurredAt: '2026-12-03T10:00:00.000Z',
  first_striker_color: 'red',
  first_strike_value: strike,
  afterblow_value: after,
  red_position: 1,
  blue_position: 1,
});

/** What the screen holds at one draw: the list, and the hits kept. */
interface Screen {
  match?: MatchInfo;
  afterblowMode?: AfterblowMode;
  list?: ExchangeRow[];
  sent?: SentRow[];
}

/** The rounds the screen shows at one draw, with its whole scoring data (`MatchView` passes it). */
function drawn(screen: Screen): PadSeries {
  const scoring: Parameters<typeof usePadRounds>[0]['scoring'] &
    Pick<MatchScoringData, 'sentExchanges'> = {
    activeExchanges: screen.list ?? [],
    activeCorrections: [],
    activePenalties: [],
    pendingExchanges: [],
    pendingCorrections: [],
    pendingPenalties: [],
    queuedRoundPresses: [],
    sentExchanges: screen.sent ?? [],
  };
  let shown: PadSeries | null = null;
  function Probe() {
    shown = usePadRounds({
      askWhoStarts: () => Promise.resolve(),
      plan: bestOfPlan((screen.match ?? RELAY).bestOf ?? 1),
      match: screen.match ?? RELAY,
      matchFormat: SURVIVOR,
      afterblowMode: screen.afterblowMode ?? 'full',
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

const side = (byNumber: Record<number, number>) => ({ size: 3, byNumber, unnumbered: 0 });

describe('the rounds hook feeds survivor’s tally from the bout', () => {
  it('the bout’s afterblow mode: deductive nets the afterblow, full counts both', () => {
    const list = [lyonAfterblow(3, 1)];
    expect(drawn({ list, afterblowMode: 'deductive' }).survivor).toEqual({
      red: side({}),
      blue: side({ 1: 2 }),
    });
    expect(drawn({ list, afterblowMode: 'full' }).survivor).toEqual({
      red: side({ 1: 1 }),
      blue: side({ 1: 3 }),
    });
  });

  it('each team’s size from the bout; a copy with no teams read has no tally', () => {
    const list = [lyonAfterblow(3, 0)];
    const lyonOfTwo = { ...RELAY, redTeam: { ...LYON_TEAM, size: 2 } };
    expect(drawn({ match: lyonOfTwo, list }).survivor?.red.size).toBe(2);
    const keptBeforeTheRead = { ...RELAY, redTeam: undefined, blueTeam: undefined };
    expect(drawn({ match: keptBeforeTheRead, list })).not.toHaveProperty('survivor');
    const unread = { ...RELAY, redTeam: 'unknown' as const };
    expect(drawn({ match: unread, list })).not.toHaveProperty('survivor');
  });
});

describe('a hit the server took, not yet on its list, counts nowhere in the tally (ruling 1294)', () => {
  it('Lyon’s hit kept after the send, the queue empty: the tally is the list’s alone', () => {
    const list = [lyonAfterblow(4, 0)];
    // Kept with its `took` (ruling 1295): Paris's number 1 took 1 more; the tally reads none.
    const took = { red: { position: 1, points: 0 }, blue: { position: 1, points: 1 } };
    const kept: SentRow = { clientUuid: 'kept-1', hit: { round: 1, took }, at: 150 };
    const shown = drawn({ list, sent: [kept] });
    expect(shown.survivor).toEqual({ red: side({}), blue: side({ 1: 4 }) });
    expect(shown).toEqual(drawn({ list, sent: [] }));
  });
});
