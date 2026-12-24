import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PAGES_CACHE,
  STATIC_CACHE,
  online,
  page,
  publicWorker,
  wholePage,
  type PublicWorker,
} from './public-worker.fixtures';

/** The kept pages (rulings 1760, 1762): what is kept, when the copy shows, and when it goes. */
const PASS = '/e/fal/pass';
let worker: PublicWorker;
beforeEach(async () => {
  worker = publicWorker();
  online(worker);
  worker.network.set(PASS, wholePage('the pass'));
  await worker.install();
});
afterEach(() => {
  vi.useRealTimers();
});

const pages = () => [...(worker.stores.get(PAGES_CACHE)?.keys() ?? [])].sort();
const cut = () => worker.network.clear();
/** A reader opens an address, and the worker finishes what it does behind. */
async function open(path = PASS): Promise<string> {
  const answer = await worker.ask(path);
  const text = await answer!.text();
  await worker.settled();
  return text;
}
const NO_NETWORK = expect.stringContaining('No network');

describe('a page of the list', () => {
  it.each([PASS, '/e/fal/my-schedule', '/me/events/fal', '/me/events/fal/schedule'])(
    '%s opens with no network as it was, and says when it was kept',
    async (path) => {
      worker.network.set(path, wholePage('as it was'));
      const before = Date.now();
      expect(await open(path)).not.toContain('data-kept-at');
      cut();
      const copy = await open(path);
      expect(copy).toContain('as it was');
      const at = Number(/<html data-kept-at="(\d+)" lang="en">/.exec(copy)?.[1]);
      expect(at).toBeGreaterThanOrEqual(before);
      expect(at).toBeLessThanOrEqual(Date.now());
    },
  );

  it('is the network`s page while there is a network, and each one takes the place of the last', async () => {
    await open();
    worker.network.set(PASS, wholePage('a newer pass'));
    expect(await open()).toContain('a newer pass');
    cut();
    expect(await open()).toContain('a newer pass');
  });

  it('never opened is the "No network" page', async () => {
    cut();
    expect(await open()).toEqual(NO_NETWORK);
  });

  it('that is not on the list is never kept, whole or not', async () => {
    for (const path of ['/e/fal/live', '/e/fal/match/m', '/me/settings', '/login']) {
      worker.network.set(path, wholePage('x'));
      await open(path);
    }
    expect(pages()).toEqual([]);
  });

  it('has one copy, with or without a slash at its end', async () => {
    worker.network.set(`${PASS}/`, wholePage('the pass'));
    await open(`${PASS}/`);
    expect(pages()).toEqual([PASS]);
  });
});

describe('what is shown and not kept', () => {
  const html = { 'Content-Type': 'text/html' };
  const redirected = () =>
    Object.defineProperty(wholePage('elsewhere')(), 'redirected', { value: true }) as Response;
  it.each<[string, () => Response]>([
    ['a page with no mark: it failed, or was not found, after its first piece', page('sorry')],
    [
      'a page that spells the mark in its data only',
      page('<script>x({"data-whole-page":"yes"})</script>'),
    ],
    ['an error', () => new Response('data-whole-page="yes"', { status: 500, headers: html })],
    ['a page that led elsewhere', redirected],
    ['what is no page', () => new Response('data-whole-page="yes"')],
  ])('%s, and the copy stays', async (_what, answer) => {
    await open();
    worker.network.set(PASS, answer);
    await open();
    cut();
    expect(await open()).toContain('the pass');
  });

  it.each<[string, () => void]>([
    ['does not come', () => worker.network.delete('/_next/static/page.js')],
    [
      'is not there: a deploy is under way',
      () => worker.network.set('/_next/static/page.js', () => new Response('', { status: 404 })),
    ],
  ])('a page one of whose files %s: it would open dead', async (_why, lose) => {
    lose();
    expect(await open()).toContain('the pass');
    expect(pages()).toEqual([]);
  });

  it('an emailed token: the plain address is read and kept in its place', async () => {
    worker.network.set(`${PASS}?t=secret`, wholePage('the pass of secret'));
    expect(await open(`${PASS}?t=secret`)).toContain('secret');
    expect(pages()).toEqual([PASS]);
    cut();
    expect(await open()).not.toContain('secret');
    expect(await open(`${PASS}?t=secret`)).toContain('the pass');
  });

  it('anything, on a phone that is full: the page still shows, and its files are tried once', async () => {
    worker.phone.full = true;
    worker.asked.length = 0;
    expect(await open()).toContain('the pass');
    expect(await open()).toContain('the pass');
    expect(pages()).toEqual([]);
    expect(worker.asked.filter((path) => path === '/_next/static/page.js')).toHaveLength(1);
  });
});

