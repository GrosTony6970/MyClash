import { test, expect } from '@playwright/test';
import { runContext } from './_context';
import { apiFor } from './_api';
import { TEAM_SIZE } from './_team';
import * as lineUp from './_line-up';
import {
  aSwapBout,
  bar,
  blueSwapDue,
  changeFighterButton,
  clock,
  expectCue,
  halt,
  openOnceOnline,
  primary,
  queuedExchanges,
  reloadOffline,
  resumeAsksNothing,
  staffBase,
  startWithAnna,
  storedSwap,
  swapWindow,
  threeEntries,
} from './_swap';
import { pressClock, pressHit } from '../pad-press';

/**
 * The swap rule of a team Tournament (slice 3a), on the real screens against the real server (run
 * with E2E_TEAM_TOURNAMENT=1). The design's slice-3 check: a swap cue fires with no network.
 *
 *   - the organiser saves "both teams together, every 30 seconds" in the wizard, then removes it
 *     on the settings tab; the stored rule is read back through the API each time;
 *   - a team bout under "together, every 3 exchanges": the red team is named (Anna, Ben, Cara),
 *     the blue team is not. With no network, three entries light the cue: the red "Change
 *     fighter" reads "Swap due", the blue side shows "Swap done". Resume asks "Swap due"; "Swap"
 *     puts Ben on. The answer holds at the next halt with no reload, after a reload, and at the
 *     4th entry. The change of fighter reaches the server once;
 *   - "Not now" keeps Anna on, and the answer holds after a reload;
 *   - a Reset and a new Start on the same screen forget the answer: three entries light it again.
 *     "Change fighter" at that halt, with no Resume after it, shows that the screen reads the
 *     answers again after the picker's writes;
 *   - with the network, a Pause inside the Start's round trip: the screen reads the clock below
 *     0:00, and the "no exchange" entered then is sent as 0:00, not held (ruling 1293);
 *   - with the network, the 3rd Exchange the server took and its list has not brought yet keeps
 *     the cue lit, and "Change fighter" answers it (ruling 1294);
 *   - neither team named: the Start asks no "Who starts?", so only the press reads the answers
 *     again; a Reset and a new Start forget them.
 *
 * A time rule would need a 30-second wait; "every 3 exchanges" takes the same paths at once. The
 * window's keyboard and axe are in `tests/a11y/pad-offline-drill.spec.ts`.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);

test.describe('the swap rule', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to score a named team bout');

  test('the organiser saves the rule in the wizard and removes it on the settings tab', async ({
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
          name: `Team swap rule ${token}`,
          slug: `team-swap-rule-${token}`,
          weapon: 'longsword',
          color: 'red',
          entrantKind: 'team',
          teamDefaultSize: TEAM_SIZE,
        },
      }),
    );
    const tournaments = `${baseURL}/org/${orgSlug}/events/${eventId}/tournaments`;

    // `networkidle`: the wizard renders twice while it hydrates (`02-create-tournament.spec.ts`).
    await page.goto(`${tournaments}/new?id=${tournament.id}&step=3`, { waitUntil: 'networkidle' });
    const wizardRule = page.getByRole('group', { name: 'Swap rule' });
    await expect(wizardRule).toHaveCount(1, { timeout: 30_000 });
    await wizardRule.getByLabel('Who swaps').selectOption('together');
    await expect(wizardRule.getByLabel('Counted in')).toHaveValue('seconds');
    await expect(wizardRule.getByLabel('Every')).toHaveValue('30');
    // The last step's button opens the Tournament's settings.
    await page.getByRole('button', { name: 'Finish', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/${tournament.id}/settings`));
    await expect
      .poll(() => storedSwap(api, tournament.id), { timeout: 20_000 })
      .toEqual({ who: 'together', count: 'seconds', every: 30 });

    await page.goto(`${tournaments}/${tournament.id}/settings#match-rules`);
    const tabRule = page.getByRole('group', { name: 'Swap rule' });
    await expect(tabRule.getByLabel('Who swaps')).toHaveValue('together', { timeout: 30_000 });
    await expect(tabRule.getByLabel('Every')).toHaveValue('30');
    await tabRule.getByLabel('Who swaps').selectOption('none');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(() => storedSwap(api, tournament.id), {
        timeout: 20_000,
        message: '"No swap rule" stores no rule at all',
      })
      .toBeUndefined();
  });

  test('with no network the cue lights, "Swap" answers it for good, and a new Start forgets it', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const bout = await aSwapBout(api, 'swap-cue');

    await openOnceOnline(page, bout.id);
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await startWithAnna(page);
    await expectCue(page, false, 'nothing due before the 3rd Exchange');
    await threeEntries(page);
    await expect.poll(() => queuedExchanges(page)).toBe(3);
    await expectCue(page, true, 'with no network, the 3rd Exchange lights the cue');

    // Resume asks: Lyon's list with the next Fighter chosen, Paris's one line.
    await pressClock(primary(page));
    await expect(swapWindow(page)).toBeVisible();
    await expect(clock(page), 'the window presses nothing yet').toHaveAttribute(
      'data-status',
      'halted',
    );
    await expect(lineUp.pickerSides(page)).toHaveCount(1);
    const ben = lineUp.pickerSides(page).getByTestId('who-starts-entry').filter({ hasText: 'Ben' });
    await expect(ben, 'the next Fighter is chosen').toHaveAttribute('aria-checked', 'true');
    await expect(swapWindow(page).getByTestId('swap-due-line')).toHaveAttribute(
      'data-corner',
      'blue',
    );
    await swapWindow(page).getByTestId('swap-confirm').click();
    await expect(swapWindow(page)).toHaveCount(0);
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
    const swapRow = (await lineUp.queuedLineups(page)).find((row) => row.lineup.turn === 2);
    expect(swapRow, 'the change of fighter is queued').toBeDefined();

    // Halt again, with no reload: no cue. (The window's Resume moves the press tick, which reads
    // the answers again anyway: the re-read after the picker's writes is shown further down.)
    await halt(page);
    await expectCue(page, false, 'halt again, with no reload: no "Swap due"');
    await resumeAsksNothing(page, 'halt again, with no reload: Resume asks nothing');
    await halt(page);

    await reloadOffline(page, 'Ben');
    await expectCue(page, false, 'reload offline: no cue');
    await pressHit(lineUp.scoringColumn(page, 'red').getByTestId('clean-hit-button').first());
    await expect(page.getByText('Exchanges: 4')).toBeVisible();
    await expectCue(page, false, 'the 4th Exchange: no cue (the next is at 6)');
    await resumeAsksNothing(page, 'the 4th Exchange: Resume asks nothing');
    await halt(page);

    // The network is back: the change of fighter reaches the server once.
    const posts = lineUp.watchLineupPosts(page, bout.id);
    await context.setOffline(false);
    await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 15_000 });
    await expect
      .poll(async () => (await lineUp.queuedRows(page)).length, { timeout: 30_000 })
      .toBe(0);
    await expect.poll(() => posts.taken(swapRow!.clientUuid).length, 'taken once').toBe(1);
    const lineups = await lineUp.serverLineups(api, bout.id);
    expect(lineups.map((row) => [row.turn, row.name])).toEqual([
      [1, expect.stringContaining('Anna')],
      [2, expect.stringContaining('Ben')],
    ]);
    expect(posts.taken(swapRow!.clientUuid), 'sent once, not again').toHaveLength(1);

    // A Reset (it needs the network) and a new Start on the same screen, with no reload: the
    // Start forgets the answer, so three Exchanges light the cue again.
    await page.getByTestId('open-corrections').click();
    await page.getByTestId('reset-phrase').fill('reset match');
    await page.getByTestId('reset-match').click();
    await expect.poll(async () => (await lineUp.serverLineups(api, bout.id)).length).toBe(0);
    await expect(clock(page)).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await startWithAnna(page);
    await expectCue(page, false, 'the new Start: nothing due yet');
    await threeEntries(page);
    await expectCue(page, true, 'after the Reset and a new Start, the 3rd Exchange lights it');

    // "Change fighter" at this halt, not Resume: Ben confirmed answers the red swap. No press
    // follows, so only the picker's own re-read of the answers puts the red light out.
    await lineUp.changeFighter(page, 'red', 'Ben');
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
    await expect(changeFighterButton(page), 'a change at a halt answers its side').toHaveText(
      'Change fighter',
    );
    await expect(blueSwapDue(page), 'the blue swap is still due').toHaveCount(1);
  });

  test('"Not now" keeps who is on, and the answer holds after a reload with no network', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const bout = await aSwapBout(api, 'swap-not-now');

    await openOnceOnline(page, bout.id);
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await startWithAnna(page);
    await threeEntries(page);
    await expectCue(page, true, 'with no network, the 3rd Exchange lights the cue');

    await pressClock(primary(page));
    await expect(swapWindow(page)).toBeVisible();
    await swapWindow(page).getByTestId('swap-not-now').click();
    await expect(swapWindow(page)).toHaveCount(0);
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await expect(lineUp.onPisteLine(page, 'red'), 'Anna stays on').toContainText('Anna');
    expect(
      (await lineUp.queuedLineups(page)).map((row) => row.lineup.turn),
      '"Not now" writes no change of fighter',
    ).toEqual([1]);
    await halt(page);
    await expectCue(page, false, '"Not now" answered the swap');

    await reloadOffline(page, 'Anna');
    await expectCue(page, false, 'reload offline: no cue');
    await resumeAsksNothing(page, 'reload offline: Resume asks nothing');
  });

  test.describe('with the network', () => {
    // The page's own requests: with a service worker in charge, `page.route` sees none of them.
    test.use({ serviceWorkers: 'block' });

    test('a Pause inside the Start’s round trip: the "no exchange" goes as 0:00, not held', async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      const api = apiFor(request);
      const bout = await aSwapBout(api, 'swap-clock-floor');
      // The Start reaches the server 2 s late, so the server starts the clock 2 s after the
      // tablet's Pause. The Pause waits until the test lets it go: in between, the screen folds
      // the server's Start with the tablet's Pause and reads below 0 (ruling 1293).
      let letPauseGo!: () => void;
      const pauseMayGo = new Promise<void>((resolve) => (letPauseGo = resolve));
      await page.route(`**/api/v1/matches/${bout.id}/clock`, async (route) => {
        const press = route.request();
        if (press.method() === 'POST') {
          const { action } = press.postDataJSON() as { action?: string };
          if (action === 'start') await new Promise((resolve) => setTimeout(resolve, 2_000));
          else await pauseMayGo;
        }
        await route.continue();
      });
      const startAnswered = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().endsWith(`/matches/${bout.id}/clock`) &&
          (response.request().postDataJSON() as { action?: string }).action === 'start',
      );

      await page.goto(`${staffBase()}/matches/${bout.id}`);
      await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
      await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
      await startWithAnna(page);
      await startAnswered;
      await page.getByTestId('no-exchange-button').click();
      await page.getByTestId('no-exchange-reason').first().click();
      await expect
        .poll(async () => {
          const rows = (await lineUp.queuedRows(page)) as Array<{
            type?: string;
            clockTimeMs?: number | null;
          }>;
          return rows.find((row) => row.type === 'no_exchange')?.clockTimeMs;
        }, 'the screen read the "no exchange" below 0:00')
        .toBeLessThan(0);

      letPauseGo();
      const hits = async () =>
        api.json<Array<{ type: string; clock_time_ms: number | null }>>(
          await api.get(`matches/${bout.id}/exchanges`),
        );
      await expect
        .poll(async () => (await hits()).map((hit) => [hit.type, hit.clock_time_ms]), {
          timeout: 30_000,
          message: 'the server took the "no exchange" at 0:00',
        })
        .toEqual([['no_exchange', 0]]);
      await expect.poll(async () => (await lineUp.queuedRows(page)).length).toBe(0);
      await expect(bar(page), 'nothing is held').not.toContainText('NOT RECORDED');
    });

    test('the 3rd Exchange sent and not yet in the list: the cue stays lit, and "Change fighter" answers it', async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      const api = apiFor(request);
      const bout = await aSwapBout(api, 'swap-sent-gap');
      // The bout's list of hits is read again after each send. Held, it keeps the gap open
      // between "the server took the hit" and "the list brings it back" (ruling 1294).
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
      await pressHit(lineUp.scoringColumn(page, 'red').getByTestId('clean-hit-button').first());
      await pressHit(page.getByTestId('double-button'));
      await expect.poll(() => queuedExchanges(page), { timeout: 15_000 }).toBe(0);
      await expect(page.getByText('Exchanges: 2')).toBeVisible();

      holdList = true;
      await page.getByTestId('no-exchange-button').click();
      await page.getByTestId('no-exchange-reason').first().click();
      await expect.poll(() => queuedExchanges(page), { timeout: 15_000 }).toBe(0);
      await expect(page.getByText('Exchanges: 2'), 'the board waits for the list').toBeVisible();
      await expectCue(page, true, 'the 3rd Exchange taken, not yet in the list: the cue is lit');

      await lineUp.changeFighter(page, 'red', 'Ben');
      await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
      await expect(changeFighterButton(page), 'a change in the gap answers its side').toHaveText(
        'Change fighter',
      );
      await expect(blueSwapDue(page), 'the blue swap is still due').toHaveCount(1);

      letListGo();
      await expect(page.getByText('Exchanges: 3'), 'the list brings the hit').toBeVisible({
        timeout: 15_000,
      });
      await expect(changeFighterButton(page), 'the list lands: still answered').toHaveText(
        'Change fighter',
      );
      await expect(blueSwapDue(page)).toHaveCount(1);
    });

    test('neither team named: a Reset and a Start with no "Who starts?" forget the answers', async ({
      page,
      request,
    }) => {
      test.setTimeout(120_000);
      const api = apiFor(request);
      const bout = await aSwapBout(api, 'swap-unnamed', false);
      const swapDue = page.getByTestId('swap-due');
      const startAndHalt = async () => {
        await pressClock(primary(page));
        await expect(clock(page)).toHaveAttribute('data-status', 'running');
        await halt(page);
      };

      await page.goto(`${staffBase()}/matches/${bout.id}`);
      await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
      await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
      await startAndHalt();
      await threeEntries(page);
      await expect(swapDue, 'both teams are due').toHaveCount(2);
      for (const corner of ['red', 'blue'] as const) {
        await lineUp.scoringColumn(page, corner).getByTestId('swap-done').click();
      }
      await expect(swapDue, '"Swap done" answered both').toHaveCount(0);

      // The Start is the only writer of this screen's answers now: no picker reads them again.
      await page.getByTestId('open-corrections').click();
      await page.getByTestId('reset-phrase').fill('reset match');
      await page.getByTestId('reset-match').click();
      await expect(clock(page)).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
      await page.keyboard.press('Escape');
      await startAndHalt();
      await expect(swapDue, 'the new Start: nothing due yet').toHaveCount(0);
      await threeEntries(page);
      await expect(
        swapDue,
        'after the Reset and a new Start, the 3rd Exchange lights both',
      ).toHaveCount(2);
    });
  });
});
