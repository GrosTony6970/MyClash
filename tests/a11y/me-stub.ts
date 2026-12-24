import type { Page } from '@playwright/test';
import { stubPublicApi } from './helpers';

/**
 * Léa, signed in, in her personal space (`/me/...`), with no API behind it.
 *
 * The shell reads `/me` (claimed), the Events of the sidebar and the unread count of the inbox;
 * every other call gets the catch-all `{}` of `stubPublicApi`. Register a story's own routes AFTER
 * this call: Playwright tries the last registered route first.
 *
 * Léa has no connected app: the security page's Connected-apps section reads `apps`, and the
 * catch-all `{}` has none, so the section threw and the error page took `/me/security` away.
 */

export const PUBLIC = 'http://localhost:3001';
export const LEA = { id: 'user-1', email: 'lea@example.test', display_name: 'Léa Martin' };

export async function signInAsLea(page: Page): Promise<void> {
  await stubPublicApi(page);
  await knowLea(page);
}

/**
 * From now on the API knows Léa: for a story that starts signed out and signs her in. Call it when
 * the sign-in call is answered. Without it `/me` still says "nobody", and the personal space sends
 * her back to the sign-in page, before or after the story reads the address.
 */
export async function knowLea(page: Page): Promise<void> {
  await page.route('**/api/v1/me', (route) =>
    route.fulfill({ json: { type: 'claimed', user: LEA } }),
  );
  await page.route('**/api/v1/me/events', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/notifications/broadcasts', (route) => route.fulfill({ json: [] }));
  await page.route('**/api/v1/me/connected-apps', (route) => route.fulfill({ json: { apps: [] } }));
}
