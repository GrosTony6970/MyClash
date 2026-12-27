// @vitest-environment jsdom
/**
 * One press of the presentation, from the pad to the server (rulings 1822, 1830).
 *
 * It goes now or not at all. A press kept for later would cover the scoreboard of a bout in play,
 * so nothing of it ever enters the tablet's queue, whatever the server or the network answers.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { endOfflineDrill, startOfflineDrill } from '../offline/drill';
import { offlineResponse } from '../offline/failure-kind';
import { SyncEngine } from '../offline/sync';
import { PRESS_ANSWER_MS, pressStep } from './presentation-press';

const API = 'http://api.test';
const DOOR = `${API}/api/v1/matches/final/presentation-step`;

const refusal = (status: number, code?: string) =>
  Response.json({ status, code, detail: 'API words' }, { status });

/** Every call of the queue's engine: a press must make none. */
const engineCalls = Object.getOwnPropertyNames(SyncEngine.prototype)
  .filter((name) => name !== 'constructor')
  .map((name) => vi.spyOn(SyncEngine.prototype, name as keyof SyncEngine));

function serverAnswers(answer: () => Response | Promise<Response>) {
  const fetchFn = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(answer()));
  vi.stubGlobal('fetch', fetchFn);
  return fetchFn;
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.rejected.clear(), db.synced.clear()]);
  for (const call of engineCalls) call.mockClear();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  endOfflineDrill();
  // After every story of this file: the queue holds nothing, and nobody asked for its engine.
  expect(await Promise.all([db.outbox.count(), db.rejected.count(), db.synced.count()])).toEqual([
    0, 0, 0,
  ]);
  for (const call of engineCalls) expect(call).not.toHaveBeenCalled();
});

describe('a press of the presentation', () => {
  it.each([1, 2, 3, 4, null] as const)('posts the step it wants, once: %s', async (step) => {
    const fetchFn = serverAnswers(() => Response.json({ presentationStep: step }));

    expect(await pressStep(API, 'final', step)).toEqual({ ok: true, step });

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe(DOOR);
    expect(init).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(JSON.parse(init!.body as string)).toEqual({ step });
  });

  it.each([
    ['the bout started, or it is locked', refusal(409, 'presentation_not_waiting'), 'started'],
    ['the setting leaves it out', refusal(409, 'presentation_not_offered'), 'not_offered'],
    ['a side is not known any more', refusal(409, 'presentation_side_missing'), 'not_offered'],
    ['the Event is completed', refusal(403, 'event_results_frozen'), 'not_offered'],
    ['the Event is archived', refusal(403, 'event_archived'), 'not_offered'],
    // The press can have reached the server in each of these: nobody here knows what the hall sees.
    ['the server fails', refusal(500), 'no_answer'],
    ['the edge gave the server up', refusal(504), 'no_answer'],
    ['the service worker answers for a dead network', offlineResponse(), 'no_answer'],
    ['the edge has no server behind it', new Response('<html>', { status: 503 }), 'no_answer'],
  ] as const)('%s', async (_name, answer, reason) => {
    const fetchFn = serverAnswers(() => answer.clone());
    expect(await pressStep(API, 'final', 2)).toEqual({ ok: false, reason });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a disabled PIN', 403, 'staff_account_disabled'],
    ['read-only mode', 503, 'read_only_mode'],
    ['too many presses', 429, 'TOO_MANY_REQUESTS'],
  ])('%s is a refusal of its own, handed on whole for its words', async (_name, status, code) => {
    serverAnswers(() => refusal(status, code));
    expect(await pressStep(API, 'final', 2)).toEqual({
      ok: false,
      reason: 'refused',
      failure: expect.objectContaining({ status, code }) as unknown,
    });
  });

  it('no network at all is no answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    expect(await pressStep(API, 'final', 2)).toEqual({ ok: false, reason: 'no_answer' });
  });

  it('the offline drill answers as a dead network: nothing is sent', async () => {
    const fetchFn = serverAnswers(() => Response.json({ presentationStep: 2 }));
    startOfflineDrill();
    expect(await pressStep(API, 'final', 2)).toEqual({ ok: false, reason: 'no_answer' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('a server that does not answer', () => {
  /** What the press says, once it says something. */
  function pressed() {
    const said: unknown[] = [];
    void pressStep(API, 'final', 2).then((answer) => said.push(answer));
    return said;
  }

  it('is given up after 5 seconds, not before, and the request is dropped', async () => {
    vi.useFakeTimers();
    const fetchFn = serverAnswers(() => new Promise<Response>(() => undefined));
    const said = pressed();
    await vi.advanceTimersByTimeAsync(PRESS_ANSWER_MS - 1);
    expect(said).toEqual([]);
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(PRESS_ANSWER_MS).toBe(5_000);
    expect(said).toEqual([{ ok: false, reason: 'no_answer' }]);
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  // An organiser's own login on the pad: a 401 renews it first, and that request takes no signal.
  it('is given up after 5 seconds too while the login is renewed', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) =>
        url === DOOR ? Promise.resolve(refusal(401)) : new Promise<Response>(() => undefined),
      ),
    );
    const said = pressed();
    await vi.advanceTimersByTimeAsync(PRESS_ANSWER_MS);
    expect(said).toEqual([{ ok: false, reason: 'no_answer' }]);
  });
});
