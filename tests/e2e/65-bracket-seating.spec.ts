import { test, expect } from '@playwright/test';
import { apiFor } from './_api';
import * as blind from './_blind';
import { FORMAT, generateBracket, readBracket } from './_bracket';
import {
  aCupOfSix,
  aPoolCup,
  seatedCount,
  seats,
  slotOfSeed,
  twelveInPools,
} from './_bracket-fill';
import { adminMarks, publicMarks } from './_bracket-marks';
import {
  bracketPage,
  holderOfSeed,
  placeCount,
  poolsOf,
  populate,
  readSeating,
  refightPoolBout,
  registrationOf,
  removeFromPool,
  reseedOnScreen,
  seatedIds,
  seedBouts,
  slotAt,
  startAnswer,
  swapSides,
} from './_bracket-seating';
import { runContext } from './_context';
import { withdraw } from './_out-fighters';
import { playPoolPhase, type PoolStandings } from './_pool';
import { publicBase } from './_team-out-steps';

/**
 * Bracket seating (slice 10), on the real screens and server (run with E2E_BRACKET_FILL=1). The
 * Fighters are invented. Part 1, push 1: the bracket follows its fill, and the reseed is a fill.
 *
 *   1. The reseed is a fill (ruling 1391): three Pools of four fought, the higher seed winning
 *      (Pool rank = the Registration seeds reversed), the automatic fill by overall rank. "Re-seed
 *      Round 1", "Standard", Apply: the seats are the fill's, the drift "fresh", no banner. Then
 *      "Random draw": the strategy is stored. The organiser swaps the two Fighters of seed 1's
 *      slot by hand, and a Pool bout fought again with the same winner runs the re-fill: it
 *      replays the draw, so the swap is undone.
 *   2. The bye follows its seed holder (item 17, fault 1): seven Fighters, no Pool, a bracket of 8
 *      for 6; seed 1's holder goes to round 2 on her bye; she withdraws; the next fill seats a new
 *      seed 1, who replaces her in round 2.
 *   3. An emptied seed empties its bout (item 17, fault 2): four Fighters, double elimination by
 *      rating; seed 4's holder withdraws; nobody is left to take seed 4, so the next fill leaves it
 *      empty, on the slot and on its bout, whose Start is refused 409 `bout_side_missing`.
 *
 * Part 2, push 2: who is seated by Pool place, at which seed, and the places that stay empty.
 *
 *   4. By Pool place, apart (rulings 1387, 1392, 1393): twelve Fighters in four Pools of three, a
 *      bracket of 8 made first, the Pools fought (the automatic fill by overall rank). Marc picks
 *      "By Pool place" and presses the button: eight seated, no round-1 bout of two Pool-mates
 *      (the Pools read from the API), the drift "fresh", and no "Top N" box on the page.
 *   5. The order made again without her (rulings 1388, 1394): two Pools of six, a qualify count of
 *      10 (a play-in), the Pools fought; Pool 1's winner withdraws. By Pool place, five of each
 *      Pool are seated: Pool 1's sixth moves up, Pool 2's sixth is not seated.
 *   6. The empty count (rulings 1387, 1395): three Pools; Lina is removed from her Pool before the
 *      fights; the Pools fought; Generate with no count makes twelve places (twelve still in); the
 *      fill by overall rank seats eleven: Lina, in no Pool, is on no slot, and the bracket page
 *      says one first-round place holds nobody.
 *
 * Part 3, push 3: the "In the bracket" mark on the Standings (rulings 1390, 1400), on an Event of
 * the test's own, published (the public page reads only a published Tournament).
 *
 *   7. Twelve Fighters, three Pools fought, a bracket of 8 made after them (no automatic fill):
 *      Marc's Standings tab and the public Standings mark nobody, overall and per Pool. Marc fills
 *      by overall rank with the button: the eight seated rows are marked, the four others not, on
 *      both. Then he places one of the four by hand straight into round 2: she holds a place, so
 *      she is marked too (1400). No row carries the old "made the bracket" rule.
 *
 * The breaks that turn it red (each on its own image): the reseed's old body in place of the fill
 * (1: "Standard" seats by Registration seed); the re-fill after a Pool bout skipped (1: the swap by
 * hand stays); the bye's `'follow-seed'` dropped (2: round 2 keeps the Fighter who left); the
 * fill's clear of an emptied seed side dropped (3: the bout starts); the order cut at the Pools'
 * first places (4: four seated); pass C dropped, the first order closed up instead (5: Pool 2's
 * sixth seated); the placement replaced by the order (4: every round-1 bout is two Pool-mates);
 * the page's empty-places line removed (6); `seatedEntrantIds` dropped from the admin bracket read
 * (7: no mark on Marc's tab after the fill); dropped from the public read (7: the admin tab
 * marked, the public page not).
 */
