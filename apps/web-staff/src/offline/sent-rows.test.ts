/**
 * No dip after a send in the swap cue's counter of Exchanges (rulings 1292, 1294). Lyon meet Paris,
 * "every 3 exchanges", with the network. The 3rd hit is sent and the server takes it: it leaves the
 * queue at once, and the bout's lists are read only when the send has ended. In that gap the
 * counter read 2: the swap light went out, and a "Change fighter" tapped then answered nothing.
 * `markSynced` now keeps the round the server put the hit in, and the swap counter counts it until
 * a read of the list of hits that left after it has landed (`sent-rows.ts`). Nothing else counts
 * it: the board and the round view are as they were before, one hit low for a moment, never high
 * (review FX2 I-A). The light, "Change fighter" and Resume in that gap, and the review's four
 * stories, are in `hooks/sent-hits-swap-only.test.ts`.
 */
import 'fake-indexeddb/auto';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  DEFAULT_SCORING_CONFIG,
  type MatchFormatConfig,
} from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { swapCountsOf, swapExchanges } from '../lib/swap-cue';
import { db, type OutboxEntry } from './db';
import { forgetBout } from './kept-bout';
import { clearMatch, discardRejected, getPendingForMatch, markSynced } from './outbox';
import { padSeries, type ServerRounds } from './pad-series';
import { ROUND_1, bout, closedRound } from './pad-series.fixtures';
import { pendingRowsForMatch } from './pending-events';
import { discardBoutOf } from './press-queue';
import { sentHitsOnScreen, sentRowsOf, type SentRow } from './sent-rows';
import { SyncEngine } from './sync';
import {
  API_URL,
  OFFLINE,
  addCard,
  addHit,
  clearStore,
  mockServer,
  refused,
  type Answer,
} from './sync.press.fixtures';

beforeEach(clearStore);

const keptOf = async (matchId = 'm1') =>
  sentRowsOf(await db.synced.where('matchId').equals(matchId).toArray(), performance.timeOrigin);
const uuidsOf = (rows: readonly SentRow[]) => rows.map(({ clientUuid }) => clientUuid);

/** The server's answer to a hit it saved: its row, in round `round`. */
const saved = (round = 1, voided = false): Answer => ({
  status: 201,
  body: { id: 'srv-1', round_number: round, voided },
});

async function drained(answer: (call: string) => Answer | undefined = () => saved()) {
  mockServer(answer);
  await new SyncEngine(API_URL).drain();
}

describe('markSynced keeps a small body of a hit the server took', () => {
  it('the round the server’s answer names: nothing else', async () => {
    const before = performance.now();
    const id = await addHit('m1', 'hit-3');

    await markSynced(id, 'hit-3', 'm1', 7, 'srv-3', undefined, { round_number: 2, voided: false });

    expect(await getPendingForMatch('m1')).toEqual([]);
    const row = await db.synced.get('hit-3');
    expect(row?.sent).toEqual({ round: 2 });
    expect(row?.sentAt?.page).toBeGreaterThanOrEqual(before);
    // The page's clock and its page, as `SyncedEntry.sentAt` says: no time of day.
    expect(row?.sentAt).toEqual({ page: row?.sentAt?.page, origin: performance.timeOrigin });
  });

  it('in the transaction that takes it out: a store that refuses the keep leaves it queued', async () => {
    const id = await addHit('m1', 'hit-3');
    vi.spyOn(db.synced, 'put').mockRejectedValueOnce(new Error('quota'));

    await expect(
      markSynced(id, 'hit-3', 'm1', 7, 'srv-3', undefined, { round_number: 1 }),
    ).rejects.toThrow('quota');

    expect((await getPendingForMatch('m1')).map((entry) => entry.clientUuid)).toEqual(['hit-3']);
    expect(await db.synced.count()).toBe(0);
  });

  it('not a card: a card is no Exchange, and its reason stays off the store', async () => {
    const id = await addCard('m1', 'card-1');

    await markSynced(id, 'card-1', 'm1', 4, 'srv-card-1', undefined, { round_number: 1 });

    const row = await db.synced.get('card-1');
    expect(row).toMatchObject({ clientUuid: 'card-1', serverId: 'srv-card-1' });
    expect(row?.sent).toBeUndefined();
    expect(row?.sentAt).toBeUndefined();
  });

  it('not a hit whose answer does not say its round', async () => {
    const id = await addHit('m1', 'hit-1');

    await markSynced(id, 'hit-1', 'm1', 1, 'srv-1');

    expect(await keptOf()).toEqual([]);
  });
});

