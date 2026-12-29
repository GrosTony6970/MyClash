import { test, expect } from '@playwright/test';
import { runContext } from './_context';
import { apiFor } from './_api';
import { aMatch, readMatch } from './_pad';
import * as lineUp from './_line-up';
import { bar, clock, halt, openOnceOnline, primary } from './_swap';
import { tapHit } from './_survivor';
import * as blind from './_blind';
import * as screens from './_blind-screens';
import { pressClock } from '../pad-press';

/**
 * A blind line-up (slice 5, rulings 1252-1257 and 1306) end to end: the real pad, server, TV and
 * public bout page (run with E2E_TEAM_TOURNAMENT=1). Lyon (Anna 1, Ben 2, Chloé 3; Reserve Dan)
 * declares Chloé, Anna, Dan as number 2; Paris (Xavier 1, Yann 2, Zoé 3) Zoé, Xavier, Yann. Each
 * test is a step of the plan's T15 and names the break that turns it red.
 *
 *   1. The organiser turns the switch on. Between the two Confirms no page request carries Lyon's
 *      team id, a Slot row or a name of its Order (Call 26), the queue holds no `orders` row, the
 *      server no pair; a reload keeps it hidden (the gear line names every member, in no order:
 *      Call 36). The reveal reaches the TV and the anonymous public page (1252).
 *   2. The Start puts Chloé (3) and Zoé (3) on; "Change fighter" and the TV's "next" say Anna, then
 *      Dan as number 2.
 *   3. Two tablets offline: the first pair counts; the second waits in Review, Discard only, and
 *      its tablet then shows the server's pair (1255).
 *   4. Best of 3: round 2 starts with Chloé and Zoé, nobody asked (1256).
 *   5. "Start without orders" with "Who starts?" closed: nothing on the server; confirmed: the skip
 *      goes before its Start, and the organiser's bout page says so (1257, Call 9).
 *   6. A reset after the Start keeps the pair (the door, the TV); "Enter again" until the new Start,
 *      which puts place 1 on again (1306).
 *   7. A result taken back clears a side of the waiting bout, entered again it fills it with the
 *      same team: no pair on the server, the TV, the public page, nor the pad at its next read (Call
 *      23). A bracket of four has no quarter-final: the waiting bout is the final.
 *   8. Paris with no names asks "Who starts?" for Lyon; an individual bout knows no Order.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

test.describe('a blind line-up', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to enter a blind line-up');

  // As `52`: a context of its own, because a test that times out has its `request` closed first.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  // Breaks: the first Order put in `outbox` → step 1 red; a request carrying Lyon's team id at red's
  // Confirm → the wire check red; no Order in `nextOnTv` → "next: Dan" red.
  test('steps 1-2: hidden, revealed, followed', async ({ page, browser, request }) => {
    test.setTimeout(360_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'blind-entry');
    const b = await blind.aBlindBout(api, 'blind-entry', { eventId: event.id, blind: false });
    await blind.publish(api, event.id, b.tournament.id);
    const [lyonId, parisId] = [b.bout.red_team_id!, b.bout.blue_team_id!];
    await blind.switchOn(page, api, event.id, b.tournament.id);
    const lyonSlots = await blind.redSlotIds(api, b.bout.id, blind.LYON_NAMES);
    const lyonOrder = [lyonId, ...lyonSlots, 'Chlo', 'Anna', 'Dan'];
    const { context: tvContext, tv } = await screens.openTv(browser, event.slug, b.bout.id);
    try {
      await blind.openPad(page, b.bout.id);
      const seen = screens.watchRequests(page);
      const posts = lineUp.watchOrdersPosts(page, b.bout.id);
      await pressClock(primary(page));
      await blind.fillOrder(page, blind.redTitle(b), blind.LYON_ORDER);
      // The wire window opens at the first Confirm's tap and closes just before the second's.
      const firstConfirm = await blind.armed(page, 'blind-confirm');
      const confirmedAt = seen.length;
      await firstConfirm.click();
      await expect(page.getByRole('dialog')).toContainText(blind.hiddenWords(b));
      const queued = (await lineUp.queuedRows(page)).filter((row) => row.kind === 'orders');
      expect(queued, 'no `orders` row in the queue').toEqual([]);
      expect(await blind.serverOrders(api, b.bout.id), 'the server holds no pair').toBeNull();

      // A reload at the hidden step: still hidden, and nothing on the page holds the Order.
      await page.reload();
      await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
      await pressClock(primary(page));
      await expect(page.getByRole('dialog')).toContainText(blind.hiddenWords(b));
      expect(await screens.dialogHolds(page, [...lyonSlots, ...blind.LYON_NAMES])).toEqual([]);
      expect(await screens.sequenceShown(page), 'the gear line, in no order').toBe(false);
      await blind.fillParis(page, b, blind.PARIS_ORDER);
      const secondConfirm = await blind.armed(page, 'blind-confirm');
      const between = seen.slice(confirmedAt);
      await secondConfirm.click();
      screens.expectNoneCarries(between, lyonOrder);

      // The reveal: the tablet, the server, the TV, the public page.
      await blind.expectReveal(page, b);
      await expect.poll(() => posts.filter((post) => post.status < 300).length).toBe(1);
      expect(posts.map((post) => post.teamIds)).toEqual([[lyonId, parisId]]);
      const pair = await blind.serverOrders(api, b.bout.id);
      expect(blind.placesOf(pair, lyonId)).toEqual(['3 Chloé', '1 Anna', '2 Dan']);
      expect(blind.placesOf(pair, parisId)).toEqual(['3 Zoé', '1 Xavier', '2 Yann']);
      await screens.expectTvPair(tv);
      const viewer = await screens.openPublic(browser, event.slug, b.bout.id);
      try {
        const lines = viewer.viewer.getByTestId(/^orders-(red|blue)$/);
        await expect(lines).toHaveText([blind.LYON_SEQUENCE, /Zoé.*Xavier.*Yann/], screens.LIVE);
      } finally {
        await viewer.context.close();
      }

      // Step 2: the Start puts place 1 on; "next" follows the Order, on the pad and the TV.
      await blind.tapArmed(page, 'blind-start');
      await expect(clock(page)).toHaveAttribute('data-status', 'running');
      await blind.drained(page);
      await blind.expectPlaceOne(api, b, 'the Start puts place 1 on');
      await halt(page);
      const nextOnTv = tv.getByTestId('tv-next');
      await expect(nextOnTv).toHaveText(
        [screens.NEXT('Anna'), screens.NEXT('Xavier')],
        screens.LIVE,
      );
      for (const [who, after] of Object.entries({ Anna: 'Dan', Dan: 'Chloé' })) {
        // A hit first: a change with no hit since the last one corrects that pick (ruling 1187).
        await tapHit(page, 'red', 1);
        await lineUp.scoringColumn(page, 'red').getByTestId('change-fighter').click();
        const proposed = lineUp.pickerSides(page).getByTestId('who-starts-entry').filter({
          hasText: who,
        });
        await expect(proposed, `proposes ${who}`).toHaveAttribute('aria-checked', 'true');
        await page.getByTestId('who-starts-confirm').click();
        await expect(lineUp.onPisteLine(page, 'red')).toContainText(who);
        await expect(nextOnTv.first()).toHaveText(screens.NEXT(after), screens.LIVE);
      }
      await blind.drained(page);
      const lyonRows = (await lineUp.serverLineups(api, b.bout.id)).filter(
        (row) => row.teamId === lyonId,
      );
      expect(lyonRows.map((row) => [row.turn, row.position, row.teamSlotId])).toEqual([
        [1, 3, lyonSlots[0]],
        [2, 1, lyonSlots[1]],
        [3, 2, lyonSlots[2]],
      ]);
    } finally {
      await tvContext.close();
    }
  });

  // Break: `canSendAgain` true for an `orders` row → a Retry on the held pair, red.
  test('step 3: two tablets offline, the first pair counts', async ({ page, browser, request }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'blind-tablets');
    const other = await browser.newContext({
      storageState: test.info().project.use.storageState,
      ignoreHTTPSErrors: true,
    });
    try {
      const second = await other.newPage();
      for (const tablet of [page, second]) {
        await openOnceOnline(tablet, b.bout.id);
        await tablet.context().setOffline(true);
        await expect(bar(tablet)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
      }
      // The first tablet declares both Orders; the second keeps the Slot order.
      for (const [tablet, red, blue] of [
        [page, blind.LYON_ORDER, blind.PARIS_ORDER],
        [second, {}, {}],
      ] as const) {
        await tablet.getByTestId('blind-orders-button').click();
        await blind.enterPair(tablet, b, red, blue);
        await tablet.getByTestId('blind-close').click();
      }
      const secondPosts = lineUp.watchOrdersPosts(second, b.bout.id);
      await page.context().setOffline(false);
      await blind.drained(page);
      const first = await blind.serverOrders(api, b.bout.id);
      expect(blind.placesOf(first, b.bout.red_team_id)).toEqual(['3 Chloé', '1 Anna', '2 Dan']);

      await other.setOffline(false);
      await blind.drained(second);
      expect(
        secondPosts.map((post) => post.status >= 400),
        'refused once',
      ).toEqual([true]);
      expect(await blind.serverOrders(api, b.bout.id), 'the first pair counts').toEqual(first);
      await second.getByTestId('review-refused').click();
      const held = second.getByTestId('quarantine-row');
      await expect(held).toHaveCount(1);
      await expect(held).toContainText('Declared orders');
      await expect(held).toContainText('already entered on another tablet');
      await expect(held.getByRole('button'), 'Discard only').toHaveText(['Discard']);
      await second.keyboard.press('Escape');
      await expect(second.getByTestId('quarantine-list')).toHaveCount(0);
      await second.getByTestId('blind-orders-button').click();
      await blind.expectReveal(second, b, 'the second tablet shows the server’s pair');
    } finally {
      await other.close();
    }
  });

  // Break: "Who starts?" asked at round 2 → the picker opens, red.
  test('step 4: best of 3, round 2 starts at place 1, nobody asked', async ({ page, request }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'blind-rounds', { bestOf: 3 });
    await blind.openPad(page, b.bout.id);
    await page.getByTestId('blind-orders-button').click();
    await blind.enterPair(page, b, blind.LYON_ORDER, blind.PARIS_ORDER);
    await page.getByTestId('blind-close').click();
    await blind.drained(page);

    // The Start with a pair on the tablet asks nothing.
    await pressClock(primary(page));
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(lineUp.pickerSides(page)).toHaveCount(0);
    await halt(page);
    await tapHit(page, 'red', 1);
    await lineUp.changeFighter(page, 'red', 'Anna');
    await lineUp.changeFighter(page, 'blue', 'Xavier');
    // Lyon takes round 1 at the cap (1 + 2 + 2); "Start round 2" opens it, its clock paused.
    await tapHit(page, 'red', 2);
    await tapHit(page, 'red', 2);
    await page.getByTestId('start-next-round').click();
    await expect(page.getByTestId('start-next-round')).toHaveCount(0, { timeout: 15_000 });
    await expect(lineUp.pickerSides(page), 'round 2 asks nobody').toHaveCount(0);
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Chloé');
    await expect(lineUp.onPisteLine(page, 'blue')).toContainText('Zoé');
    await blind.drained(page);
    expect((await readMatch(api, b.bout.id)).current_round).toBe(2);
    await blind.expectPlaceOne(api, b, 'round 2 at place 1 again');
  });

  // Break: the skip queued at the "Start without orders" tap → a mark with no Start, red.
  test('step 5: "Start without orders", closed then confirmed', async ({ page, request }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'blind-skip');
    const id = b.bout.id;
    await blind.openPad(page, id);
    const posts = lineUp.watchOrdersPosts(page, id);
    const seen = screens.watchRequests(page);
    const startWithout = async () => {
      await pressClock(primary(page));
      await expect(page.getByRole('dialog', { name: blind.redTitle(b) })).toBeVisible();
      await blind.tapArmed(page, 'blind-start-without');
      await expect(lineUp.pickerSides(page), 'the ordinary "Who starts?"').toHaveCount(2);
    };

    await startWithout();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(lineUp.pickerSides(page)).toHaveCount(0);
    // The pad sends whatever its queue holds now: nothing.
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForTimeout(2_000);
    expect(await lineUp.queuedRows(page), 'nothing queued').toEqual([]);
    expect(posts, 'nothing sent').toEqual([]);
    expect(await blind.markOf(api, id)).toEqual(
      expect.objectContaining({ orders_skipped_at: null, status: 'scheduled' }),
    );

    await startWithout();
    await lineUp.answerPicker(page, { red: 'Anna', blue: 'Xavier' });
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await blind.drained(page);
    expect(posts.map((post) => [post.skip, post.status < 300])).toEqual([[true, true]]);
    const paths = seen
      .filter((one) => one.method === 'POST')
      .map((one) => one.url.split('/').pop());
    expect(paths.indexOf('orders'), 'the skip before its Start').toBeLessThan(
      paths.indexOf('clock'),
    );
    const started = await blind.markOf(api, id);
    expect(started.orders_skipped_at, 'the mark').not.toBeNull();
    expect(started.status).not.toBe('scheduled');
    expect(await blind.serverOrders(api, id)).toBeNull();

    const { orgSlug, eventId, baseURL } = runContext();
    await page.goto(`${baseURL}/org/${orgSlug}/events/${eventId}/matches/${id}`);
    await expect(page.getByText('Started without declared orders')).toBeVisible({
      timeout: 30_000,
    });
  });

  // Break: `match_orders` in `RESET_ENTRY_TABLES` → the reset voids the pair, red.
  test('step 6: a reset keeps the pair until the new Start', async ({ page, browser, request }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'blind-reset');
    const b = await blind.aBlindBout(api, 'blind-reset', { eventId: event.id });
    await blind.publish(api, event.id, b.tournament.id);
    const id = b.bout.id;
    await blind.openPad(page, id);
    await pressClock(primary(page));
    await blind.enterPair(page, b, blind.LYON_ORDER, blind.PARIS_ORDER);
    await blind.tapArmed(page, 'blind-start');
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await halt(page);
    await tapHit(page, 'red', 1);
    await lineUp.changeFighter(page, 'red', 'Anna');
    await blind.drained(page);
    const pair = await blind.serverOrders(api, id);
    expect(pair).not.toBeNull();

    await blind.resetOnPad(page);
    await expect.poll(async () => (await lineUp.serverLineups(api, id)).length).toBe(0);
    expect(await blind.serverOrders(api, id), 'the reset keeps the pair').toEqual(pair);
    const { context, tv } = await screens.openTv(browser, event.slug, id);
    try {
      await screens.expectTvPair(tv);
    } finally {
      await context.close();
    }

    await page.getByTestId('blind-orders-button').click();
    await blind.expectReveal(page, b);
    await expect(page.getByTestId('blind-enter-again'), 'until the new Start').toBeVisible();
    await page.getByTestId('blind-close').click();
    await pressClock(primary(page));
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(lineUp.pickerSides(page)).toHaveCount(0);
    await blind.drained(page);
    await blind.expectPlaceOne(api, b, 'the new Start puts place 1 on');
    await expect(page.getByTestId('blind-orders-button'), 'none after it').toHaveCount(0);
  });

  // Break: a read's `null` never written over the kept pair → the pad keeps it, red.
  test('step 7: a side cleared and filled by the same team', async ({ page, browser, request }) => {
    test.setTimeout(360_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'blind-refill');
    const b = await blind.aWaitingFinal(api, event.id);
    const id = b.bout.id;
    // The orders entered early, on the waiting final.
    await blind.openPad(page, id);
    await page.getByTestId('blind-orders-button').click();
    await blind.enterPair(page, b, blind.LYON_ORDER, blind.PARIS_ORDER);
    await page.getByTestId('blind-close').click();
    await blind.drained(page);
    expect(await blind.serverOrders(api, id)).not.toBeNull();

    const { context: tvContext, tv } = await screens.openTv(browser, event.slug, id);
    try {
      await screens.expectTvPair(tv);
      await b.retake();
      expect(await blind.serverOrders(api, id), 'the re-fill voided the pair').toBeNull();
      await expect(tv.getByTestId('tv-order'), 'nor on the TV').toHaveCount(0, screens.LIVE);
    } finally {
      await tvContext.close();
    }
    const viewer = await screens.openPublic(browser, event.slug, id);
    try {
      await expect(viewer.viewer.getByText(b.lyon).first()).toBeVisible({ timeout: 30_000 });
      await expect(viewer.viewer.getByTestId('orders-red'), 'nor the public page').toHaveCount(0);
    } finally {
      await viewer.context.close();
    }

    // The pad's next read of the bout erases the pair it kept: the Start asks blind again.
    await page.reload();
    await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
    await expect.poll(() => screens.keptPair(page, id), { timeout: 30_000 }).toBeNull();
    await expect(page.getByTestId('blind-orders-button')).toHaveText('Enter the orders');
    await pressClock(primary(page));
    await expect(page.getByRole('dialog', { name: blind.redTitle(b) })).toBeVisible();
  });

  // Break: `blindApplies` with one named side (ruling 723 ignored) → the "Orders" button shows, red.
  test('step 8: no names on one side, or an individual bout', async ({ page, request }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const b = await blind.aBlindBout(api, 'blind-nameless', { parisNamed: false });
    await blind.openPad(page, b.bout.id);
    const seen = screens.watchRequests(page);
    await expect(page.getByTestId('blind-orders-button')).toHaveCount(0);
    await pressClock(primary(page));
    await expect(lineUp.pickerSides(page), 'Lyon alone is asked').toHaveCount(1);
    await expect(lineUp.pickerSides(page)).toHaveAttribute('data-corner', 'red');
    await lineUp.answerPicker(page, { red: 'Anna' });
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await blind.drained(page);

    const { matchId } = await aMatch(api, 'blind-individual');
    await blind.openPad(page, matchId);
    await expect(page.getByTestId('blind-orders-button')).toHaveCount(0);
    await pressClock(primary(page));
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await blind.drained(page);
    expect(seen.filter((one) => new URL(one.url).pathname.endsWith('/orders'))).toEqual([]);
  });
});