const BRACKET_FILL = ['1', 'true', 'yes'].includes(
  (process.env.E2E_BRACKET_FILL ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

const title = BRACKET_FILL ? 'bracket seating' : 'bracket seating (set E2E_BRACKET_FILL=1 to run)';

const token = () => Date.now().toString(36);

test.describe(title, () => {
  test.skip(
    !BRACKET_FILL,
    'Fights three Pools and fills brackets; opt in with E2E_BRACKET_FILL=1.',
  );

  // Part 3's Event goes back to `test` (deleted with E2E_CLEANUP=1).
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  test('the reseed is a fill: "Standard" seats as the fill, and the re-fill keeps a draw', async ({
    request,
    page,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const { eventId } = runContext();
    const cup = await aPoolCup(api, eventId, token(), 'higher');
    const filled = await readSeating(api, cup.id);
    expect(seatedCount(filled), 'the automatic fill seats eight').toBe(8);

    // 1. "Standard", with Pools: the Pool rank, as the fill.
    await reseedOnScreen(page, cup.id, 'snake');
    const reseeded = await readSeating(api, cup.id);
    expect(seats(reseeded), 'the reseed seats as the fill').toEqual(seats(filled));
    expect(reseeded.seedingDrift?.state).toBe('fresh');
    await bracketPage(page, cup.id);
    await expect(page.getByRole('button', { name: 'Re-seed Round 1', exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId('seeding-drift'), 'no "out of date" banner').toHaveCount(0);

    // "Random draw": stored. A swap by hand, then the re-fill after a Pool bout replays the draw:
    // only a re-fill that ran puts the two Fighters back.
    await reseedOnScreen(page, cup.id, 'random');
    const drawn = await readSeating(api, cup.id);
    expect(drawn.seedingStrategy).toBe('random');
    expect(seatedCount(drawn), 'the draw seats eight').toBe(8);
    await swapSides(api, slotOfSeed(drawn, 1));
    expect(seats(await readSeating(api, cup.id)), 'the swap by hand').not.toEqual(seats(drawn));
    await refightPoolBout(api, cup);
    expect(seats(await readSeating(api, cup.id)), 'the re-fill ran, and replays the draw').toEqual(
      seats(drawn),
    );
  });

  test('a bye follows its seed holder: the new seed 1 replaces the old in round 2', async ({
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const cup = await aCupOfSix(api, runContext().eventId, token(), 7);
    await generateBracket(api, cup.id, { qualifyCount: 6, bracketSize: 8 });

    // 2. Seed 1 meets a bye: the fill moves her to round 2.
    await populate(api, cup.id);
    const first = await readBracket(api, cup.id);
    const seedOne = holderOfSeed(first, 1);
    expect(slotOfSeed(first, 1).matchId, 'seed 1 meets a bye').toBeNull();
    expect(slotAt(first, 2, 1).redRegistrationId, 'seed 1 is in round 2').toBe(seedOne);

    // She withdraws; the next fill seats the seventh Fighter, and a new seed 1.
    await withdraw(api, seedOne);
    await populate(api, cup.id);
    const second = await readBracket(api, cup.id);
    const newSeedOne = holderOfSeed(second, 1);
    expect(newSeedOne, 'a new seed 1').not.toBe(seedOne);
    expect(slotAt(second, 2, 1).redRegistrationId, 'round 2 follows the new seed 1').toBe(
      newSeedOne,
    );
  });

  test('an emptied seed empties its bout: its Start waits for a Fighter', async ({ request }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const cup = await aCupOfSix(api, runContext().eventId, token(), 4, FORMAT.bracketDouble);
    await generateBracket(api, cup.id, { phaseType: 'double_elim', seedingStrategy: 'by-rating' });
    await populate(api, cup.id);
    const seedFour = holderOfSeed(await readBracket(api, cup.id), 4);

    // 3. Seed 4's holder withdraws. Double elimination by rating seats only the Fighters still in,
    // and the three left hold seeds 1 to 3: nobody is left to take seed 4, so it empties.
    await withdraw(api, seedFour);
    await populate(api, cup.id);
    const slot = slotOfSeed(await readBracket(api, cup.id), 1);
    expect(slot.source_b_ref).toBe('seed 4');
    expect(slot.blueRegistrationId, 'seed 4 is empty').toBeNull();
    expect(slot.matchId, 'the slot keeps its bout').toBeTruthy();
    expect(await startAnswer(api, slot.matchId!), 'the bout waits for a Fighter').toEqual({
      status: 409,
      code: 'bout_side_missing',
    });
  });

  test('by Pool place: eight seated, and no round-1 bout of two Pool-mates', async ({
    request,
    page,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const cup = await aPoolCup(api, runContext().eventId, token(), 'lower', {
      pools: 4,
      qualify: 8,
    });

    // 4. Marc picks "By Pool place" and presses the button (the automatic fill stored overall).
    await bracketPage(page, cup.id);
    await page
      .getByRole('combobox', { name: 'Auto-populate bracket' })
      .selectOption('by-pool-place');
    await page.getByRole('button', { name: 'Auto-populate bracket' }).click();
    await expect(page.getByText('Bracket populated from pool standings')).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('spinbutton', { name: 'Top N' }), 'no "Top N" box').toHaveCount(0);
    const filled = await readSeating(api, cup.id);
    expect(filled.populateSeedingMode).toBe('by-pool-place');
    expect(seatedCount(filled), 'every place of the four Pools fills the eight seats').toBe(8);
    const { poolOf } = await poolsOf(api, cup.id);
    const bouts = seedBouts(filled);
    expect(bouts, 'four round-1 bouts').toHaveLength(4);
    expect(
      bouts.map(([red, blue]) => poolOf.get(red!) === poolOf.get(blue!)),
      'no round-1 bout of two Pool-mates',
    ).toEqual([false, false, false, false]);
    expect(filled.seedingDrift?.state).toBe('fresh');
  });

  test("the order is made again without her: a withdrawn winner's Pool moves up", async ({
    request,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const cup = await aPoolCup(api, runContext().eventId, token(), 'lower', {
      pools: 2,
      qualify: 10,
    });
    const { pools } = await poolsOf(api, cup.id);
    expect(
      pools.map((pool) => pool.rows.length),
      'two Pools of six',
    ).toEqual([6, 6]);
    const [one, two] = pools as [PoolStandings, PoolStandings];

    // 5. Pool 1's winner withdraws; the fill by Pool place replaces her, then makes the
    // Pool-by-Pool order again without her, so each Pool keeps five of the ten places. `one` is
    // the fill's first Pool (the same standings read, in `sort_order`): a second-Pool winner
    // would let pass B alone pass.
    await withdraw(api, one.rows[0]!.entrantId);
    await populate(api, cup.id, { seedingMode: 'by-pool-place' });
    const seated = seatedIds(await readSeating(api, cup.id));
    expect(
      [one, two].map((pool) => pool.rows.filter((row) => seated.has(row.entrantId)).length),
      'five and five',
    ).toEqual([5, 5]);
    expect(seated.has(one.rows[0]!.entrantId), 'the winner who withdrew').toBe(false);
    expect(seated.has(one.rows[5]!.entrantId), "Pool 1's sixth moves up").toBe(true);
    expect(seated.has(two.rows[5]!.entrantId), "Pool 2's sixth is not seated").toBe(false);
  });

  test('a Fighter in no Pool is never seated, and the page counts the empty place', async ({
    request,
    page,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const cup = await twelveInPools(api, runContext().eventId, token(), 3);
    const lina = registrationOf(cup, 'Lina');

    // 6. Lina leaves her Pool before any bout; she is still in the Tournament.
    await removeFromPool(api, cup, lina);
    await playPoolPhase(api, cup);
    await generateBracket(api, cup.id, { phaseType: 'single_elim' });
    expect(placeCount(await readSeating(api, cup.id)), 'Generate counts the twelve still in').toBe(
      12,
    );
    await populate(api, cup.id);
    const filled = await readSeating(api, cup.id);
    expect(seatedIds(filled).size, 'the eleven of the Pools').toBe(11);
    expect(
      filled.slots.some((s) => s.redRegistrationId === lina || s.blueRegistrationId === lina),
      'Lina is on no slot',
    ).toBe(false);
    expect(filled.emptySeats, 'the read counts the empty place').toBe(1);
    await bracketPage(page, cup.id);
    await expect(page.getByTestId('places-empty')).toHaveText(
      '⚠ First-round places that hold nobody: 1. Their bouts wait until someone is placed there by hand.',
      { timeout: 30_000 },
    );
  });

  test('"In the bracket" marks every row the bracket seats, on both Standings', async ({
    request,
    page,
    browser,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'bracket-marks');
    const cup = await twelveInPools(api, event.id, token(), 3);
    await blind.publish(api, event.id, cup.id);
    await playPoolPhase(api, cup);
    await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: 8 });
    expect(seatedCount(await readSeating(api, cup.id)), 'made after the Pools: no fill yet').toBe(
      0,
    );
    const rows = (await poolsOf(api, cup.id)).pools.flatMap((pool) => pool.rows);
    expect(rows, 'twelve rows').toHaveLength(12);
    const { slug } = await api.json<{ slug: string }>(await api.get(`tournaments/${cup.id}`));
    const path = `${publicBase}/e/${event.slug}/t/${slug}`;
    const ids = { eventId: event.id, tournamentId: cup.id };

    // 7. Before the fill: no mark, overall and per Pool, on both.
    await adminMarks(page, ids, rows, new Set(), 'before the fill');
    await publicMarks(browser, path, rows, new Set(), 'before the fill');

    // Marc fills by overall rank with the button: the eight seated are marked, the four not.
    await bracketPage(page, cup.id, event.id);
    await page.getByRole('combobox', { name: 'Auto-populate bracket' }).selectOption('overall');
    await page.getByRole('button', { name: 'Auto-populate bracket' }).click();
    await expect(page.getByText('Bracket populated from pool standings')).toBeVisible({
      timeout: 30_000,
    });
    const filled = await readSeating(api, cup.id);
    const seated = seatedIds(filled);
    expect(seated.size, 'eight seated').toBe(8);
    await adminMarks(page, ids, rows, seated, 'after the fill');
    await publicMarks(browser, path, rows, seated, 'after the fill');

    // Ruling 1400: one of the four placed by hand straight into round 2 holds a place too.
    const placed = rows.find((row) => !seated.has(row.entrantId))!;
    await api.ok(
      await api.patch(`bracket-slots/${slotAt(filled, 2, 1).id}`, {
        data: { registrationAId: placed.entrantId },
      }),
    );
    const marked = new Set([...seated, placed.entrantId]);
    // The tab is still open; it shows the placement at its Refresh button (plan Race 4).
    await adminMarks(page, ids, rows, marked, 'placed by hand in round 2', true);
    await publicMarks(browser, path, rows, marked, 'placed by hand in round 2');
  });
});
