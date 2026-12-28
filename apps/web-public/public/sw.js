/**
 * MyClash, the public app's service worker. A plain script, with no module and no build.
 *
 *   - Phone alerts: the two handlers just below.
 *   - With no network, a page says so in our words: the "No network" page (`app/offline`), kept with
 *     every file it names. Never the browser's own error page.
 *   - The pages of the `KEPT` list open as they were, under their age, with no network or after 5 seconds of
 *     a slow one (rulings 1760, 1762). A copy goes when its person leaves the phone, or after 7 days.
 *
 * THE VERSION is the `v` of this worker's own address: the root layout registers
 * `/sw.js?v=<commit served>` (`src/components/WorkerRegistration.tsx`), so a deploy brings a new worker.
 * `v=dev`, in development, shows alerts and answers no request: a script's name holds no hash there.
 *
 * WHAT IT LEAVES ALONE: every request that is not a page, a tap on a kept page, a static file or the logo
 * (the API, Next's other data, every other image, the socket), and the addresses of `UNTOUCHED`.
 *
 * `staticFilesOf` is a copy of the staff app's (`apps/web-staff/public/sw.js`): that worker is under
 * hard rule 3, and is not changed for this one. Correct both together.
 *
 * Nothing at the top level reads a browser global but `self.addEventListener`: the tests of the alerts
 * run this file with that alone (`src/lib/push-worker.test.ts`).
 */

self.addEventListener('push', (event) => {
  let payload = {};

  if (event.data) {
    try {
      payload = event.data.json();
    } catch {
      payload = { body: event.data.text() };
    }
  }

  const title = payload.title || 'MyClash';
  // No tag: each message is a notification of its own, so it stays in the tray and rings (finding
  // F1, ruled). A tag per severity made a second alert silently replace the first.
  const options = {
    body: payload.body || 'You have a new MyClash notification.',
    data: {
      url: payload.url || '/',
      severity: payload.severity || 'info',
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (clients) => {
      const target = new URL(url, self.location.origin).href;
      const existing = clients.find((client) => client.url === target);
      if (!existing) return self.clients.openWindow(url);
      await existing.focus();
      // The page was drawn before this message came: read it again. A page another worker holds
      // refuses, and stays as it is.
      return existing.navigate(target).catch(() => undefined);
    }),
  );
});

// ── Pages with no network ─────────────────────────────────────────────────────

/** The page that says there is no network, and what this phone holds. */
const OFFLINE = '/offline';

/** Neither name holds the version: a deploy must not lose what the phone holds. */
const OFFLINE_CACHE = 'myclash-public-offline';
const STATIC_CACHE = 'myclash-public-static';
/** One person's pages. `src/lib/kept-pages.ts` holds the same name: the page removes them too. */
const PAGES_CACHE = 'myclash-public-pages';

/** The pages the phone keeps a copy of. Each one draws `<WholePage />`. */
const KEPT = [
  /^\/$/,
  /^\/e\/[^/]+(\/(home|tournaments|participants|workshops|photos|pass|my-schedule))?$/,
  /^\/e\/[^/]+\/schedule\/(tournaments|workshops)$/,
  /^\/e\/[^/]+\/t\/[^/]+(\/(stats|team\/[^/]+))?$/,
  /^\/me\/events\/[^/]+(\/schedule)?$/,
];

/**
 * Addresses of this host the worker never answers: the TV screens (the same two as
 * `src/lib/display-routes.ts`; a test holds them together), a sign-in with another service, and what the
 * host serves that is no page of this app (`infra/docker-compose.prod.yml`).
 */
const UNTOUCHED = [
  /^\/e\/[^/]+\/(match|lice)\/[^/]+\/display\/?$/,
  /^\/oauth(\/|$)/,
  /^\/api(\/|$)/,
  /^\/(auth|rest|storage|realtime)\/v1(\/|$)/,
  /^\/\.well-known(\/|$)/,
  /^\/(robots\.txt|sitemap\.xml)$/,
];

/** An address with no slash at its end: one page, one copy. */
const plain = (pathname) => pathname.replace(/\/+$/, '') || '/';

/** An Event's own address: it only leads to its home. */
const EVENT = /^\/e\/[^/]+$/;

/**
 * What a page is kept under: its path alone. Each tab of the list of Events is a page of its own, and an
 * Event's own address is its home's.
 */
