import { expect, type Page } from '@playwright/test';
import type { Api } from '../e2e/_api';
import { createBracketTournament, FORMAT, type Person } from '../e2e/_bracket';
import { playTournamentToChampion } from '../e2e/_tournament';

/**
 * The guide's format pictures: a double elimination played through (`12-double-elim.png`), a
 * Swiss round drawn (`12-swiss.png`), each a Tournament of its own on the caller's test Event, and
 * the three steps of a new Tournament (`02-tournament-form.png`, `04d-format-cards.png`,
 * `02-tournament-match-rules.png`).
 *
 * Split out of screenshots.spec.ts for the 400-line file budget (quality:complexity).
 */
export async function shootFormats(
  page: Page,
  api: Api,
  o: {
    eventId: string;
    /** The Event's admin path. */
    at: string;
    fighters: Person[];
    token: string;
    shoot: (name: string) => Promise<void>;
  },
): Promise<void> {
  await playTournamentToChampion(api, o.eventId, {
    name: 'Double Elimination Cup',
    slug: `de-cup-${o.token}`,
    fighters: o.fighters.slice(0, 8),
  });
  await page.goto(`${o.at}/bracket`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Double Elimination Cup' }).first().click();
  await o.shoot('12-double-elim');

  const swiss = await createBracketTournament(api, o.eventId, {
    name: 'Swiss Cup',
    slug: `swiss-cup-${o.token}`,
    fighters: o.fighters.slice(0, 8),
    format: FORMAT.swissSingle,
  });
  await api.ok(
    await api.post(`tournaments/${swiss.id}/generate-swiss`, {
      data: { roundCount: 3, seedingStrategy: 'random' },
    }),
  );
  await page.goto(`${o.at}/swiss`, { waitUntil: 'domcontentloaded' });
  // A click before hydration does nothing, so click until the breadcrumb names
  // the Swiss tournament too (its name then shows twice: chip + breadcrumb).
  await expect(async () => {
    await page.getByRole('button', { name: 'Swiss Cup' }).first().click();
    await expect(page.getByText('Swiss Cup', { exact: true })).toHaveCount(2, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await o.shoot('12-swiss');
  // Last, so its draft is in no other picture.
  await shootWizard(page, o.at, o.shoot);
}

/**
 * The three steps of a new Tournament. "Start from" lists the club's Tournaments, so the first step is
 * shot now that there are some.
 */
async function shootWizard(page: Page, at: string, shoot: (name: string) => Promise<void>) {
  await page.goto(`${at}/tournaments/new`, { waitUntil: 'networkidle' });
  await expect(page.getByTestId('start-from')).toBeVisible();
  await page.getByTestId('tournament-name').fill('Sabre Open');
  await shoot('02-tournament-form');
  await page.getByTestId('tournament-create').click();
  // Away from where "Create" was, before the cards come: a hovered card's border looks picked.
  await page.mouse.move(0, 0);
  await expect(page).toHaveURL(/step=2/);
  await expect(page.getByRole('radio', { name: /^Pools, then single elimination/ })).toBeChecked();
  await shoot('04d-format-cards');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/step=3/);
  await expect(page.getByRole('heading', { name: 'Match rules', level: 2 })).toBeVisible();
  // "Finish" is held until the form is read: before that, the step only says "Loading…".
  await expect(page.getByRole('button', { name: 'Finish', exact: true })).toBeEnabled();
  await page.mouse.move(0, 0);
  await shoot('02-tournament-match-rules');
}
