/**
 * MyClash, the public app's service worker. A plain script, with no module and no build.
 *
 *   - Phone alerts: the two handlers just below.
 *   - With no network, a page says so in our words: the "No network" page (`app/offline`), kept with
 *     every file it names. Never the browser's own error page.
 *
 * THE VERSION is the `v` of this worker's own address: the root layout registers
 * `/sw.js?v=<commit served>` (`src/components/WorkerRegistration.tsx`), so a deploy brings a new worker.
 * `v=dev`, in development, shows alerts and answers no request: a script's name holds no hash there.
 *
 * WHAT IT LEAVES ALONE: every request that is not a page, a static file or the logo (the API, Next's page
 * data, every other image, the socket), and the addresses of `UNTOUCHED`.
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
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url.endsWith(url));
      if (existing) return existing.focus();
      return self.clients.openWindow(url);
    }),
  );
});

// ── Pages with no network ─────────────────────────────────────────────────────

/** The page that says there is no network, and what this phone holds. */
const OFFLINE = '/offline';

/** Neither name holds the version: a deploy must not lose what the phone holds. */
const OFFLINE_CACHE = 'myclash-public-offline';
const STATIC_CACHE = 'myclash-public-static';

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

/**
 * What the worker does with a page of this address: `untouched`, or `online`, which needs the network.
 * An address it does not know is `online`.
 */
function groupOf(pathname) {
  return UNTOUCHED.some((address) => address.test(pathname)) ? 'untouched' : 'online';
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

/** Keeps one file, unless the phone holds it: its name holds a hash. False when it did not come. */
async function keepFile(cache, url) {
  if (await kept(cache, url)) return true;
  try {
    const answer = await fetch(url);
    if (answer.ok) await cache.put(url, answer);
    // The page names a file that is not there: no other try would bring it.
    return answer.ok || answer.status === 404 || answer.status === 410;
  } catch (error) {
    notKept(url, error);
    return false;
  }
}

/**
 * Keeps this version's "No network" page, once every file it names is on the phone, then removes the page
 * of the version before. So the page the phone holds is always whole: a deploy met on bad wifi leaves the
 * one that works.
 */
async function keepOfflinePage() {
  const [pages, files] = await Promise.all([openCache(OFFLINE_CACHE), openCache(STATIC_CACHE)]);
  const own = `${OFFLINE}?v=${version()}`;
  if (!pages || !files || full || (await kept(pages, own))) return;
  try {
    const answer = await fetch(OFFLINE, { credentials: 'same-origin' });
    if (!answer.ok) return;
    const html = await answer.clone().text();
    const names = [...staticFilesOf(html), ...logosOf(html)];
    const came = await Promise.all(names.map((url) => keepFile(files, url)));
    if (!came.every(Boolean)) return;
    const before = await pages.keys();
    await pages.put(own, answer);
    await Promise.all(before.map((page) => pages.delete(page)));
  } catch (error) {
    notKept(OFFLINE, error);
  }
}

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
  else if (request.mode === 'navigate' && groupOf(url.pathname) !== 'untouched') {
    event.respondWith(needsTheNetwork(event));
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
    const pages = await openCache(OFFLINE_CACHE);
    // Whatever version it is of: a deploy may have been met on bad wifi.
    return (await kept(pages, OFFLINE, { ignoreSearch: true })) ?? Response.error();
  }
}
