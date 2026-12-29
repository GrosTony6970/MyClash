import { expect, type Page } from '@playwright/test';
import { settleAnimations, shootClean } from './_beyond';

/**
 * The guide's bracket pictures beside the bracket itself: the choices before it is made
 * (`08a-bracket-choices.png`), the window of one bout (`08b-bracket-bout.png`) and the window that fills
 * the first round again (`08c-bracket-reseed.png`). Both windows are closed again with nothing saved.
 */
export async function shootBracketChoices(page: Page, at: string, out: string): Promise<void> {
  await page.goto(`${at}/bracket`, { waitUntil: 'domcontentloaded' });
  const box = page
    .getByRole('heading', { name: 'Bracket configuration', exact: true })
    .locator('xpath=..');
  await expect(box.getByText('Seeding strategy')).toBeVisible();
  await expect(box.getByText(/^Fighters still in: \d+$/u)).toBeVisible();
  await shootClean(page, `${out}/08a-bracket-choices.png`, box);
}

/** On the bracket page, filled and not started. */
export async function shootBracketWindows(page: Page, out: string): Promise<void> {
  await page.getByRole('button', { name: 'Change this slot', exact: true }).first().click();
  const bout = page.getByRole('dialog', { name: 'Change this slot' });
  await expect(bout.getByRole('link', { name: "Open the bout's page" })).toBeVisible();
  await settleAnimations(page);
  await shootClean(page, `${out}/08b-bracket-bout.png`, bout);
  await page.keyboard.press('Escape');
  await expect(bout).toHaveCount(0);

  await page.getByRole('button', { name: 'Re-seed Round 1', exact: true }).first().click();
  const reseed = page.getByRole('dialog', { name: 'Re-seed Round 1' });
  // The window opens with its help mark focused, whose bubble then covers the text.
  await reseed.getByRole('combobox').focus();
  await settleAnimations(page);
  await shootClean(page, `${out}/08c-bracket-reseed.png`, reseed);
  await page.keyboard.press('Escape');
  await expect(reseed).toHaveCount(0);
}
