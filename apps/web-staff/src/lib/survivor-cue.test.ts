/**
 * Survivor's cue on the pad (slice 3 plan, call 22, S6; rulings 726, 1295). Lyon (red: Anna 1,
 * Ben 2, Chloé 3) fights Paris (blue, no names), "each team on its own, 5 points". The cue counts
 * what each side took from ROWS: the server's list, the queue, and the hits the server took that its
 * list has not brought yet (`KeptHit.took`), each hit once by `client_uuid`. Never a view shown.
 * "Is a swap due" itself is `swapDue`'s (`packages/types/src/team-swap.survivor.test.ts`).
 */
import 'fake-indexeddb/auto';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam } from '@myclash/types/lineups';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { ClockState } from '../components/scoreboard-clock';
import { TEAM_BOUT, lineupRow } from '../hooks/who-starts.fixtures';
import type { PadSeries } from '../offline/pad-series';
import type { OutboxEntry } from '../offline/db';
import {
  keptHitOf,
  sentHitsOnScreen,
  sentRowsOf,
  spentOf,
  type SentRow,
} from '../offline/sent-rows';
import {
  NO_BEEPS,
  NO_LIGHT,
  nextBeep,
  survivorCueOf,
  survivorCueTally,
  swapBoutOf,
  swapExchanges,
  swapLight,
  type SurvivorRows,
} from './swap-cue';

const seat = (n: number, name: string) => ({ teamSlotId: `slot-${n}`, position: n, name });
const LYON: BoutTeam = { size: 3, members: [seat(1, 'Anna'), seat(2, 'Ben'), seat(3, 'Chloé')] };
const MATCH: MatchInfo = {
  ...TEAM_BOUT,
  status: 'running',
  currentRound: 1,
  bestOf: 1,
  phaseType: 'pool',
  redTeam: LYON,
  blueTeam: { size: 3, members: [] },
};
const OWN_5: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  timeLimitsSeconds: { pool: 180, swiss: 180, bracket: 180, finals: 180 },
  teamSwap: { count: 'points', every: 5, who: 'own' },
};
const BOUT = {
  matchFormat: OWN_5,
  afterblowMode: 'full' as const,
  redTeamSize: 3,
  blueTeamSize: 3,
};
const ANNA_ON = [lineupRow({ teamSlotId: 'slot-1' })];

let n = 0;
/** Paris's clean hit of `value` on Lyon's number `on`, on the server's list. */
const parisHit = (on: number | null, value = 1, uuid = `listed-${++n}`): ExchangeRow => ({
  id: `srv-${uuid}`,
  client_uuid: uuid,
  sequence: n,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-03T10:00:00.000Z',
  scoringSide: 'blue',
  scoreDelta: value,
  defenderDelta: null,
  round_number: 1,
  first_striker_color: 'blue',
  first_strike_value: value,
  afterblow_value: null,
  red_position: on,
  blue_position: null,
});
/** Paris's hit of `value` on Lyon's number `on`, taken by the server and kept at `at`. */
function kept(uuid: string, on: number | null, value = 1, at = 150): SentRow {
  const row: OutboxEntry = {
    clientUuid: uuid,
    matchId: 'm1',
    sequence: 5,
    type: 'clean',
    occurredAt: '2026-12-03T10:00:00.000Z',
    firstStrikerColor: 'blue',
    firstStrikeValue: value,
    createdAt: 0,
    attempts: 0,
  };
  // The server's saved row (`markSynced` keeps it by `keptHitOf`): Paris gained `value`.
  const answer = { round_number: 1, red_score_delta: 0, blue_score_delta: value };
  const hit = keptHitOf(row, { ...answer, red_position: on, blue_position: null });
  return { clientUuid: uuid, hit: hit!, at };
}
/** Anna (1) has taken 4 on the server's list. */
const FOUR_ON_ANNA = [parisHit(1), parisHit(1), parisHit(1), parisHit(1)];

/** What the screen holds at one draw; the kept hits filtered as `useMatchScoringData` does. */
interface Screen {
  list?: ExchangeRow[];
  queued?: ExchangeRow[];
  sent?: SentRow[];
  askedAt?: number;
  takenBack?: ReadonlySet<string>;
}
function rowsOf(screen: Screen): SurvivorRows {
  const list = screen.list ?? [];
  const queued = screen.queued ?? [];
  const counted = new Set([...list, ...queued].map((row) => row.client_uuid!));
  const sent = sentHitsOnScreen(screen.sent ?? [], {
    askedAt: screen.askedAt ?? 100,
    takenBack: screen.takenBack ?? new Set(),
    counted,
  });
  const rows = { activeExchanges: list, pendingExchanges: queued, sentExchanges: sent };
  return { ...rows, boutHeld: false, lineups: ANNA_ON };
}
const annaTook = (screen: Screen) =>
  survivorCueTally(MATCH, { round: 1 }, rowsOf(screen), BOUT).red.byNumber[1] ?? 0;

