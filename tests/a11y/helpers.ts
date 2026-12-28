import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';

export interface PageIssue {
  type: 'pageerror' | 'console';
  message: string;
}

/** A key shown in place of its word: `[organizer.swiss.title]`. */
export const KEY_ON_SCREEN = /\[[a-z]\w*(?:\.\w+)+\]/;

export function collectPageIssues(page: Page): PageIssue[] {
  const issues: PageIssue[] = [];

  page.on('pageerror', (error) => {
    issues.push({ type: 'pageerror', message: error.message });
  });

  page.on('console', (message) => {
    if (message.type() === 'error') {
      issues.push({ type: 'console', message: message.text() });
    }
  });

  return issues;
}

export async function expectNoPageIssues(issues: PageIssue[]) {
  expect(issues, JSON.stringify(issues, null, 2)).toEqual([]);
}

/**
 * Answer, inside the browser, the API calls a web-public page makes.
 *
 * No API runs in this harness. (A page's reads on the SERVER are another
 * matter: `scripts/e2e-server-api-stub.mjs` answers the few it knows, and a
 * `page.route` here never sees them.) A call nobody answers fails, the browser logs
 * "Failed to load resource", and `expectNoPageIssues` counts it. On Linux that
 * failure arrives at once; on Windows it takes about two seconds, after the test
 * has ended. So the event home and my-schedule specs passed locally and failed in
 * CI with 4-5 of those errors, every one on the API's address.
 *
 * The flags and `/me` answers carry the API's real shapes: a `{}` flags answer
 * crashes the page, because its readers assume `timeSimulation` is there
 * (`packages/ui/src/components/SimulatedTimeBadge.tsx`,
 * `packages/ui/src/hooks/time-simulation.ts`). Every other call gets `{}`.
 * Register a spec's own routes AFTER this call: Playwright tries the last
 * registered route first.
 *
 * A live block opens its realtime channel only for Lices. The `{}` live-state
 * answer gives the browser none, but the event home starts from the SERVER's
 * picture, which has Lices: it opens a socket to the placeholder Supabase host in
 * `scripts/run-e2e.mjs` at once, which nothing answers. A spec of that page that
 * counts console errors shuts the socket itself (`event.spec.ts`).
 */
export async function stubPublicApi(page: Page) {
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/public/feature-flags', (route) =>
    route.fulfill({
      json: {
        maintenanceBanner: { enabled: false, message: null, severity: null },
        realtimeDisabled: false,
        timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
        serverNowIso: new Date().toISOString(),
      },
    }),
  );
  // Signed out is a 200 with this body, never a 401 (packages/api-client/src/me.ts).
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: { type: 'anonymous' } }));
  // A Google button asks the sign-in server whether Google is on (ruling 495). Its address is
  // the placeholder above, a port Chrome refuses (ERR_UNSAFE_PORT, logged as an error); a route
  // still answers it. Google off, as in production.
  await page.route('**/auth/v1/settings', (route) =>
    route.fulfill({
      json: { external: { email: true, google: false } },
      headers: { 'access-control-allow-origin': '*' },
    }),
  );
}

/** Shorter than playwright.config.ts's 30 s test timeout ON PURPOSE. A wait that
 *  spends the whole test budget fails as a TEST timeout, and Playwright closes
 *  the page before anything can ask what was on it — which is how "waiting for
 *  locator('main')" became the only thing CI could say about 21 failures. */
const PAGE_MAIN_TIMEOUT_MS = 15_000;

/**
 * Wait for the route's own `<main>`, not the route-level loading skeleton.
 *
 * A route-level `loading.tsx` renders its own `<main aria-busy="true">` around
 * a spinner (`apps/web-public/app/e/[eventSlug]/loading.tsx`,
 * `apps/web-admin/app/org/[slug]/loading.tsx`), so `waitForSelector('main')`
 * resolves on the skeleton and Axe scans the spinner instead of the page — a
 * scan that finds nothing and passes. Measured on the event home: a seeded
 * critical violation went undetected in one run out of three until this
 * selector replaced `'main'`, and in none of five afterwards. Use it on every
 * route that has a `loading.tsx` above it; web-staff has none today.
 */
export async function waitForPageMain(page: Page) {
  try {
    return await page.waitForSelector('main:not([aria-busy="true"])', {
      timeout: PAGE_MAIN_TIMEOUT_MS,
    });
  } catch (error) {
    // Say what the page actually IS before giving up. The dev servers print
    // their compile errors to the runner's stdout, which lands in the CI job
    // log — and that log needs admin rights to read, while a failing
    // assertion's message reaches the public check-run annotations. Without
    // this, "waiting for locator('main')" is the whole story from outside.
    throw new Error(`${(error as Error).message}\n\nThe page was ${await describePage(page)}`);
  }
}

/** Never throws: a diagnostic that fails takes the real failure down with it. */
async function describePage(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => {
      const text = (document.body?.innerText ?? '').replace(/\s+/g, ' ').trim();
      // The navigation's own response. An empty page cannot say by itself whether
      // the server sent nothing, sent an error, or sent HTML the browser never
      // rendered — the status, type and size can. They belong to `loadedUrl`, which
      // a client-side redirect leaves behind `url`. `null`, not `undefined`, so a
      // field the browser does not report still shows up in the JSON.
      const [nav] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      return JSON.stringify({
        url: location.href,
        loadedUrl: nav?.name ?? null,
        status: nav?.responseStatus ?? null,
        contentType: document.contentType,
        bytes: nav?.decodedBodySize ?? null,
        readyState: document.readyState,
        title: document.title,
        mains: document.querySelectorAll('main').length,
        body: text.slice(0, 400),
      });
    });
  } catch (error) {
    return `unreadable (${(error as Error).message})`;
  }
}

/**
 * Waits until what moves on the page has come to its end. A window fades in and grows as it opens:
 * read in that moment, its text is pale and its buttons are small.
 *
 * It leaves out what has no end (a pulse, a spinner) and what a test holds still. A movement that is
 * cancelled, its element gone, counts as ended. It runs on the browser's own time, so a page whose
 * clock a test has stopped does not hold it.
 */
export async function movementsEnded(page: Page) {
  await page.evaluate(async () => {
    const ending = document
      .getAnimations()
      .filter((one) => one.playState === 'running')
      .filter((one) => one.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.allSettled(ending.map((one) => one.finished));
  });
}

/**
 * Fails on a `critical` axe violation, and on `color-contrast`.
 *
 * axe rates contrast `serious`, so a filter on `critical` alone threw every contrast finding away:
 * white on a white card and dark ink on the projector stage shipped with this suite green
 * (known-deviations D13, D14, D26-D41). All three apps were audited and fixed on 2026-11-17.
 *
 * It first waits for the movements of the page to end: axe reads the colours of that instant.
 */
export async function expectNoCriticalAxeViolations(page: Page) {
  await movementsEnded(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const failing = results.violations.filter(
    (violation) => violation.impact === 'critical' || violation.id === 'color-contrast',
  );

  expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
}

export async function focusUntil(page: Page, target: Locator, maxTabs = 20) {
  for (let i = 0; i < maxTabs; i++) {
    await page.keyboard.press('Tab');
    if (
      await target.evaluate((element) => {
        const active = document.activeElement;
        return active === element || element.contains(active);
      })
    ) {
      await expect(target).toBeFocused();
      return;
    }
  }

  throw new Error(`Could not focus ${await target.evaluate((element) => element.outerHTML)}`);
}
