/**
 * A pad whose session ended never decides that a bout is gone (ruling 1051).
 *
 * Anna scores a bout of a test Event. The organiser gives her a new PIN. Her next hit meets a
 * 401, the send stops, and the bout screen reads the bout again. The read is public: to a
 * stranger the server hides a test Event's bout, and answers 404 as for an unknown one. The pad
 * read "gone", and deleted its copy of the bout, the clock's run, and the blind Order she was
 * entering, which is in no queue. She signs in again: the bout is there, her Order is not.
 *
 * Now a 404 is "gone" only while the server has not refused the tablet's caller, and a read that
 * lands after the screen left acts on nothing.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { noteCallerTaken, tellCallerRefusal, tellSessionEnded } from '../offline/caller-refusal';
import { db } from '../offline/db';
import { keepBout, keptBout } from '../offline/kept-bout';
import { ordersDraftKey } from '../offline/orders-draft';
import { enqueue } from '../offline/outbox';
import { lastRunKey } from '../offline/press-queue';
import { SyncEngine } from '../offline/sync';
import { readBout } from './bout-read';
import { readBoutOntoScreen, type BoutScreen } from './bout-screen-read';

const API_URL = 'http://api.test';

const BOUT: MatchInfo = {
  id: 'm1',
  matchNumberLabel: 'M3',
  status: 'running',
  redRegistrationId: 'red-1',
  blueRegistrationId: 'blue-1',
  redScore: 3,
  blueScore: 2,
  redFighterName: 'Ana Red',
  blueFighterName: 'Bo Blue',
  eventOver: false,
};

/** The server: a hit is answered `post`; the bout and its summary are unknown (404). */
function serverAnswering(post: { status: number; body: unknown }) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: { method?: string }) => {
      const answer = (status: number, body: unknown) =>
        Promise.resolve(new Response(JSON.stringify(body), { status }));
      if ((init?.method ?? 'GET') !== 'GET') return answer(post.status, post.body);
      if (/\/matches\/m1(\/summary)?$/.test(url)) return answer(404, { detail: 'Not found' });
      return answer(200, []);
    }),
  );
}

function screenOf(left = false) {
  return {
    left: () => left,
    noLaterShown: () => true,
    isNewestAnswer: () => true,
    setShown: vi.fn(),
    setUnreachable: vi.fn(),
    setLoading: vi.fn(),
  } satisfies BoutScreen;
}

/** What the tablet holds of bout m1: its copy, the clock's run, the blind Order draft. */
async function held() {
  // A forget is not awaited by the read: let it land before the store is read.
  await new Promise((done) => setTimeout(done, 20));
  return {
    copy: (await keptBout('m1')) !== null,
    run: (await db.reads.get(lastRunKey('m1'))) !== undefined,
    ordersDraft: (await db.reads.get(ordersDraftKey('m1'))) !== undefined,
  };
}

const ALL_HELD = { copy: true, run: true, ordersDraft: true };
const NONE_HELD = { copy: false, run: false, ordersDraft: false };

beforeEach(async () => {
  await Promise.all([db.reads.clear(), db.outbox.clear(), db.synced.clear(), db.rejected.clear()]);
  noteCallerTaken();
  await keepBout(BOUT, 1, undefined);
  await db.reads.put({ path: lastRunKey('m1'), body: { startedAt: 1 }, fetchedAt: 1 });
  await db.reads.put({ path: ordersDraftKey('m1'), body: { first: [1, 2] }, fetchedAt: 1 });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function sendAHit(post: { status: number; body: unknown }) {
  await enqueue({
    clientUuid: 'hit-1',
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: new Date().toISOString(),
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
  });
  serverAnswering(post);
  await new SyncEngine(API_URL).drain();
}

describe('the bout screen reads a 404 after the server refused the caller', () => {
  it.each([
    ['a 401 (a new PIN, a session over)', { status: 401, body: {} }],
    [
      'a disabled staff account',
      { status: 403, body: { message: 'x', code: 'staff_account_disabled' } },
    ],
  ])('keeps the copy, the run and the Orders draft after %s', async (_name, post) => {
    await sendAHit(post);
    const screen = screenOf();

    await readBoutOntoScreen(API_URL, 'm1', screen);

    expect(await held()).toEqual(ALL_HELD);
    // Nothing is known about the bout: shown as a failed read is.
    expect(screen.setShown).toHaveBeenCalledWith(null);
  });

  it.each([
    ['a press sent at once answered 401', () => tellSessionEnded()],
    [
      'a press sent at once refused for its caller',
      () => tellCallerRefusal('account_cannot_score'),
    ],
  ])('keeps them after %s', async (_name, refuse) => {
    refuse();
    serverAnswering({ status: 200, body: {} });

    await readBoutOntoScreen(API_URL, 'm1', screenOf());

    expect(await held()).toEqual(ALL_HELD);
  });

  it('reads it as gone again once the server takes a send', async () => {
    await sendAHit({ status: 401, body: {} });
    // Signed in again (here: in another tab): the queued hit goes.
    await sendAHit({ status: 201, body: { id: 'row-1' } });

    await readBoutOntoScreen(API_URL, 'm1', screenOf());

    expect(await held()).toEqual(NONE_HELD);
  });
});

describe('the bout screen reads a 404 with a live session', () => {
  it('forgets the copy, the run and the Orders draft: the bout is gone', async () => {
    serverAnswering({ status: 200, body: {} });
    const screen = screenOf();

    await readBoutOntoScreen(API_URL, 'm1', screen);

    expect(await held()).toEqual(NONE_HELD);
    expect(screen.setShown).toHaveBeenCalledWith(null);
  });

  it('acts on nothing when the answer lands after the screen left', async () => {
    serverAnswering({ status: 200, body: {} });
    const screen = screenOf(true);

    await readBoutOntoScreen(API_URL, 'm1', screen);

    expect(await held()).toEqual(ALL_HELD);
    expect(screen.setShown).not.toHaveBeenCalled();
    expect(screen.setLoading).not.toHaveBeenCalled();
  });
});

describe('readBout', () => {
  it('asks whether the caller was refused when the 404 lands, not before', async () => {
    let refused = false;
    const fetchFn = (async () => {
      refused = true;
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    expect(await readBout(API_URL, 'm1', fetchFn, () => refused)).toEqual({ kind: 'failed' });
  });
});