describe('only a hit the server took, and that stands, is kept', () => {
  it('a hit the server took', async () => {
    await addHit('m1', 'hit-1');

    await drained();

    expect(uuidsOf(await keptOf())).toEqual(['hit-1']);
  });

  it('not a resend the server answers with its voided row: the undo took it back', async () => {
    await addHit('m1', 'hit-1');

    await drained(() => saved(1, true));

    expect(await getPendingForMatch('m1')).toEqual([]);
    expect(await keptOf()).toEqual([]);
  });

  it('a second try under a fresh sequence keeps the round of its own answer', async () => {
    await addHit('m1', 'hit-1');
    let tries = 0;

    await drained(() => (++tries === 1 ? refused(400, 'sequence_taken') : saved(2)));

    expect((await keptOf()).map(({ hit }) => hit.round)).toEqual([2]);
  });

  it('not a hit the server refused: it is held, and kept nowhere', async () => {
    await addHit('m1', 'hit-1');

    await drained(() => refused(400, 'match_locked'));

    expect(await db.rejected.count()).toBe(1);
    expect(await keptOf()).toEqual([]);
  });

  it('not a hit that met no network: it stays queued, as before (hard rule 3)', async () => {
    await addHit('m1', 'hit-1');

    await drained(() => OFFLINE);

    expect(await getPendingForMatch('m1')).toHaveLength(1);
    expect(await keptOf()).toEqual([]);
  });

  it('not a held hit discarded in Review, nor the bout’s rows discarded with it', async () => {
    await addHit('m1', 'hit-1');
    await addHit('m1', 'hit-2');
    await drained(() => refused(400, 'match_locked'));
    const [held] = await db.rejected.toArray();

    expect(await discardBoutOf(held!.id!)).toBe(2);
    await addHit('m1', 'hit-3');
    await drained(() => refused(400, 'match_locked'));
    await discardRejected((await db.rejected.toArray())[0]!.id!);

    expect(await keptOf()).toEqual([]);
  });
});

/** A hit of 1 point to red, as the server lists it. */
const listedHit = (clientUuid: string, sequence: number, round = 1): ExchangeRow => ({
  id: `srv-${clientUuid}`,
  client_uuid: clientUuid,
  sequence,
  type: 'clean',
  voided: false,
  occurredAt: '2026-12-03T10:00:00.000Z',
  scoringSide: 'red',
  scoreDelta: 1,
  defenderDelta: null,
  round_number: round,
});

/** A hit the server took at `at` on the page's clock, in `round`. */
const taken = (clientUuid: string, at: number, round = 1): SentRow => ({
  clientUuid,
  hit: { round },
  at,
});

const H1 = listedHit('hit-1', 1);
const H2 = listedHit('hit-2', 2);
/** The 3rd hit, taken by the server at 150 on the page's clock. */
const H3_TAKEN = taken('hit-3', 150);

const SWAP_EVERY_3: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  pointCap: 15,
  teamSwap: { count: 'exchanges', every: 3, who: 'together' },
};

/**
 * The bout as the screen reads it: the round view from its list, its row and the queue, as before
 * the fix (`padSeries`), and the swap counters with the hits kept (`swapExchanges`, `swapCountsOf`).
 */
function onScreen(args: {
  list: ExchangeRow[];
  sent?: SentRow[];
  queued?: OutboxEntry[];
  askedAt: number;
  takenBack?: ReadonlySet<string>;
  server?: ServerRounds;
  bestOf?: number;
}) {
  const pending = pendingRowsForMatch({
    entries: args.queued ?? [],
    config: DEFAULT_SCORING_CONFIG,
    scoringUnit: 'points',
    serverExchanges: args.list,
    serverPenalties: [],
    serverProtests: [],
  });
  const counted = new Set([...args.list, ...pending.exchanges].map((row) => row.client_uuid!));
  const at = { askedAt: args.askedAt, takenBack: args.takenBack ?? new Set<string>(), counted };
  const sent = sentHitsOnScreen(args.sent ?? [H3_TAKEN], at);
  const server = args.server ?? { ...ROUND_1, redScore: 2 };
  const bestOf = args.bestOf ?? 1;
  const series = padSeries(
    bout({
      bestOf,
      matchFormat: SWAP_EVERY_3,
      server,
      exchanges: args.list,
      queued: pending.exchanges,
    }),
  );
  const match = { ...TEAM_BOUT, bestOf, currentRound: server.currentRound };
  const rows = {
    activeExchanges: args.list,
    pendingExchanges: pending.exchanges,
    sentExchanges: sent,
    boutHeld: false,
  };
  const counts = swapCountsOf({
    match,
    matchFormat: SWAP_EVERY_3,
    series,
    exchanges: swapExchanges(match, series, rows),
    survivor: null,
    levelSteps: 0,
  });
  return { series, counts };
}

