import { test, expect, type Page } from '@playwright/test';
import { apiFor } from './_api';
import { runContext } from './_context';
import { scoringColumn } from './_line-up';
import {
  aScheduledPoolBout,
  openOnceOnline,
  padOf,
  queuedKinds,
  startPauseAndScore,
  type ServerBout,
} from './_offline-bout';

/**
 * "There is a mistake, credit Red 2 points", with no network (ruling 2054). The correction is on the
 * tablet's score at once, stands after a reload with no network, and is the server's when it is back.
 * The undo takes it back on both sides of the send.
 */
test('a score correction made with no network survives a reload, and reaches the server', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(180_000);
  const api = apiFor(request);
  const { eventId, baseURL } = runContext();
  const staffBase = (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
  // A cap the correction does not reach: the bout stays open to the end of the story.
  const bout = await aScheduledPoolBout(api, eventId, { pointCap: 20 });
  const serverBout = async () => api.json<ServerBout>(await api.get(`matches/${bout.id}`));
  const corrections = async () =>
    api.json<{ points: number; voided: boolean }[]>(
      await api.get(`matches/${bout.id}/score-corrections`),
    );
  const pad = padOf(page);
  const red = scoringColumn(page, 'red').locator('p.font-black');

  await openOnceOnline(page, pad, `${staffBase}/matches/${bout.id}`);
  await context.setOffline(true);
  await expect(pad.bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
  await startPauseAndScore(page, pad);
  await expect(red).toHaveText('4');

  await correctRed(page, 2);
  await expect(red).toHaveText('6');
  await page.getByTestId('undo-last-entry').click();
  await expect(red, 'undone on the tablet').toHaveText('4');
  await correctRed(page, 2);
  await expect(red, 'kept on the tablet').toHaveText('6');
  await page.reload();
  await expect(red, 'after a reload with no network').toHaveText('6', { timeout: 30_000 });
  expect(await corrections()).toEqual([]);

  await context.setOffline(false);
  await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
  await expect.poll(async () => (await serverBout()).red_score, { timeout: 30_000 }).toBe(6);
  expect(await corrections()).toEqual([expect.objectContaining({ points: 2, voided: false })]);
  expect(await api.json<unknown[]>(await api.get(`matches/${bout.id}/exchanges`))).toHaveLength(2);
  await expect(red).toHaveText('6');

  await page.getByTestId('undo-last-entry').click();
  await expect.poll(async () => (await serverBout()).red_score, { timeout: 30_000 }).toBe(4);
  expect((await corrections()).every((row) => row.voided)).toBe(true);
  await expect(red, 'undone on the server').toHaveText('4');
});

/** Match actions, "Correct the score": `points` more for Red. */
async function correctRed(page: Page, points: number) {
  await page.getByTestId('open-corrections').click();
  const panel = page.getByTestId('score-correction');
  for (let n = 0; n < points; n += 1) {
    await panel.getByRole('button', { name: 'One point more' }).click();
  }
  await panel.getByTestId('correct-score').click();
}
