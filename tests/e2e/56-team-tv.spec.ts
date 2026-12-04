import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { aScheduledTeamBout } from './_team';
import * as lineUp from './_line-up';
import { bar, clock, halt, primary, staffBase, storedSwap, swapWindow } from './_swap';
import { setSurvivor, tapHit } from './_survivor';

/**
 * The hall TV's team lines (slice 4b), on the real pad and the real server, the TV opened with no
 * login beside the pad (run with E2E_TEAM_TOURNAMENT=1). Lyon (Anna, Ben, Cara) meets Paris
 * (Xavier, Yann, Zoe), both named, in an Event and a Tournament of the test's own, published: the
 * public TV reads a bout only then.
 *
 *   - "together, every 30 seconds": under each on-piste line the TV reads "next: Ben" and "next:
 *     Yann", the leg "Anna 0 – 0 Xavier" and the countdown. Nobody halts at 0:30: the TV reads
 *     "Swap now" while the clock runs, and still at the halt after it (ruling 1251: until the clock
 *     next resumes), whatever the pad answered. The pad's Resume asks the swap; Ben and Yann come
 *     on: the TV counts down to 1:00 and the leg starts again, "Ben 0 – 0 Yann". The hit that
 *     reaches the cap completes the bout: only then does the TV read "who scored", and it shows
 *     "top scorer Ben, 4" under the verdict (ruling 1250). The read has two guards: the line is
 *     drawn under the verdict only (the clock ended), and asks only for a completed bout. No run
 *     here can show a clock ended on a bout not completed: on a cap the server completes the bout
 *     first, then ends its clock (`endClockBestEffort`); on the referee's End it writes the clock
 *     row first and completes the bout just after, a window milliseconds wide that cannot be hit
 *     on purpose. So the second guard is proved by `top-scorer.test.tsx` alone;
 *   - survivor, "each team on its own, 5 points": Anna has taken 3, "Anna 3/5", and Xavier 2,
 *     "Xavier 2/5"; then Xavier has taken 5, so the Paris corner reads "1 of 3 out";
 *   - "one team at a time, every 30 seconds": the countdown names the team whose swap comes first;
 *   - each new line passes axe (review B5), at 1920×1080 and at 1280×720 where `text-stage-club`
 *     is small text: the top scorer, a blue survivor count and the team's name in the countdown
 *     are drawn in the side's tint, which must read at 4.5:1 there (closing review 4b, I1).
 *
 * The words are matched in EN and FR, as `52` does: the viewer's language is its browser's.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** The Events of the test's own: never left published, whatever ends the test. */
const ownEventIds: string[] = [];

/** The deployed web-public host, as in `49`, `52` and `55`. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');

/** Well above the TV's 10-second fallback poll: its live channel usually brings a change sooner. */
const LIVE = { timeout: 20_000 };

/** "together, every 30 seconds" (the pool's bouts are 1:30, `DEFAULT_MATCH_FORMAT_CONFIG`). */
const EVERY_30S = { who: 'together', count: 'seconds', every: 30 } as const;
/** "one team at a time, every 30 seconds": red's swap 1 at 0:30, blue's swap 2 at 1:00. */
const ONE_AT_A_TIME_30S = { who: 'alternating', count: 'seconds', every: 30 } as const;

/** A `club` Event of the test's own, as `52` builds one; kept at once for the clean-up. */
async function anOwnEvent(api: Api, key: string): Promise<{ id: string; slug: string }> {
  const token = Date.now().toString(36);
  const slug = `e2e-${key}-${token}`;
  const event = await api.json<{ id: string }>(
    await api.post(`organizations/${runContext().orgId}/events`, {
      data: {
        name: `E2E TEST (auto) ${key} — ${token}`,
        slug,
        startDate: '2099-07-01',
        endDate: '2099-07-02',
        city: 'Testville',
        country: 'FR',
        eventKind: 'club',
      },
    }),
  );
  ownEventIds.push(event.id);
  return { id: event.id, slug };
}

/**
 * A team bout of a published Tournament in a published Event of the test's own, both teams named,
 * under `teamSwap` (`null`: survivor, set by its own helper). The rule is set before any bout
 * starts, so the bout takes it.
 */
