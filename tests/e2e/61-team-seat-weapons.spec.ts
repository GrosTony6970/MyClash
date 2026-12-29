import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import * as blind from './_blind';
import * as screens from './_blind-screens';
import * as duels from './_duels';
import * as lineUp from './_line-up';
import * as seats from './_seat-weapons';
import { bar, clock, halt, openOnceOnline, primary } from './_swap';
import { setSurvivor, tapHit } from './_survivor';
import { editTeam, openTeamRulesTab, openTeams } from './_team-rules';
import { pressClock } from '../pad-press';

/**
 * A weapon label per seat (slice 7c; rulings 1225, 1317, 1334, 1282) end to end: the real
 * organiser screens, pad, server and hall TV (run with E2E_TEAM_TOURNAMENT=1). Lyon (Anna 1, Ben
 * 2, Chloé 3; Reserve Dan) meets Paris (Xavier 1, Yann 2, Zoé 3); the list is 1 Longsword, 2
 * Rapier, 3 Sabre. A label decides nothing: each step reads only what a screen shows.
 *
 *   1. Marc opens the Team rules tab: no weapon list is read until he presses "Name a weapon per
 *      seat" (then exactly one read, Call 71); Longsword, None, Sabre saved (a null entry
 *      round-trips), then Rapier for number 2; no save sent the team rules (Call 69).
 *   2. The Teams screen: "Weapon per seat: 1 Longsword · 2 Rapier · 3 Sabre."; Lyon's dialog,
 *      "Fighter 2" shows "Rapier".
 *   3. The pad, online: "Who fights? Duel 1 of 3": Anna, Xavier and Dan (as 1) show "Longsword".
 *   4. No network, the page reloaded onto the tablet's copy: "Who fights? Duel 2 of 3": Ben, Yann
 *      and Dan (as 2) show "Rapier"; duel 2 fought offline; the queue drains back online.
 *   5. The TV after duel 2, Ben still on: Lyon's corner shows "Rapier" under "On piste: Ben", and
 *      at 1920×1080 the corner's lines end on the screen (ruling 1304). A survivor bout then shows
 *      the fullest corner a team bout reaches (label, "next" and "1 of 3 out"): it fits too.
 *   6. A relay, ruling 1282: Dan came on as 1 for Anna, Anna came back, Ben (2) is on: "Change
 *      fighter" lists Dan "as 1" and "Longsword".
 *   7. The blind Order (Call 75): "Number 2" shows "Rapier"; Chloé moved to the top, the first line
 *      "Number 3" shows "Sabre". Close sends nothing.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** A team Pool bout of 3 duels in a published Event of the test's own, Lyon against Paris. */
async function aDuelBoutOnTv(api: Api, key: string) {
  const event = await blind.anOwnEvent(api, key);
  const named = await blind.aBlindBout(api, key, { eventId: event.id, blind: false });
  const b = await seats.lyonAndParis(api, named);
  await duels.setDuels(api, b.tournament.id, duels.duelsOf(3));
  await blind.publish(api, event.id, b.tournament.id);
  return { event, b };
}

/** Step 1: the block closed reads no weapon list; two saves of labels alone. */
async function nameTheWeapons(page: Page, api: Api, eventId: string, tournamentId: string) {
  const seen = seats.watchTab(page, tournamentId);
  await openTeamRulesTab(page, eventId, tournamentId);
  const open = page.getByRole('button', { name: 'Name a weapon per seat', exact: true });
  await expect(open).toBeVisible();
  await page.waitForLoadState('networkidle');
  // The Tournament tab's own read: the page opens on it until the kind is read, then on "Team rules".
  expect(seen.weaponReads, 'the closed block reads no weapon list (Call 71)').toBe(1);
  await open.click();
  await expect.poll(() => seen.weaponReads, { message: 'one read once open' }).toBe(2);
  await seats.pickWeapon(page, 1, 'Longsword');
  await seats.pickWeapon(page, 2, '');
  await seats.pickWeapon(page, 3, 'Sabre');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect
    .poll(() => seats.storedSeatWeapons(api, tournamentId), { message: 'a null round-trips' })
    .toEqual(['Longsword', null, 'Sabre']);
  await seats.pickWeapon(page, 2, 'Rapier');
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await expect.poll(() => seats.storedSeatWeapons(api, tournamentId)).toEqual(seats.LABELS);
  expect(seen.saves, 'labels alone: no teamRules key (Call 69)').toEqual([
    { seatWeapons: ['Longsword', null, 'Sabre'] },
    { seatWeapons: seats.LABELS },
  ]);
  expect(seen.weaponReads, "still the block's one read").toBe(2);
}

