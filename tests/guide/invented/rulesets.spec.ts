import { expect, test, type Locator, type Page } from '@playwright/test';
import { previewFormulaScoring } from '../../../packages/rulesets/src/formula/preview';
import { meFixture, ORG_SLUG } from '../../drag/schedule-grid.fixture';
import { shoot } from './_shoot';

/**
 * The guide's two "create a ruleset" pages: the scoring form (`18-scoring-*.png`) and the penalty form
 * (`19-penalty-*.png`), filled with the worked examples of `create-scoring-ruleset.md` and
 * `create-penalty-ruleset.md`, one picture for each part of the form. Neither form is submitted.
 */
const ADMIN = 'http://localhost:3003';

test.use({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1.5 });

async function openForm(page: Page, form: 'scoring' | 'penalty'): Promise<void> {
  await page.context().addCookies([{ name: 'mc_locale', value: 'en', url: ADMIN }]);
  await page.route('**/api/**', (route) => route.fulfill({ json: {} }));
  await page.route('**/api/v1/me', (route) => route.fulfill({ json: meFixture }));
  await page.route('**/api/v1/organizations/slug/*', (route) =>
    route.fulfill({ json: { id: 'org-1', slug: ORG_SLUG, name: "Salle d'Armes de Testville" } }),
  );
  await page.route('**/api/v1/organizations/*/events', (route) => route.fulfill({ json: [] }));
  // The live check of a formula: the engine's own answer, as the API gives it.
  await page.route('**/custom-rulesets/validate', async (route) => {
    const config = route.request().postDataJSON() as Parameters<typeof previewFormulaScoring>[0];
    await route.fulfill({
      json: { ok: true, errors: [], preview: previewFormulaScoring(config) },
    });
  });
  await page.goto(`${ADMIN}/org/${ORG_SLUG}/rulesets/${form}/new`);
  // The save is open once the page knows the club: the form is then the one that stays.
  await expect(page.getByRole('button', { name: /^New (penalty )?ruleset$/u })).toBeEnabled();
}

/** The part of the form under a heading. */
const partOf = (page: Page, heading: RegExp): Locator =>
  page.getByRole('heading', { name: heading, level: 3 }).locator('xpath=..');

async function setTargets(targets: Locator): Promise<void> {
  await targets.getByRole('button', { name: 'Add target' }).click();
  for (const [index, [name, points]] of [
    ['Head', '3'],
    ['Torso', '2'],
    ['Limb', '1'],
  ].entries()) {
    const row = targets.getByRole('listitem').nth(index);
    await row.getByRole('textbox').fill(name!);
    await row.getByRole('spinbutton').fill(points!);
  }
}

/** Victories × 3 + Points from hits − Double hits, pressed as the page says. */
async function buildFormula(formula: Locator): Promise<void> {
  // The words already in the line are buttons too, and come first: the ones to press come last.
  const press = (name: string) => formula.getByRole('button', { name, exact: true }).last().click();
  await press('+ Victories');
  await press('*');
  await formula.getByRole('spinbutton').fill('3');
  await press('+ Add number');
  await press('+');
  await press('+ Points from hits');
  await press('-');
  await press('+ Double hits');
}

test('the scoring ruleset form', async ({ page }) => {
  await openForm(page, 'scoring');
  const targets = partOf(page, /^Targets/u);
  await setTargets(targets);
  await shoot(page, '18-scoring-targets', targets);

  const afterblow = partOf(page, /^Afterblow/u);
  await afterblow.getByRole('checkbox', { name: 'This ruleset uses afterblow' }).check();
  await shoot(page, '18-scoring-afterblow', afterblow);

  const formula = partOf(page, /^Score formula/u);
  await buildFormula(formula);
  await shoot(page, '18-scoring-formula', formula);

  // The live check sits with the constants: four invented fighters, best first.
  const check = partOf(page, /^Constants/u);
  await expect(check.getByRole('listitem')).toHaveCount(4);
  await shoot(page, '18-scoring-check', check);

  const ties = partOf(page, /^Tie-breakers/u);
  await ties.getByRole('button', { name: '+ Add tie-breaker' }).click();
  await ties.getByRole('combobox').last().selectOption('doubleHits');
  await ties
    .getByRole('listitem')
    .last()
    .getByRole('button', { name: /Highest/u })
    .click();
  await shoot(page, '18-scoring-ties', ties);
});

test('the penalty ruleset form', async ({ page }) => {
  await openForm(page, 'penalty');
  await shoot(page, '19-penalty-costs', partOf(page, /^Card costs/u));
  await shoot(page, '19-penalty-forfeits', partOf(page, /^Forfeits/u));

  const entries = partOf(page, /^Entries/u);
  await entries.getByRole('button', { name: '+ Add group' }).click();
  await entries.getByRole('button', { name: '+ Add entry' }).click();
  await entries.getByRole('button', { name: '+ Add group' }).click();
  // Each entry starts with one yellow card.
  const list = [
    { ref: '1-1', name: 'Leaving the piste', text: 'Both feet out.', press: ['+R'] },
    { ref: '1-2', name: 'Late to the piste', text: 'Not there when called.', press: ['+R'] },
    {
      ref: '2-1',
      name: 'Dangerous action',
      text: 'A blow with no control.',
      press: ['−', '+R', '+B'],
    },
  ];
  for (const [index, { ref, name, text, press }] of list.entries()) {
    const row = entries.locator('tbody tr').nth(index);
    const [refBox, nameBox, textBox] = await row.getByRole('textbox').all();
    await refBox!.fill(ref);
    await nameBox!.fill(name);
    await textBox!.fill(text);
    for (const button of press)
      await row.getByRole('button', { name: button, exact: true }).click();
  }
  await shoot(page, '19-penalty-entries', entries);
});