describe('a slow network', () => {
  /** An answer that comes when the test says so. */
  const held = () => {
    let come: (answer: Response) => void = () => undefined;
    worker.network.set(PASS, () => new Promise<Response>((done) => (come = done)));
    return (body: string) => come(wholePage(body)());
  };

  it('gives the copy after 5 seconds, and keeps the page that comes late for the next time', async () => {
    await open();
    vi.useFakeTimers();
    const come = held();
    const shown: string[] = [];
    void worker.ask(PASS)!.then(async (answer) => shown.push(await answer.text()));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown[0]).toContain('data-kept-at');
    come('the late one');
    await worker.settled();
    cut();
    expect(await open()).toContain('the late one');
  });

  it('waits for the whole page, not for its first piece', async () => {
    await open();
    vi.useFakeTimers();
    worker.network.set(
      PASS,
      () =>
        new Response(
          new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('<html')) }),
          {
            headers: { 'Content-Type': 'text/html' },
          },
        ),
    );
    const answer = worker.ask(PASS)!;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await (await answer).text()).toContain('the pass');
  });

  it('is waited for when there is no copy: nothing better to show', async () => {
    vi.useFakeTimers();
    const come = held();
    const shown: string[] = [];
    void worker.ask(PASS)!.then(async (answer) => shown.push(await answer.text()));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown).toEqual([]);
    come('at last');
    await vi.advanceTimersByTimeAsync(0);
    expect(shown[0]).toContain('at last');
  });
});

describe('a page reached by a tap', () => {
  const keep = (path: string) => worker.tell({ type: 'keep', path });

  it('is read once more and kept', async () => {
    await keep(PASS);
    cut();
    expect(await open()).toContain('the pass');
  });

  it.each(['/e/fal/live', 'https://elsewhere.test/e/fal/pass', '/api/v1/me'])(
    'is not read when it is no page of the list: %s',
    async (path) => {
      worker.asked.length = 0;
      await keep(path);
      expect(worker.asked).toEqual([]);
    },
  );

  it('is read once for two asks at once, and not again within 10 minutes', async () => {
    worker.asked.length = 0;
    await Promise.all([keep(PASS), keep(PASS)]);
    await keep(PASS);
    expect(worker.asked.filter((path) => path === PASS)).toHaveLength(1);
    vi.useFakeTimers({ now: Date.now() + 599_000, toFake: ['Date'] });
    await keep(PASS);
    expect(worker.asked.filter((path) => path === PASS)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 2_000);
    await keep(PASS);
    expect(worker.asked.filter((path) => path === PASS)).toHaveLength(2);
  });

  it('that cannot be read is no fault of the page', async () => {
    cut();
    await expect(keep(PASS)).resolves.toBeUndefined();
  });
});

describe('a person who leaves', () => {
  it('takes every page along, and leaves the app`s own files', async () => {
    await open();
    await worker.tell({ type: 'forget' });
    expect(pages()).toEqual([]);
    expect(worker.stores.get(STATIC_CACHE)?.size).toBeGreaterThan(0);
    cut();
    expect(await open()).toEqual(NO_NETWORK);
  });

  it.each([
    ['opened', () => worker.ask(PASS)],
    ['asked for by a tap', () => worker.tell({ type: 'keep', path: PASS })],
  ])('a page %s before, and landing after, is not kept', async (_how, start) => {
    let come: () => void = () => undefined;
    worker.network.set(
      PASS,
      () => new Promise<Response>((done) => (come = () => done(wholePage('hers')()))),
    );
    const started = start();
    await vi.waitFor(() => expect(worker.asked.at(-1)).toBe(PASS));
    await worker.tell({ type: 'forget' });
    come();
    await started;
    await worker.settled();
    expect(pages()).toEqual([]);
  });

  it('does not stop the next person`s page of the same address from being kept', async () => {
    let come: () => void = () => undefined;
    worker.network.set(
      PASS,
      () => new Promise<Response>((done) => (come = () => done(wholePage('hers')()))),
    );
    const hers = worker.tell({ type: 'keep', path: PASS });
    await vi.waitFor(() => expect(worker.asked.at(-1)).toBe(PASS));
    await worker.tell({ type: 'forget' });
    const landHers = come;
    worker.network.set(PASS, wholePage('his'));
    await worker.tell({ type: 'keep', path: PASS });
    landHers();
    await hers;
    cut();
    expect(await open()).toContain('his');
  });
});
