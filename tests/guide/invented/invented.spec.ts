import { expect, test, type Page } from '@playwright/test';
import { openProfile } from '../../a11y/profile-stub';
import { PUBLIC, signInAsLea } from '../../a11y/me-stub';
import {
  AT_EVENT,
  CONSENT,
  EVENTS,
  EVERYBODY,
  INBOX,
  MEDALS,
  NOW,
  SETTINGS,
  SPARS,
  WEAPONS,
} from './_people';

/**
 * The guide's pictures of a fighter's own screens: FightBook, the approval Claude asks for, and the
 * medals read from HEMA Ratings. The screens are the app's own; the people and the answers are
 * invented (`_people.ts`). Run by hand: `pnpm guide:screenshots:invented`.
 */

const OUT = 'apps/web-marketing/src/assets/guide';

/** The guide's Saturday morning, for the page and for the server clock it reads. */
async function onTheDay(page: Page): Promise<void> {
  await page.clock.setFixedTime(NOW);
  await page.context().addCookies([{ name: 'mc_locale', value: 'en', url: PUBLIC }]);
}

/** Register after the sign-in: the last route registered is tried first. */
async function answer(page: Page, path: string, json: unknown): Promise<void> {
  await page.route(`**/api/v1/${path}`, (route) => route.fulfill({ json }));
}

async function serverClock(page: Page): Promise<void> {
  await answer(page, 'public/feature-flags', {
    maintenanceBanner: { enabled: false, message: null, severity: null },
    realtimeDisabled: false,
    timeSimulation: { enabled: false, simulatedNowIso: null, anchorRealIso: null, mode: null },
    serverNowIso: NOW,
  });
}

/** Saves the screen without the dev server's own badge. */
async function shoot(page: Page, name: string): Promise<void> {
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  );
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

async function openFightBook(page: Page): Promise<void> {
  await onTheDay(page);
  await signInAsLea(page);
  await serverClock(page);
  await answer(page, 'me/fightbook/settings', SETTINGS);
  await answer(page, 'me/fightbook/inbox', INBOX);
  await answer(page, 'me/fightbook/spars', SPARS);
  await answer(page, 'me/fightbook/blocks', []);
  await answer(page, 'me/fightbook/thanks?page=0', { items: [], more: false });
  await answer(page, 'me/fightbook/events', EVENTS);
  await answer(page, 'me/fightbook/events/*/find*', AT_EVENT);
  await answer(page, 'me/fightbook/events/*/calls', { mine: [], others: [] });
  await answer(page, 'me/fightbook/find?*', { items: EVERYBODY, more: false });
  await answer(page, 'weapons?active=true', WEAPONS);
}

test('FightBook: the Inbox, My spars and Find a partner', async ({ page }) => {
  await openFightBook(page);

  await page.goto(`${PUBLIC}/me/fightbook`);
  const yes = page.getByRole('button', { name: 'Yes', exact: true });
  await expect(yes).toBeVisible();
  await yes.scrollIntoViewIfNeeded();
  await shoot(page, '35-fightbook-inbox');

  await page.goto(`${PUBLIC}/me/fightbook?tab=spars`);
  await expect(page.getByText('Robin Vaillepierre').first()).toBeVisible();
  await page.getByRole('tab', { name: 'My spars' }).scrollIntoViewIfNeeded();
  await shoot(page, '35-fightbook-spars');

  await page.goto(`${PUBLIC}/me/fightbook?tab=find`);
  await expect(page.getByText('Oscar Lambrecq').first()).toBeVisible();
  await page.getByText('Oscar Lambrecq').first().scrollIntoViewIfNeeded();
  await shoot(page, '35-fightbook-find');
});

test('Claude asks to connect', async ({ page }) => {
  await onTheDay(page);
  await signInAsLea(page);
  await serverClock(page);
  await answer(page, 'me/oauth-consent/*', CONSENT);
  await page.goto(`${PUBLIC}/oauth/consent?authorization_id=guide`);
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 640 });
  await shoot(page, '37-claude-approve');
});

test('the medals found on HEMA Ratings', async ({ page }) => {
  await onTheDay(page);
  await openProfile(page, { hema_ratings_id: '9900001' });
  await answer(page, 'fighters/me/hema-ratings/medal-proposals', { proposals: MEDALS });
  await page.getByRole('button', { name: 'Look on HEMA Ratings' }).click();
  await expect(page.getByRole('dialog').getByText('Moulin Cup')).toBeVisible();
  await shoot(page, '28-hema-medals');
});