/** Step 2: the line above the Teams table, and the seat row in Lyon's dialog. */
async function teamsScreen(page: Page, eventId: string) {
  await openTeams(page, eventId, 'Lyon');
  await expect(page.getByTestId('seat-weapons-line')).toHaveText(
    'Weapon per seat: 1 Longsword · 2 Rapier · 3 Sabre.',
  );
  const dialog = await editTeam(page, 'Lyon');
  const row = dialog.getByTestId('team-seats').locator('li').filter({ hasText: 'Fighter 2' });
  await expect(row.getByTestId('seat-weapon')).toHaveText('Rapier');
  await page.keyboard.press('Escape');
}

/** "Who fights? Duel `n` of 3": the seat-`n` holders and Dan (as `n`) show number `n`'s label. */
async function expectDuelLabels(page: Page, n: number, red: string, blue: string) {
  const label = seats.LABELS[n - 1]!;
  await expect(seats.padWeapon(seats.entryOf(page, 'red', red))).toHaveText(label);
  await expect(seats.padWeapon(seats.entryOf(page, 'blue', blue))).toHaveText(label);
  await seats.expectReserve(page, 'Dan', n, label);
}

test.describe('a weapon label per seat', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to label the seats of a team Tournament');

  // As `57` and `58`: a context of its own, because a test that times out has its `request` closed.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  // Breaks: the tab's body without `seatWeapons` → stored [], step 1 red; `teamTournamentOf`
  // without the field → no line, step 2 red; the summary's select without `seat_weapons` → no
  // label, step 3 red; the kept copy written without the field → step 3 green, step 4 red;
  // `CornerLines` reading "next"'s number → "Sabre", step 5 red.
  test('steps 1-5: the tab, the Teams screen, the pad online and offline, the TV', async ({
    page,
    context,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(480_000);
    const api = apiFor(request);
    const { event, b } = await aDuelBoutOnTv(api, 'seat-weapons');

    await nameTheWeapons(page, api, event.id, b.tournament.id);
    await teamsScreen(page, event.id);

    // Step 3: online, the screen's own read of the bout.
    await openOnceOnline(page, b.bout.id);
    await pressClock(primary(page));
    await expect(duels.picker(page, 'Who fights? Duel 1 of 3')).toBeVisible();
    await expectDuelLabels(page, 1, 'Anna', 'Xavier');
    await duels.confirm(page);
    await duels.fightDuel(page, 'red', 2);
    await duels.duelWonBy(page, 1, 'Lyon');
    await duels.drained(page);

    // Step 4: no network; the label comes from the tablet's copy.
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await seats.reloadOntoTheCopy(page);
    await duels.startDuel(page, 2, 3);
    await expectDuelLabels(page, 2, 'Ben', 'Yann');
    await duels.confirm(page);
    await duels.fightDuel(page, 'red', 3);
    await duels.duelWonBy(page, 2, 'Lyon');
    await context.setOffline(false);
    await duels.drained(page);

    // Step 5: the TV after duel 2, before "Start duel 3": Ben is still on.
    const { context: tvContext, tv } = await screens.openTv(browser, event.slug, b.bout.id);
    try {
      const ben = tv.getByTestId('tv-on-piste').filter({ hasText: 'Ben' });
      await expect(ben, 'Ben is on').toBeVisible(screens.LIVE);
      await expect(ben.locator('xpath=..').getByTestId('tv-seat-weapon')).toHaveText('Rapier');
      await expect(tv.getByTestId('tv-next')).toHaveText(
        [screens.NEXT('Chloé'), screens.NEXT('Zoé')],
        screens.LIVE,
      );
      await tv.screenshot({ path: testInfo.outputPath('tv-1080-duels.png') });
      const bottoms = await seats.cornerBottoms(tv);
      console.log(`[61] duel bout, 1920×1080: ${JSON.stringify(bottoms)}`);
      seats.expectFits(bottoms, 'the duel bout at 1080p');
    } finally {
      await tvContext.close();
    }
  });

  // The fullest corner (review C4): a series of duels takes no swap rule (`swap_with_duels`), so
  // only a relay under survivor shows the label, "next" and "1 of 3 out" on one side at once.
  test('step 5: the fullest corner at 1920×1080, under survivor', async ({
    page,
    browser,
    request,
  }, testInfo) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'seat-weapons-tv');
    const named = await blind.aBlindBout(api, 'seat-weapons-tv', {
      eventId: event.id,
      blind: false,
    });
    const b = await seats.lyonAndParis(api, named);
    await setSurvivor(api, b.tournament.id);
    await seats.setSeatWeapons(api, b.tournament.id);
    await blind.publish(api, event.id, b.tournament.id);
    const { context: tvContext, tv } = await screens.openTv(browser, event.slug, b.bout.id);
    try {
      await blind.openPad(page, b.bout.id);
      await pressClock(primary(page));
      await lineUp.answerPicker(page, { red: 'Anna', blue: 'Xavier' });
      await expect(clock(page)).toHaveAttribute('data-status', 'running');
      await halt(page);
      // As `56`: Paris takes 3 from Anna, then Lyon takes 5 from Xavier, whose number is out.
      for (const value of [2, 1] as const) await tapHit(page, 'blue', value);
      for (const value of [2, 2, 1] as const) await tapHit(page, 'red', value);
      const xavier = tv
        .getByTestId('tv-on-piste')
        .filter({ hasText: 'Xavier' })
        .locator('xpath=..');
      await expect(xavier.getByTestId('tv-out')).toHaveText(/^(1 of 3 out|1 sur 3 éliminés)$/, {
        timeout: 20_000,
      });
      await expect(xavier.getByTestId('tv-seat-weapon')).toHaveText('Longsword');
      await expect(xavier.getByTestId('tv-next')).toHaveText(screens.NEXT('Yann'));
      await tv.screenshot({ path: testInfo.outputPath('tv-1080-survivor.png') });
      const bottoms = await seats.cornerBottoms(tv);
      console.log(`[61] survivor bout, 1920×1080: ${JSON.stringify(bottoms)}`);
      seats.expectFits(bottoms, 'three quiet lines at 1080p');
    } finally {
      await tvContext.close();
    }
  });

  // Break: the label read from `side.number` (the leaving Fighter's) → Dan "Rapier", red.
  test('step 6: a relay, Dan keeps the number he first took and its label', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'seat-weapons-relay', { blind: false });
    await seats.setSeatWeapons(api, b.tournament.id);
    await blind.openPad(page, b.bout.id);
    await pressClock(primary(page));
    await expect(seats.padWeapon(seats.entryOf(page, 'red', 'Anna'))).toHaveText('Longsword');
    await expect(seats.padWeapon(seats.entryOf(page, 'blue', 'Xavier'))).toHaveText('Longsword');
    await lineUp.answerPicker(page, { red: 'Anna', blue: 'Xavier' });
    await halt(page);
    // A hit after each change, so the next change is no correction of it (ruling 1187).
    for (const who of ['Dan', 'Anna', 'Ben']) {
      await lineUp.scoringColumn(page, 'red').getByTestId('change-fighter').click();
      if (who === 'Dan') await seats.expectReserve(page, 'Dan', 1, 'Longsword');
      await lineUp.answerPicker(page, { red: who });
      await expect(lineUp.onPisteLine(page, 'red')).toContainText(who);
      await tapHit(page, 'red', 1);
    }
    await lineUp.scoringColumn(page, 'red').getByTestId('change-fighter').click();
    await seats.expectReserve(page, 'Dan', 1, 'Longsword');
  });

  // Break: the line labelled by its place, not its number → the first line "Longsword", red.
  test('step 7: the blind Order shows each number’s label, and it follows the number', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'seat-weapons-blind');
    await seats.setSeatWeapons(api, b.tournament.id);
    await blind.openPad(page, b.bout.id);
    const posts = lineUp.watchOrdersPosts(page, b.bout.id);
    await page.getByTestId('blind-orders-button').click();
    const dialog = page.getByRole('dialog', { name: blind.redTitle(b) });
    const line = (number: number) => dialog.locator('li').filter({ hasText: `Number ${number}` });
    await expect(line(2).getByTestId('pad-weapon')).toHaveText('Rapier');
    await blind.fillOrder(page, blind.redTitle(b), { moves: ['Chloé', 'Chloé'] });
    const first = dialog.locator('li').first();
    await expect(first).toContainText('Number 3');
    await expect(first.getByTestId('pad-weapon')).toHaveText('Sabre');
    await expect(dialog.getByTestId('pad-weapon')).toHaveText(['Sabre', 'Longsword', 'Rapier']);
    await page.getByTestId('blind-close').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.waitForTimeout(1_000);
    expect(posts, 'Close sends nothing').toEqual([]);
  });
});
