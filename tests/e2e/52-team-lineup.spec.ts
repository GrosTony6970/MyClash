import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import {
  aScheduledTeamBout,
  createTeamPoolTournament,
  generateTeamBracket,
  playTeamPools,
  type Team,
} from './_team';
import * as lineUp from './_line-up';

/**
 * Who is on the piste in a team bout (slice 2b), on the real pad against the real server (run
 * with E2E_TEAM_TOURNAMENT=1). The design's slice-2 checks:
 *
 *   - a bout between a named team and a team with no names asks "Who starts?" for the named side
 *     only, and stamps that side only; a Reserve who comes on takes the leaving Fighter's number
 *     (2), so the hits before and after point at two Persons with one number; after the pad's
 *     Reset the next Start asks again (the server's voids; ruling 1203's case of a list read that
 *     fails after the Reset is proved by the unit tests, `useLineups.test.ts`);
 *   - two tablets change the same turn: the later tap wins, whatever reaches the server first;
 *   - the public live page of the bout, read with no login on an Event and a Tournament of the
 *     test's own (both published), names who is on under the team, follows a change by its live
 *     channel (a lone re-read of the line-ups, not the poll), and names nobody once the bout is
 *     completed;
 *   - a line-up refused because a re-fill moved its team out of the bout sits in the inbox with
 *     its reason, while the next hit is sent (ruling 1192).
 *
 * `06-offline-sync.spec.ts` and `40-offline-bout.spec.ts` prove the same rows with no network.
 *
 * Not here: "a lost Start is still repaired after a line-up row". A lost Start is a Start whose
 * timeline row was saved and whose bout write was not; no door of the API leaves a bout in that
 * state, so a spec through the API cannot make one, and the clock read it could check filters the
 * timeline to clock rows. It is proved on an isolated stack, with the loss made in the database.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** The Events of the test's own (`anOwnEvent`): never left published, whatever ends the test. */
const ownEventIds: string[] = [];

const staffBase = () =>
  (process.env.E2E_STAFF_URL ?? `${runContext().baseURL}/staff`).replace(/\/$/, '');
/** The deployed web-public host. Sibling of `E2E_PUBLIC_URL` in `15` and `49`. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');

const primary = (page: Page) => page.getByTestId('clock-primary-button');
const clock = (page: Page) => page.getByTestId('clock-status');
const bar = (page: Page) => page.getByTestId('network-bar');
const hitOf = (page: Page, corner: lineUp.Corner) =>
  lineUp.scoringColumn(page, corner).getByTestId('clean-hit-button').first();

/** The bout opened on the pad with a network: its copy and its members are on the tablet. */
async function openPad(page: Page, matchId: string): Promise<void> {
  await page.goto(`${staffBase()}/matches/${matchId}`);
  await expect(bar(page)).toHaveAttribute('data-network', 'online', { timeout: 30_000 });
  await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
}

/** Start through "Who starts?" for the red side alone, then Pause. */
async function startWith(page: Page, who: string): Promise<void> {
  await primary(page).click();
  await expect(lineUp.pickerSides(page), 'asked for the named side only').toHaveCount(1);
  await expect(lineUp.pickerSides(page)).toHaveAttribute('data-corner', 'red');
  await lineUp.answerPicker(page, { red: who });
  await expect(clock(page)).toHaveAttribute('data-status', 'running');
  await primary(page).click();
  await expect(clock(page)).toHaveAttribute('data-status', 'halted');
}

const drained = (page: Page) =>
  expect.poll(async () => (await lineUp.queuedRows(page)).length, { timeout: 30_000 }).toBe(0);

/**
 * A team bout, its red team named: Anna, Ben and Cara on the seats, Dora a Reserve. In the run's
 * Event unless `eventId` names another.
 */
async function aNamedBout(api: Api, key: string, eventId = runContext().eventId) {
  const { tournament, bout } = await aScheduledTeamBout(api, eventId, key);
  const where = { eventId, tournamentId: tournament.id, teamId: bout.red_team_id! };
  await lineUp.nameTeam(api, where, { seats: ['Anna', 'Ben', 'Cara'], reserves: ['Dora'] });
  return { tournament, bout };
}

/**
 * A `club` Event of the test's own, as `43` builds one: public once published, silent on
 * publish. Never the run's Event: publishing it would show every other spec's rows. Its id is
 * kept at once, for the `afterAll` that takes it off the public site.
 */
