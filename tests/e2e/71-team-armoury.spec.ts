import { randomUUID } from 'node:crypto';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import * as armoury from './_armoury';
import * as blind from './_blind';
import { openPublic } from './_blind-screens';
import * as seats from './_seat-weapons';
import { primary } from './_swap';
import { pressClock } from '../pad-press';

/**
 * The Armoury call (spec "An Armoury call", rulings 1405-1411; armoury plan, Task 3.8), on the
 * real screens against the real server (run with E2E_TEAM_TOURNAMENT=1). An Event of its own, two
 * Pools of two teams of 3 (12 Fighters, all named), a stock of 5 weapons: Longsword 2, Rapier 2,
 * Sabre 1.
 *
 *   1. the picker ticks the bout of each Pool and warns that 7 Fighters will have none;
 *   2. "Roll for everyone" twice: every Fighter has an initiative, no tie stands, the first 5 of
 *      the queue hold the 5 weapons, and the rack reads 0 everywhere;
 *   3. a Fighter's weapon on the tablet's "Who starts?", on the public bout page and in the TV
 *      payload (`GET /matches/:id/display`);
 *   4. "Set by hand" gives a 6th Fighter a Rapier: kept, and the rack reads Rapier -1, in red;
 *   5. "Exchange" swaps two Fighters' weapons on the board, and on the public page after a reload;
 *   6. a press sent with a stale step is refused 409 `armoury_call_moved`.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** Step 1: the picker ticks the bout of each Pool, warns, and starts the call. */
async function startCall(page: Page): Promise<void> {
  await expect(page.getByTestId('picker-short')).toHaveText(
    '12 Fighters, 5 weapons: 7 will have none.',
    { timeout: 30_000 },
  );
  const boxes = page.locator('input[type="checkbox"]');
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await expect(box).toBeChecked();
  await page.getByRole('button', { name: 'Start the call', exact: true }).click();
  await expect(armoury.rows(page)).toHaveCount(12, { timeout: 30_000 });
}

/** Step 2: "Roll for everyone" twice. */
async function rollForEveryone(page: Page): Promise<void> {
  const roll = page.getByRole('button', { name: 'Roll for everyone', exact: true });
  await roll.click();
  await expect
    .poll(async () => (await armoury.rowTexts(page)).filter((r) => r[armoury.INITIATIVE]).length)
    .toBe(12);
  await roll.click();
  await expect
    .poll(async () => (await armoury.rowTexts(page)).filter((r) => r[armoury.WEAPON]).length)
    .toBe(5);
  const board = await armoury.rowTexts(page);
  expect(
    board.map((r) => r[armoury.WEAPON] !== ''),
    'the first 5 of the queue',
  ).toEqual([...Array(5).fill(true), ...Array(7).fill(false)]);
  expect(
    board.filter((r) => r[armoury.FIGHTER]!.endsWith('tied')),
    'no tie stands',
  ).toEqual([]);
  await expect(armoury.rackLines(page)).toHaveText(['Longsword 0', 'Rapier 0', 'Sabre 0']);
  await expect(roll, 'nothing is left to roll').toBeDisabled();
}

/** The public bout page of `matchId` says "`n` · name · weapon" under the team's side. */
async function expectPublicLine(browser: Browser, slug: string, line: PublicLine) {
  const { context, viewer } = await openPublic(browser, slug, line.matchId);
  try {
    await expect(viewer.getByTestId(`match-weapons-${line.corner}`)).toContainText(
      `${line.number} · ${line.name} · ${line.weapon}`,
      { timeout: 30_000 },
    );
  } finally {
    await context.close();
  }
}
interface PublicLine {
  matchId: string;
  corner: 'red' | 'blue';
  number: number;
  name: string;
  weapon: string;
}

/** Step 3: one Fighter's weapon in the TV payload, on the public page and on the tablet. */
async function weaponShown(page: Page, browser: Browser, api: Api, t: armoury.ArmouryTournament) {
  const call = await armoury.readCall(api, t.tournamentId);
  const seat = call.seats.find((s) => s.weapon && s.memberName)!;
  const corner = armoury.cornerOf(t.bouts, seat);
  const display = await api.json<{ matchWeapons?: Record<string, (string | null)[]> }>(
    await api.get(`matches/${seat.matchId}/display`),
  );
  expect(display.matchWeapons?.[corner]?.[seat.number - 1], 'the TV payload').toBe(seat.weapon);
  const line = { ...seat, corner, name: seat.memberName!, weapon: seat.weapon! };
  await expectPublicLine(browser, t.event.slug, line);
  await blind.openPad(page, seat.matchId);
  await pressClock(primary(page));
  const given = seat.memberName!.split(' ')[0]!;
  await expect(seats.padWeapon(seats.entryOf(page, corner, given))).toHaveText(seat.weapon!);
}

