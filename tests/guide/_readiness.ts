import { expect, type Page } from '@playwright/test';
import { shootClean } from './_beyond';

/** The Event's overview: the "Readiness" list and what it says to do next (`01b-readiness.png`). */
export async function shootReadiness(page: Page, at: string, out: string): Promise<void> {
  // Tall enough for the whole list: a scroll would bring the page's sticky header over its top.
  await page.setViewportSize({ width: 1280, height: 1800 });
  await page.goto(at, { waitUntil: 'domcontentloaded' });
  const title = page.getByRole('heading', { name: 'Readiness', exact: true });
  await expect(title).toBeVisible();
  await shootClean(
    page,
    `${out}/01b-readiness.png`,
    page.locator('section', { has: title }).last(),
  );
}
