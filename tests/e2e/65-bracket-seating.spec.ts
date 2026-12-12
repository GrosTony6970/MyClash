import { test, expect } from '@playwright/test';
import { apiFor } from './_api';
import { generateBracket, readBracket } from './_bracket';
import { aCupOfSix, aPoolCup, seatedCount, seats, slotOfSeed } from './_bracket-fill';
import {
  holderOfSeed,
  populate,
  readSeating,
  refightPoolBout,
  reseedOnScreen,
  slotAt,
  startAnswer,
  swapSides,
} from './_bracket-seating';
import { runContext } from './_context';
import { withdraw } from './_out-fighters';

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
 * The breaks that turn it red (each on its own image): the reseed's old body in place of the fill
 * (1: "Standard" seats by Registration seed); the re-fill after a Pool bout skipped (1: the swap by
 * hand stays); the bye's `'follow-seed'` dropped (2: round 2 keeps the Fighter who left); the
 * fill's clear of an emptied seed side dropped (3: the bout starts).
 */
const BRACKET_FILL = ['1', 'true', 'yes'].includes(
  (process.env.E2E_BRACKET_FILL ?? '').toLowerCase(),
);

const title = BRACKET_FILL ? 'bracket seating' : 'bracket seating (set E2E_BRACKET_FILL=1 to run)';

const token = () => Date.now().toString(36);

test.describe(title, () => {
  test.skip(
    !BRACKET_FILL,
    'Fights three Pools and fills brackets; opt in with E2E_BRACKET_FILL=1.',
  );

  test('the reseed is a fill: "Standard" seats as the fill, and the re-fill keeps a draw', async ({
    request,
    page,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const { orgSlug, eventId } = runContext();
    const cup = await aPoolCup(api, eventId, token(), 'higher');
    const filled = await readSeating(api, cup.id);
    expect(seatedCount(filled), 'the automatic fill seats eight').toBe(8);

    // 1. "Standard", with Pools: the Pool rank, as the fill.
    await reseedOnScreen(page, cup.id, 'snake');
    const reseeded = await readSeating(api, cup.id);
    expect(seats(reseeded), 'the reseed seats as the fill').toEqual(seats(filled));
    expect(reseeded.seedingDrift?.state).toBe('fresh');
    await page.goto(`/org/${orgSlug}/events/${eventId}/bracket?tournamentId=${cup.id}`);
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
    const cup = await aCupOfSix(api, runContext().eventId, token(), 4);
    await generateBracket(api, cup.id, { phaseType: 'double_elim', seedingStrategy: 'by-rating' });
    await populate(api, cup.id);
    const seedFour = holderOfSeed(await readBracket(api, cup.id), 4);

    // 3. Seed 4's holder withdraws. Double elimination seats only the Fighters still in (ruling
    // 1354), and the three left hold seeds 1 to 3: nobody is left to take seed 4, so it empties.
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
});
