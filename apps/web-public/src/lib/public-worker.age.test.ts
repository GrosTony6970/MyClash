import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LOGO,
  OFFLINE_CACHE,
  PAGES_CACHE,
  STATIC_CACHE,
  online,
  page,
  publicWorker,
  wholePage,
  type PublicWorker,
} from './public-worker.fixtures';

/** A deploy in the middle of an Event loses no copy; a copy goes after 7 days, and its files with it. */
const HOME = '/e/fal/home';
const DAY = 24 * 3_600_000;
let worker: PublicWorker;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: 0 });
  worker = publicWorker();
  online(worker);
  worker.network.set(HOME, wholePage('the home'));
  await worker.install();
  await visit(worker);
});
afterEach(() => {
  vi.useRealTimers();
});
async function visit(of: PublicWorker, path = HOME): Promise<string> {
  const text = await (await of.ask(path)!).text();
  await of.settled();
  return text;
}
const held = (name: string) => [...(worker.stores.get(name)?.keys() ?? [])].sort();
const put = (path: string, body = 'x') =>
  worker.stores.get(STATIC_CACHE)!.set(path, new Response(body));
/** The worker of the next deploy, on the same phone. */
async function deploy(version = '5bc3195f') {
  const next = publicWorker({ version, stores: worker.stores });
  online(next);
  next.network.set(HOME, wholePage('the home'));
  await next.install();
  await next.activate();
  // Its first page: the clean-up comes with it.
  next.network.set('/login', page('sign in'));
  await visit(next, '/login');
  return next;
}

describe('a deploy', () => {
  it('keeps the pages with their files, and brings its own "No network" page', async () => {
    const before = held(STATIC_CACHE);
    expect(before).toContain(LOGO);
    const next = await deploy();
    expect(held(PAGES_CACHE)).toEqual([HOME]);
    expect(held(STATIC_CACHE)).toEqual(before);
    expect(held(OFFLINE_CACHE)).toEqual(['/offline?v=5bc3195f']);
    next.network.clear();
    const copy = await visit(next);
    expect(copy).toContain('the home');
    for (const name of next.staticFilesOf(copy))
      expect(await (await next.ask(name, { mode: 'no-cors' })!).text()).toBeTruthy();
  });
});

