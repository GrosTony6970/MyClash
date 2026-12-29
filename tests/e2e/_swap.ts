import { expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import type { Api } from './_api';
import { aScheduledTeamBout } from './_team';
import * as lineUp from './_line-up';
import { pressClock, pressHit } from '../pad-press';

/**
 * The swap rule of a team Tournament (slice 3a) on the real pad, for `53-team-swap.spec.ts`: a
 * bout under "both teams together, every 3 exchanges", the cue's buttons, and the steps an official
 * takes around it. Deliberately free of workspace-package imports, like its siblings.
 */

export const staffBase = () =>
  (process.env.E2E_STAFF_URL ?? `${runContext().baseURL}/staff`).replace(/\/$/, '');

export const primary = (page: Page) => page.getByTestId('clock-primary-button');
export const clock = (page: Page) => page.getByTestId('clock-status');
export const bar = (page: Page) => page.getByTestId('network-bar');
export const swapWindow = (page: Page) => page.getByRole('dialog', { name: 'Swap due' });
export const changeFighterButton = (page: Page) =>
  lineUp.scoringColumn(page, 'red').getByTestId('change-fighter');
const blueSwapDone = (page: Page) => lineUp.scoringColumn(page, 'blue').getByTestId('swap-done');
export const blueSwapDue = (page: Page) =>
  lineUp.scoringColumn(page, 'blue').getByTestId('swap-due');

/** The rule as `GET /tournaments/:id` stores it (`ruleset_config.matchFormat.teamSwap`). */
export async function storedSwap(api: Api, tournamentId: string): Promise<unknown> {
  const row = await api.json<{ ruleset_config: { matchFormat?: { teamSwap?: unknown } } | null }>(
    await api.get(`tournaments/${tournamentId}`),
  );
  return row.ruleset_config?.matchFormat?.teamSwap;
}

/**
 * A team bout, its red team named (Anna, Ben and Cara on the seats), its blue team not, under
 * "both teams together, every 3 exchanges". The rule is set before any bout starts, so the bouts
 * take it. `named: false`: neither team is named, so the Start asks no "Who starts?".
 */
export async function aSwapBout(api: Api, key: string, named = true) {
  const { eventId } = runContext();
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, key);
  const where = { eventId, tournamentId: tournament.id, teamId: bout.red_team_id! };
  if (named) await lineUp.nameTeam(api, where, { seats: ['Anna', 'Ben', 'Cara'], reserves: [] });
  const teamSwap = { who: 'together', count: 'exchanges', every: 3 };
  await api.ok(
    await api.patch(`tournaments/${tournament.id}`, {
      data: { rulesetConfig: { matchFormat: { teamSwap } } },
    }),
  );
  expect(await storedSwap(api, tournament.id)).toEqual(teamSwap);
  return bout;
}

/**
 * Opened once with a network (as `40`): the tablet holds its copy of the bout, and its service
 * worker is in charge and holds the bout shell, so a reload with no network opens it.
 */
export async function openOnceOnline(page: Page, matchId: string): Promise<void> {
  await page.goto(`${staffBase()}/matches/${matchId}`);
  await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
  await expect(clock(page)).toHaveAttribute('data-status', 'idle');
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

/** Start through "Who starts?" (Anna for the named side), then Pause at once. */
export async function startWithAnna(page: Page): Promise<void> {
  await pressClock(primary(page));
  await lineUp.answerPicker(page, { red: 'Anna' });
  await expect(clock(page)).toHaveAttribute('data-status', 'running');
  await halt(page);
}

export async function halt(page: Page): Promise<void> {
  await pressClock(primary(page));
  await expect(clock(page)).toHaveAttribute('data-status', 'halted');
}

/** A hit for red, a double, a "no exchange": three Exchanges. */
export async function threeEntries(page: Page): Promise<void> {
  await pressHit(lineUp.scoringColumn(page, 'red').getByTestId('clean-hit-button').first());
  await pressHit(page.getByTestId('double-button'));
  await page.getByTestId('no-exchange-button').click();
  await page.getByTestId('no-exchange-reason').first().click();
  await expect(page.getByText('Exchanges: 3')).toBeVisible();
}

export const queuedExchanges = async (page: Page) =>
  (await lineUp.queuedRows(page)).filter((row) => (row.kind ?? 'exchange') === 'exchange').length;

/** The cue at a halt: the red "Change fighter" lit, and the blue side's "Swap due" and "Swap done". */
export async function expectCue(page: Page, due: boolean, why: string): Promise<void> {
  await expect(changeFighterButton(page), why).toHaveText(due ? 'Swap due' : 'Change fighter');
  await expect(blueSwapDue(page), why).toHaveCount(due ? 1 : 0);
  if (due) await expect(blueSwapDone(page), why).toBeEnabled();
  else await expect(blueSwapDone(page), why).toBeDisabled();
}

/**
 * The official reloads with no network: the bout opens from the tablet's copy, at its halt, with
 * who is on. A short settle gives the screen's read of the answers time to land before a "no cue"
 * check: before that read the light is dark whatever the answers say, so that check alone proves
 * nothing. The proof that the answers survived the reload is `resumeAsksNothing` after it, which
 * reads them from the tablet at the tap.
 */
export async function reloadOffline(page: Page, onPiste: string): Promise<void> {
  await page.reload();
  await expect(page.getByTestId('bout-from-tablet')).toBeVisible({ timeout: 30_000 });
  await expect(clock(page)).toHaveAttribute('data-status', 'halted');
  await expect(lineUp.onPisteLine(page, 'red')).toContainText(onPiste);
  await expect(changeFighterButton(page)).toBeEnabled();
  await page.waitForTimeout(1_000);
}

/** Resume with nothing due: the clock runs, no window. */
export async function resumeAsksNothing(page: Page, why: string): Promise<void> {
  await pressClock(primary(page));
  await expect(clock(page), why).toHaveAttribute('data-status', 'running');
  await expect(swapWindow(page), why).toHaveCount(0);
}
