import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { ensurePersons } from './_bracket';
import { createPoolTournament, readPoolMatches, type PoolMatch } from './_pool';
import { aScheduledTeamBout } from './_team';
import {
  answerPicker,
  changeFighter,
  nameTeam,
  onPisteLine,
  pickerSides,
  scoringColumn,
  serverHits,
  serverLineups,
  slotOf,
} from './_line-up';
import { pressClock, pressHit } from '../pad-press';

/**
 * A whole bout with no network, on the real pad under its real service worker
 * (the offline bout, operator rulings 9 to 14 of the quick-win list).
 *
 * `06-offline-sync.spec.ts` scores on a bout the server already holds as running, and
 * never touches the clock. Since the clock runs on the tablet, a table with no
 * wifi starts the bout, pauses, scores, and ends it; a reload in the middle
 * opens the bout from the tablet's own copy. The server learns all of it, in
 * the order it happened, when the network is back.
 *
 * The stubbed browser stories (`tests/a11y/pad-clock-on-tablet.spec.ts`,
 * `pad-bout-from-tablet.spec.ts`) block service workers, so the reload with no
 * network is proved nowhere else.
 *
 * WRITTEN BY READING THE CODE, on 2026-10-12, when the deployed build was
 * older than the offline bout. Read its first run as a first run.
 */
