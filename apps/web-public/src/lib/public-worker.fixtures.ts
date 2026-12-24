import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';

/**
 * A made-up browser for `public/sw.js`: its caches, its network and its events, over maps the tests
 * read. The worker's file is a plain script with no module and no build, so it is read and run in a
 * context of its own (as the staff app's `sw.fixtures.ts`).
 */
const SOURCE = readFileSync(
  // Another copy of the worker, to watch these tests go red without a line of it.
  process.env['SW_SOURCE'] ?? join(__dirname, '..', '..', 'public', 'sw.js'),
  'utf8',
);
export const ORIGIN = 'https://app.test';
export const OFFLINE_CACHE = 'myclash-public-offline';
export const STATIC_CACHE = 'myclash-public-static';
export const PAGES_CACHE = 'myclash-public-pages';

type Store = Map<string, Response>;
interface Asked {
  mode?: string;
  method?: string;
  headers?: Record<string, string>;
  origin?: string;
  /** The page that asks, as the browser tells it. */
  referrer?: string;
  /** The browser tab that asks. */
  tab?: string;
}

export interface PublicWorker {
  /** The caches' entries, by cache name then address. */
  stores: Map<string, Store>;
  /** What the network answers, by path. A path that is not here fails, as with no network. */
  network: Map<string, () => Response | Promise<Response>>;
  /** Every address the worker asked of the network, in order. */
  asked: string[];
  /** `skipWaiting` at install, `claim` at activate. */
  took: string[];
  warned: string[];
  install: () => Promise<void>;
  activate: () => Promise<void>;
  /** Asks the worker for an address. Undefined when it leaves the request alone. */
  ask: (path: string, how?: Asked) => Promise<Response> | undefined;
  /** What the pages' requests still do after they were answered. */
  settled: () => Promise<void>;
  /** The storage the phone gives, which a test may change on the way. */
  phone: Phone;
  /** Sends the worker a page's message, and waits for what it does. */
  tell: (data: object, tab?: string) => Promise<void>;
  groupOf: (pathname: string) => string;
  staticFilesOf: (html: string) => string[];
}

const pathOf = (target: string | { url: string }) => {
  const url = new URL(typeof target === 'string' ? target : target.url, ORIGIN);
  return url.pathname + url.search;
};

function cachesOver(stores: PublicWorker['stores'], phone: Phone) {
  const storeOf = (name: string): Store => {
    const store = stores.get(name) ?? new Map<string, Response>();
    stores.set(name, store);
    return store;
  };
  return {
    delete: async (name: string) => stores.delete(name),
    open: (name: string) => {
      if (phone.refused) return Promise.reject(new DOMException('refused', 'UnknownError'));
      const store = storeOf(name);
      return Promise.resolve({
        put: async (target: string | { url: string }, answer: Response) => {
          if (phone.full) throw new DOMException('full', 'QuotaExceededError');
          store.set(pathOf(target), answer);
        },
        match: async (target: string | { url: string }, how?: { ignoreSearch?: boolean }) => {
          const path = pathOf(target);
          const key = how?.ignoreSearch
            ? [...store.keys()].find((held) => held.split('?')[0] === path.split('?')[0])
            : path;
          return store.get(key ?? '')?.clone();
        },
        keys: async () => [...store.keys()].map((path) => ({ url: ORIGIN + path })),
        delete: async (target: string | { url: string }) => store.delete(pathOf(target)),
      });
    },
  };
}

type Held = (lock: object | null) => Promise<unknown>;
/**
 * The browser's locks, one per phone: each work on its own, or side by side when all are `shared`; and each
 * in its turn, so a `shared` one waits behind an exclusive one that waits.
 */
function locksOf(phone: PublicWorker['stores']) {
  const line = locks.get(phone) ?? [];
  locks.set(phone, line);
  const isFree = (mine: Turn) => {
    const before = line.slice(0, line.indexOf(mine));
    return before.every((one) => one.shared && mine.shared);
  };
  const request = async (
    _name: string,
    how: { mode?: string; ifAvailable?: boolean },
    work: Held,
  ) => {
    const mine: Turn = { shared: how.mode === 'shared', over: () => undefined };
    line.push(mine);
    const leave = () => {
      line.splice(line.indexOf(mine), 1);
      for (const one of [...line]) one.over();
    };
    if (how.ifAvailable && !isFree(mine)) {
      leave();
      return work(null);
    }
    while (!isFree(mine)) await new Promise<void>((next) => (mine.over = next));
    return work({}).finally(leave);
  };
  return { request };
}
interface Turn {
  shared: boolean;
  /** Says that the line moved. */
  over: () => void;
}
const locks = new WeakMap<object, Turn[]>();

