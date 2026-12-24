import { describe, expect, it, vi } from 'vitest';
import { isDisplayRoute } from './display-routes';
import {
  LOGO,
  OFFLINE_CACHE,
  STATIC_CACHE,
  online,
  page,
  publicWorker,
  type PublicWorker,
} from './public-worker.fixtures';

/** With no network, a page says so in our words (ruling 1760): `public/sw.js`, run as a browser runs it. */

const keptIn = (worker: PublicWorker, cache: string) =>
  [...(worker.stores.get(cache)?.keys() ?? [])].sort();
async function installed(how?: Parameters<typeof publicWorker>[0]): Promise<PublicWorker> {
  const worker = publicWorker(how);
  online(worker);
  await worker.install();
  return worker;
}
/** The hall's network goes down. */
const cut = (worker: PublicWorker) => {
  worker.network.clear();
  worker.asked.length = 0;
};

const OWN = '/offline?v=14f7b056';
const offline = async (worker: PublicWorker) => (await worker.ask('/x'))!.text();

describe('the install', () => {
  it('keeps the "No network" page and each file it names, then takes over at once', async () => {
    const worker = await installed();
    expect(keptIn(worker, OFFLINE_CACHE)).toEqual([OWN]);
    expect(keptIn(worker, STATIC_CACHE)).toEqual([
      LOGO,
      '/_next/static/a.css',
      '/_next/static/a.js',
    ]);
    await worker.activate();
    expect(worker.took).toEqual(['skipWaiting', 'claim']);
  });

  it.each([
    ['the page', '/offline', () => new Response('', { status: 503 })],
    ['a file', '/_next/static/a.js', () => new Response('', { status: 503 })],
    ['a file, for now', '/_next/static/a.js', () => new Response('', { status: 429 })],
  ])(
    'keeps no half page when %s does not come, and takes over all the same',
    async (_w, path, answer) => {
      const worker = publicWorker();
      online(worker);
      worker.network.set(path, answer);
      await worker.install();
      expect(keptIn(worker, OFFLINE_CACHE)).toEqual([]);
      expect(worker.took).toEqual(['skipWaiting']);
    },
  );

  it('does not wait for a file the server says is not there', async () => {
    const worker = publicWorker();
    online(worker);
    worker.network.set('/_next/static/a.js', () => new Response('', { status: 404 }));
    await worker.install();
    expect(keptIn(worker, OFFLINE_CACHE)).toEqual([OWN]);
  });

  it('waits 5 seconds at most: the phone alerts need the worker, whatever the wifi does', async () => {
    vi.useFakeTimers();
    const worker = publicWorker();
    worker.network.set('/offline', () => new Promise(() => undefined) as never);
    const install = worker.install();
    await vi.advanceTimersByTimeAsync(4_999);
    expect(worker.took).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await install;
    expect(worker.took).toEqual(['skipWaiting']);
    vi.useRealTimers();
  });
});

describe('what a bad network left undone', () => {
  it('is finished after the next page the network gives, once', async () => {
    const worker = publicWorker();
    await worker.install();
    online(worker);
    worker.network.set('/login', page('sign in'));
    await Promise.all([worker.ask('/login'), worker.ask('/login')]);
    await worker.settled();
    await worker.ask('/login');
    await worker.settled();
    expect(worker.asked.filter((path) => path === '/offline')).toHaveLength(2);
    cut(worker);
    expect(await offline(worker)).toContain('No network');
  });

  it('a deploy met on bad wifi leaves the page that works, then takes its place', async () => {
    const before = await installed();
    const next = publicWorker({ version: '5bc3195f', stores: before.stores });
    next.network.set('/offline', page('<script src="/_next/static/new.js"></script>The new one'));
    await next.install();
    // Its script did not come: the page of the version before is still there, and whole.
    expect(keptIn(next, OFFLINE_CACHE)).toEqual([OWN]);
    const [answers] = [new Map(next.network)];
    cut(next);
    expect(await offline(next)).toContain('No network');

    for (const [path, answer] of answers) next.network.set(path, answer);
    next.network.set('/_next/static/new.js', () => new Response('new'));
    next.network.set('/', page('home'));
    await next.ask('/');
    await next.settled();
    cut(next);
    expect(await offline(next)).toContain('The new one');
    expect(keptIn(next, OFFLINE_CACHE)).toEqual(['/offline?v=5bc3195f']);
  });

  it('is not asked for again and again on a full phone, and the worker still takes over', async () => {
    const worker = publicWorker();
    worker.phone.full = true;
    online(worker);
    worker.network.set('/', page('home'));
    await worker.install();
    expect(worker.took).toEqual(['skipWaiting']);
    worker.asked.length = 0;
    expect(await (await worker.ask('/'))!.text()).toBe('home');
    await worker.settled();
    expect(worker.asked).toEqual(['/']);
  });
});

describe('a page', () => {
  it('is the network`s, as it came', async () => {
    const worker = await installed();
    worker.network.set('/e/fal/live', page('live'));
    expect(await (await worker.ask('/e/fal/live'))!.text()).toBe('live');
  });

  it('is the network`s even when it is an error: only no answer at all is "No network"', async () => {
    const worker = await installed();
    worker.network.set('/fighters/x', page('gone', 404));
    expect((await worker.ask('/fighters/x'))!.status).toBe(404);
  });

  it.each(['/', '/e/fal/live', '/login', '/me/settings', '/a/page/made/tomorrow'])(
    'with no network, %s is the "No network" page',
    async (path) => {
      const worker = await installed();
      cut(worker);
      expect(await (await worker.ask(path))!.text()).toContain('No network');
    },
  );

  it('is the browser`s own error only when the phone holds nothing', async () => {
    const worker = publicWorker();
    expect((await worker.ask('/'))!.type).toBe('error');
  });
});