async function anOwnEvent(api: Api, key: string): Promise<{ id: string; slug: string }> {
  const token = Date.now().toString(36);
  const slug = `e2e-${key}-${token}`;
  const event = await api.json<{ id: string }>(
    await api.post(`organizations/${runContext().orgId}/events`, {
      data: {
        name: `E2E TEST (auto) ${key} — ${token}`,
        slug,
        startDate: '2099-05-01',
        endDate: '2099-05-02',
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
 * Says once the page's live channel for `matchId` listens to the database: Realtime's own word,
 * "Subscribed to PostgreSQL", on the channel's topic. A change made before it is missed.
 */
function channelListening(page: Page, matchId: string): () => boolean {
  let heard = false;
  page.on('websocket', (socket) =>
    socket.on('framereceived', ({ payload }) => {
      const frame = String(payload);
      if (frame.includes(`match:${matchId}:live`) && frame.includes('Subscribed to PostgreSQL'))
        heard = true;
    }),
  );
  return () => heard;
}

test.describe('who is on the piste', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to score a named team bout');

  // As `43`: a context of its own, because a test that times out has its `request` closed before
  // any `finally` of its body runs. Each Event goes back to `test` first, so a refused delete
  // still leaves it off the public site; both steps only warn, and either can run again.
  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    const api = apiFor(ctx);
    for (const id of ownEventIds.splice(0)) {
      const hidden = await api.patch(`events/${id}`, { data: { eventKind: 'test' } });
      if (!hidden.ok())
        console.warn(`[e2e] could not hide line-up event ${id}: ${hidden.status()}`);
      if (!CLEANUP) continue;
      const res = await api.delete(`events/${id}?mode=hard`);
      if (!res.ok()) console.warn(`[e2e] could not delete line-up event ${id}: ${res.status()}`);
    }
    await ctx.dispose();
  });

  test('one side asked and stamped; a Reserve takes number 2; a Reset asks again', async ({
    page,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { bout } = await aNamedBout(api, 'lineup-reserve');

    await openPad(page, bout.id);
    await startWith(page, 'Ben');
    await hitOf(page, 'red').click();
    await hitOf(page, 'blue').click();
    await lineUp.changeFighter(page, 'red', 'Dora');
    await expect(lineUp.onPisteLine(page, 'red')).toContainText('Dora');
    await hitOf(page, 'red').click();
    await drained(page);

    const lineups = await lineUp.serverLineups(api, bout.id);
    expect(lineups.map((row) => [row.teamId, row.turn, row.position])).toEqual([
      [bout.red_team_id, 1, 2],
      [bout.red_team_id, 2, 2],
    ]);
    const [ben, dora] = [lineUp.slotOf(lineups, 'Ben'), lineUp.slotOf(lineups, 'Dora')];
    expect(ben && dora && ben !== dora, 'two member rows').toBe(true);
    const hits = await lineUp.serverHits(api, bout.id);
    const stamps = hits.map((hit) => [hit.red_team_slot_id, hit.red_position, hit.blue_position]);
    expect(stamps, 'the named side only, two Persons as number 2').toEqual([
      [ben, 2, null],
      [ben, 2, null],
      [dora, 2, null],
    ]);

    // A Reset asks again. Here the pad's next list read brings the server's voids; ruling 1203's
    // own case (that read fails, and the pad's void after the 2xx still clears the kept turn) is
    // in the unit tests (`useLineups.test.ts`, `kept-lineups.test.ts`): this step cannot isolate it.
    await page.getByTestId('open-corrections').click();
    await page.getByTestId('reset-phrase').fill('reset match');
    await page.getByTestId('reset-match').click();
    await expect.poll(async () => (await lineUp.serverLineups(api, bout.id)).length).toBe(0);
    await expect(clock(page)).toHaveAttribute('data-status', 'idle', { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await primary(page).click();
    await expect(lineUp.pickerSides(page), '"Who starts?" again').toHaveCount(1);
  });

  test('two tablets change the same turn: the later tap wins', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const { bout } = await aNamedBout(api, 'lineup-tablets');
    await openPad(page, bout.id);
    await startWith(page, 'Anna');
    await drained(page);

    const storageState = test.info().project.use.storageState;
    const other = await browser.newContext({ storageState, ignoreHTTPSErrors: true });
    try {
      const second = await other.newPage();
      await openPad(second, bout.id);
      await expect(lineUp.onPisteLine(second, 'red')).toContainText('Anna');
      await page.context().setOffline(true);
      await other.setOffline(true);
      await lineUp.changeFighter(page, 'red', 'Ben');
      // Not a wait for a state: it puts the two taps apart. The server places a tap by its age
      // (`placedTap`), which moves by its request's time; 2 s is far above that jitter.
      await second.waitForTimeout(2_000);
      await lineUp.changeFighter(second, 'red', 'Cara');

      // The later tap reaches the server first; the earlier one, sent after it, loses.
      await other.setOffline(false);
      await drained(second);
      await page.context().setOffline(false);
      await drained(page);
    } finally {
      await other.close();
    }
    const lineups = await lineUp.serverLineups(api, bout.id);
    expect(lineups.map((row) => [row.turn, row.name])).toEqual([
      [1, expect.stringContaining('Anna')],
      [2, expect.stringContaining('Cara')],
    ]);
    await expect(
      lineUp.onPisteLine(page, 'red'),
      'the first tablet takes the answer',
    ).toContainText('Cara', { timeout: 15_000 });
  });

  test('the public live page names who is on, follows a change by its channel, and drops it at the end', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    // The anonymous channel reads a line-up row only when its Event AND its Tournament are
    // published (`match_lineups`' read rule, 0296). An Event of the test's own, never left
    // published: the `afterAll` above flips it to `test` (or deletes it), as `43` does.
    const event = await anOwnEvent(api, 'lineup-public');
    const { tournament, bout } = await aNamedBout(api, 'lineup-public', event.id);
    await api.ok(await api.post(`events/${event.id}/publish`, { data: {} }));
    await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
    await openPad(page, bout.id);
    await startWith(page, 'Anna');
    await drained(page);

    // A viewer with no login, in its own context: the pad's network never touches it.
    // `storageState: undefined` is not redundant: the config gives every context the organiser's
    // session, which a key left out would load (as `55` does).
    const viewer = await browser.newContext({ ignoreHTTPSErrors: true, storageState: undefined });
    try {
      const publicPage = await viewer.newPage();
      // The page's reads of this bout, in order: the poll asks every list together, the
      // channel's line-up event asks `/lineups` alone.
      const reads: string[] = [];
      publicPage.on('request', (req) => {
        const path = new URL(req.url()).pathname;
        if (req.method() === 'GET' && path.includes(`/matches/${bout.id}`)) reads.push(path);
      });
      const listening = channelListening(publicPage, bout.id);
      await publicPage.goto(`${publicBase}/e/${event.slug}/match/${bout.id}`, {
        waitUntil: 'domcontentloaded',
      });
      // The named team alone has a line; its words are `scoring.onPiste.line`.
      const line = publicPage.getByTestId('on-piste');
      await expect(line).toHaveText(/^(On piste|En piste)\s?: Anna/, { timeout: 30_000 });
      await expect(line).toHaveCount(1);
      await expect
        .poll(listening, { message: 'the page’s channel listens', timeout: 30_000 })
        .toBe(true);

      const before = reads.length;
      await lineUp.changeFighter(page, 'red', 'Ben');
      await drained(page);
      // Well under the 30 s of the slowest poll: only the channel can bring it this soon.
      const live = { timeout: 15_000 };
      await expect(line, 'the change reaches the page').toHaveText(
        /^(On piste|En piste)\s?: Ben/,
        live,
      );
      const since = reads.slice(before);
      expect(since.filter((path) => path.endsWith('/lineups')).length).toBeGreaterThan(0);
      expect(
        since.filter((path) => path.endsWith('/exchanges')),
        'the channel re-read the line-ups alone: no poll asked every list',
      ).toEqual([]);

      await api.ok(
        await api.patch(`matches/${bout.id}/status`, {
          data: { status: 'completed', winnerSideId: bout.red_team_id },
        }),
      );
      await expect(line, 'nobody is on the piste of a completed bout').toHaveCount(0, live);
    } finally {
      await viewer.close();
    }
  });

  test('a line-up refused after a re-fill waits in the inbox; the next hit is sent', async ({
    page,
    context,
    request,
  }) => {
    test.setTimeout(240_000);
    const api = apiFor(request);
    const { eventId } = runContext();
    const token = Date.now().toString(36);
    const tournament = await createTeamPoolTournament(api, eventId, {
      name: `Team lineup refill ${token}`,
      slug: `team-refill-${token}`,
      poolCount: 2,
    });
    await playTeamPools(api, tournament);
    const slot = (await generateTeamBracket(api, tournament.id, 4)).find(
      (one) => one.round === 1 && one.matchId && one.redSideId && one.blueSideId,
    );
    if (!slot?.matchId) throw new Error('no semi-final with two teams');
    const where = { eventId, tournamentId: tournament.id, teamId: slot.redSideId! };
    await lineUp.nameTeam(api, where, { seats: ['Anna', 'Ben'], reserves: [] });
    const elm = await api.json<Team>(
      await api.post(`tournaments/${tournament.id}/teams`, {
        data: { name: 'Elm Watch', seed: 5 },
      }),
    );

    await openPad(page, slot.matchId);
    await context.setOffline(true);
    await expect(bar(page)).toHaveAttribute('data-network', 'offline', { timeout: 15_000 });
    await startWith(page, 'Anna');
    await hitOf(page, 'red').click();
    // The organiser re-fills the bout while the tablet is away: Elm Watch takes the named team's place.
    await api.ok(
      await api.patch(`bracket-slots/${slot.id}`, {
        data: { teamAId: elm.id, teamBId: slot.blueSideId },
      }),
    );

    await context.setOffline(false);
    await expect
      .poll(async () => (await lineUp.serverHits(api, slot.matchId!)).length, { timeout: 30_000 })
      .toBe(1);
    await page.getByTestId('review-refused').click();
    await expect(page.getByTestId('quarantine-row')).toContainText(
      /this team is not on this bout any more|cette équipe n'est plus sur cet assaut/,
    );
    expect(await lineUp.serverLineups(api, slot.matchId)).toEqual([]);
  });
});
