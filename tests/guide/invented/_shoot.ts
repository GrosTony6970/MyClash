import type { Locator, Page } from '@playwright/test';

const OUT = 'apps/web-marketing/src/assets/guide';

/** The box around several parts of the screen, with a small margin. */
export async function around(...parts: Locator[]) {
  const boxes = await Promise.all(parts.map((part) => part.boundingBox()));
  const found = boxes.filter((box) => box !== null);
  if (found.length !== parts.length) throw new Error('a part of the picture is not on the screen');
  const x = Math.min(...found.map((box) => box.x)) - 16;
  const y = Math.min(...found.map((box) => box.y)) - 16;
  const right = Math.max(...found.map((box) => box.x + box.width)) + 16;
  const bottom = Math.max(...found.map((box) => box.y + box.height)) + 16;
  return { x, y, width: right - x, height: bottom - y };
}

/** Saves the screen, or one part of it, once nothing moves and without the dev server's own badge. */
export async function shoot(page: Page, name: string, ...parts: Locator[]): Promise<void> {
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  const path = `${OUT}/${name}.png`;
  if (parts.length > 1) await page.screenshot({ path, clip: await around(...parts) });
  else await (parts[0] ?? page).screenshot({ path });
}
