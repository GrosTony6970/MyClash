/**
 * The Start of a blind team bout on the tablet (slice 5, Calls 9, 21, 27; rulings 1256, 1257,
 * 1282, 1306): with no pair, the Start opens the blind entry and asks nothing; with the pair this
 * tablet follows, place 1 of each team comes on and the press follows, and nobody is asked, at the
 * Start and at each round. Every other bout asks as before. All of it with no network.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { WhoStartsOccasion, WhoStartsQuestion } from '../lib/fighter-picker';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { keepOrdersIn } from '../offline/kept-orders';
import { draftState, dropDraft, markSkip } from '../offline/orders-draft';
import { queuePress, queueRoundPress } from '../offline/press-queue';
import { askThen, startFromOrders, type AskOpens } from './fighter-picker-taps';
import { BLIND, BOUT_WORDS, KEPT_PAIR, LYON, PARIS, queueOf } from './blind-orders.fixtures';
import { lineupRow } from './who-starts.fixtures';

const START = { kind: 'start' } as const;
const ROUND_2 = { kind: 'round', round: 2 } as const;
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' });
const pressRound2 = () =>
  queueRoundPress({ matchId: 'm1', action: 'advance', round: 2, bout: BOUT_WORDS });
const engine = { sendBehind: vi.fn() };

/** The tap as the screen makes it, each opener recorded; a pair starts as the hook does. */
async function tap(match: MatchInfo, occasion: WhoStartsOccasion, proceed: () => Promise<unknown>) {
  const opened = { question: null as WhoStartsQuestion | null, orders: 0, pair: 0 };
  const opens: AskOpens = {
    question: (question) => {
      opened.question = question;
    },
    orders: () => {
      opened.orders += 1;
    },
    pair: async () => {
      opened.pair += 1;
      return startFromOrders(match, proceed, engine);
    },
  };
  const read = await askThen(match, occasion, proceed, opens);
  return { read, ...opened };
}

const keepPair = () => keepOrdersIn('m1', KEPT_PAIR, 1_000);
const row = (teamId: string, turn: number, position: number, teamSlotId: string, voided = false) =>
  lineupRow({ id: `${teamId}-${turn}`, teamId, turn, position, teamSlotId, name: null, voided });

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
  engine.sendBehind.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the Start of a blind bout', () => {
  it('with no pair: the blind entry opens, nobody is asked, nothing is queued', async () => {
    const proceed = vi.fn(pressStart);
    const opened = await tap(BLIND, START, proceed);
    expect(opened).toMatchObject({ read: undefined, question: null, orders: 1, pair: 0 });
    expect(proceed).not.toHaveBeenCalled();
    expect(await queueOf()).toEqual([]);
  });

  it('with the kept pair: place 1 of each team, then the press, in that queue order', async () => {
    await keepPair();
    const opened = await tap(BLIND, START, pressStart);
    expect(opened).toMatchObject({ question: null, orders: 0, pair: 1 });
    expect(await queueOf()).toEqual([
      `lineup ${LYON} 1 3 slot-chloe`,
      `lineup ${PARIS} 1 3 slot-zoe`,
      'press start',
    ]);
    // `writeHit` was handed the engine: the queue is sent behind the writes.
    expect(engine.sendBehind).toHaveBeenCalledTimes(1);
  });

  it('round 2 of a bout started without orders (no pair): "Who starts?" as today (1186, 1257)', async () => {
    const opened = await tap(BLIND, ROUND_2, pressRound2);
    expect(opened).toMatchObject({ read: undefined, orders: 0, pair: 0 });
    expect(opened.question?.occasion).toEqual(ROUND_2);
    expect(await queueOf()).toEqual([]);
  });

  it('round 2 with the pair: place 1 again, nobody asked (1256)', async () => {
    await keepPair();
    await keepList('m1', 'lineups', [
      row(LYON, 1, 3, 'slot-chloe'),
      row(LYON, 2, 1, 'slot-anna'),
      row(PARIS, 1, 3, 'slot-zoe'),
    ]);
    const opened = await tap(BLIND, ROUND_2, pressRound2);
    expect(opened).toMatchObject({ question: null, orders: 0, pair: 1 });
    // Zoé is on already: nothing is written for Paris.
    expect(await queueOf()).toEqual([`lineup ${LYON} 3 3 slot-chloe`, 'round advance']);
  });

  it('after a reset (the rows voided, the pair kept): place 1 again (1306)', async () => {
    await keepPair();
    await keepList('m1', 'lineups', [
      row(LYON, 1, 1, 'slot-anna', true),
      row(PARIS, 1, 1, 'slot-xavier', true),
    ]);
    await tap(BLIND, START, pressStart);
    expect(await queueOf()).toEqual([
      `lineup ${LYON} 1 3 slot-chloe`,
      `lineup ${PARIS} 1 3 slot-zoe`,
      'press start',
    ]);
  });

  it('a Reserve who held place 1’s number in round 1 comes on again (1282)', async () => {
    await keepPair();
    await keepList('m1', 'lineups', [
      row(LYON, 1, 3, 'slot-dan'),
      row(LYON, 2, 1, 'slot-anna'),
      row(PARIS, 1, 3, 'slot-zoe'),
    ]);
    await tap(BLIND, ROUND_2, pressRound2);
    expect(await queueOf()).toEqual([`lineup ${LYON} 3 3 slot-dan`, 'round advance']);
  });

  it('a pair clears "Start without orders": the Start that follows queues no skip (Call 9)', async () => {
    await markSkip('m1');
    await keepPair();
    await tap(BLIND, START, pressStart);
    expect(await queueOf()).not.toContain('orders skip');
    expect(await draftState('m1')).toEqual({ state: 'none', teamId: null });
  });

  it('a store that refuses place 1 presses nothing: not saved', async () => {
    await keepPair();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.outbox, 'add').mockRejectedValueOnce(new Error('the store is full'));
    const proceed = vi.fn(pressStart);
    expect(await startFromOrders(BLIND, proceed, engine)).toBe('not_saved');
    expect(proceed).not.toHaveBeenCalled();
    expect(engine.sendBehind).not.toHaveBeenCalled();
  });

  it('no pair left at the write (T11 review I-1): nothing written or pressed, the line names the bout', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const proceed = vi.fn(pressStart);
    expect(await startFromOrders(BLIND, proceed, engine)).toBe('none');
    expect(proceed).not.toHaveBeenCalled();
    expect(await queueOf()).toEqual([]);
    expect(String(logged.mock.calls[0]?.[0])).toContain('bout m1');
  });

  it('the pair cannot be read at the write: not saved, nobody put on, nothing pressed', async () => {
    await keepPair();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    const proceed = vi.fn(pressStart);
    expect(await startFromOrders(BLIND, proceed, engine)).toBe('not_saved');
    expect(proceed).not.toHaveBeenCalled();
    expect(await queueOf()).toEqual([]);
  });

  it('a read that fails: not saved, nothing opened, the line names the bout only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    const proceed = vi.fn(pressStart);
    const opened = await tap(BLIND, START, proceed);
    expect(opened).toMatchObject({ read: 'not_saved', question: null, orders: 0, pair: 0 });
    expect(proceed).not.toHaveBeenCalled();
    const line = String(logged.mock.calls[0]?.[0]);
    expect(line).toContain('m1');
    for (const word of ['Lyon', 'Paris', LYON, PARIS]) expect(line).not.toContain(word);
  });
});

