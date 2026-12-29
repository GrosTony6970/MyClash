import { test, expect, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { generateBracket, readBracket, withPoolRounds } from './_bracket';
import { seatedCount } from './_bracket-fill';
import { hideOwnEvents } from './_blind';
import { runContext } from './_context';
import { publicBase } from './_public-base';
import {
  aRoundsCup,
  EVENT_DAY,
  boutOf,
  boutsOf,
  fightOnTheTablet,
  openPadOnline,
  padOf,
  placesOfRoundOne,
  playBracket,
  poolsOf,
  poolsPage,
  reverse,
  scoreAll,
  type RoundBout,
  type RoundsCup,
} from './_pool-rounds';
import { holderOf, people, putOnUnit, qualify, TABLE } from './_referees';
import { settleLevelRuns } from './_swiss';

/**
 * Two pool rounds, from the settings to the final ranking (S2 part 2, Task 22; spec "Done when"
 * 4, 5, 6, 8, 12 and 14), on the real screens and server (run with E2E_POOL_ROUNDS=1). Twelve
 * invented Fighters, 8 go on, 2 Pools each round, then a bracket of 4.
 *
 *   1. Marie sets two rounds in the settings (8 go on, overall), then makes round 1.
 *   2. She prepares round 2 on the Pools page, places its two Pools on two pistes at the same
 *      start, and puts a referee on one: its bouts have nobody in them yet.
 *   3. Round 1 is fought; its last bout fills no bracket.
 *   4. She draws round 2: its bouts keep their pistes, times and referee, and now name Fighters.
 *   5. A result of round 1 is corrected: the Pools page says round 2 no longer agrees; nobody moves.
 *   6. A Fighter leaves: the reserve takes her seat and her bouts, on the same pistes and times.
 *   7. One bout of round 2 is scored on the pad with no network, and reaches the server.
 *   8. Round 2 ends and fills the bracket; the bracket is fought; the admin and the public final
 *      ranking pages give the same places as the API.
 */
const POOL_ROUNDS = ['1', 'true', 'yes'].includes(
  (process.env.E2E_POOL_ROUNDS ?? '').toLowerCase(),
);
const title = POOL_ROUNDS ? 'pool rounds' : 'pool rounds (set E2E_POOL_ROUNDS=1 to run)';

const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

test.describe(title, () => {
  test.skip(
    !POOL_ROUNDS,
    'Fights a whole Tournament of two rounds; opt in with E2E_POOL_ROUNDS=1.',
  );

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

  test('two pool rounds, from the settings to the final ranking', async ({
    page,
    context,
    request,
    baseURL,
  }) => {
    test.setTimeout(900_000);
    const api = apiFor(request);
    const cup = await aRoundsCup(api, Date.now().toString(36));

    await setTwoRounds(page, api, cup);
    await api.ok(
      await api.post(`tournaments/${cup.id}/generate-pools`, {
        data: { poolCount: 2, enforceSchoolSeparation: false, enforceSkillBalance: false },
      }),
    );
    await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: 4 });

    const prepared = await prepareAndPlace(page, api, cup);
    const referee = await aRefereeOn(api, cup, prepared[0]!);

    // 3. Round 1 fought: its last bout asks no fill, the bracket waits for round 2.
    await scoreAll(api, cup, await boutsOf(api, cup.id, 1));
    expect(seatedCount(await readBracket(api, cup.id)), 'round 1 fills no bracket').toBe(0);

    const drawn = await draw(page, api, cup, prepared);
    expect((await holderOf(api, cup.eventId, drawn[0]!.id))?.person, 'the referee stays').toBe(
      referee,
    );

    const { cutNow, wentOn } = await correctRoundOne(page, api, cup, drawn);
    const afterReserve = await replace(page, api, cup, cutNow, wentOn);

    // 7. One bout of round 2 on the pad, with no network.
    const staffBase = (process.env.E2E_STAFF_URL ?? `${baseURL}/staff`).replace(/\/$/, '');
    const padBout = afterReserve.find((b) => b.status !== 'completed')!;
    await openPadOnline(page, `${staffBase}/matches/${padBout.id}`);
    await context.setOffline(true);
    await expect(padOf(page).bar).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await fightOnTheTablet(page);
    await context.setOffline(false);
    await expect
      .poll(
        async () =>
          (await api.json<{ status: string }>(await api.get(`matches/${padBout.id}`))).status,
        {
          timeout: 60_000,
        },
      )
      .toBe('completed');

    // 8. Round 2 ends: its last bout fills the bracket of 4.
    await scoreAll(api, cup, await boutsOf(api, cup.id, 2));
    await expect
      .poll(async () => seatedCount(await readBracket(api, cup.id)), { timeout: 30_000 })
      .toBe(4);
    await playBracket(api, cup);
    await sameFinalPlaces(page, api, cup);
  });
});