async function aTvBout(
  api: Api,
  key: string,
  teamSwap: typeof EVERY_30S | typeof ONE_AT_A_TIME_30S | null,
) {
  const event = await anOwnEvent(api, key);
  const { tournament, bout } = await aScheduledTeamBout(api, event.id, key);
  const where = { eventId: event.id, tournamentId: tournament.id };
  const seats = (names: string[]) => ({ seats: names, reserves: [] });
  await lineUp.nameTeam(
    api,
    { ...where, teamId: bout.red_team_id! },
    seats(['Anna', 'Ben', 'Cara']),
  );
  await lineUp.nameTeam(
    api,
    { ...where, teamId: bout.blue_team_id! },
    seats(['Xavier', 'Yann', 'Zoe']),
  );
  if (teamSwap) {
    await api.ok(
      await api.patch(`tournaments/${tournament.id}`, {
        data: { rulesetConfig: { matchFormat: { teamSwap } } },
      }),
    );
    expect(await storedSwap(api, tournament.id)).toEqual(teamSwap);
  } else {
    await setSurvivor(api, tournament.id);
  }
  await api.ok(await api.post(`events/${event.id}/publish`, { data: {} }));
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
  return { event, bout };
}

/** The bout on the pad, with a network; Start, "Who starts?" answered Anna and Xavier. */
async function startOnPad(page: Page, matchId: string): Promise<void> {
  await page.goto(`${staffBase()}/matches/${matchId}`);
  await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
  await primary(page).click();
  await expect(lineUp.pickerSides(page), 'both teams are named: both asked').toHaveCount(2);
  await lineUp.answerPicker(page, { red: 'Anna', blue: 'Xavier' });
  await expect(clock(page)).toHaveAttribute('data-status', 'running');
}

/**
 * The bout's TV, with no login, in its own context, on a 1080p screen (the hall TV's, where ruling
 * 1304 was measured). `storageState: undefined` is not redundant: the config gives every context
 * the organiser's session, which a key left out would load (`52`). Ready once its live channel
 * listens to the database ("Subscribed to PostgreSQL" on the TV's topic): the TV polls only while
 * the channel is down, so a change made before the channel listens would not reach it.
 */
async function openTv(browser: Browser, eventSlug: string, matchId: string) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    storageState: undefined,
    viewport: { width: 1920, height: 1080 },
  });
  const tv = await context.newPage();
  const scorerReads: string[] = [];
  tv.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith(`/matches/${matchId}/team-scorers`))
      scorerReads.push(request.url());
  });
  let listening = false;
  tv.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const frame = String(payload);
      if (frame.includes(`match:${matchId}:display`) && frame.includes('Subscribed to PostgreSQL'))
        listening = true;
    }),
  );
  await tv.goto(`${publicBase}/e/${eventSlug}/match/${matchId}/display`, {
    waitUntil: 'domcontentloaded',
  });
  await expect.poll(() => listening, { message: 'the TV’s channel listens', ...LIVE }).toBe(true);
  return { context, tv, scorerReads };
}

const NEXT = (who: string) => new RegExp(`^(next|ensuite)\\s?: ${who}\\b`);
const SWAP_NOW = /^(Swap now|Changement maintenant)$/;
const COUNTDOWN = /^(?:swap in|changement dans) 0:(\d\d)$/;
/** "Lyon: swap in 0:25": a team's name, then its countdown. */
const TEAM_COUNTDOWN = /\S\s?:\s?(?:swap in|changement dans) 0:\d\d$/;
const PAUSED = /^(Paused|En pause)$/;

/** The TV's clock word: its status chip. */
const tvClock = (tv: Page, word: RegExp) => tv.getByText(word, { exact: true });

/** The leg: each side's name, cut on its own, and the score between them. */
async function expectLeg(tv: Page, names: [string, string], score: string, why: string) {
  const leg = tv.getByTestId('tv-leg');
  await expect(leg.locator('.truncate'), why).toHaveText(
    names.map((name) => new RegExp(`^${name}\\b`)),
    LIVE,
  );
  await expect(leg.locator('.tabular-nums'), why).toHaveText(score);
}

/** The seconds the countdown reads; null while it reads anything else. */
async function countdownSeconds(tv: Page): Promise<number | null> {
  const match = COUNTDOWN.exec((await tv.getByTestId('tv-swap').textContent()) ?? '');
  return match ? Number(match[1]) : null;
}