test.describe('the Armoury call', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to roll an Armoury call');
  test.afterAll(({ request }) => blind.hideOwnEvents(request, CLEANUP));

  test('steps 1-6: picker, two presses, the weapon shown, set by hand, exchange, stale step', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(360_000);
    const api = apiFor(request);
    const t = await armoury.anArmouryTournament(api, 'armoury');
    await armoury.openArmoury(page, t.event.id);
    await startCall(page);
    await rollForEveryone(page);
    await weaponShown(page, browser, api, t);
    await armoury.openArmoury(page, t.event.id);
    await expect(armoury.rows(page)).toHaveCount(12, { timeout: 30_000 });
    await setBeyondTheStock(page);
    await exchange(page, browser, api, t);
    await staleStep(api, t.tournamentId);
  });

  test('part 2: Fighter by Fighter with a reload between, a typed weapon over the rack, Roll again', async ({
    page,
    request,
  }) => {
    test.setTimeout(360_000);
    const api = apiFor(request);
    const t = await armoury.anArmouryTournament(api, 'armoury-2');
    await armoury.openArmoury(page, t.event.id);
    await startCall(page);
    await fighterByFighter(page, api, t.tournamentId);
    await rollForEveryone(page);
    await typedOverTheRack(page);
    await rollAgain(page, api, t.tournamentId);
  });
});

/** Her words on the board and on the full screen: "Gina (1)". */
const named = (seat: armoury.CallSeat) => `${seat.memberName} (${seat.number})`;

/**
 * Part 2, steps 7-8 (ruling 1409; Review Focus 5): the first Fighter by order rolls on the full
 * screen and her dice's final face is her face on the list; the page is reloaded with the screen
 * still open, and opened again it comes back on the second Fighter by order, who rolls too.
 */
async function fighterByFighter(page: Page, api: Api, tournamentId: string): Promise<void> {
  const call = await armoury.readCall(api, tournamentId);
  const [first, second] = [...call.seats].sort((a, b) => a.order - b.order);
  const face = await rollOnTheScreen(page, first!);
  await page.reload();
  await expect(armoury.rows(page)).toHaveCount(12, { timeout: 30_000 });
  await expect(initiativeOf(page, first!)).toHaveText(face);
  const again = await rollOnTheScreen(page, second!);
  await screen(page).getByRole('button', { name: 'Back to the list', exact: true }).click();
  await expect(screen(page)).toBeHidden();
  await expect(initiativeOf(page, second!)).toHaveText(again);
}

const screen = (page: Page) => page.getByRole('dialog', { name: 'Fighter by Fighter' });
const initiativeOf = (page: Page, seat: armoury.CallSeat) =>
  armoury
    .rows(page)
    .filter({ hasText: named(seat) })
    .locator('td')
    .nth(armoury.INITIATIVE);

/** Opens the full screen on `seat`, presses "Roll", and answers the face the dice stopped on. */
async function rollOnTheScreen(page: Page, seat: armoury.CallSeat): Promise<string> {
  await page.getByRole('button', { name: 'Fighter by Fighter', exact: true }).click();
  await expect(screen(page).getByTestId('roll-fighter')).toHaveText(named(seat));
  await screen(page).getByRole('button', { name: 'Roll', exact: true }).click();
  // The dice turns about a second, then says its face.
  await expect(screen(page).getByTestId('dice-said')).toHaveText(/^\d+$/, { timeout: 15_000 });
  const face = (await screen(page).getByTestId('dice-face').textContent()) ?? '';
  expect(await screen(page).getByTestId('dice-said').textContent()).toBe(face);
  return face;
}

/**
 * Part 2, step 9 (call 6): the 6th of the queue holds none and the rack is empty; the organiser
 * types a Rapier for her. It is kept, and her row says the rack holds fewer.
 */
async function typedOverTheRack(page: Page): Promise<void> {
  const typing = page.getByRole('button', { name: 'Type the dice', exact: true });
  await typing.click();
  const row = armoury.rows(page).nth(5);
  await row.locator('select').selectOption('Rapier');
  await row.getByRole('button', { name: /^Save the weapon of/ }).click();
  await expect(row).toContainText('Rapier: more than the rack holds');
  await expect(armoury.rackLines(page).filter({ hasText: 'Rapier' })).toHaveText('Rapier -1');
  await typing.click();
  await expect(row.locator('td').nth(armoury.WEAPON)).toHaveText('Rapier');
}

