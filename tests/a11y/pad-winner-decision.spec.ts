/**
 * "Red wins", said by the head referee (rulings 2055, 2056), from Match actions on the pad: the score
 * stays, the match ends, and Re-open asks before it cancels the decision.
 */
import { expect, test, type Page } from '@playwright/test';
import { pressHit } from '../pad-press';
import { openBout, redHit } from './pad-clock-stub';
import { HALTED } from './pad-screen';

const panel = (page: Page) => page.getByTestId('winner-decision');

/** The bout at 5-4, halted. A decision that arrives ends it, as on the server. */
async function openForDecision(page: Page, row: Record<string, unknown> = {}) {
  const stub = await openBout(page, {
    ...HALTED,
    row: { ...HALTED.row, red_score: 5, blue_score: 4, ...row },
    clock: { ...HALTED.clock, ...(row.status === 'completed' && { status: 'ended' as const }) },
  });
  const bodies: unknown[] = [];
  await page.route('**/matches/match-1/forfeit', (route) => {
    bodies.push(route.request().postDataJSON());
    stub.sent.push('POST /forfeit');
    stub.row = {
      ...stub.row,
      status: 'completed',
      end_reason: 'override',
      winner_registration_id: 'blue-1',
    };
    stub.clock = { ...stub.clock, status: 'ended' };
    return route.fulfill({ status: 201, json: { id: 'decision-1' } });
  });
  return { stub, bodies };
}

async function decideForBlue(page: Page) {
  await page.getByTestId('open-corrections').click();
  await panel(page).getByLabel('Winner').selectOption('blue');
  const button = panel(page).getByTestId('decide-winner');
  await expect(button, 'no reason, no decision').toBeDisabled();
  await panel(page).getByLabel('Reason').fill('Two hits were not seen');
  await expect(button).toHaveText('Bo Blue wins');
  await button.click();
  await page.getByTestId('ask-first-confirm').click();
}

test('ends the match on its score, for the side the referee names', async ({ page }) => {
  const { bodies } = await openForDecision(page);
  await decideForBlue(page);

  await expect(page.getByTestId('match-result-winner')).toContainText('Bo Blue');
  await expect(page.getByTestId('match-result-score')).toHaveText('5 – 4');
  expect(bodies).toEqual([
    {
      forfeitingRegistrationId: 'red-1',
      reason: 'referee_decision',
      note: 'Two hits were not seen',
    },
  ]);
});

test('sends the hits first, and nothing while one is refused', async ({ page }) => {
  const { stub, bodies } = await openForDecision(page);
  stub.refuseNextHit = 'event_results_frozen';
  await pressHit(redHit(page).first());
  await decideForBlue(page);

  await expect(panel(page)).toContainText('still holds entries of this match');
  expect(bodies).toEqual([]);
});

test('Re-open asks first: it cancels the decision', async ({ page }) => {
  const decided = { status: 'completed', end_reason: 'override', winner_registration_id: 'blue-1' };
  const { stub } = await openForDecision(page, decided);
  await page
    .getByTestId('match-result-overlay')
    .getByRole('button', { name: /^close/i })
    .click();
  await page.getByTestId('clock-primary-button').click();
  await expect(page.getByRole('dialog')).toContainText('cancels that decision');
  expect(stub.presses).toEqual([]);
  await page.getByTestId('ask-first-confirm').click();
  await expect.poll(() => stub.sent).toContain('POST /clock reopen');

  await page.getByTestId('open-corrections').click();
  await expect(page.getByText('A reset cancels that decision')).toBeVisible();
});