/**
 * Every team line the TV draws now passes axe, in full (the on-piste line, 2b's, with them). The
 * contrast rule must have read some text: a selector that matched nothing would pass in silence.
 * A line whose contrast axe could not decide (an alpha ink it cannot place, clipped text) lands in
 * `incomplete`, not in `violations`: none may (closing review 4b, M5).
 */
async function expectAxeClean(tv: Page): Promise<void> {
  const results = await new AxeBuilder({ page: tv })
    .include('[data-testid^="tv-"]')
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const contrast = results.passes.find((rule) => rule.id === 'color-contrast');
  expect(contrast?.nodes.length ?? 0, 'axe read the lines').toBeGreaterThan(0);
  expect(
    results.violations.map((violation) => [violation.id, violation.nodes.map((n) => n.target)]),
  ).toEqual([]);
  const undecided = results.incomplete.find((rule) => rule.id === 'color-contrast');
  expect(undecided?.nodes.map((n) => n.target) ?? [], 'axe decided every line').toEqual([]);
}

/**
 * The same at 1280×720, where `text-stage-club` (1.25vw) is 16 px: small text, which needs 4.5:1.
 * At 1920 px it is 24 px, large text, which needs 3:1 only (closing review 4b, I1).
 */
async function expectAxeCleanAt720(tv: Page): Promise<void> {
  await tv.setViewportSize({ width: 1280, height: 720 });
  try {
    await expectAxeClean(tv);
  } finally {
    await tv.setViewportSize({ width: 1920, height: 1080 });
  }
}

