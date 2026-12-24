/**
 * What a page asks of the copies the service worker keeps (`public/sw.js`): the age of the page on screen,
 * the addresses the phone holds, to keep this page, to forget them all.
 */
const PAGES_CACHE = 'myclash-public-pages';

/**
 * The page that was loaded: its address, and when it was kept if the worker served a copy. Read once, when
 * this file loads: React may draw `<html>` again, and takes the worker's attribute off then.
 */
const loaded =
  typeof document === 'undefined'
    ? null
    : {
        path: window.location.pathname,
        at: Number(document.documentElement.dataset['keptAt']) || null,
      };
let left = false;

/**
 * When the page on screen was kept (ms), or null for one the network gave. Null for good once the reader
 * moved inside the app: only the page that was loaded can be a copy.
 */
export function keptAt(path: string): number | null {
  if (path !== loaded?.path) left = true;
  return left ? null : (loaded?.at ?? null);
}

/** Did the worker answer the load of this page? Then it kept it, or served it, itself. */
function workerGaveIt(path: string): boolean {
  const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return !left && path === loaded?.path && (load?.workerStart ?? 0) > 0;
}

/**
 * Asks the worker to keep the page on screen: a tap brought its data and no page, or it was the first page
 * of a visit, before any worker. The worker keeps it only when it is on its list.
 */
export function keepThisPage(path: string): void {
  keptAt(path);
  if (!('serviceWorker' in navigator) || workerGaveIt(path)) return;
  void navigator.serviceWorker.ready.then((registration) =>
    registration.active?.postMessage({ type: 'keep', path }),
  );
}

/**
 * The person on this phone leaves: every kept page goes. The page removes them itself, and tells the
 * worker, which removes them too and keeps no page asked for before now. Nothing here throws or is waited
 * for: the page changes right after.
 */
export function forgetKeptPages(): void {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  window.caches.delete(PAGES_CACHE).catch(() => undefined);
  const workers = navigator.serviceWorker as ServiceWorkerContainer | undefined;
  if (workers?.controller) workers.controller.postMessage({ type: 'forget' });
  else
    void workers
      ?.getRegistration()
      .then((registration) => registration?.active?.postMessage({ type: 'forget' }))
      .catch(() => undefined);
}

/** The addresses the phone holds a copy of: a link to one opens with no network. */
export async function keptPaths(): Promise<string[]> {
  try {
    const pages = await (await window.caches.open(PAGES_CACHE)).keys();
    return pages.map((page) => new URL(page.url).pathname);
  } catch {
    // No worker in this browser, or no storage.
    return [];
  }
}
