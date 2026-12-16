import { test, expect, type Browser, type Page } from '@playwright/test';
import { apiFor, type Api } from './_api';
import * as blind from './_blind';
import { FORMAT, generateBracket, nextExchangeSequence, readBracket } from './_bracket';
import { runContext } from './_context';
import * as lineUp from './_line-up';
import * as fighters from './_out-fighters';
import { poll, readOverallStandings, resetMatch } from './_pool';
import { readTeamBracket } from './_team';
import * as out from './_team-out';
import {
  anonymous,
  publicBase,
  stepFive,
  stepFour,
  stepOne,
  stepSeven,
  stepSix,
  stepThree,
  type Event,
} from './_team-out-steps';

/**
 * A team out of its Tournament (slice 8; rulings 1337-1351, 1354, 1364-1367) end to end on the
 * real organiser screens, public pages and server (run with E2E_TEAM_TOURNAMENT=1; the whole spec
 * rides that flag, the Fighter steps included). The teams and Fighters are invented.
 *
 *   0. Tournament A's single-elimination bracket of 4 is generated before any bout (by Pool rank).
 *   1. Lyon–Nice fought, Lyon–Metz forfeited by hand; Marc takes Lyon out, "Withdrawn": the answer
 *      and the row say it; Lyon–Paris is forfeited by the status (Paris wins, an automatic record,
 *      the score of the ruleset's rule); the two others stay as they were.
 *   3. The public Teams tab and Lyon's page name it "Lyon Withdrawn" (accessible names).
 *   4. The standings (ruling 1348): Lyon's row reads "Lyon Withdrawn" on Marc's Standings tab and
 *      on the public tables, per Pool and overall; Paris's no badge; Lyon keeps its rank and F.
 *   5. The Pool ends: four teams for four seats, nobody can replace Lyon (1364): each team at the
 *      seed of its rank, every first-round bout two-sided, no banner.
 *   6. The Event page reads "3 team(s)" (1347); Bring back: Lyon–Paris back to 0-0, Lyon–Metz still
 *      forfeited, the badge gone, "4 team(s)", the pending banner (`data-drift-state="pending"`);
 *      Lyon–Paris fought: the re-fill seeds by rank, no banner.
 *   7. Lyon–Nice reopened, Lyon taken out "Disqualified": the record says `conduct_violation`; the
 *      re-fill seats the four teams by rank, Lyon included (nobody can replace it), no banner.
 *   2. Tournament B: a Lyon bout running refuses Take out (1344). The cap (1366): an out team frees
 *      its place, and Bring back while full is refused with its sentence. The public participants
 *      (1367): Lyon's members leave the list and its count.
 *   8. Tournament C, six teams: Lyon, out before the fill, is replaced by the 5th team; Paris, out
 *      after the fill, keeps its seed through the automatic re-fill (1351), no banner (1349).
 *   1365. Tournament D: Lyon out before the bracket was made, Nice out after, nobody can replace
 *      Nice: Nice is seated, Lyon is not.
 *   9-11. Fighters: replaced by Pool rank, kept once seated with no banner (1349), moved by the
 *      reseed (D5); seated by a rating bracket when nobody can replace her (D6); seeded as before
 *      in double elimination (1354). A Fighter's standings row shows no badge (1348 is for teams).
 *
 * Never seen red in this spec (unit tests hold them): the "3 team(s)" / "4 team(s)" counts and
 * step 1's score. The built-in ruleset scores `voluntary` and `conduct_violation` alike, so the
 * score tells the ruleset's rule from a guess, not one reason's rule from another's.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** A single-elimination bracket of 4, by Pool rank unless the caller says otherwise. */
const OF_FOUR = { phaseType: 'single_elim', qualifyCount: 4 };

/**
 * The public participants page: its total and the text of its list. A page with no summary
 * answers -1 rather than throwing, so a poll on the total fails at the count, with the count.
 */
