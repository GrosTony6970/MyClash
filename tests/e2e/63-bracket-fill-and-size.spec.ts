import { test, expect, type Page } from '@playwright/test';
import { apiFor } from './_api';
import { nextExchangeSequence, scoreMatch, POINT_CAP } from './_bracket';
import {
  aCupOfSix,
  aPoolCup,
  generateAnswer,
  readFilled,
  seatedCount,
  seats,
  slotOfSeed,
} from './_bracket-fill';
import { runContext } from './_context';
import { lowerSeedColor, readPoolMatches, resetMatch } from './_pool';

/**
 * The stored fill and the size refusals of slices 9 and 10 (rulings 1373, 1393), on the real
 * screens and server (run with E2E_BRACKET_FILL=1). The Fighters are invented.
 *
 *   1. By Pool place kept: Marc fills the bracket of 8 "By Pool place" from three Pools; a Pool
 *      bout fought again with the same winner runs the automatic re-fill, which keeps the stored
 *      mode: the same eight seats, and no "out of date" banner.
 *   2. The page remembers: reloaded, the fill form shows "By Pool place", and has no "Top N" box.
 *   3. Overall is stored: a fill by overall rank stores `overall`.
 *   4. Generate refuses (API), six Fighters in: a qualify count of 8 (`bracket_above_entrants`) and
 *      a bracket of 16 (`bracket_byes_meet`); a bracket of 8 is made, seeds 1 and 2 on byes.
 *   5. The screen caps: "Fighters still in: 6", and 8 typed in the qualify box leaves 6.
 *
 * The breaks that turn it red (each on its own image): the re-fill ignores the stored mode (1);
 * the page ignores the stored mode (2); the overall fill not stored (3); Generate without the
 * refusal (4); the bye bound dropped (4); the box's cap dropped (5).
 */
const BRACKET_FILL = ['1', 'true', 'yes'].includes(
  (process.env.E2E_BRACKET_FILL ?? '').toLowerCase(),
);

const title = BRACKET_FILL
  ? 'bracket fill and size'
  : 'bracket fill and size (set E2E_BRACKET_FILL=1 to run)';

/** The bracket page of one Tournament, its fill form ready. */
async function bracketPage(page: Page, tournamentId: string): Promise<void> {
  const { orgSlug, eventId } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}/bracket?tournamentId=${tournamentId}`);
}

const fillMode = (page: Page) => page.getByRole('combobox', { name: 'Auto-populate bracket' });
const topN = (page: Page) => page.getByRole('spinbutton', { name: 'Top N' });
const fillButton = (page: Page) => page.getByRole('button', { name: 'Auto-populate bracket' });

test.describe(title, () => {
  test.skip(
    !BRACKET_FILL,
    'Fights three Pools and makes brackets; opt in with E2E_BRACKET_FILL=1.',
  );

  test('the fill keeps its mode, By Pool place; an overall fill stores overall', async ({
    request,
    page,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const { eventId } = runContext();
    const cup = await aPoolCup(api, eventId, Date.now().toString(36));

    // 1. Marc fills By Pool place, on the page (the automatic fill stored overall).
    await bracketPage(page, cup.id);
    await fillMode(page).selectOption('by-pool-place');
    await fillButton(page).click();
    // The success line shows once the fill's answer is back, so every slot is written: the fill
    // stores its mode before its slots, so the mode alone can show a half-written bracket.
    await expect(page.getByText('Bracket populated from pool standings')).toBeVisible();
    const filled = await readFilled(api, cup.id);
    expect(filled.populateSeedingMode, "Marc's fill stores the mode it used").toBe('by-pool-place');
    expect(seatedCount(filled), 'the places of three Pools fill the eight seats').toBe(8);
    const before = seats(filled);

    // A Pool bout fought again, the same winner: the last bout's answer comes back once the
    // automatic re-fill (which sends no mode) has run.
    const bout = (await readPoolMatches(api, cup.id)).find((m) => m.status === 'completed')!;
    await resetMatch(api, bout.id, 'e2e bracket fill: the same result again');
    await scoreMatch(
      api,
      bout.id,
      lowerSeedColor(cup, bout)!,
      POINT_CAP,
      await nextExchangeSequence(api, bout.id),
    );
    const refilled = await readFilled(api, cup.id);
    expect(refilled.populateSeedingMode, 'the re-fill keeps the stored mode').toBe('by-pool-place');
    expect(seatedCount(refilled), 'the re-fill seats eight, seeds 7 and 8 too').toBe(8);
    expect(seats(refilled), 'the re-fill seats everyone as before').toEqual(before);
    expect(refilled.seedingDrift?.state).toBe('fresh');
    await bracketPage(page, cup.id);
    await expect(fillMode(page)).toBeVisible();
    await expect(page.getByTestId('seeding-drift'), 'no "out of date" banner').toHaveCount(0);

    // 2. The page remembers the stored choice.
    await page.reload();
    await expect(fillMode(page)).toHaveValue('by-pool-place');
    await expect(topN(page), 'no "Top N" box (ruling 1393)').toHaveCount(0);

    // 3. A fill by overall rank stores overall.
    await fillMode(page).selectOption('overall');
    await fillButton(page).click();
    await expect
      .poll(async () => (await readFilled(api, cup.id)).populateSeedingMode, {
        message: 'the overall fill is stored',
      })
      .toBe('overall');
  });

  test('Generate refuses a bracket above the six still in; the qualify box caps at 6', async ({
    request,
    page,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { eventId } = runContext();
    const cup = await aCupOfSix(api, eventId, Date.now().toString(36));

    // 4. The API's two refusals, with their numbers.
    const above = await generateAnswer(api, cup.id, { qualifyCount: 8 });
    expect(above.status).toBe(400);
    expect(above.body.code).toBe('bracket_above_entrants');
    expect(above.body.details).toMatchObject({ entrantsIn: 6, qualifyCount: 8 });
    const byes = await generateAnswer(api, cup.id, { bracketSize: 16 });
    expect(byes.status).toBe(400);
    expect(byes.body.code).toBe('bracket_byes_meet');
    expect(byes.body.details).toMatchObject({ bracketSize: 16, fighterCount: 6, largestSize: 8 });

    // 5. The screen, before any bracket exists: the count, and a box that stops at 6.
    await bracketPage(page, cup.id);
    await expect(page.getByText('Fighters still in: 6', { exact: true })).toBeVisible();
    const qualify = page.getByRole('spinbutton', { name: 'Qualify count (top N from pools)' });
    await qualify.fill('8');
    await expect(qualify).toHaveValue('6');

    // 4. A bracket of 8 for six is made: seeds 1 and 2 meet byes, and no bout is fought there.
    const made = await generateAnswer(api, cup.id, { bracketSize: 8 });
    expect(made.status).toBe(201);
    const bracket = await readFilled(api, cup.id);
    expect(bracket.bracketSize).toBe(8);
    for (const seed of [1, 2]) {
      const slot = slotOfSeed(bracket, seed) as (typeof bracket.slots)[number] & {
        source_b_type: string | null;
      };
      expect(slot.source_b_type, `seed ${seed} meets a bye`).toBe('bye');
      expect(slot.matchId, `no bout is made at seed ${seed}'s bye`).toBeNull();
    }
  });
});