describe('the clean-up of a new worker', () => {
  it('removes a page of more than 7 days, not one of 7', async () => {
    vi.setSystemTime(7 * DAY);
    await deploy('one');
    expect(held(PAGES_CACHE)).toEqual([HOME]);
    vi.setSystemTime(7 * DAY + 1);
    await deploy('two');
    expect(held(PAGES_CACHE)).toEqual([]);
    // Its own file went with it; those of the "No network" page stay.
    expect(held(STATIC_CACHE)).not.toContain('/_next/static/page.js');
    expect(held(STATIC_CACHE).length).toBeGreaterThan(0);
  });

  it('removes a page kept while the phone`s clock was ahead: no page of today would take its place', async () => {
    vi.setSystemTime(60 * DAY);
    const next = await deploy('ahead');
    next.network.set('/e/fal/workshops', wholePage('of a day to come'));
    await visit(next, '/e/fal/workshops');
    vi.setSystemTime(DAY);
    const today = await deploy('today');
    today.network.set('/e/fal/workshops', wholePage('of today'));
    await visit(today, '/e/fal/workshops');
    today.network.clear();
    expect(await visit(today, '/e/fal/workshops')).toContain('of today');
  });

  it('keeps every logo: some are drawn by a script, and no page names them', async () => {
    put('/brand/mini.png');
    put('/_next/image?url=%2Fbrand%2Fmini.png&w=64&q=75');
    await deploy();
    expect(held(STATIC_CACHE)).toContain('/brand/mini.png');
    expect(held(STATIC_CACHE)).toContain('/_next/image?url=%2Fbrand%2Fmini.png&w=64&q=75');
  });

  it('removes a file no kept page needs, and keeps the fonts a style sheet alone names', async () => {
    const [css] = held(STATIC_CACHE).filter((name) => name.endsWith('.css'));
    expect(css).toBeDefined();
    put(css!, 'a{src:url(../media/accents.woff2)}b{src:url("/_next/static/media/other.woff2")}');
    const folder = css!.slice(0, css!.lastIndexOf('/'));
    const accents = new URL(`${folder}/../media/accents.woff2`, 'https://x').pathname;
    for (const name of [accents, '/_next/static/media/other.woff2', '/_next/static/old.js'])
      put(name);
    await deploy();
    expect(held(STATIC_CACHE)).toContain(accents);
    expect(held(STATIC_CACHE)).toContain('/_next/static/media/other.woff2');
    expect(held(STATIC_CACHE)).not.toContain('/_next/static/old.js');
  });

  it('is done at the first page of a worker too: a phone may see no deploy for weeks, or no network', async () => {
    vi.setSystemTime(8 * DAY);
    const same = publicWorker({ stores: worker.stores });
    await visit(same, '/login');
    expect(held(PAGES_CACHE)).toEqual([]);
  });

  it('waits for no page being kept: it is left for the next page', async () => {
    await deploy();
    put('/_next/static/old.js');
    let come: (answer: Response) => void = () => undefined;
    // A page is being kept, in the worker of before: one of its files is on its way.
    worker.network.set('/e/fal/tournaments', wholePage('the Tournaments', '/_next/static/late.js'));
    worker.network.set(
      '/_next/static/late.js',
      () => new Promise<Response>((done) => (come = done)),
    );
    await (await worker.ask('/e/fal/tournaments')!).text();
    await vi.waitFor(() => expect(worker.asked).toContain('/_next/static/late.js'));
    const third = publicWorker({ version: 'third', stores: worker.stores });
    online(third);
    await (await third.ask('/login')!).text().catch(() => undefined);
    await vi.waitFor(() => expect(third.asked).toContain('/login'));
    expect(held(STATIC_CACHE)).toContain('/_next/static/old.js');
    // It waits for no lock: another page is kept meanwhile, though that file still hangs.
    third.network.set('/e/fal/participants', wholePage('the participants'));
    await (await third.ask('/e/fal/participants')!).text();
    await vi.waitFor(() => expect(held(PAGES_CACHE)).toContain('/e/fal/participants'));
    come(new Response('late'));
    await worker.settled();
    await visit(third, '/login');
    await visit(third, '/login');
    expect(held(STATIC_CACHE)).not.toContain('/_next/static/old.js');
    expect(held(STATIC_CACHE)).toContain('/_next/static/late.js');
  });

  it('leaves the files of a "No network" page that is still coming', async () => {
    const next = publicWorker({ version: 'next', stores: worker.stores });
    online(next);
    next.network.set(
      '/offline',
      wholePage('No network', '/_next/static/new.js"></script><script src="/_next/static/slow.js'),
    );
    next.network.set('/_next/static/new.js', () => new Response('new'));
    let come: (answer: Response) => void = () => undefined;
    next.network.set('/_next/static/slow.js', () => new Promise<Response>((done) => (come = done)));
    const install = next.install();
    await vi.waitFor(() => expect(held(STATIC_CACHE)).toContain('/_next/static/new.js'));
    const other = publicWorker({ version: 'other', stores: worker.stores });
    other.network.set('/login', page('sign in'));
    await (await other.ask('/login')!).text();
    await new Promise((done) => setTimeout(done, 20));
    expect(held(STATIC_CACHE)).toContain('/_next/static/new.js');
    come(new Response('slow'));
    await install;
    expect(held(OFFLINE_CACHE)).toEqual(['/offline?v=next']);
  });

  it('is no fault on a phone that refuses storage, nor in a browser with no locks', async () => {
    const refused = publicWorker({ refused: true });
    refused.network.set('/login', page('sign in'));
    expect(await visit(refused, '/login')).toBe('sign in');
    put('/_next/static/old.js');
    const plain = publicWorker({ version: 'plain', stores: worker.stores, hasLocks: false });
    online(plain);
    await plain.install();
    plain.network.set('/login', page('sign in'));
    await visit(plain, '/login');
    expect(held(STATIC_CACHE)).not.toContain('/_next/static/old.js');
    expect(held(PAGES_CACHE)).toEqual([HOME]);
  });
});