test.describe('the team lines on the hall TV', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to show a team bout on the TV');

  // As `52`: a context of its own, because a test that times out has its `request` closed before
  // any `finally` of its body runs. Each Event goes back to `test` first, so a refused delete
  // still leaves it off the public site; both steps only warn, and either can run again.
  test.afterAll(async ({ playwright }) => {
    if (ownEventIds.length === 0) return;
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    const api = apiFor(ctx);
    for (const id of ownEventIds.splice(0)) {
      const hidden = await api.patch(`events/${id}`, { data: { eventKind: 'test' } });
      if (!hidden.ok())
        console.warn(`[e2e] could not hide team TV event ${id}: ${hidden.status()}`);
      if (!CLEANUP) continue;
      const res = await api.delete(`events/${id}?mode=hard`);
      if (!res.ok()) console.warn(`[e2e] could not delete team TV event ${id}: ${res.status()}`);
    }
    await ctx.dispose();
  });

  test('every 30 seconds: next, the leg, "Swap now" until the resume, the countdown, the top scorer', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const { event, bout } = await aTvBout(api, 'team-tv', EVERY_30S);
    const { context, tv, scorerReads } = await openTv(browser, event.slug, bout.id);
    try {
      await startOnPad(page, bout.id);

      // ── Who comes next, the leg, the countdown ─────────────────────────────
      await expect(tv.getByTestId('tv-next'), 'the next number on each side').toHaveText(
        [NEXT('Ben'), NEXT('Yann')],
        LIVE,
      );
      await expectLeg(tv, ['Anna', 'Xavier'], '0 – 0', 'the first leg');
      await expect(tv.getByTestId('tv-swap')).toHaveText(COUNTDOWN, LIVE);

      // ── Nobody halts at 0:30: "Swap now" while the clock runs ──────────────
      await expect(tv.getByTestId('tv-swap'), 'past 0:30, the clock running').toHaveText(SWAP_NOW, {
        timeout: 45_000,
      });

      // ── The halt after it: still "Swap now", until the clock resumes ───────
      await halt(page);
      await expect(tvClock(tv, PAUSED), 'the TV reads the halt').toBeVisible(LIVE);
      await expect(tv.getByTestId('tv-swap'), 'ruling 1251: until the next resume').toHaveText(
        SWAP_NOW,
      );
      await tapHit(page, 'red', 1);
      await expectLeg(tv, ['Anna', 'Xavier'], '1 – 0', 'Anna scores at the halt');
      await expect(tv.getByTestId('tv-swap'), 'a hit answers nothing').toHaveText(SWAP_NOW);
      await expectAxeClean(tv);

      // ── The pad's Resume asks the swap: Ben and Yann come on ───────────────
      await primary(page).click();
      await expect(swapWindow(page)).toBeVisible();
      await expect(lineUp.pickerSides(page), 'both teams swap together').toHaveCount(2);
      await swapWindow(page).getByTestId('swap-confirm').click();
      await expect(swapWindow(page)).toHaveCount(0);
      await expect(clock(page)).toHaveAttribute('data-status', 'running');
      await expect(lineUp.onPisteLine(page, 'red')).toContainText('Ben');
      await expect(lineUp.onPisteLine(page, 'blue')).toContainText('Yann');

      // The new pair's stamps alone give this leg, whatever its start rule; `leg.test.ts` holds
      // the start rule ("Anna, Ben with no hit, Anna again", and the reset at the halt).
      await expectLeg(tv, ['Ben', 'Yann'], '0 – 0', 'the leg names the new pair');
      await expect(tv.getByTestId('tv-next')).toHaveText([NEXT('Cara'), NEXT('Zoe')], LIVE);
      // Past 0:30 a countdown to 1:00 reads 0:30 at most; "Swap now" reads none.
      await expect
        .poll(() => countdownSeconds(tv), { ...LIVE, message: 'the countdown to 1:00' })
        .toBeLessThanOrEqual(30);

      // ── The end: "who scored" is read only once the bout is completed ──────
      await halt(page);
      await expect(tvClock(tv, PAUSED)).toBeVisible(LIVE);
      await tapHit(page, 'red', 2);
      await expectLeg(tv, ['Ben', 'Yann'], '2 – 0', 'Ben scores');
      await expect(tv.getByTestId('tv-top-scorer'), 'no top scorer in play').toHaveCount(0);
      expect(scorerReads, 'no "who scored" read while the bout is in play').toEqual([]);

      await tapHit(page, 'red', 2);
      await expect(tvClock(tv, /^(Ended|Terminé)$/), 'the cap completes the bout').toBeVisible(
        LIVE,
      );
      await expect(tv.getByTestId('tv-top-scorer'), 'Lyon only: Paris scored nothing').toHaveText(
        [/^(top scorer|meilleur marqueur) Ben\b.*, 4$/],
        LIVE,
      );
      expect(scorerReads.length, 'read at the completion').toBeGreaterThan(0);
      await expectAxeClean(tv);
      // "top scorer Ben, 4" is bold `text-stage-club`: large text only from about 1494 px wide.
      await expectAxeCleanAt720(tv);
    } finally {
      await context.close();
    }
  });

  test('survivor: "Anna 3/5" and "1 of 3 out"', async ({ page, browser, request }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { event, bout } = await aTvBout(api, 'team-tv-survivor', null);
    const { context, tv } = await openTv(browser, event.slug, bout.id);
    try {
      await startOnPad(page, bout.id);
      await halt(page);
      // Paris takes 3 from Anna; Lyon takes 2 from Xavier: both counts, each in its side's tint.
      for (const value of [2, 1] as const) await tapHit(page, 'blue', value);
      await tapHit(page, 'red', 2);
      await expect(tv.getByTestId('tv-swap'), 'each side its count').toContainText(
        /Anna\b.*3\/5.*Xavier\b.*2\/5/,
        LIVE,
      );
      await expectAxeCleanAt720(tv);

      // Lyon takes 3 more from Xavier, whose number is used up.
      for (const value of [2, 1] as const) await tapHit(page, 'red', value);
      await expect(tv.getByTestId('tv-swap'), "Anna's number").toContainText(/Anna\b.*3\/5/, LIVE);
      await expect(tv.getByTestId('tv-out'), 'the Paris corner alone').toHaveText(
        [/^(1 of 3 out|1 sur 3 éliminés)$/],
        LIVE,
      );
      await expectAxeClean(tv);
    } finally {
      await context.close();
    }
  });

  test('one team at a time: the countdown names the team, in its tint', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { event, bout } = await aTvBout(api, 'team-tv-one-at-a-time', ONE_AT_A_TIME_30S);
    const { context, tv } = await openTv(browser, event.slug, bout.id);
    try {
      await startOnPad(page, bout.id);
      await halt(page);
      // Red's swap 1 comes first: "<red team>: swap in 0:2x", the name cut on its own.
      await expect(tv.getByTestId('tv-swap'), 'one team, named').toHaveText(TEAM_COUNTDOWN, LIVE);
      await expect(tv.getByTestId('tv-swap').locator('.truncate')).toHaveCount(1);
      await expectAxeClean(tv);
      await expectAxeCleanAt720(tv);
    } finally {
      await context.close();
    }
  });
});
