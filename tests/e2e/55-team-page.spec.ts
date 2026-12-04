import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { POINT_CAP, scoreMatch } from './_bracket';
import { readTeamPoolBouts, TEAM_SIZE, type Team } from './_team';
import * as lineUp from './_line-up';

/**
 * The team on show (slice 4a), on the real screens against the real server (run with
 * E2E_TEAM_TOURNAMENT=1):
 *
 *   - the organiser names Lyon; before any Pool is drawn, the public Teams tab lists it and leads
 *     to its page;
 *   - a bout between Lyon and Paris is fought on the pad: Anna on for Lyon, then Ben for her;
 *   - with no login: the team page (kept out of search engines: its robots meta says `noindex`),
 *     who scored per person, the way in from the standings (per Pool: the overall table links no
 *     team) and from the bout page, the bout page's two tables adding up to the board, and the
 *     Event's Participants page with the team pill;
 *   - the Tournament back to draft: the team page is "not found" to the public;
 *   - a bout of three rounds: the bout page's table by round, each round's column adding up to
 *     that round's board as the server wrote it, passes axe.
 *
 * Each step's break, proved on the isolated stack: skip `hiddenFromReader` → the draft step goes
 * red; drop the stamps from `pricedSheets`' rows → the per-person step; drop `robots` → the meta
 * step. Builds Events of its own, never the run's, as `52` does: the public site shows no test
 * Event.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** The Events of the test's own: never left published, whatever ends the test. */
const ownEventIds: string[] = [];

const staffBase = () =>
  (process.env.E2E_STAFF_URL ?? `${runContext().baseURL}/staff`).replace(/\/$/, '');
/** The deployed web-public host, as in `49` and `52`. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');

const primary = (page: Page) => page.getByTestId('clock-primary-button');
const clock = (page: Page) => page.getByTestId('clock-status');
const hitOf = (page: Page, corner: lineUp.Corner, label: '+1' | '+2') =>
  lineUp
    .scoringColumn(page, corner)
    .getByTestId('clean-hit-button')
    .filter({ hasText: label })
    .first();

/** A published `club` Event of the test's own, as `52` builds one; kept at once for the clean-up. */
async function anOwnEvent(api: Api, key: string): Promise<{ id: string; slug: string }> {
  const token = Date.now().toString(36);
  const slug = `e2e-${key}-${token}`;
  const event = await api.json<{ id: string }>(
    await api.post(`organizations/${runContext().orgId}/events`, {
      data: {
        name: `E2E TEST (auto) ${key} — ${token}`,
        slug,
        startDate: '2099-06-01',
        endDate: '2099-06-02',
        city: 'Testville',
        country: 'FR',
        eventKind: 'club',
      },
    }),
  );
  ownEventIds.push(event.id);
  await api.ok(await api.post(`events/${event.id}/publish`, { data: {} }));
  return { id: event.id, slug };
}

/**
 * A published team Tournament of two named teams, Lyon (Anna, Ben, Cara; Dora a Reserve) and
 * Paris (Eve, Fay, Gus), its Pool not drawn yet. Lyon's slug is the server's.
 */
