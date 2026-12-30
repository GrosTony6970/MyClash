import { test, expect, type Browser, type Page } from '@playwright/test';
import { openPenalties } from '../pad-penalties';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import * as blind from './_blind';
import * as screens from './_blind-screens';
import * as duels from './_duels';
import * as lineUp from './_line-up';
import { bar, clock, primary } from './_swap';
import { pressClock } from '../pad-press';

/**
 * A series of duels (slice 6, rulings 1238-1245 and 1308-1310) end to end: the real organiser
 * screen, pad, server, hall TV and public pages (run with E2E_TEAM_TOURNAMENT=1). Lyon (Anna 1,
 * Ben 2, Chloé 3; Reserve Dan) meets Paris (Xavier 1, Yann 2, Zoé 3). Each test is a step of the
 * plan's B12 and names the break that turns it red; each break is proved on its own image.
 *
 *   1. Marc turns duels on, 3 per phase, the Pools fighting all, the bracket stopping.
 *   2. A Pool bout: "Who fights? Duel 1 of 3", Anna and Xavier chosen; Anna 5–2, "Duel 1: Lyon";
 *      "Start duel 2", Anna "fought duel 1" and not pickable; Ben 5–3, Lyon leads 2–0 and the
 *      tablet still offers "Start duel 3" (a Pool fights every duel); Chloé 4–5. Lyon wins 2
 *      duels to 1, 14–10 on points.
 *   3. The hall TV: "next: Ben" during duel 1; "Duel 2 of 3 · 1–0" and the strip "1 Anna 5–2
 *      Xavier" during duel 2.
 *   4. The public bout page lists the three duels once the bout is over.
 *   5. The Pool standings: Lyon 14 scored, 10 conceded.
 *   6. A bracket bout of 4 duels at 2–2: "Start the extra duel", and Anna, who fought, may fight it.
 *   7. "Duel lost" at 3–3 with no network: the tablet closes duel 2 for Paris; online, the server
 *      agrees.
 *   8. "Wrong Fighter": Ben confirmed, Chloé on; the first hit still names Ben, and Ben is offered
 *      for duel 3.
 *   9. Ben's card in duel 2 is a first offence after Anna's in duel 1: the tablet prices it yellow
 *      with no network, and the server agrees.
 *  10. An individual best-of-3 bout: "Round 2/3", "Start round 3", its last round's points on the
 *      Pool list (the anti-goal).
 *
 * Axe reads the duel pill and the duel lines while a duel runs and once the bout is over, on the
 * TV, the public bout page and a list (no browser spec had seeded a duel bout before: B10c review).
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());
const { duelWonBy, openAnonymous } = duels;

/** Steps 2 and 3, duel 1: asked, chosen, fought; the TV names who fights next. */
async function poolBoutToDuelTwo(page: Page, tv: Page, b: blind.BlindBout) {
  await blind.openPad(page, b.bout.id);
  await duels.startFirstDuel(page, 3);
  await duels.confirm(page);
  await expect(tv.getByTestId('tv-next'), 'step 3: next during duel 1').toHaveText(
    [screens.NEXT('Ben'), screens.NEXT('Yann')],
    screens.LIVE,
  );
  await duels.fightDuel(page, 'red', 2);
  await duelWonBy(page, 1, b.lyon);
  await duels.startDuel(page, 2, 3);
  await duels.expectFought(page, 'red', 'Anna', 1);
  await duels.expectFought(page, 'blue', 'Xavier', 1);
  await duels.expectChosen(page, 'Ben', 'Yann', 'seat 2 against seat 2');
  await duels.confirm(page);
  await expect(duels.roundChip(page)).toHaveText(/^Duel 2 of 3/);
}

/** Step 3, and axe on every screen of a running duel: the TV, the public bout page, the live list. */
async function runningDuelScreens(browser: Browser, tv: Page, slug: string, matchId: string) {
  await expect(tv.getByTestId('duel-pill'), 'step 3: the pill').toHaveText(
    duels.PILL(2, 3, 1, 0),
    screens.LIVE,
  );
  await expect(tv.getByTestId('tv-duel'), 'step 3: the strip').toHaveText(
    [duels.DUEL_LINE(1, 'Anna', '5–2', 'Xavier')],
    screens.LIVE,
  );
  const lines = '[data-testid="duel-pill"], [data-testid="tv-duel"]';
  await duels.expectAxeClean(tv, lines, 'the TV while duel 2 runs');
  for (const path of [`/e/${slug}/match/${matchId}`, `/e/${slug}/live`]) {
    const { context, viewer } = await openAnonymous(browser, path);
    try {
      await expect(viewer.getByTestId('duel-pill'), path).toHaveText(
        duels.PILL(2, 3, 1, 0),
        screens.LIVE,
      );
      await duels.expectAxeClean(viewer, '[data-testid="duel-pill"]', `${path}, duel 2 running`);
    } finally {
      await context.close();
    }
  }
}

