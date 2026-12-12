import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { runContext } from './_context';
import type { StandingsRow } from './_pool';
import { anonymous, markedRow } from './_team-out-steps';

/**
 * The "In the bracket" mark of `65-bracket-seating.spec.ts` part 3 (rulings 1390, 1400) on Marc's
 * Standings tab and on the public Standings. The Fighters are those of `_bracket-fill.ts`
 * (invented, all "Remplissage"). Free of workspace imports, as its siblings.
 */

const IN = 'In the bracket';

/**
 * A Standings table (`scope`) marks a row "In the bracket" exactly when `seated` holds its entrant,
 * and no row carries the old "made the bracket" rule. Every row is waited for first, so "no mark"
 * is never read off a table not drawn yet.
 */
async function expectMarks(
  scope: Page | Locator,
  rows: readonly StandingsRow[],
  seated: ReadonlySet<string>,
  what: string,
): Promise<void> {
  await expect(
    scope.getByRole('row').filter({ hasText: 'Remplissage' }),
    `${what}: every row`,
  ).toHaveCount(rows.length, { timeout: 30_000 });
  const marked = rows.filter((row) => seated.has(row.entrantId));
  await expect(
    scope.getByRole('row').filter({ hasText: IN }),
    `${what}: the marked rows`,
  ).toHaveCount(marked.length);
  for (const row of rows) {
    await expect(markedRow(scope, row.displayName, IN), `${what}: ${row.displayName}`).toHaveCount(
      seated.has(row.entrantId) ? 1 : 0,
    );
  }
  await expect(scope.locator('tr.border-b-2'), `${what}: no "made the bracket" rule`).toHaveCount(
    0,
  );
}

/**
 * Marc's Standings tab of the Tournament, overall then by Pool, once the tab's own read of the
 * bracket has answered. `refresh`: the tab is already open; its Refresh button reads again. Else a
 * fresh load from a blank page, so the wait sees this tab's read, not one of the page before.
 * The tab reads no bracket write (plan Race 4): that button, a Pool bout's realtime event or the
 * 30 s poll read the bracket again. A switch between the overall view and the Pools' opens a new
 * realtime channel. It re-reads the bracket only when that channel is off (`disable_realtime`) or
 * down, through its catch-up read. With the channel up, a switch reads nothing and restarts the
 * 30 s poll.
 */
export async function adminMarks(
  page: Page,
  ids: { eventId: string; tournamentId: string },
  rows: readonly StandingsRow[],
  seated: ReadonlySet<string>,
  when: string,
  refresh = false,
): Promise<void> {
  const bracketPath = `/tournaments/${ids.tournamentId}/bracket`;
  if (!refresh) await page.goto('about:blank');
  const bracketRead = page.waitForResponse(
    (r) => r.request().method() === 'GET' && new URL(r.url()).pathname.endsWith(bracketPath),
    { timeout: 30_000 },
  );
  if (refresh) {
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  } else {
    const { orgSlug } = runContext();
    await page.goto(
      `/org/${orgSlug}/events/${ids.eventId}/pools?tournamentId=${ids.tournamentId}#standings`,
    );
  }
  const answer = await bracketRead;
  expect(answer.ok(), `${when}: the tab's bracket read`).toBe(true);
  // The answer the tab draws its marks from names exactly the expected entrants. A wrong mark
  // below is then the tab's fault, never a stale answer.
  const body = (await answer.json()) as { seatedEntrantIds?: string[] } | null;
  expect([...(body?.seatedEntrantIds ?? [])].sort(), `${when}: the answer's seated`).toEqual(
    [...seated].sort(),
  );
  await page.getByRole('button', { name: 'Overall', exact: true }).click({ timeout: 30_000 });
  await expectMarks(page, rows, seated, `${when}, admin overall`);
  await page.getByRole('button', { name: 'By pool', exact: true }).click();
  await expect(page).toHaveURL(/#standings-by-pool$/);
  await expectMarks(page, rows, seated, `${when}, admin by Pool`);
}

/** The public Standings at `path` (the Tournament's page), overall then per Pool, with no login. */
export async function publicMarks(
  browser: Browser,
  path: string,
  rows: readonly StandingsRow[],
  seated: ReadonlySet<string>,
  when: string,
): Promise<void> {
  await anonymous(browser, async (viewer) => {
    await viewer.goto(`${path}#standings`);
    const standings = viewer.locator('#panel-standings');
    await expectMarks(standings, rows, seated, `${when}, public overall`);
    await standings.getByRole('button', { name: 'Per pool' }).click();
    // Only the per-Pool view has this hash and a region per Pool ("Pool A standings").
    await expect(viewer).toHaveURL(/#standings-by-pool$/);
    const pools = standings.getByRole('region', { name: / standings$/ });
    await expectMarks(pools, rows, seated, `${when}, public per Pool`);
  });
}
