/**
 * The referee presents the two teams of a final (rulings 1827, 1838, 1839): each team alone with its
 * Fighters, both around the VS, then the Fighters face to face, number by number.
 *
 * What both kinds of side share (the clock, a refused bout, the piste's TV) is in
 * `tv-presentation.spec.ts`, and that nothing is cut in `tv-presentation-fit.spec.ts`. The API is
 * stubbed.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { movementsEnded } from './helpers';
import {
  openOnFinal,
  photo,
  press,
  readAgain,
  recordSteps,
  stage,
  stepsOf,
  teamsOf,
  teamsOfSize,
} from './tv-presentation-stub';

test.use({ viewport: { width: 1920, height: 1080 } });

const LOGOS = ['presentation-photo-blue', 'presentation-photo-red'];
const lines = (page: Page) => stage(page).getByTestId('team-line');
const rows = (page: Page) => stage(page).getByTestId('team-row');
/** The names of the Fighters on the screen, as they follow each other. */
const people = (page: Page) => rows(page).locator('p').allInnerTexts();

test('press by press: each team with its Fighters, the VS, then number by number', async ({
  page,
}) => {
  const tv = await openOnFinal(page, teamsOfSize(3));

  await press(page, tv, 1);
  await expect(stage(page)).toContainText('Longsword Open · Final');
  await expect(stage(page)).toContainText('Lyon Blades');
  await expect(stage(page).getByText('10 / 12')).toBeVisible();
  expect(await people(page)).toEqual(['Ada\nLovelace', 'Maria Luisa\nConti', 'Montmorency']);
  await expect(photo(page, 'red').locator('img')).toBeVisible();
  await expect(rows(page).locator('img')).toHaveCount(2);
  // The second has no photo.
  await expect(rows(page)).toContainText('MC');
  await expect(stage(page)).not.toContainText(/Dijon|Reserve/);

  await press(page, tv, 2);
  expect(await people(page)).toEqual(['Mary\nSomerville', 'Bastien\nRey', 'Zoé\nGarnier-Roux']);
  // A team with no logo.
  await expect(photo(page, 'blue')).toHaveText('DS');
  await expect(stage(page)).not.toContainText('Lyon');

  await press(page, tv, 3);
  await expect(stage(page)).toContainText('VS');
  await expect(stage(page)).toContainText('Lyon Blades');
  await expect(stage(page)).toContainText('Lyon Blades 1 · Dijon Sabres 1');
  await expect(stage(page)).not.toContainText('Lovelace');

  await press(page, tv, 4);
  await expect(stage(page).getByText('Bouts won in this Tournament')).toHaveCount(1);
  await expect(lines(page)).toHaveCount(3);
  await expect(lines(page).first()).toHaveText('Ada Lovelace1Mary Somerville');

  await press(page, tv, null);
  await expect(page.getByText('Not started', { exact: true })).toBeVisible();
});

test('two teams of ten: two rows of five, then ten lines', async ({ page }) => {
  const tv = await openOnFinal(page, teamsOfSize(10));
  await press(page, tv, 1);
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first().locator('p')).toHaveCount(5);
  await press(page, tv, 4);
  await expect(lines(page)).toHaveCount(10);
});

test('a smaller team leaves the place of its last number empty', async ({ page }) => {
  const tv = await openOnFinal(
    page,
    teamsOf(
      [
        ['Ada', 'Lovelace'],
        ['Grace', 'Hopper'],
      ],
      [['Mary', 'Somerville']],
    ),
  );
  await press(page, tv, 4);
  await expect(lines(page).last()).toHaveText('Grace Hopper2');
});

