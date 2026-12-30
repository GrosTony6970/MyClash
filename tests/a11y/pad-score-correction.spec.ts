/**
 * "Credit red 2 points" (ruling 2054), from Match actions on the pad. The stubbed server keeps the
 * corrections and adds them to the score of the bout, as the server does.
 */
import { expect, test, type Page } from '@playwright/test';
import { comeBackOnline, openBout, redHit } from './pad-clock-stub';
import { column, HALTED } from './pad-screen';

const CARD_RULES = { id: 'cards-1', name: 'Cards', accumulation_scope: 'match' };
type Correction = Record<string, unknown> & { points: number; voided: boolean };

/** The bout at 5-4, halted. `refuse`: the code the server refuses the next correction with. */
async function openCorrected(page: Page, row: Record<string, unknown> = {}) {
  const stub = await openBout(page, {
    ...HALTED,
    // The undo asks first who may score the bout: the read of its card rules.
    penaltyRuleset: { ...CARD_RULES, penalty_ruleset_entries: [] },
    row: { ...HALTED.row, red_score: 5, blue_score: 4, ...row },
    clock: { ...HALTED.clock, ...(row.status === 'completed' && { status: 'ended' as const }) },
  });
  const server = {
    saved: [] as Correction[],
    bodies: [] as unknown[],
    refuse: null as string | null,
  };
  const rescore = (by: number) => {
    stub.row = { ...stub.row, red_score: stub.row.red_score + by };
  };
  await page.route(/score-corrections/, async (route) => {
    if (stub.network === 'down') return route.fallback();
    const method = route.request().method();
    if (method === 'GET') return route.fulfill({ json: server.saved });
    if (method === 'PATCH') {
      server.saved[0]!.voided = true;
      rescore(-server.saved[0]!.points);
      return route.fulfill({ json: server.saved[0] });
    }
    const body = route.request().postDataJSON() as { clientUuid: string; points: number };
    server.bodies.push(body);
    if (server.refuse) {
      return route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        body: JSON.stringify({ status: 409, code: server.refuse, detail: 'API words' }),
      });
    }
    const saved = {
      ...{ id: 'k-1', client_uuid: body.clientUuid, match_id: 'match-1' },
      ...{ registration_id: 'red-1', team_id: null, points: body.points, sequence: 1 },
      ...{ round_number: 1, clock_time_ms: 12_000, occurred_at: new Date().toISOString() },
      voided: false,
    };
    server.saved.push(saved);
    rescore(body.points);
    return route.fulfill({ status: 201, json: saved });
  });
  return { stub, server };
}

const panel = (page: Page) => page.getByTestId('score-correction');
const score = (page: Page, side: 'red' | 'blue') => column(page, side).locator('p.font-black');

async function addTwoToRed(page: Page) {
  await page.getByTestId('open-corrections').click();
  const more = panel(page).getByRole('button', { name: 'One point more' });
  await expect(panel(page).getByTestId('correct-score')).toBeDisabled();
  await more.click();
  await more.click();
  await expect(panel(page)).toContainText('Ana Red: 5 → 7');
  await panel(page).getByTestId('correct-score').click();
}

test('with no network: on the score at once, sent when it is back, and undone', async ({
  page,
}) => {
  const { stub, server } = await openCorrected(page);
  await expect(redHit(page).first()).toBeEnabled();
  stub.network = 'down';
  await addTwoToRed(page);

  await expect(panel(page), 'the drawer shuts: nobody waits for the send').toHaveCount(0);
  await expect(score(page, 'red')).toHaveText('7');
  await expect(column(page, 'red').getByTestId('provisional-score')).toHaveAttribute(
    'data-provisional-delta',
    '2',
  );
  expect(server.bodies).toEqual([]);

  await comeBackOnline(page, stub);
  await expect.poll(() => server.bodies).toHaveLength(1);
  expect(server.bodies[0]).toMatchObject({ registrationId: 'red-1', points: 2 });
  await expect(column(page, 'red').getByTestId('provisional-score')).toHaveCount(0);
  await expect(score(page, 'red')).toHaveText('7');
  expect(stub.hits, 'it is no hit').toEqual([]);

  await page.getByTestId('undo-last-entry').click();
  await expect(score(page, 'red')).toHaveText('5');
});

test('on a bout that has ended: a refusal is read at once, and nothing is kept', async ({
  page,
}) => {
  const over = { status: 'completed', end_reason: 'time_limit', winner_registration_id: 'red-1' };
  const { server } = await openCorrected(page, over);
  await page
    .getByTestId('match-result-overlay')
    .getByRole('button', { name: /^close/i })
    .click();
  server.refuse = 'correction_later_bout_fought';
  await addTwoToRed(page);
  await expect(panel(page)).toContainText(/later (bout|match)/i);
  await expect(panel(page).getByTestId('correct-score')).toBeEnabled();
  const queued = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open('myclash-staff');
          open.onsuccess = () => {
            const count = open.result.transaction('outbox').objectStore('outbox').count();
            count.onsuccess = () => resolve(count.result);
          };
        }),
    );
  expect(await queued()).toBe(0);
});

test('is shut before the Start, and says why', async ({ page }) => {
  await openBout(page);
  await page.getByTestId('open-corrections').click();
  await expect(panel(page)).toContainText('The match is not started');
  await expect(panel(page).getByRole('button')).toHaveCount(0);
});
