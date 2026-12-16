import { test, expect, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { generateBracket, readBracket, withPoolRounds } from './_bracket';
import { seatedCount, seats } from './_bracket-fill';
import { hideOwnEvents } from './_blind';
import { runContext } from './_context';
import {
  aRoundsCup,
  boutsOf,
  placesOfRoundOne,
  poolsOf,
  poolsPage,
  scoreAll,
  type RoundsCup,
} from './_pool-rounds';

/**
 * Two pool rounds with levels, from the settings to the bracket (S2 part 3, Task 16), on the real
 * screens and server (run with E2E_POOL_TIERS=1). Twelve invented Fighters, 2 Pools in round 1.
 *
 *   1. Marie sets two rounds with levels: 6 Fighters in the Upper level, 6 in the Lower, and 2
 *      seats of the bracket for the Lower Pools; chosen overall.
 *   2. She makes round 1, then prepares round 2 on the Pools page: 2 Upper Pools and 2 Lower.
 *   3. Round 1 is fought; she draws round 2. The Pools page and the public page say "Upper" and
 *      "Lower" beside each Pool's name; the 6 best are in the Upper Pools.
 *   4. Round 2 ends and fills the bracket of 4: 2 seats from the Upper Pools, 2 from the Lower.
 */
const POOL_TIERS = ['1', 'true', 'yes'].includes((process.env.E2E_POOL_TIERS ?? '').toLowerCase());
const title = POOL_TIERS ? 'pool levels' : 'pool levels (set E2E_POOL_TIERS=1 to run)';
const publicBase = (process.env.E2E_PUBLIC_URL ?? '').replace(/\/$/, '');

const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

// The whole format (S3): a save sends every field.
const LEVELS = withPoolRounds({
  poolRounds: 2,
  cuts: [{ goOn: 6, by: 'overall', tiers: { lower: 6, back: { way: 'seats', seats: 2 } } }],
  ranking: 'last-round',
});

test.describe(title, () => {
  test.skip(!POOL_TIERS, 'Fights a whole Tournament with levels; opt in with E2E_POOL_TIERS=1.');

  // The Event goes back to `test` (deleted with E2E_CLEANUP=1), whatever ends the test.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  test('two pool rounds with levels, from the settings to the bracket', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const cup = await aRoundsCup(api, Date.now().toString(36));

    await setLevels(page, api, cup);
    await api.ok(
      await api.post(`tournaments/${cup.id}/generate-pools`, {
        data: { poolCount: 2, enforceSchoolSeparation: false, enforceSkillBalance: false },
      }),
    );
    await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: 4 });
    await prepareLevels(page, cup);

    // 3. Round 1 fought, round 2 drawn: the 6 best in the Upper Pools.
    await scoreAll(api, cup, await boutsOf(api, cup.id, 1));
    await poolsPage(page, cup, 2);
    await page.getByRole('button', { name: 'Draw round 2' }).click();
    await expect(page.getByText('Round 2 is drawn.').first()).toBeVisible();
    const levels = await levelsOf(api, cup);
    // The lower seed wins every bout: each round 1 Pool's first three are the 6 best.
    const best = (await placesOfRoundOne(api, cup)).flatMap((pool) => pool.slice(0, 3));
    expect([...levels.upper].sort(), 'the 6 best are Upper').toEqual(best.sort());
    expect(levels.lower.size, 'the 6 others are Lower').toBe(6);
    await levelsOnThePublicPage(page, api, cup);

    // 4. Round 2 ends: its last bout fills the bracket, 2 seats for the Lower Pools.
    await scoreAll(api, cup, await boutsOf(api, cup.id, 2));
    await expect
      .poll(async () => seatedCount(await readBracket(api, cup.id)), { timeout: 30_000 })
      .toBe(4);
    const seated = [...seats(await readBracket(api, cup.id)).values()];
    expect(
      seated.filter((id) => levels.upper.has(id!)),
      'two Upper seats',
    ).toHaveLength(2);
    expect(
      seated.filter((id) => levels.lower.has(id!)),
      'two Lower seats',
    ).toHaveLength(2);
  });
});

/** 1. The Format tab: two pool rounds, 6 Upper, 6 Lower, 2 seats for the Lower Pools, overall. */
async function setLevels(page: Page, api: Api, cup: RoundsCup): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${cup.eventId}/tournaments/${cup.id}/settings#format`);
  // S3: two rounds are a card; the rounds line is Custom's alone.
  await page.getByRole('radio', { name: /^Two pool rounds, then single elimination/ }).check();
  await page.getByRole('checkbox', { name: /Levels: those who do not go on/ }).check();
  await page.getByRole('spinbutton', { name: 'Upper level: Fighters' }).fill('6');
  await page.getByRole('spinbutton', { name: /Lower level: Fighters/ }).fill('6');
  await page.getByRole('radio', { name: /Seats for the Lower Pools/ }).check();
  await page.getByRole('spinbutton', { name: 'Number of seats' }).fill('2');
  await page.getByRole('radio', { name: /Overall/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(
      async () =>
        (await api.json<{ format_json: unknown }>(await api.get(`tournaments/${cup.id}`)))
          .format_json,
    )
    .toEqual(LEVELS);
}

/** 2. "Prepare round 2": 2 Upper Pools and 2 Lower, listed under each level. */
async function prepareLevels(page: Page, cup: RoundsCup): Promise<void> {
  await poolsPage(page, cup, 2);
  await page.getByRole('spinbutton', { name: 'Number of Pools', exact: true }).fill('2');
  await page.getByRole('spinbutton', { name: 'Lower Pools: number of Pools' }).fill('2');
  await page.getByRole('button', { name: 'Prepare round 2' }).click();
  await expect(page.getByText('Round 2 is prepared: its names come with the draw.')).toBeVisible();
  await expect(page.getByText('Upper level', { exact: true })).toBeVisible();
  await expect(page.getByText('Lower level', { exact: true })).toBeVisible();
}

/** Round 2's Fighters by level, read from its Pools. */
async function levelsOf(api: Api, cup: RoundsCup) {
  const pools = await poolsOf(api, cup.id, 2);
  const ids = (tier: 'upper' | 'lower') =>
    new Set(
      pools
        .filter((pool) => pool.tier === tier)
        .flatMap((pool) =>
          pool.matches.flatMap((b) => [b.red_registration_id!, b.blue_registration_id!]),
        ),
    );
  expect(pools.map((pool) => pool.tier).sort()).toEqual(['lower', 'lower', 'upper', 'upper']);
  return { upper: ids('upper'), lower: ids('lower') };
}

/** 3. The public Pool list says each round 2 Pool's level beside its name. */
async function levelsOnThePublicPage(page: Page, api: Api, cup: RoundsCup): Promise<void> {
  await api.ok(await api.post(`events/${cup.eventId}/publish`, { data: {} }));
  await api.ok(await api.post(`tournaments/${cup.id}/publish`, { data: {} }));
  await page.goto(`${publicBase}/e/${cup.eventSlug}/t/${cup.slug}#pools`);
  await expect(page.getByRole('heading', { name: /^Pool \d+ · Upper$/ })).toHaveCount(2, {
    timeout: 30_000,
  });
  await expect(page.getByRole('heading', { name: /^Pool \d+ · Lower$/ })).toHaveCount(2);
}
