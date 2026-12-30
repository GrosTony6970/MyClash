/** A bout run on the pad with no network: its making, its controls, and the tablet's queue. */
import { expect, type Page } from '@playwright/test';
import type { Api } from './_api';
import { ensurePersons } from './_bracket';
import { createPoolTournament, readPoolMatches, type PoolMatch } from './_pool';
import { pressClock, pressHit } from '../pad-press';

export interface ServerBout {
  status: string;
  red_score: number | null;
  blue_score: number | null;
  winner_registration_id: string | null;
  winner_team_id: string | null;
  end_reason: string | null;
}

/**
 * Opened once with a network: the tablet now holds its copy of the bout, and its service worker
 * is in charge and holds the bout shell.
 */
export async function openOnceOnline(
  page: Page,
  pad: ReturnType<typeof padOf>,
  url: string,
): Promise<void> {
  await page.goto(url);
  await expect(pad.bar).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(pad.primary).toBeEnabled({ timeout: 30_000 });
  await expect(pad.clock).toHaveAttribute('data-status', 'idle');
  // The worker keeps the shells at its first install while the page runs: with
  // no network before it is in charge AND holds the bout shell, the reload
  // below has nothing to open. A first install takes over even with misses.
  await expect
    .poll(
      () =>
        page.evaluate(
          async () =>
            Boolean(navigator.serviceWorker.controller) &&
            Boolean(await caches.match(location.pathname.replace(/[^/]+$/, '_'))),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * One Pool bout of two fighters that nobody started: the server says "scheduled". `matchFormat`
 * is set after the draw: a change of the rules re-stamps the bouts not yet started.
 */
export async function aScheduledPoolBout(
  api: Api,
  eventId: string,
  matchFormat?: Record<string, unknown>,
): Promise<PoolMatch> {
  const token = Date.now().toString(36);
  const tournament = await createPoolTournament(api, eventId, {
    name: `Offline bout ${token}`,
    slug: `offline-bout-${token}`,
    fighters: (await ensurePersons(api, eventId, 2)).slice(0, 2),
    poolCount: 1,
  });
  if (matchFormat) {
    await api.ok(
      await api.patch(`tournaments/${tournament.id}`, { data: { rulesetConfig: { matchFormat } } }),
    );
  }
  const bout = (await readPoolMatches(api, tournament.id)).find(
    (match) => match.red_registration_id && match.blue_registration_id,
  );
  if (!bout) throw new Error('no playable Pool bout was generated');
  expect(bout.status).toBe('scheduled');
  return bout;
}

/** The pad's controls this story presses and reads. */
export function padOf(page: Page) {
  return {
    bar: page.getByTestId('network-bar'),
    clock: page.getByTestId('clock-status'),
    primary: page.getByTestId('clock-primary-button'),
    redHit: page
      .locator('[data-testid="scoring-column"][data-side="red"]')
      .getByTestId('clean-hit-button')
      .filter({ hasText: '+2' })
      .first(),
    fromTablet: page.getByTestId('bout-from-tablet'),
    unconfirmed: page.getByTestId('match-result-unconfirmed'),
    result: page.getByTestId('match-result-overlay'),
  };
}

/** What the tablet's queue holds, in order (`press`, `exchange`, `penalty`), read from the store. */
export function queuedKinds(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((resolve) => {
        const open = indexedDB.open('myclash-staff');
        open.onerror = () => resolve(['the store did not open']);
        open.onsuccess = () => {
          const rows = open.result.transaction('outbox').objectStore('outbox').getAll();
          rows.onsuccess = () => {
            open.result.close();
            resolve((rows.result as Array<{ kind?: string }>).map((row) => row.kind ?? 'exchange'));
          };
        };
      }),
  );
}

/** Start, Pause, two hits of 2 for red: all on the tablet, nothing sent. */
export async function startPauseAndScore(page: Page, pad: ReturnType<typeof padOf>): Promise<void> {
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'running');
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'halted');
  await pressHit(pad.redHit);
  await expect.poll(() => queuedKinds(page)).toEqual(['press', 'press', 'exchange']);
  await pressHit(pad.redHit);
  await expect.poll(() => queuedKinds(page)).toEqual(['press', 'press', 'exchange', 'exchange']);
}

/** The official reloads by mistake: the bout opens from the tablet's copy, in play, and says so. */
export async function reloadOntoTheCopy(
  page: Page,
  pad: ReturnType<typeof padOf>,
  queued: number,
): Promise<void> {
  await page.reload();
  await expect(pad.fromTablet).toBeVisible({ timeout: 30_000 });
  await expect(pad.clock).toHaveAttribute('data-status', 'halted');
  await expect(pad.redHit, 'the bout can still be scored').toBeEnabled();
  expect(await queuedKinds(page), 'the queue survived the reload').toHaveLength(queued);
}
