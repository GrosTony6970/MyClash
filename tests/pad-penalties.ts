/**
 * The penalty list of one column of the pad, for the browser stories and the e2e suite: it opens in
 * the place of that side's hits.
 */
import { expect, type Locator } from '@playwright/test';

/** `STEP_ARMS_MS` of `use-step-guard.ts`, and a little more: a tap sooner than that does nothing. */
const ARMED_MS = 600;

/**
 * Opens the list of one column, if it is shut, and waits until its rows take a tap. A list that a
 * card has just shut ignores a tap for a moment too: tapped again, as a person does.
 */
export async function openPenalties(column: Locator): Promise<void> {
  const button = column.getByTestId('penalty-panel-button');
  await expect(async () => {
    if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true', { timeout: 200 });
  }).toPass({ timeout: 15_000 });
  await column.page().waitForTimeout(ARMED_MS);
}