describe('what the worker leaves alone', () => {
  it.each([
    '/e/fal/match/m-1/display',
    '/e/fal/lice/Piste%201/display',
    '/oauth/consent',
    '/api/v1/me',
    '/auth/v1/callback',
    '/storage/v1/object/public/a.png',
    '/realtime/v1/websocket',
    '/rest/v1/matches',
    '/.well-known/assetlinks.json',
    '/robots.txt',
    '/sitemap.xml',
  ])('the address %s', async (path) => {
    const worker = await installed();
    expect(worker.groupOf(path)).toBe('untouched');
    expect(worker.ask(path)).toBeUndefined();
  });

  it.each([
    ['a form sent', '/login', { method: 'POST' }],
    ['the API asked by a page', '/api/v1/events', { mode: 'cors' }],
    ['an image', '/photos/1.jpg', { mode: 'no-cors' }],
    ["a club's logo", '/_next/image?url=%2Fclubs%2Fa.png&w=64&q=75', { mode: 'no-cors' }],
    ["Next's page data", '/e/fal/live?_rsc=1', { mode: 'cors', headers: { RSC: '1' } }],
    ['another site', '/e/fal/home', { origin: 'https://elsewhere.test' }],
  ])('%s', async (_what, path, how) => {
    expect((await installed()).ask(path, how)).toBeUndefined();
  });

  it('is not the sign-in pages under /auth, nor a page whose name only begins alike', () => {
    const { groupOf } = publicWorker();
    for (const path of ['/auth/signed-in', '/auth/oauth/callback', '/apiary', '/e/fal/display']) {
      expect(groupOf(path), path).toBe('online');
    }
  });

  it('is the TV screens of the app, both and no other', () => {
    const { groupOf } = publicWorker();
    for (const path of [
      '/e/a/match/b/display',
      '/e/a/lice/b/display/',
      '/e/a/display',
      '/e/a/match/b',
    ]) {
      expect(groupOf(path) === 'untouched', path).toBe(isDisplayRoute(path));
    }
  });
});

describe('a static file', () => {
  it('is kept at its first use, then never asked again', async () => {
    const worker = await installed();
    worker.network.set('/_next/static/b.js', () => new Response('b'));
    const ask = async () => (await worker.ask('/_next/static/b.js', { mode: 'no-cors' }))!.text();
    expect(await ask()).toBe('b');
    await worker.settled();
    cut(worker);
    expect(await ask()).toBe('b');
    expect(worker.asked).toEqual([]);
  });

  it('that is an error is not kept', async () => {
    const worker = await installed();
    worker.network.set('/_next/static/b.js', () => new Response('', { status: 500 }));
    expect((await worker.ask('/_next/static/b.js', { mode: 'no-cors' }))!.status).toBe(500);
    await worker.settled();
    expect(keptIn(worker, STATIC_CACHE)).not.toContain('/_next/static/b.js');
  });
});

describe('the logo', () => {
  const ask = async (worker: PublicWorker) => (await worker.ask(LOGO, { mode: 'no-cors' }))!.text();

  it('is the network`s, so a new one shows, and is kept for the hall', async () => {
    const worker = await installed();
    worker.network.set(LOGO, () => new Response('the new logo'));
    expect(await ask(worker)).toBe('the new logo');
    await worker.settled();
    cut(worker);
    expect(await ask(worker)).toBe('the new logo');
  });

  it('is on the "No network" page of a phone that never loaded another one', async () => {
    const worker = await installed();
    cut(worker);
    expect(await ask(worker)).toBe('the logo');
  });

  it('the phone never held is a failed image, not a page', async () => {
    const worker = await installed();
    cut(worker);
    expect((await worker.ask('/brand/other.png', { mode: 'no-cors' }))!.type).toBe('error');
  });
});

describe('the edges', () => {
  it('a browser that opens no cache still gets every page and file from the network, and is told why', async () => {
    const worker = await installed({ refused: true });
    worker.network.set('/', page('home'));
    expect(worker.took).toEqual(['skipWaiting']);
    expect(await (await worker.ask('/'))!.text()).toBe('home');
    expect((await worker.ask('/_next/static/a.js', { mode: 'no-cors' }))!.ok).toBe(true);
    expect(worker.warned.join()).toContain('No cache to use');
  });

  it('in development it keeps nothing and answers nothing', async () => {
    const worker = await installed({ version: 'dev' });
    expect(worker.asked).toEqual([]);
    expect(worker.took).toEqual(['skipWaiting']);
    expect(worker.ask('/')).toBeUndefined();
    expect(worker.ask('/_next/static/a.js', { mode: 'no-cors' })).toBeUndefined();
  });

  it('reads the files of a page both ways the page names them', () => {
    const html =
      '<link href="/_next/static/css/a.css"><script>x("[\\"static/chunks/c.js\\",\\"static/media/d.woff2\\"]")</script>';
    expect(publicWorker().staticFilesOf(html).sort()).toEqual([
      '/_next/static/chunks/c.js',
      '/_next/static/css/a.css',
      '/_next/static/media/d.woff2',
    ]);
  });
});
