import { test, expect } from '@playwright/test';
import { runContext } from './_context';
import { apiFor } from './_api';
import { TEAM_SIZE, readTeamBracket } from './_team';
import * as lineUp from './_line-up';
import {
  bar,
  changeFighterButton,
  clock,
  openOnceOnline,
  primary,
  queuedExchanges,
  staffBase,
  startWithAnna,
  storedSwap,
} from './_swap';
import {
  aSurvivorBout,
  aSurvivorBracket,
  cleanHits,
  expectGold,
  readBout,
  SURVIVOR,
  tapHit,
} from './_survivor';
import { pressClock } from '../pad-press';

/**
 * Survivor, "each team on its own" (slice 3b), on the real screens against the real server (run
 * with E2E_TEAM_TOURNAMENT=1). The rule is "5 points" and every team has 3 Fighters: a Fighter is
 * used up after 5 points taken, a team with no names is out at 15 taken in total, and the bout
 * ends at once (`team_out`). The operator's 3b stories, as far as a browser reaches them:
 *
 *   - the organiser picks the Survivor card: the count is points, the point cap box goes;
 *   - online, the hit that puts a team out ends the bout `team_out` on the server, and the
 *     bracket advances; the organiser voids that hit, and the bout is back in play;
 *   - ruling 1289 on the wire: an End at 9-3 with time left and nobody out is refused
 *     `time_not_finished`, and the bout stays in play;
 *   - offline, "End match" at 9-3 is refused on the tablet with survivor's own words and nothing
 *     is queued; the hit that puts a team out paints the winner gold, the End is taken, and the
 *     reconnect ends the bout on the server with the same winner;
 *   - online (ruling 1295), the hit that gives Anna her 5th point is sent and not yet in the
 *     list: "Swap due" is lit, and a change to Ben in the gap answers it: once the list lands,
 *     Anna back on the piste is not due.
 *
 * Cards, both teams out on one afterblow and a Reserve's inherited points are unit-tested
 * (`packages/rules`, `apps/web-staff`): a browser adds nothing there.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);

/** The kinds the tablet's queue holds, in order (`press`, `exchange`, …). */
const queuedKinds = async (page: Parameters<typeof lineUp.queuedRows>[0]) =>
  (await lineUp.queuedRows(page)).map((row) => row.kind ?? 'exchange');

