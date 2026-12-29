import type { Locator, Page } from '@playwright/test';

const OUT = 'apps/web-marketing/src/assets/guide';

/** Saves the screen, or one part of it, once nothing moves and without the dev server's own badge. */
export async function shoot(page: Page, name: string, part?: Locator): Promise<void> {
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  await (part ?? page).screenshot({ path: `${OUT}/${name}.png` });
}
