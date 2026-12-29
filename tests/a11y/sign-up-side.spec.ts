/**
 * "Create account" looks like creating an account, on the organizer's sign-in page and on the
 * participant's (operator, 2026-12-29).
 *
 * On a computer the left half shows the steps of the sign-up. On a phone that half is hidden, and
 * the bar and the line above the form say the step.
 *
 * The API is stubbed: every sign-up is answered "sent".
 */
import { test, expect, type Page } from '@playwright/test';
import { expectNoCriticalAxeViolations, stubPublicApi, waitForPageMain } from './helpers';

const ORGANIZER = 'http://localhost:3003';
const PARTICIPANT = 'http://localhost:3001';
const PHONE = { width: 390, height: 844 };

const litStep = (page: Page) => page.locator('[aria-current="step"]');

/** Opens a sign-in page on its sign-up tab, live. */
async function openSignUp(page: Page, address: string, tab: string) {
  await stubPublicApi(page);
  await page.route('**/api/v1/auth/check-slug**', (route) =>
    route.fulfill({ json: { available: true } }),
  );
  await page.goto(address);
  await waitForPageMain(page);
  await page.getByRole('tab', { name: tab }).click();
  await page.getByRole('tab', { name: tab, selected: true }).waitFor();
}

/**
 * How much of the panel is cut off on its right, in pixels. The panel hides what sticks out, so the
 * page itself never scrolls sideways: the address row of the organization cut a third of the form
 * off a phone, and nothing showed it.
 */
const cutOff = (page: Page) =>
  page.locator('main section').evaluate((panel) => panel.scrollWidth - panel.clientWidth);

async function nameTheOrganization(page: Page, name: string) {
  await page.getByLabel('Email', { exact: true }).fill('lea@example.test');
  await page.getByLabel('Display name').fill('Lea Martin');
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Continue →' }).click();
  await page.getByLabel('Organization name').fill(name);
}

test('organizer: the steps follow the sign-up, and the card takes the name typed', async ({
  page,
}) => {
  await openSignUp(page, `${ORGANIZER}/login`, 'Create account');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title).toHaveText('Open your organization on MyClash.');
  await expect(litStep(page)).toContainText('Your account');
  await expectNoCriticalAxeViolations(page);
  // The panel is centred on the page, so the headline is measured from the panel's own top.
  const fromTop = async () =>
    (await title.boundingBox())!.y - (await page.locator('main section').boundingBox())!.y;
  const before = await fromTop();

  // A long name is cut inside the card, never wider than it.
  await nameTheOrganization(page, 'Association des Arts Martiaux Historiques de Villefranche');
  await expect(litStep(page)).toContainText('Your organization');
  const card = page.getByTestId('org-card');
  await expect(card).toContainText('Association des Arts');
  expect(await card.evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0);
  // The step added a card under the headline: the headline holds its place in the panel.
  expect(Math.abs((await fromTop()) - before)).toBeLessThan(1);
  await expectNoCriticalAxeViolations(page);

  await page.getByRole('button', { name: 'Send signup link' }).click();
  await expect(litStep(page)).toContainText('Open the mail');
  await expectNoCriticalAxeViolations(page);
});

test('organizer, on a phone: the line above the form says the step', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await openSignUp(page, `${ORGANIZER}/login`, 'Create account');
  await expect(page.getByText('Step 1 of 3 — Your account')).toBeVisible();
  await expect(litStep(page)).toBeHidden();

  await nameTheOrganization(page, 'Lyon AMHE');
  await expect(page.getByText('Step 2 of 3 — Your organization')).toBeVisible();
  expect(await cutOff(page)).toBe(0);
  await expectNoCriticalAxeViolations(page);
});

for (const [size, viewport] of [
  ['a computer', { width: 1280, height: 900 }],
  ['a phone', PHONE],
] as const) {
  test(`participant, on ${size}: the sent mail takes the place of the form`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openSignUp(page, `${PARTICIPANT}/login`, 'Sign up');
    await expect(page.getByText('Step 1 of 3 — Your email')).toBeVisible();
    await expect(litStep(page)).toContainText('Your email');
    await expectNoCriticalAxeViolations(page);

    await page.getByLabel('Email address').fill('lea@example.test');
    await page.getByRole('checkbox').check();
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Step 2 of 3 — Open the mail')).toBeVisible();
    await expect(litStep(page)).toContainText('Open the mail');
    await expect(page.getByLabel('Email address')).toHaveCount(0);
    expect(await cutOff(page)).toBe(0);
    await expectNoCriticalAxeViolations(page);

    // A wrong address is seen here: the form comes back with it.
    await page.getByRole('button', { name: 'Start again' }).click();
    await expect(page.getByLabel('Email address')).toHaveValue('lea@example.test');
    await expect(litStep(page)).toContainText('Your email');
  });
}