test.describe('survivor', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to score a team bout under survivor');

  test('the organiser picks the Survivor card: points only, and the point cap box goes', async ({
    page,
    request,
  }) => {
    test.setTimeout(120_000);
    const api = apiFor(request);
    const { orgSlug, eventId, baseURL } = runContext();
    const token = Date.now().toString(36);
    const tournament = await api.json<{ id: string }>(
      await api.post(`events/${eventId}/tournaments`, {
        data: {
          name: `Team survivor rule ${token}`,
          slug: `team-survivor-rule-${token}`,
          weapon: 'longsword',
          color: 'red',
          entrantKind: 'team',
          teamDefaultSize: TEAM_SIZE,
        },
      }),
    );
    await page.goto(
      `${baseURL}/org/${orgSlug}/events/${eventId}/tournaments/${tournament.id}/settings#match-rules`,
    );
    const rule = page.getByRole('group', { name: 'Swap rule' });
    await expect(rule.getByLabel('Who swaps')).toHaveValue('none', { timeout: 30_000 });
    await expect(page.getByLabel('Point cap')).toHaveCount(1);

    // The Survivor team bout card (wizard plan, decision 8): its rule has one "who", so no select.
    await page.getByRole('radio', { name: /^Survivor/ }).check();
    await expect(rule.getByLabel('Who swaps')).toHaveCount(0);
    await expect(rule.getByLabel('Counted in')).toHaveValue('points');
    await expect(rule.getByLabel('Counted in').locator('option:not([disabled])')).toHaveCount(1);
    await expect(rule.getByLabel('Each fighter may take')).toHaveValue('5');
    await expect(page.getByLabel('Point cap'), 'survivor ends a bout by itself').toHaveCount(0);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect.poll(() => storedSwap(api, tournament.id), { timeout: 20_000 }).toEqual(SURVIVOR);
  });

  test('online, the hit that puts a team out ends the bout and the bracket advances; its void puts the bout back in play', async ({
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { tournamentId, slots } = await aSurvivorBracket(api, 'survivor-bracket');
    const semi = slots.find((slot) => slot.round === 1 && slot.position === 1)!;
    const finalSlot = () =>
      readTeamBracket(api, tournamentId).then((read) =>
        read.find((slot) => slot.round === 2 && slot.position === 1),
      );
    const boutId = semi.matchId!;

    // Blue scores 3, red 14: blue has taken 14 of its 15. Nobody is out: the bout is in play.
    await cleanHits(api, boutId, 'blue', [2, 1]);
    await cleanHits(api, boutId, 'red', [2, 2, 2, 2, 2, 2, 2]);
    const before = await readBout(api, boutId);
    expect(before.status, 'blue has taken 14 of 15: in play').not.toBe('completed');
    expect({ red: before.red_score, blue: before.blue_score }).toEqual({ red: 14, blue: 3 });

    // The crossing hit: blue has taken 16, every Fighter used up. The server ends the bout.
    const [crossing] = await cleanHits(api, boutId, 'red', [2]);
    const ended = await readBout(api, boutId);
    expect({
      status: ended.status,
      endReason: ended.end_reason,
      winner: ended.winner_team_id,
    }).toEqual({ status: 'completed', endReason: 'team_out', winner: semi.redSideId });
    await expect
      .poll(
        async () => {
          const next = await finalSlot();
          return [next?.redSideId, next?.blueSideId];
        },
        { timeout: 20_000, message: 'the winner of the semi-final moves on to the final' },
      )
      .toContain(semi.redSideId);

    // The organiser voids the crossing hit: no team is out any more, nobody fought the final yet,
    // and the Event runs: the bout goes back to the referee (ruling 1297's running case).
    await api.ok(
      await api.patch(`exchanges/${crossing!.id}/void`, { data: { reason: 'e2e video' } }),
    );
    const reopened = await readBout(api, boutId);
    expect({ status: reopened.status, winner: reopened.winner_team_id }).toEqual({
      status: expect.not.stringMatching(/^completed$/),
      winner: null,
    });
    expect({ red: reopened.red_score, blue: reopened.blue_score }).toEqual({ red: 14, blue: 3 });
  });

  test('ruling 1289 on the wire: an End at 9-3 with time left and nobody out is refused', async ({
    request,
  }) => {
    test.setTimeout(120_000);
    const api = apiFor(request);
    const { bout } = await aSurvivorBout(api, 'survivor-end-wire', false);
    await cleanHits(api, bout.id, 'red', [2, 2, 2, 2, 1]);
    await cleanHits(api, bout.id, 'blue', [2, 1]);

    const end = await api.post(`matches/${bout.id}/clock`, { data: { action: 'end' } });
    expect(end.status(), 'an End with time left and nobody out').toBe(400);
    expect(((await end.json()) as { code?: string }).code).toBe('time_not_finished');
    const after = await readBout(api, bout.id);
    expect({ status: after.status, red: after.red_score, blue: after.blue_score }).toEqual({
      status: expect.not.stringMatching(/^completed$/),
      red: 9,
      blue: 3,
    });
    expect(after.end_reason).toBeNull();
  });

  test('offline: the End at 9-3 is refused on the tablet; a team out paints the gold, the End is taken, and the server agrees', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const { bout } = await aSurvivorBout(api, 'survivor-offline', false);

    await openOnceOnline(page, bout.id);
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    // Neither team is named: the Start asks no "Who starts?".
    await pressClock(primary(page));
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await pressClock(primary(page));
    await expect(clock(page)).toHaveAttribute('data-status', 'halted');
    for (const value of [2, 2, 2, 2, 1] as const) await tapHit(page, 'red', value);
    for (const value of [2, 1] as const) await tapHit(page, 'blue', value);
    await expect.poll(() => queuedExchanges(page)).toBe(7);

    // 9-3, time left, nobody out (blue has taken 9 of 15): no "End early?", refused at once.
    const queued = await queuedKinds(page);
    await page.getByTestId('clock-end-button').click();
    await expect(page.getByText('No team is out yet. Keep fighting.')).toBeVisible();
    await expect(page.getByTestId('end-early-confirm')).toHaveCount(0);
    expect(await queuedKinds(page), 'the refused End queues nothing').toEqual(queued);
    await expectGold(page, 'red', false, 'nobody out: no gold');

    await tapHit(page, 'red', 2);
    await tapHit(page, 'red', 2);
    await expectGold(page, 'red', false, 'blue has taken 13: no gold');
    await tapHit(page, 'red', 2);
    await expectGold(page, 'red', true, 'blue has taken 15, every Fighter used up: red is gold');
    await expectGold(page, 'blue', false, 'blue is out');

    await page.getByTestId('clock-end-button').click();
    await expect(page.getByTestId('match-result-overlay')).toBeVisible();
    await expect(page.getByTestId('end-early-confirm')).toHaveCount(0);
    await expect(page.getByTestId('match-result-unconfirmed')).toBeVisible();
    await expect(page.getByTestId('match-result-score')).toHaveText('15 – 3');
    expect((await readBout(api, bout.id)).status, 'nothing reached the server').toBe('scheduled');

    await context.setOffline(false);
    await expect.poll(() => queuedKinds(page), { timeout: 30_000 }).toEqual([]);
    await expect
      .poll(async () => (await readBout(api, bout.id)).status, { timeout: 30_000 })
      .toBe('completed');
    const ended = await readBout(api, bout.id);
    expect({
      red: ended.red_score,
      blue: ended.blue_score,
      endReason: ended.end_reason,
      winner: ended.winner_team_id,
    }).toEqual({ red: 15, blue: 3, endReason: 'team_out', winner: bout.red_team_id });
    await expect(bar(page), 'nothing is held').not.toContainText('NOT RECORDED');
  });

  test.describe('with the network', () => {
    // The page's own requests: with a service worker in charge, `page.route` sees none of them.
    test.use({ serviceWorkers: 'block' });

    test('Anna’s 5th point sent and not yet in the list: "Swap due" is lit, and a change in the gap answers it', async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      const api = apiFor(request);
      const { bout } = await aSurvivorBout(api, 'survivor-sent-gap', true);
      // The bout's list of hits is read again after each send. Held, it keeps the gap open
      // between "the server took the hit" and "the list brings it back" (ruling 1295).
      let holdList = false;
      let letListGo!: () => void;
      const listMayGo = new Promise<void>((resolve) => (letListGo = resolve));
      await page.route(`**/api/v1/matches/${bout.id}/exchanges`, async (route) => {
        if (holdList && route.request().method() === 'GET') await listMayGo;
        await route.continue();
      });

      await page.goto(`${staffBase()}/matches/${bout.id}`);
      await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
      await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
      await startWithAnna(page);
      // Paris (blue) hits Anna twice: she has taken 4 of her 5.
      await tapHit(page, 'blue', 2);
      await tapHit(page, 'blue', 2);
      await expect.poll(() => queuedExchanges(page), { timeout: 15_000 }).toBe(0);
      await expect(page.getByText('Exchanges: 2')).toBeVisible();
      await expect(changeFighterButton(page), 'Anna has taken 4').toHaveText('Change fighter');

      holdList = true;
      await tapHit(page, 'blue', 1);
      await expect.poll(() => queuedExchanges(page), { timeout: 15_000 }).toBe(0);
      await expect(page.getByText('Exchanges: 2'), 'the board waits for the list').toBeVisible();
      await expect(
        changeFighterButton(page),
        'Anna’s 5th point taken, not yet in the list: the cue is lit',
      ).toHaveText('Swap due');

      await lineUp.changeFighter(page, 'red', 'Ben');
      await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
      await expect(changeFighterButton(page), 'a change in the gap answers the swap').toHaveText(
        'Change fighter',
      );

      letListGo();
      await expect(page.getByText('Exchanges: 3'), 'the list brings the hit').toBeVisible({
        timeout: 15_000,
      });
      await expect(changeFighterButton(page), 'the list lands: Ben is on, nothing due').toHaveText(
        'Change fighter',
      );

      // Survivor is due per number on the piste, so Ben (number 2, nothing taken) shows no answer.
      // Anna back on (a used-up Fighter may be picked): her number 1 has taken 5. Answered in the
      // gap, nothing is due; unanswered, the button would read "Swap due" again.
      await lineUp.changeFighter(page, 'red', 'Anna');
      await expect(lineUp.onPisteLine(page, 'red')).toContainText('Anna');
      await expect(
        changeFighterButton(page),
        'Anna back on: the change in the gap answered her swap',
      ).toHaveText('Change fighter');
    });
  });
});