const HALTED: ClockState = {
  matchId: 'm1',
  status: 'halted',
  activeMs: 60_000,
  runningFrom: null,
  totalActiveMs: 60_000,
  startedAt: '10:00',
};
function boutOf(screen: Screen, match = MATCH, format = OWN_5) {
  const rows = rowsOf(screen);
  const series = { round: 1, redScore: 0, blueScore: 5, awaitingStart: false };
  const shown = { round: 1 };
  const survivor = survivorCueOf({
    match,
    matchFormat: format,
    shown,
    rows,
    afterblowMode: 'full',
  });
  const exchanges = swapExchanges(match, series, rows);
  const args = { match, matchFormat: format, series, exchanges, survivor, levelSteps: 0 };
  return swapBoutOf({ ...args, answers: {} });
}
const lightOf = (screen: Screen, match = MATCH, format = OWN_5) =>
  swapLight(boutOf(screen, match, format), { boutStatus: 'paused', clock: HALTED, locked: false });

describe('ruling 1295: the cue does not dip after a send', () => {
  it('Anna 4 listed, Paris’s hit kept: the cue counts 5 and "Swap due" is lit', () => {
    const screen = { list: FOUR_ON_ANNA, sent: [kept('hit-5', 1)], askedAt: 100 };
    expect(annaTook(screen)).toBe(5);
    expect(lightOf(screen).red).toEqual({ key: 'team-lyon:own:n1', k: 1 });
  });

  it('the list lands holding the hit: still 5, counted once, and the body is spent', () => {
    const sent = [kept('hit-5', 1)];
    const list = [...FOUR_ON_ANNA, parisHit(1, 1, 'hit-5')];
    expect(annaTook({ list, sent, askedAt: 200 })).toBe(5);
    expect(spentOf(sent, 200)).toEqual(sent);
    // A read asked before the send that lands holding it: still once, by `client_uuid`.
    expect(annaTook({ list, sent, askedAt: 100 })).toBe(5);
  });
});

describe('rows, never a view (story X)', () => {
  it('the view shown already holds the hit (drawn while it was queued): counted once', () => {
    // The screen's memory (`pad-series-memory.ts`) holds the 5th hit; the cue never reads it.
    const memory = { round: 1, survivor: { red: { size: 3, byNumber: { 1: 5 }, unnumbered: 0 } } };
    const rows = rowsOf({ list: FOUR_ON_ANNA, sent: [kept('hit-5', 1)] });
    const shown = memory as unknown as Pick<PadSeries, 'round'>;
    expect(survivorCueTally(MATCH, shown, rows, BOUT).red.byNumber[1]).toBe(5);
  });

  it('a kept hit and a resend of it in the queue: once', () => {
    const queued = [{ ...parisHit(1, 1, 'hit-5'), pending: true }];
    expect(annaTook({ list: FOUR_ON_ANNA, queued, sent: [kept('hit-5', 1)] })).toBe(5);
  });

  it('a kept hit, the list on screen asked before it: counts', () => {
    expect(annaTook({ list: FOUR_ON_ANNA, sent: [kept('hit-5', 1, 1, 150)], askedAt: 100 })).toBe(
      5,
    );
  });

  it('voided elsewhere: counts until a read that left after it lands, then no more', () => {
    const sent = [kept('hit-5', 1)];
    expect(annaTook({ list: FOUR_ON_ANNA, sent, askedAt: 200 })).toBe(4);
    expect(spentOf(sent, 200)).toEqual(sent);
  });

  it('kept on another page (a reload): counts nowhere', () => {
    const synced = [
      {
        clientUuid: 'hit-5',
        matchId: 'm1',
        sequence: 5,
        serverId: 'srv-5',
        syncedAt: 0,
        sent: kept('hit-5', 1).hit,
        sentAt: { page: 150, origin: performance.timeOrigin + 1 },
      },
    ];
    expect(sentRowsOf(synced, performance.timeOrigin)).toEqual([]);
  });

  it('taken back by the undo: counts nowhere', () => {
    const screen = { list: FOUR_ON_ANNA, sent: [kept('hit-5', 1)], takenBack: new Set(['hit-5']) };
    expect(annaTook(screen)).toBe(4);
  });

  it('an API before the slot stamps (migration 0297) kept the round only: counts nothing (low)', () => {
    const roundOnly: SentRow = { clientUuid: 'hit-5', hit: { round: 1 }, at: 150 };
    expect(annaTook({ list: FOUR_ON_ANNA, sent: [roundOnly] })).toBe(4);
  });
});