async function participants(browser: Browser, event: Event) {
  const seen = { total: -1, text: '' };
  await anonymous(browser, async (viewer) => {
    await viewer.goto(`${publicBase}/e/${event.slug}/participants`);
    const summary = viewer.getByText(/^\d+ of \d+ participants$/);
    const shown = await summary
      .waitFor({ timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    if (!shown) return;
    seen.total = Number(/of (\d+)/.exec(await summary.innerText())![1]);
    seen.text = await viewer.getByRole('main').innerText();
  });
  return seen;
}

/** Step 2 (ruling 1344): a running Lyon bout refuses Take out; nothing moves. */
async function stepTwo(page: Page, api: Api, eventId: string, cup: out.TeamCup) {
  const bout = await out.boutOf(api, cup, 'Lyon', 'Nice');
  await api.ok(await api.post(`matches/${bout.id}/clock`, { data: { action: 'start' } }));
  const running = await out.boutState(api, bout.id);
  await out.openTeamsOf(page, eventId, cup);
  await out.takeOutOnScreen(page, 'Lyon', 'withdrawn');
  await expect(
    page.getByText(
      'A bout of this team is running: end it or forfeit it first, then take the team out.',
    ),
  ).toBeVisible({ timeout: 30_000 });
  await expect(out.nameCellOf(page, 'Lyon')).toHaveText('Lyon');
  expect(await out.boutState(api, bout.id), 'the bout as it was').toEqual(running);
  return bout;
}

/** Ruling 1366: Lyon out frees its place; Bring back while full is refused, with its sentence. */
async function theCap(page: Page, api: Api, eventId: string, cup: out.TeamCup) {
  await api.ok(await api.patch(`tournaments/${cup.id}`, { data: { maxParticipants: 3 } }));
  await api.ok(await out.setOut(api, cup, 'Lyon', 'withdrawn', null));
  await api.ok(await api.post(`tournaments/${cup.id}/teams`, { data: { name: 'Metz', seed: 4 } }));
  await out.openTeamsOf(page, eventId, cup);
  const answer = page.waitForResponse(
    (res) => res.request().method() === 'PATCH' && res.url().endsWith('/out'),
  );
  await out.bringBackOnScreen(page, 'Lyon');
  const refused = await answer;
  expect(refused.status()).toBe(409);
  expect(await refused.text()).toContain('team_back_full');
  await expect(
    page.getByText(
      'This tournament has its maximum number of teams: raise the maximum or take another team out, then bring this team back.',
    ),
  ).toBeVisible();
  await expect(out.nameCellOf(page, 'Lyon')).toHaveText('Lyon Withdrawn');
}

/** Step 8's start: six teams, a bracket of 4 first; Lyon wins two bouts, then goes out. */
async function sixTeamsLyonOut(api: Api, eventId: string) {
  const cup = await out.aTeamCup(api, eventId, ['Paris', 'Nice', 'Metz', 'Lyon', 'Lille', 'Brest']);
  await generateBracket(api, cup.id, OF_FOUR);
  await out.fight(api, cup, await out.boutOf(api, cup, 'Lyon', 'Lille'), 'Lyon');
  await out.fight(api, cup, await out.boutOf(api, cup, 'Lyon', 'Brest'), 'Lyon');
  // Fought, so the re-fill below can reopen it and fight it again.
  await out.fight(api, cup, await out.boutOf(api, cup, 'Lille', 'Brest'), 'Lille');
  await api.ok(await out.setOut(api, cup, 'Lyon', 'withdrawn', null));
  await out.forfeitTheRest(api, cup);
  // The fill ran on the last Pool bout: the FINAL standings must have Lyon in the top 4.
  const rows = await readOverallStandings(api, cup.id);
  const rank = (name: string) => rows.find((row) => row.displayName === name)!.rank;
  expect(rank('Lyon'), 'Lyon would have made the bracket').toBeLessThanOrEqual(4);
  return { cup, rank };
}

/** Holds: `read` keeps giving `expected` for a while (an automatic re-fill would move it). */
async function holds<T>(read: () => Promise<T>, expected: T, what: string) {
  for (let i = 0; i < 8; i++) {
    const value: unknown = await read();
    expect(value, what).toEqual(expected);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

test.describe('a team out of its Tournament', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to take a team out of its Tournament');

  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  // Breaks: `takeOutBouts` skipped → step 1; `publicTeamOf` without `outStatus` → step 3; the
  // standings' embed without `out_status` → step 4 (step 3 green); `seatRanking` ignoring the seat
  // count → step 5; the undo reading every record → step 6; Disqualified as `voluntary` → step 7.
  test('steps 0-7: Lyon out, marked everywhere, the fill, Bring back, Disqualified', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-out');
    const cup = await out.aTeamCup(api, event.id, ['Lyon', 'Paris', 'Nice', 'Metz']);
    await generateBracket(api, cup.id, OF_FOUR);
    expect(out.seatsOf(await readTeamBracket(api, cup.id)).size, 'no seat filled yet').toBe(0);
    const bouts = await stepOne(page, api, event.id, cup);
    await stepThree(browser, event, cup);
    await stepFour(page, browser, api, event, cup);
    await stepFive(page, api, event.id, cup);
    await stepSix(page, api, event.id, cup, bouts);
    await stepSeven(page, api, event.id, cup, bouts);
  });

  // Breaks: the running check dropped → taken (step 2); the cap counting an out team as in → the
  // "Metz" add refused (b17); Bring back's full guard let through → 200, not 409 (b17b); the
  // participants keeping an out team's members → the total does not drop by 4 (b18).
  test('step 2, rulings 1366 and 1367: a running bout, the cap, the participants', async ({
    page,
    browser,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-out-cap');
    const cup = await out.aTeamCup(api, event.id, ['Lyon', 'Paris', 'Nice']);
    const where = { eventId: event.id, tournamentId: cup.id };
    const lyon = { seats: ['Anna', 'Ben', 'Chloé'], reserves: ['Dan'] };
    await lineUp.nameTeam(api, { ...where, teamId: cup.team('Lyon').id }, lyon);
    const paris = { seats: ['Xavier', 'Yann', 'Zoé'], reserves: [] };
    await lineUp.nameTeam(api, { ...where, teamId: cup.team('Paris').id }, paris);
    const before = await participants(browser, event);
    expect(before.total, 'the participants page answers').toBeGreaterThan(0);
    expect(before.text).toContain('Anna');

    const bout = await stepTwo(page, api, event.id, cup);
    await resetMatch(api, bout.id, 'e2e team out: stopped');
    await theCap(page, api, event.id, cup);

    await expect
      .poll(async () => (await participants(browser, event)).total, {
        message: "Lyon's four members leave the participants count",
        timeout: 60_000,
      })
      .toBe(before.total - 4);
    const after = await participants(browser, event);
    expect(after.text, "Lyon's members leave the list").not.toContain('Anna');
    expect(after.text).toContain('Xavier');
  });

  // Breaks: the team branch of the out read answers none → Lyon seeded; the system populate
  // passing 'drop-out' → Paris replaced by the re-fill; the drift without the seated set → banner.
  test('step 8: a team still in takes the seat; a seated team keeps it', async ({
    page,
    request,
  }) => {
    test.setTimeout(400_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-out-seat');
    const { cup, rank } = await sixTeamsLyonOut(api, event.id);
    const slots = await out.filledBracket(api, cup, 4, 'the automatic fill seats four teams');
    // Lyon in no slot; the seeds below it moved up one; the 5th team seated.
    const expected = Object.fromEntries(
      ['Paris', 'Nice', 'Metz', 'Lille']
        .map((name) => [name, rank(name) > rank('Lyon') ? rank(name) - 1 : rank(name)] as const)
        .filter(([, seed]) => seed <= 4),
    );
    expect(out.seatsByName(cup, slots)).toEqual(expected);
    expect(rank('Lille'), 'the 5th team').toBe(5);
    await out.expectBracketBanner(page, event.id, cup.id, 'none');

    // Paris (seated) out after the fill; a Pool bout reopened and fought again: the re-fill.
    await api.ok(await out.setOut(api, cup, 'Paris', 'withdrawn', null));
    const reopened = await out.boutOf(api, cup, 'Lille', 'Brest');
    await resetMatch(api, reopened.id, 'e2e team out: refought');
    await out.fight(api, cup, reopened, 'Lille', await nextExchangeSequence(api, reopened.id));
    const seats = async () => out.seatsByName(cup, await readTeamBracket(api, cup.id));
    await holds(seats, expected, 'Paris keeps its seed through the re-fill (1351)');
    await out.expectBracketBanner(page, event.id, cup.id, 'none');
  });

  // Breaks: every movable out entrant in one tier → Lyon seeded, Nice not.
  test('ruling 1365: out before the bracket was made gives its seat first', async ({ request }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'team-out-tiers');
    const cup = await out.aTeamCup(api, event.id, ['Lyon', 'Nice', 'Metz', 'Paris', 'Lille']);
    for (const other of ['Nice', 'Metz', 'Paris', 'Lille']) {
      await out.fight(api, cup, await out.boutOf(api, cup, 'Lyon', other), 'Lyon');
    }
    await api.ok(await out.setOut(api, cup, 'Lyon', 'withdrawn', null));
    await generateBracket(api, cup.id, OF_FOUR);
    await api.ok(await out.setOut(api, cup, 'Nice', 'withdrawn', null));
    await out.forfeitTheRest(api, cup);
    const slots = await out.filledBracket(api, cup, 4, 'the automatic fill seats four teams');
    const rows = await readOverallStandings(api, cup.id);
    const rank = (name: string) => rows.find((row) => row.displayName === name)!.rank;
    expect(rank('Lyon'), 'Lyon outranks Nice: by rank alone, Lyon would be seated').toBeLessThan(
      rank('Nice'),
    );
    expect(out.seatsByName(cup, slots)).toEqual({ Metz: 1, Paris: 2, Lille: 3, Nice: 4 });
  });

  // Breaks: D5's replacement dropped → Anna seeded; the drift without the seated set → the banner
  // after Ben's withdrawal; the reseed building `seated` from its stored sides → Ben kept.
  test('step 9: a Fighter replaced by Pool rank, kept once seated, moved by the reseed', async ({
    page,
    request,
  }) => {
    test.setTimeout(400_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'out-fighters');
    const six = await fighters.sixFighters(api, event.id);
    const cup = await fighters.poolsFought(api, event.id, six, 'replaced');
    await fighters.withdrawOnRoster(page, event.id, cup, 'Anna');
    await generateBracket(api, cup.id, OF_FOUR);
    const seats = await fighters.populate(api, cup);
    expect(seats).toEqual({ Ben: 1, Chloé: 2, Dan: 3, Eve: 4 });
    const { orgSlug } = runContext();
    await page.goto(`/org/${orgSlug}/events/${event.id}/pools?tournamentId=${cup.id}#standings`);
    // Her name cell, by its accessible name: the one cell of the table that names her.
    const anna = page.getByRole('cell', { name: /(^|\s)Anna(\s|$)/ });
    await expect(anna, 'a Fighter shows no badge').toHaveCount(1, { timeout: 30_000 });
    await expect(anna).not.toContainText('Withdrawn');

    // Ben out after the fill: every Pool bout is settled, so nothing fires a re-fill here; the
    // seats stay, and the banner check is what proves the drift ranks him as in (1349).
    await fighters.withdraw(api, cup.reg('Ben'));
    const read = async () => cup.seats(await readBracket(api, cup.id));
    await holds(read, seats, 'Ben keeps seed 1');
    await out.expectBracketBanner(page, event.id, cup.id, 'none');
    await fighters.reseedByPoolRank(page, event.id, cup);
    expect(await read()).toEqual({ Chloé: 1, Dan: 2, Eve: 3, Fay: 4 });
  });

  // Breaks: the base's status filter kept in loadSeedableRegistrations → seed 4 empty.
  test('step 10: a rating bracket seats a withdrawn Fighter nobody can replace', async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'out-rating');
    const four = (await fighters.sixFighters(api, event.id)).slice(0, 4);
    const cup = await fighters.noPools(api, event.id, four, 'rating');
    await generateBracket(api, cup.id, { ...OF_FOUR, seedingStrategy: 'by-rating' });
    await fighters.withdraw(api, cup.reg('Dan'));
    await fighters.autoPopulateOnScreen(page, event.id, cup);
    const bracket = await poll(
      () => readBracket(api, cup.id),
      (read) => Object.keys(cup.seats(read)).length >= 3,
      'the populate seats the Fighters',
    );
    expect(cup.seats(bracket)).toEqual({ Anna: 1, Ben: 2, Chloé: 3, Dan: 4 });
    const first = bracket.slots.find((slot) => slot.round === 1 && slot.position === 1)!;
    expect([first.redRegistrationId, first.blueRegistrationId].every(Boolean), 'R1P1').toBe(true);
  });

  // Breaks: skipAppliesTo true for double elimination → Anna replaced.
  test('step 11: double elimination seeds a withdrawn Fighter as before (1354)', async ({
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'out-double');
    const six = await fighters.sixFighters(api, event.id);
    const cup = await fighters.poolsFought(api, event.id, six, 'double', FORMAT.poolsDouble);
    await fighters.withdraw(api, cup.reg('Anna'));
    await generateBracket(api, cup.id, { ...OF_FOUR, phaseType: 'double_elim' });
    expect(await fighters.populate(api, cup)).toEqual({ Anna: 1, Ben: 2, Chloé: 3, Dan: 4 });
  });
});
