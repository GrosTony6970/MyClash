/**
 * A press of the pad's clock or of a hit, at the speed of a person, for the browser stories, the e2e
 * suite and the guide's pictures.
 *
 * The pad drops a second press of its clock, or of one same hit, within half a second of the one
 * before (`use-last-tap.ts`): it is the second tap of a double. A story presses faster than that. So
 * each press waits for what is left of that time, and no more. A story that says "the key does nothing
 * here" needs the wait too, or it would pass for that reason and not for its own.
 */
import type { Locator, Page } from '@playwright/test';

/** `STEP_ARMS_MS` of `use-step-guard.ts`, and a little more for the way from here to the page. */
const DOUBLE_TAP_MS = 600;

const clockPressedAt = new WeakMap<Page, number>();
const hitPressedAt = new WeakMap<Page, number>();

async function afterTheLast(
  pressedAt: WeakMap<Page, number>,
  page: Page,
  press: () => Promise<void>,
): Promise<void> {
  const left = (pressedAt.get(page) ?? 0) + DOUBLE_TAP_MS - Date.now();
  if (left > 0) await page.waitForTimeout(left);
  await press();
  pressedAt.set(page, Date.now());
}

/** Presses the clock's one button: Start, Pause or Resume by turn. */
export const pressClock = (button: Locator, how: 'click' | 'tap' = 'click') =>
  afterTheLast(clockPressedAt, button.page(), () => button[how]());

/** Records one exchange: a hit of a side, or Double. */
export const pressHit = (button: Locator, how: 'click' | 'tap' = 'click') =>
  afterTheLast(hitPressedAt, button.page(), () => button[how]());

/** Presses the Space key, which is that button wherever the pad lets it be. */
export const pressSpace = (page: Page, options?: { delay?: number }) =>
  afterTheLast(clockPressedAt, page, () => page.keyboard.press('Space', options));