function addressOf({ pathname, searchParams }) {
  if (EVENT.test(plain(pathname))) return `${plain(pathname)}/home`;
  const tab = pathname === '/' && searchParams.get('tab');
  return tab ? `/?tab=${encodeURIComponent(tab)}` : plain(pathname);
}

/**
 * What the worker does with a page of this address: `untouched`, `kept`, or `online`, which needs the
 * network. An address it does not know is `online`, so a new page is never kept by accident.
 */
function groupOf(pathname) {
  if (UNTOUCHED.some((address) => address.test(pathname))) return 'untouched';
  return KEPT.some((address) => address.test(plain(pathname))) ? 'kept' : 'online';
}

/** The `v` of this worker's own address. */
const version = () => new URL(self.location.href).searchParams.get('v');

/** In development the worker shows alerts, and nothing else. */
const answersRequests = () => version() !== 'dev';

/** A cache that cannot open (a private window, a full phone) is an empty one: the network answers. */
const openCache = (name) =>
  caches.open(name).catch((error) => {
    console.warn('[SW] No cache to use:', name, error);
    return null;
  });

/** By address alone: the answer's `Vary` names headers this copy does not depend on. */
const kept = (cache, url, how) => cache?.match(url, { ignoreVary: true, ...how });

/** The phone is full: what is not kept yet is not asked for again and again. Until the worker restarts. */
let full = false;

const notKept = (url, error) => {
  if (error?.name === 'QuotaExceededError') full = true;
  console.warn('[SW] Not kept:', url, error);
};