test('a whole bout runs with no network, and reaches the server when it is back', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const api = apiFor(request);
  const { eventId, baseURL } = runContext();
  const staffBase = (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
  const bout = await aScheduledPoolBout(api, eventId);
  const serverBout = async () => api.json<ServerBout>(await api.get(`matches/${bout.id}`));
  const pad = padOf(page);

  await openOnceOnline(page, pad, `${staffBase}/matches/${bout.id}`);
  await context.setOffline(true);
  await expect(pad.bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
  await startPauseAndScore(page, pad);
  await reloadOntoTheCopy(page, pad, 4);
  await endOnTheTablet(page, pad, 5);
  // The server has heard nothing: the bout was never started there.
  expect((await serverBout()).status).toBe('scheduled');

  await context.setOffline(false);
  await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
  await expect.poll(async () => (await serverBout()).status, { timeout: 30_000 }).toBe('completed');
  const ended = await serverBout();
  expect({ red: ended.red_score, blue: ended.blue_score }).toEqual({ red: 4, blue: 0 });
  expect(ended.winner_registration_id).toBe(bout.red_registration_id);
  const exchanges = await api.json<unknown[]>(await api.get(`matches/${bout.id}/exchanges`));
  expect(exchanges).toHaveLength(2);
  const clock = await api.json<{ status: string }>(await api.get(`matches/${bout.id}/clock`));
  expect(clock.status).toBe('ended');
  await expect(pad.unconfirmed, 'the server confirmed the result').toHaveCount(0);
});

/**
 * The same bout with two teams on it (slice 1b-2): a team Pool bout started, scored, carded and
 * ended with no network. The pad derives each corner's side from the bout (`sideOf`), so the
 * card names the blue team and the result names the red team, never a Registration.
 *
 * Who is on (slice 2b): the red team is named, with a Reserve; the blue team is not. "Who
 * starts?" asks the red side only, and the blue side runs as before. Dora, the Reserve, comes on
 * for Anna at a halt and takes Anna's number 1. Once the line-ups are sent, a reload with no
 * network still names Dora from the tablet's kept list, with the controls there.
 */
test('a team bout runs with no network, and its card and its winner name the teams', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const api = apiFor(request);
  const { eventId, baseURL } = runContext();
  const staffBase = (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, 'offline-bout');
  const where = { eventId, tournamentId: tournament.id, teamId: bout.red_team_id! };
  await nameTeam(api, where, { seats: ['Anna', 'Ben'], reserves: ['Dora'] });
  const serverBout = async () => api.json<ServerBout>(await api.get(`matches/${bout.id}`));
  const pad = padOf(page);

  await openOnceOnline(page, pad, `${staffBase}/matches/${bout.id}`);
  await context.setOffline(true);
  await expect(pad.bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
  await pressClock(pad.primary);
  await expect(pickerSides(page), 'asked for the named side only').toHaveCount(1);
  await expect(pickerSides(page)).toHaveAttribute('data-corner', 'red');
  await answerPicker(page, { red: 'Anna' });
  await expect(pad.clock).toHaveAttribute('data-status', 'running');
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'halted');
  await pressHit(pad.redHit);
  await expect.poll(() => queuedKinds(page)).toEqual(['lineup', 'press', 'press', 'exchange']);
  await aYellowCardTo(page, 'blue', 'Left the piste');
  await changeFighter(page, 'red', 'Dora');
  await pressHit(pad.redHit);
  await expect
    .poll(() => queuedKinds(page))
    .toEqual(['lineup', 'press', 'press', 'exchange', 'penalty', 'lineup', 'exchange']);
  await reloadOntoTheCopy(page, pad, 7);
  await expect(onPisteLine(page, 'red')).toContainText('Dora');
  expect((await serverBout()).status, 'nothing reached the server while offline').toBe('scheduled');

  // Sent, then a reload with no network: who is on comes from the kept list alone.
  await context.setOffline(false);
  await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
  await context.setOffline(true);
  await expect(pad.bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
  await reloadOntoTheCopy(page, pad, 0);
  await expect(onPisteLine(page, 'red'), 'still names who is on').toContainText('Dora');
  await expect(scoringColumn(page, 'red').getByTestId('change-fighter')).toBeEnabled();
  await expect(scoringColumn(page, 'blue').getByTestId('change-fighter')).toHaveCount(0);
  await endOnTheTablet(page, pad, 1);

  await context.setOffline(false);
  await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
  await expect.poll(async () => (await serverBout()).status, { timeout: 30_000 }).toBe('completed');
  // One line-up row per turn, both red: Anna as 1, then Dora as Anna's 1.
  const lineups = await serverLineups(api, bout.id);
  expect(lineups.map((row) => [row.teamId, row.turn, row.position, row.name])).toEqual([
    [bout.red_team_id, 1, 1, expect.stringContaining('Anna')],
    [bout.red_team_id, 2, 1, expect.stringContaining('Dora')],
  ]);
  // Each hit names who was on; the unnamed blue side is stamped with nobody.
  const [anna, dora] = [slotOf(lineups, 'Anna'), slotOf(lineups, 'Dora')];
  expect(anna && dora && anna !== dora, 'two member rows').toBe(true);
  const hits = await serverHits(api, bout.id);
  expect(hits.map((hit) => [hit.red_team_slot_id, hit.red_position, hit.blue_position])).toEqual([
    [anna, 1, null],
    [dora, 1, null],
  ]);
  const ended = await serverBout();
  expect({ red: ended.red_score, blue: ended.blue_score }).toEqual({ red: 4, blue: 0 });
  expect({ team: ended.winner_team_id, registration: ended.winner_registration_id }).toEqual({
    team: bout.red_team_id,
    registration: null,
  });
  const cards = await api.json<Array<{ team_id: string | null; registration_id: string | null }>>(
    await api.get(`matches/${bout.id}/penalties`),
  );
  expect(cards.map((card) => ({ team: card.team_id, registration: card.registration_id }))).toEqual(
    [{ team: bout.blue_team_id, registration: null }],
  );
  await expect(pad.unconfirmed, 'the server confirmed the result').toHaveCount(0);
});

/**
 * A venues bout with no network (venues scoring, ruling 5): a Pool bout of one
 * round, fought over 3 won venues, played out (no early stop). The pad shows
 * one "+1" per side whatever buttons the Tournament stored. Three touches with
 * the wifi down spend the venues: "End match" is the result, asked nothing,
 * and the server ends the bout on the same venue limit once the queue is sent.
 */
test('a venues bout runs with no network, and ends on its venue limit', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const api = apiFor(request);
  const { eventId, baseURL } = runContext();
  const staffBase = (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
  const bout = await aScheduledPoolBout(api, eventId, {
    scoringUnit: 'venues',
    venuesPerRound: { pool: 3 },
    stopWhenDecided: false,
  });
  const serverBout = async () => api.json<ServerBout>(await api.get(`matches/${bout.id}`));
  const pad = padOf(page);
  const touch = (side: 'red' | 'blue') =>
    page
      .locator(`[data-testid="scoring-column"][data-side="${side}"]`)
      .getByTestId('clean-hit-button');

  await page.goto(`${staffBase}/matches/${bout.id}`);
  await expect(pad.bar).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(pad.primary).toBeEnabled({ timeout: 30_000 });
  // One button per side, "+1": the stored "+2" is not in force in a venues bout.
  await expect(touch('red')).toHaveCount(1);
  await expect(touch('red')).toContainText('+1');

  await context.setOffline(true);
  await expect(pad.bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'running');
  await pressClock(pad.primary);
  await expect(pad.clock).toHaveAttribute('data-status', 'halted');
  for (const side of ['red', 'red', 'blue'] as const) await pressHit(touch(side));
  await expect
    .poll(() => queuedKinds(page))
    .toEqual(['press', 'press', ...Array(3).fill('exchange')]);

  // At the venue limit the End is the result: no "end now?" question.
  await page.getByTestId('clock-end-button').click();
  await expect(pad.result).toBeVisible();
  await expect(page.getByTestId('end-early-confirm')).toHaveCount(0);
  await expect(page.getByTestId('match-result-score')).toHaveText('2 – 1');
  expect((await serverBout()).status).toBe('scheduled');

  await context.setOffline(false);
  await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
  await expect.poll(async () => (await serverBout()).status, { timeout: 30_000 }).toBe('completed');
  const ended = await serverBout();
  expect({ red: ended.red_score, blue: ended.blue_score }).toEqual({ red: 2, blue: 1 });
  expect(ended.end_reason).toBe('venue_limit');
  expect(ended.winner_registration_id).toBe(bout.red_registration_id);
});

interface ServerBout {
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
async function openOnceOnline(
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

/** A direct yellow card from the corrections drawer: given at the tap, kept in the queue. */
async function aYellowCardTo(page: Page, corner: 'red' | 'blue', reason: string): Promise<void> {
  await page.getByTestId('open-corrections').click();
  const reasonField = page.getByTestId('direct-card-reason');
  // The corner picker sits beside the reason, in the panel's one grid.
  await reasonField.locator('xpath=ancestor::div[1]').locator('select').selectOption(corner);
  await reasonField.fill(reason);
  const yellow = page.locator('[data-testid="direct-card-button"][data-card="yellow"]');
  await yellow.click();
  await expect(yellow, 'the drawer closes at once').toHaveCount(0);
}

/**
 * One Pool bout of two fighters that nobody started: the server says "scheduled". `matchFormat`
 * is set after the draw: a change of the rules re-stamps the bouts not yet started.
 */
async function aScheduledPoolBout(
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
function padOf(page: Page) {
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
function queuedKinds(page: Page): Promise<string[]> {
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
async function startPauseAndScore(page: Page, pad: ReturnType<typeof padOf>): Promise<void> {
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
async function reloadOntoTheCopy(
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

/** "End match" before the time, with a leader: the pad asks, then shows its own result. */
async function endOnTheTablet(
  page: Page,
  pad: ReturnType<typeof padOf>,
  queued: number,
): Promise<void> {
  await page.getByTestId('clock-end-button').click();
  await page.getByTestId('end-early-confirm').click();
  await expect(pad.result).toBeVisible();
  await expect(pad.unconfirmed, 'ended on this tablet, not confirmed').toBeVisible();
  await expect(page.getByTestId('match-result-score')).toHaveText('4 – 0');
  expect(await queuedKinds(page)).toHaveLength(queued);
}
