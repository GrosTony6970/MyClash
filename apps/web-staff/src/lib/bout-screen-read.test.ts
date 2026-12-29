/**
 * A pad whose session ended never decides that a bout is gone (ruling 1051).
 *
 * Anna scores a bout of a test Event. The organiser gives her a new PIN. Her next hit meets a
 * 401, the send stops, and the bout screen reads the bout again. The read is public: to a
 * stranger the server hides a test Event's bout, and answers 404 as for an unknown one. The pad
 * read "gone", and deleted its copy of the bout, the clock's run, and the blind Order she was
 * entering, which is in no queue. She signs in again: the bout is there, her Order is not.
 *
 * Now a 404 is "gone" only while the server has not refused the tablet's caller and confirms its
 * staff session live, and a read that lands after the screen left acts on nothing.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import {
  isCallerRefused,
  noteCallerTaken,
  tellCallerRefusal,
  tellSessionEnded,
} from '../offline/caller-refusal';
import { db } from '../offline/db';
import { keepBout, keptBout } from '../offline/kept-bout';
import { ordersDraftKey } from '../offline/orders-draft';
import { enqueue } from '../offline/outbox';
import { lastRunKey } from '../offline/press-queue';
import { SyncEngine } from '../offline/sync';
import { readBout, type ShownBout } from './bout-read';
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

/** What the staff session route (`/staff-auth/me`) answers, or no answer at all. */
type SessionAnswer = { status: number; body: unknown } | 'no answer';
const LIVE: SessionAnswer = { status: 200, body: { type: 'staff', account: { role: 'scorer' } } };

/**
 * The server: a hit is answered `post`; the bout and its summary are unknown (404); the staff
 * session route answers `session`.
 */
function serverAnswering(post: { status: number; body: unknown }, session = LIVE) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: { method?: string }) => {
      const answer = (status: number, body: unknown) =>
        Promise.resolve(new Response(JSON.stringify(body), { status }));
      if ((init?.method ?? 'GET') !== 'GET') return answer(post.status, post.body);
      if (/\/matches\/m1(\/summary)?$/.test(url)) return answer(404, { detail: 'Not found' });
      if (url.endsWith('/api/v1/staff-auth/me')) {
        if (session === 'no answer') return Promise.reject(new TypeError('Failed to fetch'));
        return answer(session.status, session.body);
      }
      return answer(200, []);
    }),
  );
}

function screenOf(left = false) {
  return {
    left: () => left,
    noLaterShown: () => true,
    isNewestAnswer: () => true,
    olderThanPress: () => false,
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
    // Nothing is known about the bout: the screen keeps the one it holds.
    expect(screen.setShown).not.toHaveBeenCalledWith(null);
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

/** Ana scores a hit, the pad reads the bout again, and the API is restarting. */
describe('the bout screen meets a server that fails', () => {
  it.each([500, 502, 504, 429])(
    'keeps the bout on screen on a %i, and asks again',
    async (status) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.resolve(new Response(JSON.stringify({ detail: 'x' }), { status }))),
      );
      const screen = screenOf();
      await readBoutOntoScreen(API_URL, 'm1', screen);

      const onScreen = { match: BOUT, readAt: null, rulesChanged: false } as unknown as ShownBout;
      for (const [next] of screen.setShown.mock.calls)
        expect(typeof next === 'function' ? next(onScreen) : next).toBe(onScreen);
      // The page asks for the bout again while it is marked so.
      expect(screen.setUnreachable).toHaveBeenLastCalledWith(true);
      expect(screen.setLoading).toHaveBeenCalledWith(false);
      expect(await held()).toEqual(ALL_HELD);
    },
  );

  it('opens the tablet’s copy when the screen holds no bout yet', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response('{}', { status: 500 }))),
    );
    const screen = screenOf();
    await readBoutOntoScreen(API_URL, 'm1', screen);
    const [next] = screen.setShown.mock.calls[0]!;
    expect(next(null)).toMatchObject({ match: { id: 'm1', redScore: 3 } });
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

/**
 * Anna's PIN was reset while her tablet sent nothing (between two bouts). She taps Refresh: the
 * server was never asked to refuse her, so the pad asks whether her session is live first.
 */
describe('an idle pad reads a 404', () => {
  const sessionAsked = () =>
    vi
      .mocked(fetch)
      .mock.calls.filter(([url]) => String(url) === `${API_URL}/api/v1/staff-auth/me`);

  it('keeps the copy, the run and the Orders draft when the session route answers 401', async () => {
    serverAnswering({ status: 200, body: {} }, { status: 401, body: { detail: 'Unauthorized' } });
    const screen = screenOf();

    await readBoutOntoScreen(API_URL, 'm1', screen);

    expect(sessionAsked()).toEqual([
      [`${API_URL}/api/v1/staff-auth/me`, { credentials: 'include' }],
    ]);
    expect(await held()).toEqual(ALL_HELD);
    expect(screen.setShown).not.toHaveBeenCalledWith(null);
    // Refused: the next 404 does not ask again.
    expect(isCallerRefused()).toBe(true);
  });

  it('keeps them when the account was disabled (403)', async () => {
    const disabled = { status: 403, body: { detail: 'x', code: 'staff_account_disabled' } };
    serverAnswering({ status: 200, body: {} }, disabled);

    await readBoutOntoScreen(API_URL, 'm1', screenOf());

    expect(await held()).toEqual(ALL_HELD);
    expect(isCallerRefused()).toBe(true);
  });

  it('forgets them when the session route answers 200 with her staff session', async () => {
    serverAnswering({ status: 200, body: {} });

    await readBoutOntoScreen(API_URL, 'm1', screenOf());

    expect(sessionAsked()).toHaveLength(1);
    expect(await held()).toEqual(NONE_HELD);
    expect(isCallerRefused()).toBe(false);
  });

  it.each([
    ['the session route gets no answer (the network dropped)', 'no answer' as const],
    ['the service worker answers for a dead network', { status: 503, body: { code: 'offline' } }],
    ['the server fails', { status: 500, body: { detail: 'Internal server error' } }],
    ['a hall’s sign-in page answers 200', { status: 200, body: '<html>wifi</html>' }],
  ])('keeps them when %s, and notes no refusal', async (_name, session) => {
    serverAnswering({ status: 200, body: {} }, session);

    await readBoutOntoScreen(API_URL, 'm1', screenOf());

    expect(await held()).toEqual(ALL_HELD);
    expect(isCallerRefused()).toBe(false);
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