/** 1. The Format tab: the card of two pool rounds (S3), 8 go on, chosen overall. */
async function setTwoRounds(page: Page, api: Api, cup: RoundsCup): Promise<void> {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${cup.eventId}/tournaments/${cup.id}/settings#format`);
  await page.getByRole('radio', { name: /^Two pool rounds, then single elimination/ }).check();
  await page.getByRole('spinbutton', { name: /Fighters who go on/ }).fill('8');
  await page.getByRole('radio', { name: /Overall/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(
      async () =>
        (await api.json<{ format_json: unknown }>(await api.get(`tournaments/${cup.id}`)))
          .format_json,
    )
    .toEqual(
      withPoolRounds({
        poolRounds: 2,
        // No levels (S2 part 3): the cut says so.
        cuts: [{ goOn: 8, by: 'overall', tiers: null }],
        ranking: 'last-round',
      }),
    );
}

/**
 * 2. "Prepare round 2" with two Pools, then each Pool on its own piste, both from 09:00: a bout
 * every ten minutes. Answers its bouts, nobody in them.
 */
async function prepareAndPlace(page: Page, api: Api, cup: RoundsCup): Promise<RoundBout[]> {
  await poolsPage(page, cup, 2);
  await page.getByRole('spinbutton', { name: 'Number of Pools' }).fill('2');
  await page.getByRole('button', { name: 'Prepare round 2' }).click();
  await expect(page.getByText('Round 2 is prepared: its names come with the draw.')).toBeVisible();
  const pools = await poolsOf(api, cup.id, 2);
  expect(pools, 'two Pools prepared').toHaveLength(2);
  for (const [p, pool] of pools.entries()) {
    for (const [i, bout] of pool.matches.entries()) {
      const at = `${EVENT_DAY}T${String(9 + Math.floor(i / 6)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00.000Z`;
      await api.ok(
        await api.patch(`matches/${bout.id}/schedule`, {
          data: { liceId: cup.pistes[p], scheduledAt: at },
        }),
      );
    }
  }
  const placed = await boutsOf(api, cup.id, 2);
  expect(placed.every((b) => !b.red_registration_id && !b.blue_registration_id)).toBe(true);
  const firsts = (await poolsOf(api, cup.id, 2)).map((pool) => pool.matches[0]!);
  expect(new Set(firsts.map((b) => b.lice_id)).size, 'two pistes').toBe(2);
  expect(new Set(firsts.map((b) => b.scheduled_at)).size, 'the same start').toBe(1);
  return placed;
}

/** A referee of the Event on the first prepared Pool. */
async function aRefereeOn(api: Api, cup: RoundsCup, bout: RoundBout): Promise<string> {
  const { globalOf } = await people(api, cup.eventId, ['Marius'], 'Arbitre');
  const referee = globalOf('Marius');
  await qualify(api, cup.eventId, referee, [TABLE]);
  await putOnUnit(api, cup.eventId, bout.id, referee);
  return referee;
}

/** 4. "Draw round 2": the same bouts, by their codes, now with names, on their pistes and times. */
async function draw(
  page: Page,
  api: Api,
  cup: RoundsCup,
  prepared: readonly RoundBout[],
): Promise<RoundBout[]> {
  await poolsPage(page, cup, 2);
  await page.getByRole('button', { name: 'Draw round 2' }).click();
  await expect(page.getByText('Round 2 is drawn.').first()).toBeVisible();
  const drawn = await boutsOf(api, cup.id, 2);
  const placeOf = (bouts: readonly RoundBout[]) =>
    bouts.map((b) => [b.match_number_label, b.lice_id, b.scheduled_at]).sort();
  expect(placeOf(drawn), 'every bout keeps its piste and time').toEqual(placeOf(prepared));
  expect(drawn.every((b) => b.red_registration_id && b.blue_registration_id)).toBe(true);
  return drawn;
}

/**
 * 5. The bout of a round 1 Pool's 4th and 5th fought again, the 5th winning: she now goes on and
 * the 4th does not. The page says round 2 no longer agrees; round 2's Fighters stay.
 */
async function correctRoundOne(page: Page, api: Api, cup: RoundsCup, drawn: RoundBout[]) {
  const pool = (await placesOfRoundOne(api, cup))[0]!;
  const [fourth, fifth] = [pool[3]!, pool[4]!];
  const bout = boutOf(await boutsOf(api, cup.id, 1), fourth, fifth);
  await reverse(api, bout, bout.red_registration_id === fifth ? 'red' : 'blue');

  const seated = (bouts: readonly RoundBout[]) =>
    new Set(bouts.flatMap((b) => [b.red_registration_id!, b.blue_registration_id!]));
  const wentOn = seated(drawn);
  expect(wentOn.has(fourth) && !wentOn.has(fifth)).toBe(true);
  await poolsPage(page, cup, 2);
  const notice = page.getByRole('alert').filter({ hasText: 'no longer agrees' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(cup.nameOf.get(fifth)!);
  expect(seated(await boutsOf(api, cup.id, 2)), 'nobody moves').toEqual(wentOn);
  return { cutNow: fourth, wentOn };
}

/** 6. "Replace" on the seat of the one who leaves: the reserve takes her bouts, places kept. */
async function replace(
  page: Page,
  api: Api,
  cup: RoundsCup,
  leaving: string,
  wentOn: Set<string>,
): Promise<RoundBout[]> {
  const before = await boutsOf(api, cup.id, 2);
  const name = cup.nameOf.get(leaving)!;
  await poolsPage(page, cup, 2);
  await page
    .locator('div[draggable]')
    .filter({ hasText: name })
    .getByRole('button', { name: 'Replace' })
    .click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(name);
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(page.getByText(/takes the seat\./)).toBeVisible();

  const after = await boutsOf(api, cup.id, 2);
  const sides = (b: RoundBout) => [b.red_registration_id, b.blue_registration_id];
  const reserve = after.flatMap(sides).find((id) => id && !wentOn.has(id));
  expect(reserve, 'a Fighter who was not seated took the seat').toBeTruthy();
  expect(after.flatMap(sides)).not.toContain(leaving);
  const hers = before.filter((b) => sides(b).includes(leaving));
  for (const old of hers) {
    const now = after.find((b) => b.match_number_label === old.match_number_label)!;
    expect(sides(now)).toContain(reserve);
    expect([now.lice_id, now.scheduled_at]).toEqual([old.lice_id, old.scheduled_at]);
  }
  return after;
}

/** 8. The API's places, the admin page's and the public page's: one list. */
async function sameFinalPlaces(page: Page, api: Api, cup: RoundsCup): Promise<void> {
  type Answer = {
    decided: boolean;
    waitsForOrganiser?: boolean;
    entries: Array<{ fighterName: string }>;
  };
  const read = async () => api.json<Answer>(await api.get(`tournaments/${cup.id}/final-ranking`));
  // Bouts that all end alike leave exact ties: no final ranking before the organiser answers (1870).
  expect(await read()).toMatchObject({ decided: false, waitsForOrganiser: true });
  await settleLevelRuns(api, cup.id);
  const answer = await read();
  expect(answer.decided).toBe(true);
  const names = answer.entries.map((e) => e.fighterName);
  expect(names).toHaveLength(12);

  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${cup.eventId}/finalranking?tournamentId=${cup.id}`);
  await expectRows(page.locator('table tbody tr'), names);

  await api.ok(await api.post(`events/${cup.eventId}/publish`, { data: {} }));
  await api.ok(await api.post(`tournaments/${cup.id}/publish`, { data: {} }));
  await api.ok(await api.patch(`tournaments/${cup.id}`, { data: { status: 'completed' } }));
  await page.goto(`${publicBase}/e/${cup.eventSlug}/t/${cup.slug}#finalranking`);
  await expectRows(page.locator('#panel-finalranking tbody tr'), names);
}

async function expectRows(rows: ReturnType<Page['locator']>, names: readonly string[]) {
  await expect(rows).toHaveCount(names.length, { timeout: 30_000 });
  for (const [i, name] of names.entries()) await expect(rows.nth(i)).toContainText(name);
}