describe('dropDraft', () => {
  it('the bout’s draft goes, its skip mark and the pair it set aside with it; another bout’s stays', async () => {
    await markSkip('m1');
    await markSkip('m2');
    const transactions = vi.spyOn(db, 'transaction');
    await dropDraft('m1');
    expect(transactions).toHaveBeenCalledTimes(1);
    expect(await draftState('m1')).toEqual({ state: 'none', teamId: null });
    expect(await draftState('m2')).toEqual({ state: 'skipping', teamId: null });
  });
});

describe('every other tap asks as before, with no read of the pair', () => {
  it('"Change fighter" with a pair asks its side', async () => {
    await keepPair();
    const opened = await tap(
      { ...BLIND, status: 'paused' },
      { kind: 'change', corner: 'red' },
      pressStart,
    );
    expect(opened.question?.occasion).toEqual({ kind: 'change', corner: 'red' });
    expect(opened.pair).toBe(0);
  });

  // One named side reads who is on only, as before; with both named, the pair is read first (none
  // here), then who is on.
  it.each([
    ['one named side', { ...BLIND, blueTeam: { size: 3, members: [] } }, 1],
    ['an old API (no switch)', { ...BLIND, blindLineUp: undefined }, 2],
    ['the switch off', { ...BLIND, blindLineUp: false }, 2],
  ])('%s: "Who starts?" opens', async (_, match: MatchInfo, readCount) => {
    const reads = vi.spyOn(db, 'transaction');
    const opened = await tap(match, START, pressStart);
    expect(opened.orders).toBe(0);
    expect(opened.question?.occasion).toEqual(START);
    expect(await queueOf()).toEqual([]);
    expect(reads.mock.calls.length).toBe(readCount);
  });

  it('an individual bout: the Start is pressed at once, and the tablet is not read', async () => {
    const reads = vi.spyOn(db, 'transaction');
    const fighters: MatchInfo = {
      ...BLIND,
      redTeamId: null,
      blueTeamId: null,
      redTeam: null,
      blueTeam: null,
      redRegistrationId: 'red-1',
      blueRegistrationId: 'blue-1',
    };
    const proceed = vi.fn(pressStart);
    const opened = await tap(fighters, START, proceed);
    expect(opened).toMatchObject({ question: null, orders: 0, pair: 0 });
    expect(reads.mock.calls.length, 'only the press itself').toBe(1);
    expect(await queueOf()).toEqual(['press start']);
  });
});