test.describe('what moves', () => {
  test('the logos travel from step to step, and Back is still', async ({ page }) => {
    await recordSteps(page);
    const tv = await openOnFinal(page, teamsOfSize(10));
    for (const step of [1, 2, 3, 4, 3] as const) {
      await press(page, tv, step);
      await movementsEnded(page);
    }
    expect(await stepsOf(page)).toEqual([
      { step: '1', plays: ['motion-present-left', 'motion-present-rise'], travels: [] },
      { step: '2', plays: ['motion-present-right', 'motion-present-rise'], travels: [] },
      {
        step: '3',
        plays: [
          'motion-present-blade-left',
          'motion-present-blade-right',
          'motion-present-rise',
          'motion-present-strike',
        ],
        travels: LOGOS,
      },
      { step: '4', plays: ['motion-present-rise'], travels: LOGOS },
      { step: '3', plays: [], travels: [] },
    ]);
  });

  test('a step of ten Fighters has settled after 1.2 s', async ({ page }) => {
    const tv = await openOnFinal(page, teamsOfSize(10));
    for (const step of [1, 2, 3, 4] as const) {
      await press(page, tv, step);
      await page.waitForTimeout(1_250);
      const running = await stage(page).evaluate(
        (el) =>
          document
            .getAnimations()
            .filter((one) => el.contains((one.effect as KeyframeEffect).target))
            .filter((one) => one.playState === 'running').length,
      );
      expect(running, `step ${step}`).toBe(0);
    }
  });

  test('nothing moves for a person who asked for less motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordSteps(page);
    const tv = await openOnFinal(page, teamsOfSize(10));
    for (const step of [1, 2, 3, 4] as const) await press(page, tv, step);
    expect((await stepsOf(page)).map(({ plays, travels }) => [...plays, ...travels])).toEqual([
      [],
      [],
      [],
      [],
    ]);
  });
});

// The scoreboard knows the names already. The photos and the bouts won come in beside them.
test('a read that fails still shows every name, and nothing moves when the answer lands', async ({
  page,
}) => {
  const { bout, presentation } = teamsOfSize(10);
  const tv = await openOnFinal(page, { bout, presentation: 500 });
  await press(page, tv, 1);
  await expect(rows(page).locator('p')).toHaveCount(10);
  await expect(rows(page).locator('img')).toHaveCount(0);
  await movementsEnded(page);
  const places = () =>
    stage(page)
      .locator('p:not(:has-text("/"), :has-text("Bouts won"))')
      .evaluateAll((all) =>
        all.map((p) => {
          const { x, y, width, height } = p.getBoundingClientRect();
          return [p.textContent, x, y, width, height];
        }),
      );
  const before = await places();
  expect(before).toHaveLength(12);

  tv.presentation = presentation;
  await expect(stage(page).getByText('10 / 12')).toBeVisible({ timeout: 8_000 });
  await expect(rows(page).locator('img')).toHaveCount(5);
  await movementsEnded(page);
  expect(await places()).toEqual(before);
});

// The organiser puts Grace on number 1 while the team is on the screen.
test('a Fighter who takes a number has the own name at once, and never the photo of another', async ({
  page,
}) => {
  const { bout, presentation } = teamsOfSize(3);
  const tv = await openOnFinal(page, { bout, presentation });
  await press(page, tv, 1);
  await expect(rows(page).locator('img').first()).toHaveAttribute('src', '/photo-member-1.svg');

  const corrected = teamsOf(
    [
      ['Grace', 'Hopper'],
      ['Maria Luisa', 'Conti'],
      ['', 'Montmorency'],
    ],
    [['Mary', 'Somerville']],
  );
  // The new answer takes its time.
  let land: () => void = () => {};
  const landed = new Promise<void>((done) => (land = done));
  await page.route('**/matches/m-1/presentation', async (route) => {
    await landed;
    await route.fulfill({ json: corrected.presentation });
  });
  tv.bout = { ...corrected.bout, presentationStep: 1 };
  await readAgain(page);
  await expect(rows(page)).toContainText('Hopper');
  await expect(rows(page)).toContainText('GH');
  await expect(rows(page)).not.toContainText('Lovelace');
  // Montmorency stays, with the photo.
  await expect(rows(page).locator('img')).toHaveAttribute('src', '/photo-member-3.svg');
  land();
  await expect(rows(page).locator('img')).toHaveCount(2);
});

test('axe: the four steps of two teams of ten read on the stage', async ({ page }) => {
  const { bout, presentation } = teamsOfSize(10);
  const tv = await openOnFinal(page, {
    bout: { ...bout, redLogoUrl: null } as typeof bout,
    presentation,
  });
  // Over the wash, a gradient, axe reads the initials alone: of the logo and of five Fighters.
  for (const [step, texts] of [
    [1, 6],
    [2, 6],
    [3, 8],
    [4, 30],
  ] as const) {
    await press(page, tv, step);
    await movementsEnded(page);
    const results = await new AxeBuilder({ page })
      .include('[data-testid="presentation"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    const failing = results.violations.filter(
      ({ impact, id }) => impact === 'critical' || id === 'color-contrast',
    );
    expect(failing, JSON.stringify(failing, null, 2)).toEqual([]);
    const read = results.passes.find(({ id }) => id === 'color-contrast')?.nodes.length ?? 0;
    expect(read, `step ${step}`).toBeGreaterThanOrEqual(texts);
  }
});