/** Steps 2 and 3 to the end: duel 2 for Lyon, a Pool still fights duel 3, Lyon wins 2–1. */
async function poolBoutToTheEnd(page: Page, api: Api, tv: Page, b: blind.BlindBout) {
  await duels.fightDuel(page, 'red', 3);
  await duelWonBy(page, 2, b.lyon);
  await expect(duels.roundChip(page), 'Lyon leads 2 duels to 0').toContainText('2–0');
  await duels.startDuel(page, 3, 3);
  await duels.expectChosen(page, 'Chloé', 'Zoé', 'seat 3 against seat 3');
  await duels.confirm(page);
  await expect(tv.getByTestId('tv-duel'), 'the strip during duel 3').toHaveText(
    [duels.DUEL_LINE(1, 'Anna', '5–2', 'Xavier'), duels.DUEL_LINE(2, 'Ben', '5–3', 'Yann')],
    screens.LIVE,
  );
  await duels.fightDuel(page, 'blue', 4);
  await expect(page.getByTestId('match-result-overlay')).toBeVisible({ timeout: 15_000 });
  const result = async () => {
    const row = await duels.readBout(api, b.bout.id);
    return [row.status, row.winner_team_id, row.red_round_wins, row.blue_round_wins];
  };
  await expect
    .poll(result, { timeout: 30_000, message: 'Lyon wins 2 duels to 1' })
    .toEqual(['completed', b.bout.red_team_id, 2, 1]);
  // The bout over, the TV shows its verdict (the duels won) and who scored, no strip.
  await expect(tv.getByTestId('tv-top-scorer'), 'who scored, each team').toHaveCount(
    2,
    screens.LIVE,
  );
  await duels.expectAxeClean(tv, '[data-testid="tv-top-scorer"]', 'the TV, the bout over');
}