/** The static files a page's HTML names: its scripts, its styles, its fonts. */
function staticFilesOf(html) {
  const found = new Set();
  let prefix = '/_next/';
  for (const [, address] of html.matchAll(/["'(]((?:\/[\w-]+)?\/_next\/static\/[^"'\\)\s#]+)/g)) {
    found.add(address);
    prefix = address.slice(0, address.indexOf('static/'));
  }
  for (const [, bare] of html.matchAll(/["'](static\/(?:chunks|css|media)\/[^"'\\)\s?#]+)/g)) {
    found.add(prefix + bare);
  }
  return [...found];
}

/** Our own logo, as a page asks for it: the file, or Next's smaller copy of it. */
const isLogo = (url) =>
  url.pathname === '/_next/image'
    ? (url.searchParams.get('url') ?? '').startsWith('/brand/')
    : url.pathname.startsWith('/brand/');

/** The logo's addresses in a page's HTML, one per screen density: the header stands on every page. */
const logosOf = (html) => [
  ...new Set(
    [...html.matchAll(/\/_next\/image\?url=%2Fbrand%2F[^"\s]+/g)].map(([address]) =>
      address.replaceAll('&amp;', '&'),
    ),
  ),
];

/**
 * A page being kept and the clean-up never overlap, in this worker or in the one of the version before: the
 * clean-up would remove a file the page about to be kept names. A browser with no locks takes that chance.
 */
const LOCK = 'myclash-public-copies';
const whileKeeping = (work) =>
  self.navigator.locks ? self.navigator.locks.request(LOCK, { mode: 'shared' }, work) : work();

/** Keeps every file a page names, and gives the status of each. */
const keepFilesOf = (html, files) =>
  Promise.all([...staticFilesOf(html), ...logosOf(html)].map((url) => keepFile(files, url)));

/** Keeps one file, unless the phone holds it: its name holds a hash. Its status, 0 for no answer. */
async function keepFile(cache, url) {
  if (await kept(cache, url)) return 200;
  try {
    const answer = await fetch(url);
    if (answer.ok) await cache.put(url, answer);
    return answer.status;
  } catch (error) {
    notKept(url, error);
    return 0;
  }
}

/**
 * Keeps this version's "No network" page, once every file it names is on the phone, then removes the page
 * of the version before. So the page the phone holds is always whole: a deploy met on bad wifi leaves the
 * one that works.
 */
const keepOfflinePage = () =>
  whileKeeping(async () => {
    const [pages, files] = await Promise.all([openCache(OFFLINE_CACHE), openCache(STATIC_CACHE)]);
    const own = `${OFFLINE}?v=${version()}`;
    if (!pages || !files || full || (await kept(pages, own))) return;
    try {
      const answer = await fetch(OFFLINE, { credentials: 'same-origin' });
      if (!answer.ok) return;
      const html = await answer.clone().text();
      const came = await keepFilesOf(html, files);
      // Its words show without a file the server says is not there, and no other try would bring that one.
      if (!came.every((status) => [200, 404, 410].includes(status))) return;
      const before = await pages.keys();
      await pages.put(own, answer);
      await Promise.all(before.map((page) => pages.delete(page)));
    } catch (error) {
      notKept(OFFLINE, error);
    }
  });

/** One try at a time: at the install, then after each page the network gave, until it is kept. */
let keeping = null;
const tryToKeepOfflinePage = () => {
  keeping ??= keepOfflinePage().finally(() => {
    keeping = null;
  });
  return keeping;
};

/** How long an install waits for the page: phone alerts need the worker, whatever the wifi does. */
const INSTALL_WAIT_MS = 5_000;

self.addEventListener('install', (event) => {
  const page = answersRequests() ? tryToKeepOfflinePage() : null;
  const enough = new Promise((done) => setTimeout(done, INSTALL_WAIT_MS));
  event.waitUntil(Promise.race([page, enough]).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || !answersRequests()) return;

  if (url.pathname.startsWith('/_next/static/')) event.respondWith(staticFile(event));
  else if (isLogo(url) && request.mode !== 'navigate') event.respondWith(logo(event));
  else if (request.mode === 'navigate') {
    event.waitUntil(cleanOnce());
    const group = groupOf(url.pathname);
    if (group === 'kept') event.respondWith(keptPage(event, url));
    if (group === 'online') event.respondWith(needsTheNetwork(event));
  } else if (isTap(request, url)) event.respondWith(tap(event, addressOf(url)));
});

// ── The kept pages ────────────────────────────────────────────────────────────

/**
 * What a whole page holds, as HTML (`src/components/WholePage.tsx`). A page that failed, was not found or
 * leads elsewhere answers 200 all the same, because its first piece leaves before that is known; and the
 * page data Next writes beside the HTML spells it another way.
 */
const WHOLE = 'data-whole-page="yes"';
/** When a page was kept, on the phone's clock (ms). */
const KEPT_AT = 'x-kept-at';
/** How long a page may take while the phone holds a copy of it (ruling 1762). */
const COPY_AFTER_MS = 5_000;
/**
 * A page reached by a tap is read once more to keep it, and not again within this time: each read is one
 * more page for the server to draw, and a hall of phones shares it.
 */
const FRESH_MS = 600_000;

/** Moved each time a person leaves this phone: a page asked for before is shown, and not kept. */
let round = 0;
/** The addresses being read to be kept, in this round. */
let asking = new Set();

const copyOf = async (address) => kept(await openCache(PAGES_CACHE), address);
/** When the copy was asked for, 0 with none. */
const keptSince = async (address) => Number((await copyOf(address))?.headers.get(KEPT_AT) ?? 0);

/** The answer once it has all come: `html` is null for what is no good page (an error, a redirect). */
async function wholeAnswer(request) {
  const answer = await fetch(request);
  const isHtml = (answer.headers.get('content-type') ?? '').includes('text/html');
  if (!answer.ok || answer.redirected || !isHtml) return { answer, html: null };
  const html = await answer.text();
  const { status, statusText } = answer;
  const headers = new Headers(answer.headers);
  // The text is out of its packing now.
  headers.delete('content-encoding');
  headers.delete('content-length');
  return { answer: new Response(html, { status, statusText, headers }), html };
}

/**
 * Keeps a page with every file it names, or not at all: half a page would open dead. `at`: when it was
 * asked, so a slow answer never takes the place of a page asked after it.
 */
const keepPage = (address, html, askedIn, at) =>
  whileKeeping(async () => {
    if (!html?.includes(WHOLE) || full) return;
    const files = await openCache(STATIC_CACHE);
    if (!files) return;
    const came = await keepFilesOf(html, files);
    const pages = await openCache(PAGES_CACHE);
    if (came.some((status) => status !== 200) || (await keptSince(address)) > at) return;
    if (askedIn !== round) return;
    const headers = { 'content-type': 'text/html; charset=utf-8', [KEPT_AT]: String(at) };
    await pages
      ?.put(address, new Response(html, { headers }))
      .catch((error) => notKept(address, error));
  });

/** How long a copy stays on the phone: an Event is over by then. */
const MAX_AGE_MS = 7 * 24 * 3_600_000;

/** The files of the app the kept pages need: those they name, and those their style sheets name. */
async function filesNeeded(keptIn, files) {
  const names = new Set();
  for (const pages of keptIn) {
    for (const page of await pages.keys()) {
      for (const name of staticFilesOf(await (await pages.match(page)).text())) names.add(name);
    }
  }
  // The letters with accents are fonts of their own, which only a style sheet names.
  for (const name of [...names].filter((one) => one.endsWith('.css'))) {
    const css = (await (await kept(files, name))?.text()) ?? '';
    const base = new URL(name, self.location.origin);
    for (const [, font] of css.matchAll(/url\(["']?([^"')]+)/g))
      names.add(new URL(font, base).pathname);
  }
  return names;
}

/**
 * Removes the pages of more than 7 days, and those of a day to come (the phone's clock was ahead: no page of
 * today would take their place), then every script, style and font no kept page needs. The logos stay: a few
 * fixed addresses, some of which only a script draws.
 */
async function clean() {
  const [pages, offline, files] = await Promise.all(
    [PAGES_CACHE, OFFLINE_CACHE, STATIC_CACHE].map(openCache),
  );
  for (const page of await pages.keys()) {
    const age = Date.now() - Number((await pages.match(page)).headers.get(KEPT_AT));
    if (age < 0 || age > MAX_AGE_MS) await pages.delete(page);
  }
  const needed = await filesNeeded([pages, offline], files);
  for (const file of await files.keys()) {
    const { pathname } = new URL(file.url);
    if (pathname.startsWith('/_next/static/') && !needed.has(pathname)) await files.delete(file);
  }
}

/**
 * Once in this worker's life, at its first page: so after each deploy too. Not while a page is being kept:
 * then at the next page. It never waits for the lock: what asks for it later would wait behind.
 */
let cleaned = false;
async function cleanOnce() {
  if (cleaned) return;
  cleaned = true;
  const work = async (lock) => {
    if (lock) await clean();
    else cleaned = false;
  };
  try {
    if (self.navigator.locks) await self.navigator.locks.request(LOCK, { ifAvailable: true }, work);
    else await work(true);
  } catch (error) {
    console.warn('[SW] Not cleaned:', error);
  }
}

/** The copy, with its age on `<html>`: the page reads it there and says it (`KeptPageBanner`). */
async function servedCopy(copy) {
  const html = await copy.text();
  const at = Number(copy.headers.get(KEPT_AT));
  return new Response(html.replace('<html', `<html data-kept-at="${at}"`), {
    headers: copy.headers,
  });
}

/**
 * Is it Next asking for a kept page because the reader tapped a link to it? Not a page read ahead
 * (`next-router-prefetch`), nor the page on screen drawn again: that one asks for its own address.
 */
function isTap({ headers, referrer }, url) {
  if (headers.get('rsc') !== '1' || headers.has('next-router-prefetch')) return false;
  return (
    groupOf(url.pathname) === 'kept' &&
    !(referrer && addressOf(new URL(referrer)) === addressOf(url))
  );
}

/**
 * When a tap was given up, by address: the page load that follows at once does not wait 5 seconds more. One
 * that comes later is another one (a Retry on a network that is back).
 */
const gaveUp = new Map();
const FOLLOWS_MS = 1_000;

/**
 * The last tap of each browser tab, and whether the reader still wants it: not once he taps on another page, or
 * is on another one (`tellPage`, `src/lib/kept-pages.ts`). A tap he turned away from must not fail: Next would
 * load its page over the one he is on.
 */
const taps = new Map();

/**
 * Next puts no limit on a tap, and loads the address as a page when its request fails. So with a copy on the
 * phone, an answer that has not all come after 5 seconds is a failed one: the load gives the copy. With no
 * copy there is nothing better to show, and the answer passes as it comes.
 */
async function tap({ request, clientId }, address) {
  const before = taps.get(clientId);
  if (before && before.address !== address) before.isWanted = false;
  const mine = { address, isWanted: true };
  taps.set(clientId, mine);
  if (!(await copyOf(address))) return fetch(request);
  const whole = fetch(request).then(async (page) => {
    await page.clone().arrayBuffer();
    return page;
  });
  const late = new Promise((done) => setTimeout(() => done(null), COPY_AFTER_MS));
  const page = await Promise.race([whole, late]);
  if (page) return page;
  if (!mine.isWanted) return whole;
  gaveUp.set(address, Date.now());
  return Response.error();
}

/**
 * The network's page once it has all come, else the copy: at once when the network gives no answer, after
 * 5 seconds when it is slow. With no copy the phone goes on waiting. A page that comes late is kept for
 * the next time.
 */
async function keptPage(event, url) {
  const address = addressOf(url);
  if (EVENT.test(plain(url.pathname))) return Response.redirect(url.origin + address);
  const [askedIn, at] = [round, Date.now()];
  const fresh = wholeAnswer(event.request).catch(() => null);
  event.waitUntil(
    fresh.then((page) => {
      if (!page) return null;
      event.waitUntil(tryToKeepOfflinePage());
      // An address with a query (an emailed pass holds its token there, and Next writes it into the
      // page): the plain one is read in its place.
      if (url.pathname + url.search !== address) return keepByAsking(address);
      return keepPage(address, page.html, askedIn, at);
    }),
  );
  const copy = await copyOf(address);
  const follows = at - (gaveUp.get(address) ?? -FOLLOWS_MS) < FOLLOWS_MS;
  gaveUp.delete(address);
  const wait = follows ? 0 : COPY_AFTER_MS;
  const late = new Promise((done) => setTimeout(() => done(null), wait));
  const page = await (copy ? Promise.race([fresh, late]) : fresh);
  if (page) return page.answer;
  // She may have left while it was waited for.
  if (copy && askedIn === round) return servedCopy(copy);
  return offlinePage();
}

/**
 * Reads a page to keep it. A tap brings Next's data, not a page, and the first page of a visit comes before
 * the worker: `WholePage` asks for both.
 */
async function keepByAsking(path) {
  const url = new URL(path, self.location.origin);
  const address = addressOf(url);
  if (url.origin !== self.location.origin || groupOf(url.pathname) !== 'kept') return;
  if (asking.has(address)) return;
  const [askedIn, mine, at] = [round, asking, Date.now()];
  mine.add(address);
  try {
    if (at - (await keptSince(address)) < FRESH_MS) return;
    const { html } = await wholeAnswer(address);
    await keepPage(address, html, askedIn, at);
  } catch (error) {
    notKept(address, error);
  } finally {
    mine.delete(address);
  }
}

self.addEventListener('message', (event) => {
  const { type, path } = event.data ?? {};
  if (type === 'keep' && answersRequests()) event.waitUntil(keepByAsking(path));
  if (type === 'here') {
    const last = taps.get(event.source.id);
    // By the path alone: a page does not tell its tab.
    if (last)
      last.isWanted = last.address.split('?')[0] === addressOf(new URL(path, self.location.origin));
  }
  if (type === 'forget') {
    round += 1;
    asking = new Set();
    event.waitUntil(caches.delete(PAGES_CACHE));
  }
});

/** The kept file first: its name holds a hash, so it is never an old one. */
async function staticFile(event) {
  const cache = await openCache(STATIC_CACHE);
  const copy = await kept(cache, event.request.url);
  return copy ?? keepAnswer(event, cache, await fetch(event.request));
}

/** Hands an answer on, and keeps it when it is a good one. */
function keepAnswer(event, cache, answer) {
  const { url } = event.request;
  if (answer.ok && cache && !full) {
    event.waitUntil(cache.put(url, answer.clone()).catch((error) => notKept(url, error)));
  }
  return answer;
}

/** The network's first: the logo's name holds no hash, and a new one must show. */
async function logo(event) {
  const cache = await openCache(STATIC_CACHE);
  try {
    return keepAnswer(event, cache, await fetch(event.request));
  } catch {
    return (await kept(cache, event.request.url)) ?? Response.error();
  }
}

/** The network's page, or the "No network" page. With neither, the browser's own. */
async function needsTheNetwork(event) {
  try {
    const answer = await fetch(event.request);
    // There is a network: finish what a bad one left undone at the install.
    event.waitUntil(tryToKeepOfflinePage());
    return answer;
  } catch {
    return offlinePage();
  }
}

/** The page the phone holds, whatever version it is of: a deploy may have been met on bad wifi. */
async function offlinePage() {
  const pages = await openCache(OFFLINE_CACHE);
  return (await kept(pages, OFFLINE, { ignoreSearch: true })) ?? Response.error();
}
