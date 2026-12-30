/** The scoring pad at a given screen size, on a halted bout, and how its parts are measured. */
import { expect, type Locator, type Page } from '@playwright/test';
import { openBout, redHit } from './pad-clock-stub';

export const HALTED = {
  row: { status: 'paused' },
  clock: { status: 'halted' as const, activeMs: 12_000, startedAt: '2026-01-01T10:00:00.000Z' },
  summary: {
    tournamentName: 'Longsword Open',
    poolName: 'Pool 1',
    liceName: 'Piste 1',
    redClub: "Salle d'Armes de Testville",
    blueClub: 'Les Lames Fictives',
  },
};

export const column = (page: Page, side: 'red' | 'blue') =>
  page.locator(`[data-testid="scoring-column"][data-side="${side}"]`);

export async function boxOf(what: Locator) {
  const box = await what.boundingBox();
  if (!box) throw new Error('not drawn');
  return box;
}

/** How far the page is taller, and wider, than its window. */
export const overflow = (page: Page) =>
  page.evaluate(() => {
    const page = document.documentElement;
    return {
      down: page.scrollHeight - page.clientHeight,
      right: page.scrollWidth - page.clientWidth,
    };
  });

export async function openAt(page: Page, width: number, height: number, start = {}) {
  await page.setViewportSize({ width, height });
  const stub = await openBout(page, { ...HALTED, ...start });
  await expect(redHit(page).first()).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  return stub;
}