test.describe('a series of duels', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to fight a series of duels');

  // As `57`: a context of its own, because a test that times out has its `request` closed first.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  // Breaks: `teamDuels` out of the settings DTO (B11b) → step 1 red; B2b's duel occasion back to
  // `{ kind: 'start' }` → nobody asked at "Start duel 2", red; the pad's one series verdict
  // (`seriesVerdict`, B5 and B13) reading a best-of of the duel count → the bout decided at 2–0,
  // no "Start duel 3", red; B8's `CentreLines` without the strip → step 3 red; B9's list not
  // mounted in `who-scored.tsx` → step 4 red. Step 5 has no 6b break: 6a's owner
  // (`seriesPoints`, T8) holds it, read here end to end, from the API and on the public standings.
  test('steps 1-5: the switch, a Pool bout of three duels, the TV, the public page, the standings', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(480_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'duels-pool');
    const b = await blind.aBlindBout(api, 'duels-pool', { eventId: event.id, blind: false });
    await duels.onAPiste(api, event.id, b.tournament.id, b.bout.id);
    await blind.publish(api, event.id, b.tournament.id);

    // Step 1: Marc turns duels on, before any bout starts.
    await duels.switchOn(page, api, event.id, b.tournament.id);

    const { context: tvContext, tv } = await screens.openTv(browser, event.slug, b.bout.id);
    try {
      await poolBoutToDuelTwo(page, tv, b);
      await runningDuelScreens(browser, tv, event.slug, b.bout.id);
      await poolBoutToTheEnd(page, api, tv, b);
    } finally {
      await tvContext.close();
    }

    // Step 4: the public bout page lists the three duels.
    const bout = await openAnonymous(browser, `/e/${event.slug}/match/${b.bout.id}`);
    try {
      await expect(bout.viewer.getByTestId('bout-duel'), 'every duel, in order').toHaveText(
        [
          duels.DUEL_LINE(1, 'Anna', '5–2', 'Xavier'),
          duels.DUEL_LINE(2, 'Ben', '5–3', 'Yann'),
          duels.DUEL_LINE(3, 'Chloé', '4–5', 'Zoé'),
        ],
        screens.LIVE,
      );
      await duels.expectAxeClean(bout.viewer, '[data-testid="bout-duel"]', 'the bout page, over');
    } finally {
      await bout.context.close();
    }

    // Step 5: the Pool standings count every duel's points (6a's `seriesPoints`).
    expect(await duels.pointsOf(api, b.tournament.id, b.bout.red_team_id!)).toEqual({
      scored: 14,
      conceded: 10,
    });
    const where = { eventSlug: event.slug, tournamentId: b.tournament.id, side: b.lyon };
    await duels.expectStandingsPoints(browser, api, where, ['14', '10']);
    // A list prints a finished duel bout's duels won (call 37), and passes axe.
    await duels.expectPoolRow(browser, api, where, ['2', '1'], true);
  });

  // Break: `foughtIn` answering in the extra duel (B1b) → Anna not pickable, red.
  test('step 6: a bracket bout of 4 duels at 2–2 offers the extra duel to any member', async ({
    page,
    request,
  }) => {
    test.setTimeout(360_000);
    const api = apiFor(request);
    const matchId = await duels.aBracketDuelBout(api, 'duels-extra');
    await blind.openPad(page, matchId);
    await duels.startFirstDuel(page, 4);
    await duels.confirm(page);
    await duels.fightDuel(page, 'red', 0);
    const rest: Array<[number, lineUp.Corner, string, string]> = [
      [2, 'blue', 'Ben', 'Yann'],
      [3, 'red', 'Chloé', 'Zoé'],
      // No seat 4: each team's Reserve, who has not fought.
      [4, 'blue', 'Dan', 'Will'],
    ];
    for (const [n, winner, red, blue] of rest) {
      await duels.startDuel(page, n, 4);
      await lineUp.answerPicker(page, { red, blue });
      await duels.fightDuel(page, winner, 0);
    }
    await expect(duels.roundChip(page), 'level, 2 duels each').toContainText('2–2');
    await duels.startDuel(page, 'extra', 4);
    await duels.expectOffered(page, 'red', 'Anna', 'ruling 1308: any member, one who fought too');
    await duels.expectOffered(page, 'blue', 'Xavier', 'the same for Paris');
  });

  // Break: B4's `roundPressBody` without `lost` → the server takes a plain "End round" on a level
  // board and refuses it (`refuseLevelRound`): the duel stays open there, red at "the server agrees".
  test('step 7: "Duel lost" at 3–3 with no network; online, the server agrees', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await duels.aPoolDuelBout(api, 'duels-lost');
    await blind.openPad(page, b.bout.id);
    await duels.startFirstDuel(page, 3);
    await duels.confirm(page);
    await duels.fightDuel(page, 'red', 0);
    await duels.startDuel(page, 2, 3);
    await duels.confirm(page);
    await duels.atAHalt(page);
    await duels.score(page, 'red', 3);
    await duels.score(page, 'blue', 3);
    await duels.drained(page);

    // Ben is hurt at 3–3: Lyon loses duel 2, with no network.
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await lineUp.scoringColumn(page, 'red').getByTestId('duel-lost').click();
    await page.getByTestId('duel-lost-confirm').click();
    await duelWonBy(page, 2, b.paris);
    expect((await duels.readBout(api, b.bout.id)).blue_round_wins, 'nothing sent yet').toBe(0);

    await context.setOffline(false);
    const duelTwo = async () => {
      const row = await duels.readBout(api, b.bout.id);
      return { won: [row.red_round_wins, row.blue_round_wins], duel: row.rounds_json?.[1] };
    };
    await expect.poll(duelTwo, { timeout: 30_000, message: 'the server agrees' }).toEqual({
      won: [1, 1],
      duel: expect.objectContaining({ redScore: 3, blueScore: 3, winnerColor: 'blue' }),
    });
  });

  // Break: B3's pick written with no duel → Ben counted as fighting duel 2, not offered, red.
  test('step 8: "Wrong Fighter" puts Chloé on; the first hit still names Ben, offered for duel 3', async ({
    page,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await duels.aPoolDuelBout(api, 'duels-wrong');
    await blind.openPad(page, b.bout.id);
    await duels.startFirstDuel(page, 3);
    await duels.confirm(page);
    await duels.fightDuel(page, 'red', 0);
    await duels.startDuel(page, 2, 3);
    await duels.confirm(page);
    await duels.atAHalt(page);
    // The first hit of duel 2, with Ben confirmed; then the official sees Chloé on the piste.
    await duels.score(page, 'red', 1);
    await lineUp.scoringColumn(page, 'red').getByTestId('change-fighter').click();
    await expect(duels.picker(page, `Wrong Fighter · ${b.lyon} · duel 2`)).toBeVisible();
    await lineUp.answerPicker(page, { red: 'Chloé' });
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Chloé');
    await duels.score(page, 'red', 4);
    await duels.startDuel(page, 3, 3);
    await duels.expectFought(page, 'red', 'Chloé', 2);
    await duels.expectOffered(page, 'red', 'Ben', 'Ben did not fight duel 2 after all');
    await duels.confirm(page);
    await duels.drained(page);

    const lineups = await api.json<lineUp.ServerLineup[]>(
      await api.get(`matches/${b.bout.id}/lineups`),
    );
    const ben = lineups.find((row) => row.name?.includes('Ben'))?.teamSlotId;
    const hits = await lineUp.serverHits(api, b.bout.id);
    // Duel 1 is Anna's three hits; duel 2's first is the fourth (ruling 1178: a stamp stays).
    expect(ben, 'Ben has a member row').toBeTruthy();
    expect(hits[3]?.red_team_slot_id, 'the first hit of duel 2 names Ben').toBe(ben);
  });

  // Breaks: B6's pricer keyed by `sideId` → Ben's queued card priced as a second team offence,
  // the provisional delta red; the card button counting every card of the team for the Fighter
  // on now (`resolveCard` past `cardKeyNow`) → the button not yellow, red. The server's half is
  // 6a's (T7) and stays green under both.
  test('step 9: Ben’s card in duel 2 is a first offence, on the tablet with no network', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await duels.aPoolDuelBout(api, 'duels-cards');
    const entryId = await duels.ladderEntry(api, b.bout.id);
    const redColumn = lineUp.scoringColumn(page, 'red');
    const card = () =>
      redColumn.locator(`[data-testid="penalty-entry-button"][data-entry-id="${entryId}"]`);
    await blind.openPad(page, b.bout.id);
    await duels.startFirstDuel(page, 3);
    await duels.confirm(page);
    await duels.atAHalt(page);
    await openPenalties(redColumn);
    await card().click(); // Anna's first offence, yellow
    await Promise.all([duels.drained(page), page.waitForTimeout(600)]); // the hits ignore a tap at first
    expect(await duels.serverCards(api, b.bout.id)).toEqual(['yellow']);
    await duels.fightDuel(page, 'red', 0);
    await duels.startDuel(page, 2, 3);
    await duels.confirm(page);
    // Duel 2 open and sent, the tablet reads the bout again, then loses the network. The reload
    // is what puts Anna's sent card among the pad's priors (the server's, with her Fighter key):
    // without it no prior is there, and even a pricer that counts by team prices Ben's card
    // yellow, so neither break could turn this step red. Keep it. The wait before it is for the
    // queue: a reload while the break is still on screen can drop the pick and the Start that
    // Confirm writes after the picker closes (reload diagnosis of B12; older than 6b, by design:
    // the screen shows nothing as done before it is written).
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
    await duels.drained(page);
    await page.reload();
    await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });

    await openPenalties(redColumn);
    await expect(card().locator('span.bg-yellow-500'), 'the button says yellow').toHaveCount(1);
    await card().click();
    const provisional = redColumn.getByTestId('provisional-score');
    await expect(provisional).toHaveAttribute('data-queued-cards', '1', { timeout: 15_000 });
    await expect(provisional).toHaveAttribute('data-unpriced-cards', '0');
    await expect(provisional, 'a yellow costs nothing').toHaveAttribute(
      'data-provisional-delta',
      '0',
    );
    expect(await duels.serverCards(api, b.bout.id), 'nothing sent yet').toEqual(['yellow']);

    await context.setOffline(false);
    await duels.drained(page);
    expect(await duels.serverCards(api, b.bout.id), 'the server agrees').toEqual([
      'yellow',
      'yellow',
    ]);
  });

  // Break: B7's word choice on `runsRounds(plan)` in place of `plan.duels` → "Duel 2 of 3", red.
  test('step 10: an individual best-of-3 bout reads rounds, and its Pool list its last round', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'duels-best-of');
    const bout = await duels.anIndividualBestOfBout(api, event.id, 'duels-best-of');
    await blind.publish(api, event.id, bout.tournamentId);
    await blind.openPad(page, bout.matchId);
    await pressClock(primary(page));
    await expect(duels.roundChip(page)).toHaveText(/^Round 1\/3/);
    // The settle point: the Start has run (a picker would hold the clock), so "nobody asked" can
    // go red. Checked at the tap, it passed before any picker could open.
    await expect(clock(page), 'the Start ran').toHaveAttribute('data-status', 'running', {
      timeout: 15_000,
    });
    await expect(lineUp.pickerSides(page), 'nobody asked: no team').toHaveCount(0);
    for (const [n, winner] of [
      [2, 'red'],
      [3, 'blue'],
    ] as const) {
      await duels.fightDuel(page, winner, 0);
      const start = page.getByTestId('start-next-round');
      await expect(start).toHaveText(`Start round ${n} →`, { timeout: 15_000 });
      await start.click();
      await expect(duels.roundChip(page), 'the individual bout counts rounds').toHaveText(
        new RegExp(`^Round ${n}/3`),
      );
    }
    await duels.fightDuel(page, 'red', 3);
    await expect(page.getByTestId('match-result-overlay')).toBeVisible({ timeout: 15_000 });
    await duels.drained(page);
    // The anti-goal: a best-of bout's list prints its last round's points, as before slice 6.
    const where = { eventSlug: event.slug, tournamentId: bout.tournamentId };
    await duels.expectPoolRow(browser, api, where, ['5', '3'], false);
  });
});