/**
 * Part 2, step 10 (ruling 1420): "Roll again" puts her weapon back on the rack first. A Rapier
 * holder rolls from a rack whose every type is at 0 (three Rapiers out of two): refused, she keeps
 * hers. A Longsword holder rolls from a rack of one Longsword: she gets a Longsword.
 */
async function rollAgain(page: Page, api: Api, tournamentId: string): Promise<void> {
  const holding = (weapon: string) =>
    armoury.rows(page).filter({
      has: page.locator(`td:nth-child(${armoury.WEAPON + 1})`, {
        hasText: new RegExp(`^${weapon}$`),
      }),
    });
  const rapier = holding('Rapier').first();
  const rapierName = await rapier.locator('td').nth(armoury.FIGHTER).textContent();
  await rapier.getByRole('button', { name: 'Roll again', exact: true }).click();
  await expect(page.getByText('The rack is empty: this Fighter gets no weapon.')).toBeVisible();
  const herRow = armoury.rows(page).filter({ hasText: rapierName! });
  await expect(herRow.locator('td').nth(armoury.WEAPON)).toHaveText('Rapier');

  // She held a Longsword already: the press shows by the call's step, not by her weapon alone.
  const before = (await armoury.readCall(api, tournamentId)).seen;
  const longsword = holding('Longsword').first();
  const longswordName = await longsword.locator('td').nth(armoury.FIGHTER).textContent();
  await longsword.getByRole('button', { name: 'Roll again', exact: true }).click();
  await expect(page.getByText('The rack is empty: this Fighter gets no weapon.')).toBeHidden();
  await expect
    .poll(async () => (await armoury.readCall(api, tournamentId)).seen)
    .toBeGreaterThan(before);
  const hers = armoury.rows(page).filter({ hasText: longswordName! });
  await expect(hers.locator('td').nth(armoury.WEAPON)).toHaveText('Longsword');
}

/** Step 4: the 6th of the queue holds none; "Set by hand" gives her a Rapier past the stock. */
async function setBeyondTheStock(page: Page): Promise<void> {
  await armoury.correct(page, 5, 'Set by hand', 'Rapier');
  await expect(armoury.rows(page).nth(5).locator('td').nth(armoury.WEAPON)).toHaveText('Rapier');
  const rapier = armoury.rackLines(page).filter({ hasText: 'Rapier' });
  await expect(rapier).toHaveText('Rapier -1');
  await expect(rapier).toHaveClass(/text-danger/);
}

/**
 * Step 5: the 1st of the queue exchanges with the first one holding another weapon. The board
 * swaps both; the public page, loaded after, shows the 1st's new weapon.
 */
async function exchange(page: Page, browser: Browser, api: Api, t: armoury.ArmouryTournament) {
  const { FIGHTER, TEAM, WEAPON } = armoury;
  const board = await armoury.rowTexts(page);
  const first = board[0]!;
  const other = board.find((r) => r[WEAPON] && r[WEAPON] !== first[WEAPON])!;
  await armoury.correct(
    page,
    0,
    'Exchange',
    `${other[FIGHTER]} · ${other[TEAM]} · ${other[WEAPON]}`,
  );
  const weaponOf = (r: string[]) =>
    armoury.rows(page).filter({ hasText: r[FIGHTER]! }).locator('td').nth(WEAPON);
  await expect(weaponOf(first)).toHaveText(other[WEAPON]!);
  await expect(weaponOf(other)).toHaveText(first[WEAPON]!);
  // Her seat on the server: her name opens her Fighter cell, "Anna Lu… (1)".
  const call = await armoury.readCall(api, t.tournamentId);
  const her = call.seats.find((s) => s.memberName && first[FIGHTER]!.startsWith(s.memberName))!;
  expect(her.weapon).toBe(other[WEAPON]);
  await expectPublicLine(browser, t.event.slug, {
    ...her,
    corner: armoury.cornerOf(t.bouts, her),
    name: her.memberName!,
    weapon: her.weapon!,
  });
}

/** Step 6: a press sent with the step before the last one is refused: the call has moved. */
async function staleStep(api: Api, tournamentId: string): Promise<void> {
  const call = await armoury.readCall(api, tournamentId);
  const held = call.seats.find((s) => s.weapon)!;
  const seat = { matchId: held.matchId, teamId: held.teamId, number: held.number };
  const stale = await api.post(`tournaments/${tournamentId}/armoury/calls/${call.id}/rolls`, {
    data: {
      clientUuid: randomUUID(),
      seen: call.seen - 1,
      action: { kind: 'weapon', seats: [seat] },
    },
  });
  expect(stale.status()).toBe(409);
  expect(((await stale.json()) as { code?: string }).code).toBe('armoury_call_moved');
}