/** A phone's storage: `refused` opens no cache (a private window), `full` takes nothing more. */
interface Phone {
  refused: boolean;
  full: boolean;
}

type Handler = (event: object) => void;

function eventsOf(
  handlers: Map<string, Handler>,
): Pick<PublicWorker, 'install' | 'activate' | 'ask' | 'settled' | 'tell'> {
  const later: Promise<unknown>[] = [];
  const lifecycle = (type: string) => async () => {
    const work: Promise<unknown>[] = [];
    handlers.get(type)!({ waitUntil: (promise: Promise<unknown>) => work.push(promise) });
    await Promise.all(work);
  };
  return {
    tell: async (data, tab = 'tab-1') => {
      const work: Promise<unknown>[] = [];
      handlers.get('message')!({
        data,
        source: { id: tab },
        waitUntil: (promise: Promise<unknown>) => work.push(promise),
      });
      await Promise.all(work);
    },
    settled: async () => {
      while (later.length > 0) await later.shift();
    },
    install: lifecycle('install'),
    activate: lifecycle('activate'),
    ask: (
      path,
      {
        mode = 'navigate',
        method = 'GET',
        headers = {},
        origin = ORIGIN,
        referrer = '',
        tab = 'tab-1',
      } = {},
    ) => {
      let answer: Promise<Response> | undefined;
      handlers.get('fetch')!({
        request: { url: origin + path, mode, method, headers: new Headers(headers), referrer },
        clientId: tab,
        respondWith: (promise: Promise<Response>) => {
          answer = promise;
        },
        waitUntil: (promise: Promise<unknown>) => later.push(promise),
      });
      return answer;
    },
  };
}

/** `stores`: what a worker of another version left on the phone. */
export function publicWorker({
  version = '14f7b056',
  refused = false,
  stores = new Map() as PublicWorker['stores'],
  hasLocks = true,
} = {}): PublicWorker {
  const phone: Phone = { refused, full: false };
  const network: PublicWorker['network'] = new Map();
  const asked: string[] = [];
  const took: string[] = [];
  const warned: string[] = [];
  const handlers = new Map<string, Handler>();
  const exposed = runInNewContext(`${SOURCE}\n;({ groupOf, staticFilesOf })`, {
    URL,
    Response,
    Headers,
    console: { warn: (first: unknown) => warned.push(String(first)) },
    // Read at each call, so a test's fake clock is the worker's.
    Date: { now: () => Date.now() },
    setTimeout: (work: () => void, ms: number) => setTimeout(work, ms),
    caches: cachesOver(stores, phone),
    fetch: async (target: string | { url: string }) => {
      const path = pathOf(target);
      asked.push(path);
      const answer = network.get(path);
      if (!answer) throw new TypeError('Failed to fetch');
      return answer();
    },
    self: {
      location: { origin: ORIGIN, href: `${ORIGIN}/sw.js?v=${version}` },
      addEventListener: (type: string, handler: Handler) => handlers.set(type, handler),
      skipWaiting: async () => took.push('skipWaiting'),
      clients: { claim: async () => took.push('claim') },
      navigator: hasLocks ? { locks: locksOf(stores) } : {},
    },
  }) as Pick<PublicWorker, 'groupOf' | 'staticFilesOf'>;
  return { phone, stores, network, asked, took, warned, ...exposed, ...eventsOf(handlers) };
}

export const page =
  (body: string, status = 200) =>
  () =>
    new Response(body, { status, headers: { 'Content-Type': 'text/html' } });

/** The logo as Next asks for it, on a phone's screen. */
export const LOGO = '/_next/image?url=%2Fbrand%2FBanner.png&w=384&q=75';

/** A good page of ours: whole, with one script of its own. */
export const wholePage = (body: string, script = '/_next/static/page.js') =>
  page(
    `<!DOCTYPE html><html lang="en"><script src="${script}"></script>${body}<span hidden="" data-whole-page="yes"></span></html>`,
  );

/** A network that serves the "No network" page, with one script, one style and the logo. */
export function online(worker: PublicWorker): void {
  worker.network.set(
    '/offline',
    page(
      '<link href="/_next/static/a.css"><script src="/_next/static/a.js"></script>' +
        `<img src="${LOGO.replaceAll('&', '&amp;')}">No network`,
    ),
  );
  worker.network.set(LOGO, () => new Response('the logo'));
  worker.network.set('/_next/static/page.js', () => new Response('/* the script of a page */'));
  worker.network.set('/_next/static/a.css', () => new Response('/* a style */'));
  worker.network.set('/_next/static/a.js', () => new Response('/* a script */'));
}