describe('the light and the beep under survivor', () => {
  it('Anna at 4: nothing; at 5: Lyon’s light', () => {
    expect(lightOf({ list: FOUR_ON_ANNA.slice(1) })).toEqual(NO_LIGHT);
    expect(lightOf({ list: [parisHit(1, 5)] }).red).toEqual({ key: 'team-lyon:own:n1', k: 1 });
  });

  it('the beep, armed by a Resume, sounds once at 5', () => {
    const bout = boutOf({ list: [parisHit(1, 5)] });
    const running = { ...HALTED, status: 'running' as const };
    const armed = nextBeep({ ...NO_BEEPS, status: 'halted' }, bout, running, 60_000);
    expect(armed.beep).toBe(true);
    expect(nextBeep(armed.memory, bout, running, 61_000).beep).toBe(false);
  });

  it('Paris (no names): at 5 and at 10 a swap each; at 15 the team is out, nothing', () => {
    const lyonHits = (total: number): ExchangeRow[] => [
      {
        ...parisHit(null, total),
        first_striker_color: 'red',
        scoringSide: 'red',
        red_position: null,
      },
    ];
    expect(lightOf({ list: lyonHits(5) }).blue).toEqual({ key: 'team-paris:own:total', k: 1 });
    expect(lightOf({ list: lyonHits(10) }).blue).toEqual({ key: 'team-paris:own:total', k: 2 });
    expect(lightOf({ list: lyonHits(15) })).toEqual(NO_LIGHT);
  });

  it('a named side’s last Slot reaching N (Anna 5, Ben 5, Chloé 4 → 5): no cue', () => {
    const lastOn = [lineupRow({ turn: 3, position: 3, teamSlotId: 'slot-3', name: 'Chloé' })];
    const list = [parisHit(1, 5), parisHit(2, 5), parisHit(3, 5)];
    const rows = { ...rowsOf({ list }), lineups: lastOn };
    const shown = { round: 1 };
    const survivor = survivorCueOf({
      match: MATCH,
      matchFormat: OWN_5,
      shown,
      rows,
      afterblowMode: 'full',
    });
    const series = { round: 1, redScore: 0, blueScore: 15, awaitingStart: false };
    const args = {
      match: MATCH,
      matchFormat: OWN_5,
      series,
      exchanges: 3,
      survivor,
      levelSteps: 0,
    };
    const bout = swapBoutOf({ ...args, answers: {} });
    expect(swapLight(bout, { boutStatus: 'paused', clock: HALTED, locked: false })).toEqual(
      NO_LIGHT,
    );
  });

  it('a crossing afterblow that also brings Paris to 5: no cue on either side', () => {
    const before = [parisHit(1, 5), parisHit(2, 5)];
    const lastOn = [lineupRow({ turn: 3, position: 3, teamSlotId: 'slot-3', name: 'Chloé' })];
    // Chloé (3) takes 5 from Paris and hits back for 5: Lyon is out, and Paris has taken 5.
    const crossing: ExchangeRow = {
      ...parisHit(3, 5),
      type: 'afterblow',
      afterblow_value: 5,
    };
    const rows = { ...rowsOf({ list: [...before, crossing] }), lineups: lastOn };
    const survivor = survivorCueOf({
      match: MATCH,
      matchFormat: OWN_5,
      shown: { round: 1 },
      rows,
      afterblowMode: 'full',
    });
    expect(survivor?.blue.taken.unnumbered).toBe(5);
    const series = { round: 1, redScore: 5, blueScore: 15, awaitingStart: false };
    const args = {
      match: MATCH,
      matchFormat: OWN_5,
      series,
      exchanges: 3,
      survivor,
      levelSteps: 0,
    };
    const bout = swapBoutOf({ ...args, answers: {} });
    expect(swapLight(bout, { boutStatus: 'paused', clock: HALTED, locked: false })).toEqual(
      NO_LIGHT,
    );
    const running = { ...HALTED, status: 'running' as const };
    expect(nextBeep({ ...NO_BEEPS, status: 'halted' }, bout, running, 60_000).beep).toBe(false);
  });

  it('a bout copy with team ids and no sizes: the cue still lights at N, on the total', () => {
    const noMembers: MatchInfo = { ...MATCH, redTeam: undefined, blueTeam: undefined };
    expect(lightOf({ list: [parisHit(1, 5)] }, noMembers).red).toEqual({
      key: 'team-lyon:own:total',
      k: 1,
    });
  });

  it.each([
    ['best-of 3', { bestOf: { pool: 3, swiss: 3, bracket: 3, finals: 3 } }],
    ['a score counting down, kept by a kind switch', { scoringDirection: 'reverse_zero_loses' }],
  ] as const)('a refused `own` rule (%s): Anna at N, no light, no beep', (_, more) => {
    const refused = { ...OWN_5, ...more } as MatchFormatConfig;
    expect(
      survivorCueOf({
        match: MATCH,
        matchFormat: refused,
        shown: { round: 1 },
        rows: rowsOf({ list: [parisHit(1, 5)] }),
        afterblowMode: 'full',
      }),
    ).toBeNull();
    expect(lightOf({ list: [parisHit(1, 5)] }, MATCH, refused)).toEqual(NO_LIGHT);
    const bout = boutOf({ list: [parisHit(1, 5)] }, MATCH, refused);
    const running = { ...HALTED, status: 'running' as const };
    expect(nextBeep({ ...NO_BEEPS, status: 'halted' }, bout, running, 60_000).beep).toBe(false);
  });
});