describe('the swap counter of Exchanges counts a hit the server took until its list brings it', () => {
  it('the 3rd hit, taken after the list on screen was asked for, counts: 3, not 2', () => {
    expect(onScreen({ list: [H1, H2], askedAt: 100 }).counts.exchanges).toBe(3);
  });

  it('counted once: a list read that left before it holds it, 3', () => {
    const H3 = listedHit('hit-3', 3);

    expect(onScreen({ list: [H1, H2, H3], askedAt: 100 }).counts.exchanges).toBe(3);
  });

  it('counted once: the list read that left after it brings it back, still 3', () => {
    const H3 = listedHit('hit-3', 3);

    expect(onScreen({ list: [H1, H2, H3], askedAt: 200 }).counts.exchanges).toBe(3);
  });

  it('counted once: a copy of it queued again counts as the queue’s, 3', () => {
    const copy: OutboxEntry = {
      clientUuid: 'hit-3',
      matchId: 'm1',
      sequence: 3,
      type: 'clean',
      firstStrikerColor: 'red',
      firstStrikeValue: 1,
      occurredAt: '2026-12-03T10:00:00.000Z',
      createdAt: 0,
      attempts: 0,
    };

    expect(onScreen({ list: [H1, H2], queued: [copy], askedAt: 100 }).counts.exchanges).toBe(3);
  });

  it('voided elsewhere: once a list read that left after it has landed, it counts no more', () => {
    expect(onScreen({ list: [H1, H2], askedAt: 200 }).counts.exchanges).toBe(2);
  });

  it('taken back on the tablet: it counts no more, as a server row', () => {
    const takenBack = new Set(['hit-3']);

    expect(onScreen({ list: [H1, H2], askedAt: 100, takenBack }).counts.exchanges).toBe(2);
  });

  it('a hit kept on another page counts nowhere: every read of this page left after it', async () => {
    const id = await addHit('m1', 'hit-1');
    await markSynced(id, 'hit-1', 'm1', 1, 'srv-1', undefined, { round_number: 1 });
    const rows = await db.synced.toArray();

    expect(sentRowsOf(rows, performance.timeOrigin)).toHaveLength(1);
    expect(sentRowsOf(rows, performance.timeOrigin + 1)).toEqual([]);
  });
});

describe('nothing but the swap counter of Exchanges counts it (ruling 1294, review FX2 I-A)', () => {
  it('the bout’s row read before the hit: the board reads one low, the swap counter does not', () => {
    const { series, counts } = onScreen({ list: [H1, H2], askedAt: 100 });

    expect(series).toMatchObject({ redScore: 2 });
    expect(counts).toMatchObject({ exchanges: 3, points: 2 });
  });

  it('the bout’s row read after the hit: the total counts it once, never twice', () => {
    const { series } = onScreen({
      list: [H1, H2],
      askedAt: 100,
      server: { ...ROUND_1, redScore: 3 },
    });

    expect(series.redScore).toBe(3);
    expect(series.redQueued).toBe(0);
  });
});

describe('a hit the server took counts in the round the server put it in', () => {
  // Offline, red took 3 hits in round 1 and 1 in round 2; one send took all of them.
  const kept = [taken('v1', 150, 1), taken('v2', 151, 1), taken('v3', 152, 1), taken('v4', 153, 2)];
  const roundsOf = (server: ServerRounds) =>
    onScreen({ list: [], sent: kept, askedAt: 100, server, bestOf: 3 });

  it('round 1 closed on the server, round 2 open: round 2 counts none of round 1’s', () => {
    const { series, counts } = roundsOf({
      ...ROUND_1,
      currentRound: 2,
      roundsJson: [closedRound(1, 3, 0)],
      redScore: 1,
    });

    expect(series).toMatchObject({ round: 2 });
    expect(counts).toMatchObject({ round: 2, exchanges: 1 });
  });

  it('the server’s row still on round 1: round 1 counts its three once, and the view stays the server’s', () => {
    const { series, counts } = roundsOf({ ...ROUND_1, redScore: 3 });

    expect(series).toMatchObject({ round: 1, closed: [], by: 'server', awaitingStart: false });
    expect(counts).toMatchObject({ round: 1, exchanges: 3 });
  });
});

describe('a hit kept by a send, then its bout forgotten, cleared or reset', () => {
  /** The screen mounted again: it opens now, and no list has landed yet. */
  const mountedAgain = (sent: readonly SentRow[]) =>
    sentHitsOnScreen(sent, {
      askedAt: performance.now(),
      takenBack: new Set(),
      counted: new Set(),
    });

  it('counts nowhere once the bout is forgotten and its queue cleared', async () => {
    await addHit('m1', 'hit-1');
    await drained();
    expect(uuidsOf(await keptOf())).toEqual(['hit-1']);

    await forgetBout('m1');
    await clearMatch('m1');

    expect(mountedAgain(await keptOf())).toEqual([]);
  });

  it('counts nowhere after a Reset: the first list read after it holds no hit', async () => {
    await addHit('m1', 'hit-1');
    await drained();
    const sent = await keptOf();
    expect(uuidsOf(sent)).toEqual(['hit-1']);

    // The Reset voids the bout's hits on the server; the next read of the list left after it.
    const { counts } = onScreen({ list: [], sent, askedAt: performance.now(), server: ROUND_1 });

    expect(counts.exchanges).toBe(0);
  });
});