async function aTeamCup(api: Api, eventId: string, bestOf?: number) {
  const token = Date.now().toString(36);
  const name = `Team Cup ${token}`;
  const slug = `team-cup-${token}`;
  const tournament = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/tournaments`, {
      data: {
        name,
        slug,
        weapon: 'longsword',
        color: 'red',
        entrantKind: 'team',
        teamDefaultSize: TEAM_SIZE,
      },
    }),
  );
  const matchFormat = {
    pointCap: POINT_CAP,
    ...(bestOf ? { bestOf: { pool: bestOf, bracket: bestOf, finals: bestOf } } : {}),
  };
  await api.ok(
    await api.patch(`tournaments/${tournament.id}`, { data: { rulesetConfig: { matchFormat } } }),
  );
  const teamOf = async (teamName: string, seed: number) =>
    api.json<Team & { slug: string }>(
      await api.post(`tournaments/${tournament.id}/teams`, { data: { name: teamName, seed } }),
    );
  const [lyon, paris] = [await teamOf('Lyon', 1), await teamOf('Paris', 2)];
  const where = { eventId, tournamentId: tournament.id };
  await lineUp.nameTeam(
    api,
    { ...where, teamId: lyon.id },
    { seats: ['Anna', 'Ben', 'Cara'], reserves: ['Dora'] },
  );
  await lineUp.nameTeam(
    api,
    { ...where, teamId: paris.id },
    { seats: ['Eve', 'Fay', 'Gus'], reserves: [] },
  );
  await api.ok(await api.post(`tournaments/${tournament.id}/publish`, { data: {} }));
  return { id: tournament.id, name, slug, lyon, paris };
}

/** The Pool of the two teams drawn: its one bout. */
async function drawTheBout(api: Api, tournamentId: string) {
  await api.ok(
    await api.post(`tournaments/${tournamentId}/generate-pools`, {
      data: { poolCount: 1, teamSpread: 'seed' },
    }),
  );
  const [bout] = await readTeamPoolBouts(api, tournamentId);
  if (!bout?.red_team_id || !bout.blue_team_id) throw new Error('no team Pool bout was drawn');
  return bout;
}

/** Each row of a "who scored" table: `label | scored | taken`, sorted. */
const rowsOf = async (table: Locator): Promise<string[]> =>
  (
    await table
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) =>
          Array.from(row.children, (cell) => (cell.textContent ?? '').trim()).join(' | '),
        ),
      )
  ).sort();

/** What a table's rows scored, added up. */
const scoredOf = (rows: string[]) =>
  rows.reduce((sum, row) => sum + Number(row.split(' | ')[1]), 0);

/** A viewer with no login, in its own context: the organiser's session never reaches it. */
async function anonymous(browser: Browser, run: (page: Page) => Promise<void>): Promise<void> {
  // `storageState: undefined` is not redundant: the config gives every context the organiser's
  // session (`18-staff-pad.spec.ts` says so), and a club member sees a draft's team.
  const viewer = await browser.newContext({ ignoreHTTPSErrors: true, storageState: undefined });
  try {
    await run(await viewer.newPage());
  } finally {
    await viewer.close();
  }
}

test.describe('the team page', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to show a team in public');

  // As `52`: each Event goes back to `test` first, so a refused delete still leaves it off the
  // public site; both steps only warn, and either can run again.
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
      if (!hidden.ok()) console.warn(`[e2e] could not hide team event ${id}: ${hidden.status()}`);
      if (!CLEANUP) continue;
      const res = await api.delete(`events/${id}?mode=hard`);
      if (!res.ok()) console.warn(`[e2e] could not delete team event ${id}: ${res.status()}`);
    }
    await ctx.dispose();
  });

  test('Lyon in public: its page, who scored, the links to it, and gone as a draft', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await anOwnEvent(api, 'team-page');
    const cup = await aTeamCup(api, event.id);
    const tournamentPath = `${publicBase}/e/${event.slug}/t/${cup.slug}`;
    const lyonPath = `/e/${event.slug}/t/${cup.slug}/team/${cup.lyon.slug}`;

    // ── Before any Pool: the Teams tab lists Lyon ──────────────────────────
    await anonymous(browser, async (viewer) => {
      await viewer.goto(tournamentPath, { waitUntil: 'domcontentloaded' });
      await expect(viewer.getByRole('tab', { name: 'Teams' })).toBeVisible({ timeout: 30_000 });
      await expect(viewer.getByRole('tab', { name: 'Pools' }), 'no Pool yet').toHaveCount(0);
      const teams = viewer.locator('#panel-participants');
      await expect(teams.getByRole('link', { name: 'Lyon' })).toHaveAttribute('href', lyonPath);
      await expect(teams).toContainText('Dora');
    });

    // ── The bout on the pad: Anna on for Lyon, then Ben ────────────────────
    const bout = await drawTheBout(api, cup.id);
    const lyon: lineUp.Corner = bout.red_team_id === cup.lyon.id ? 'red' : 'blue';
    const paris: lineUp.Corner = lyon === 'red' ? 'blue' : 'red';
    await page.goto(`${staffBase()}/matches/${bout.id}`);
    await expect(page.getByTestId('network-bar')).toHaveAttribute('data-network', 'online', {
      timeout: 30_000,
    });
    await expect(primary(page)).toBeEnabled({ timeout: 30_000 });
    await primary(page).click();
    await expect(lineUp.pickerSides(page), 'both teams are named').toHaveCount(2);
    await lineUp.answerPicker(page, { [lyon]: 'Anna', [paris]: 'Eve' });
    await expect(clock(page)).toHaveAttribute('data-status', 'running');
    await primary(page).click();
    await expect(clock(page)).toHaveAttribute('data-status', 'halted');
    await hitOf(page, lyon, '+2').click();
    await hitOf(page, paris, '+1').click();
    await lineUp.changeFighter(page, lyon, 'Ben');
    await expect(lineUp.onPisteLine(page, lyon)).toContainText('Ben');
    await hitOf(page, lyon, '+2').click();
    await hitOf(page, lyon, '+1').click();
    await expect
      .poll(async () => (await lineUp.queuedRows(page)).length, { timeout: 30_000 })
      .toBe(0);
    const ended = async () =>
      api.json<{ status: string; red_score: number; blue_score: number }>(
        await api.get(`matches/${bout.id}`),
      );
    await expect.poll(async () => (await ended()).status, { timeout: 30_000 }).toBe('completed');
    const board = await ended();
    const lyonScore = lyon === 'red' ? board.red_score : board.blue_score;
    const parisScore = lyon === 'red' ? board.blue_score : board.red_score;
    expect({ lyon: lyonScore, paris: parisScore }, 'Lyon reached the cap').toEqual({
      lyon: 5,
      paris: 1,
    });

    await anonymous(browser, async (viewer) => {
      // ── The team page, kept out of search engines ────────────────────────
      await viewer.goto(`${publicBase}${lyonPath}`, { waitUntil: 'domcontentloaded' });
      await expect(viewer.getByRole('heading', { level: 1, name: 'Lyon' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(viewer.locator('meta[name="robots"]'), 'never listed').toHaveAttribute(
        'content',
        /noindex/,
      );
      const main = viewer.getByRole('main');
      // The bout page, with this page as its way back (`boutPageHref`).
      await expect(main.getByRole('link', { name: /Won 5–1/ })).toHaveAttribute(
        'href',
        `/e/${event.slug}/match/${bout.id}?return=${encodeURIComponent(lyonPath)}`,
      );
      // Who scored, per person: Anna's 2 and the 1 she took, Ben's 3.
      const scorers = main.getByRole('table', { name: 'Who scored' });
      await expect(scorers).toBeVisible();
      expect(await rowsOf(scorers), 'who scored, per person').toEqual([
        expect.stringMatching(/^Anna .* \| 2 \| 1$/),
        expect.stringMatching(/^Ben .* \| 3 \| 0$/),
      ]);

      // ── From the standings, per Pool (the overall table links no team) ─────
      await viewer.goto(`${tournamentPath}#standings`, { waitUntil: 'domcontentloaded' });
      const standings = viewer.locator('#panel-standings');
      await standings.getByRole('button', { name: 'Per pool' }).click({ timeout: 30_000 });
      const fromStandings = standings.getByRole('link', { name: 'Lyon', exact: true }).first();
      await expect(fromStandings).toHaveAttribute('href', lyonPath, { timeout: 30_000 });
      await fromStandings.click();
      await expect(viewer).toHaveURL(new RegExp(`${lyonPath}$`));

      // ── The bout page: its team links and its two tables ─────────────────
      await viewer.goto(`${publicBase}/e/${event.slug}/match/${bout.id}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(viewer.getByRole('link', { name: 'Lyon', exact: true }).first()).toHaveAttribute(
        'href',
        lyonPath,
        { timeout: 30_000 },
      );
      const lyonTable = viewer.getByRole('table', { name: 'Lyon', exact: true });
      const parisTable = viewer.getByRole('table', { name: 'Paris', exact: true });
      await expect(lyonTable).toBeVisible({ timeout: 30_000 });
      const [lyonRows, parisRows] = [await rowsOf(lyonTable), await rowsOf(parisTable)];
      expect(lyonRows).toEqual([
        expect.stringMatching(/^Anna .* \| 2 \| 1$/),
        expect.stringMatching(/^Ben .* \| 3 \| 0$/),
      ]);
      expect(parisRows).toEqual([expect.stringMatching(/^Eve .* \| 1 \| 5$/)]);
      expect(
        { lyon: scoredOf(lyonRows), paris: scoredOf(parisRows) },
        'the two tables add up to the board (no card gave a point)',
      ).toEqual({ lyon: lyonScore, paris: parisScore });

      // ── The Event's Participants page: Anna's team pill ──────────────────
      await viewer.goto(`${publicBase}/e/${event.slug}/participants`, {
        waitUntil: 'domcontentloaded',
      });
      const pill = viewer.getByRole('link', { name: `${cup.name} · Lyon` }).filter({
        visible: true,
      });
      await expect(pill.first()).toHaveAttribute('href', lyonPath, { timeout: 30_000 });
      // Anna, Ben, Cara and Dora: one pill each.
      await expect(pill).toHaveCount(4);
    });

    // ── Back to draft: not found to the public ─────────────────────────────
    await api.ok(await api.post(`tournaments/${cup.id}/unpublish`, { data: {} }));
    await anonymous(browser, async (viewer) => {
      // The page streams behind the Event's `loading.tsx`, so its status is 200 whatever it draws: the
      // words say "not found", and the API it reads answers 404.
      await viewer.goto(`${publicBase}${lyonPath}`, { waitUntil: 'domcontentloaded' });
      await expect(viewer.getByRole('heading', { name: 'Page not found' })).toBeVisible({
        timeout: 30_000,
      });
      await expect(viewer.getByRole('heading', { level: 1, name: 'Lyon' })).toHaveCount(0);
      const read = await viewer.request.get(
        `${runContext().baseURL}/api/v1/events/${event.slug}/tournaments/${cup.slug}/teams/${cup.lyon.slug}`,
      );
      expect(read.status(), 'a draft Tournament’s team is not found').toBe(404);
    });
  });

  test('a bout of three rounds: its table by round passes axe', async ({ browser, request }) => {
    test.setTimeout(180_000);
    const api = apiFor(request);
    const event = await anOwnEvent(api, 'team-rounds');
    const cup = await aTeamCup(api, event.id, 3);
    const bout = await drawTheBout(api, cup.id);
    // Through the API, as the pad scores it: two rounds won by red, 5-3 each (5 hits a round).
    await scoreMatch(api, bout.id, 'red');
    await api.ok(await api.post(`matches/${bout.id}/rounds/advance`, { data: {} }));
    await scoreMatch(api, bout.id, 'red', POINT_CAP, 6);
    await expect
      .poll(
        async () =>
          (await api.json<{ status: string }>(await api.get(`matches/${bout.id}`))).status,
      )
      .toBe('completed');

    await anonymous(browser, async (viewer) => {
      await viewer.goto(`${publicBase}/e/${event.slug}/match/${bout.id}`, {
        waitUntil: 'domcontentloaded',
      });
      const red = viewer.getByRole('table', { name: /Rounds won 2–0/ });
      await expect(red).toBeVisible({ timeout: 30_000 });
      // "R1" on screen, "Round 1" to a screen reader.
      const headers = red.getByRole('columnheader');
      await expect(headers).toHaveCount(5);
      for (const [index, name] of ['Fighter', 'Round 1', 'Round 2', 'Total', 'Taken'].entries()) {
        await expect(headers.nth(index)).toHaveAccessibleName(name);
      }
      // Each round's column adds up to that round's board (ruling 1299; no card here), as the
      // server wrote the bout: a hit put in the wrong round shows here, never in the headers.
      const { rounds_json: closed } = await api.json<{
        rounds_json: Array<{ redScore: number; blueScore: number }>;
      }>(await api.get(`matches/${bout.id}`));
      expect(closed.map((round) => [round.redScore, round.blueScore])).toEqual([
        [POINT_CAP, POINT_CAP - 2],
        [POINT_CAP, POINT_CAP - 2],
      ]);
      const columns = (await rowsOf(red)).map((row) => row.split(' | ').slice(1, 3).map(Number));
      const roundSum = (index: number) => columns.reduce((sum, cells) => sum + cells[index]!, 0);
      expect([roundSum(0), roundSum(1)], 'each round adds up to its board').toEqual(
        closed.map((round) => round.redScore),
      );
      const results = await new AxeBuilder({ page: viewer })
        .include('table')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        results.violations.filter(
          (violation) => violation.impact === 'critical' || violation.id === 'color-contrast',
        ),
      ).toEqual([]);
    });
  });
});
