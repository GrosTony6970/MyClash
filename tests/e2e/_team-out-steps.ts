import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import type { Api } from './_api';
import { nextExchangeSequence } from './_bracket';
import { runContext } from './_context';
import { poll, readOverallStandings, readPoolStandings, resetMatch } from './_pool';
import { readTeamBracket } from './_team';
import * as out from './_team-out';
import { publicBase } from './_public-base';

/**
 * Steps 0-7 of `62-team-out.spec.ts` (slice 8), on one team Tournament of Lyon, Paris, Nice and
 * Metz: Lyon taken out, marked on every screen, seated when nobody can replace it, brought back,
 * then disqualified. And what the spec's other tests share: a viewer with no login, a row named
 * by its accessible name. Deliberately free of workspace-package imports, like its siblings.
 */

export { publicBase };

export type Event = { id: string; slug: string };

/** The rows of the Pool standings, every Pool's (these Tournaments have one Pool). */
const poolRowsOf = async (api: Api, tournamentId: string) =>
  (await readPoolStandings(api, tournamentId)).flatMap((pool) => pool.rows);

/** The organiser's answer to a press, as the Teams page says it. */
const answerOf = (page: Page, text: string) => expect(page.getByText(text, { exact: true }));

/** A viewer with no login, in its own context: the organiser's session never reaches it. */
export async function anonymous(
  browser: Browser,
  run: (page: Page) => Promise<void>,
): Promise<void> {
  const viewer = await browser.newContext({ ignoreHTTPSErrors: true, storageState: undefined });
  try {
    await run(await viewer.newPage());
  } finally {
    await viewer.close();
  }
}

/** A row whose accessible name holds `name` then the badge's word: never run together. */
export const markedRow = (scope: Page | Locator, name: string, word: string) =>
  scope.getByRole('row', { name: new RegExp(`(^|\\s)${name} ${word}(\\s|$)`) });

/**
 * Ruling 1345: a Withdrawn team's status forfeit scores by the penalty ruleset's own rule for
 * `voluntary`, as the Tournament has it in force (`GET tournaments/:id/forfeit-rules`): a fixed
 * loss, 0 to the rule's `opponentScore`. Read, never guessed.
 */
async function expectRuleScore(
  api: Api,
  cup: out.TeamCup,
  bout: { red_team_id: string | null },
  state: out.BoutState,
) {
  const rules = await api.json<{
    inForce: { reasons: Record<string, { outcome: string; opponentScore: number }> } | null;
  }>(await api.get(`tournaments/${cup.id}/forfeit-rules`));
  const rule = rules.inForce?.reasons['voluntary'];
  expect(rule?.outcome, 'the ruleset scores a Withdrawn forfeit as a fixed loss').toBe(
    'fixed_loss',
  );
  const lyonRed = bout.red_team_id === cup.team('Lyon').id;
  expect(
    lyonRed ? [state.red_score, state.blue_score] : [state.blue_score, state.red_score],
    "Lyon 0, Paris the rule's score",
  ).toEqual([0, rule!.opponentScore]);
}

/** Step 1: the bouts before, Marc's press, the bouts after. */
export async function stepOne(page: Page, api: Api, eventId: string, cup: out.TeamCup) {
  const lyonNice = await out.boutOf(api, cup, 'Lyon', 'Nice');
  await out.fight(api, cup, lyonNice, 'Lyon');
  const lyonMetz = await out.boutOf(api, cup, 'Lyon', 'Metz');
  await api.ok(
    await api.post(`matches/${lyonMetz.id}/forfeit`, {
      data: { forfeitingTeamId: cup.team('Lyon').id, reason: 'injury' },
    }),
  );
  const before = {
    nice: await out.boutState(api, lyonNice.id),
    metz: await out.boutState(api, lyonMetz.id),
    metzRecord: await out.liveForfeit(api, lyonMetz.id),
  };
  expect(before.metzRecord).toMatchObject({ auto_created: false, reason: 'injury' });

  await out.openTeamsOf(page, eventId, cup);
  await out.takeOutOnScreen(page, 'Lyon', 'withdrawn');
  await answerOf(page, 'Lyon is out of the tournament. Pool bouts forfeited: 1.').toBeVisible({
    timeout: 30_000,
  });
  await expect(out.nameCellOf(page, 'Lyon')).toHaveText('Lyon Withdrawn');
  await expect(out.nameCellOf(page, 'Paris')).toHaveText('Paris');

  const lyonParis = await out.boutOf(api, cup, 'Lyon', 'Paris');
  const forfeited = await poll(
    () => out.boutState(api, lyonParis.id),
    (bout) => bout.status === 'completed',
    'Lyon–Paris is forfeited by the status',
  );
  expect(forfeited).toMatchObject({ end_reason: 'forfeit', winner_team_id: cup.team('Paris').id });
  await expectRuleScore(api, cup, lyonParis, forfeited);
  expect(await out.liveForfeit(api, lyonParis.id)).toEqual({
    id: expect.any(String),
    reason: 'voluntary',
    auto_created: true,
    forfeiting_team_id: cup.team('Lyon').id,
    forfeiting_registration_id: null,
  });
  expect(await out.boutState(api, lyonNice.id), 'Lyon–Nice as it was').toEqual(before.nice);
  expect(await out.boutState(api, lyonMetz.id), 'Lyon–Metz as it was').toEqual(before.metz);
  expect(await out.liveForfeit(api, lyonMetz.id)).toEqual(before.metzRecord);
  return { lyonNice, lyonMetz, lyonParis };
}

/** Step 3: the public Teams tab and Lyon's page, by their accessible names. */
export async function stepThree(browser: Browser, event: Event, cup: out.TeamCup) {
  const path = `${publicBase}/e/${event.slug}/t/${cup.slug}`;
  await anonymous(browser, async (viewer) => {
    await viewer.goto(path, { waitUntil: 'domcontentloaded' });
    await viewer.getByRole('tab', { name: 'Teams' }).click({ timeout: 30_000 });
    const teams = viewer.locator('#panel-participants');
    await expect(teams.getByRole('heading', { name: 'Lyon Withdrawn', exact: true })).toBeVisible();
    await expect(teams.getByRole('heading', { name: 'Paris', exact: true })).toBeVisible();
    await viewer.goto(`${path}/team/${cup.team('Lyon').slug}`, { waitUntil: 'domcontentloaded' });
    await expect(
      viewer.getByRole('heading', { level: 1, name: 'Lyon Withdrawn', exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  });
}

/** Step 4: Marc's Standings tab, then the public tables, per Pool and overall. */
export async function stepFour(
  page: Page,
  browser: Browser,
  api: Api,
  event: Event,
  cup: out.TeamCup,
) {
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${event.id}/pools?tournamentId=${cup.id}#standings`);
  await expect(markedRow(page, 'Lyon', 'Withdrawn')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('row').filter({ hasText: 'Paris' })).not.toContainText('Withdrawn');

  await anonymous(browser, async (viewer) => {
    await viewer.goto(`${publicBase}/e/${event.slug}/t/${cup.slug}#standings`);
    const standings = viewer.locator('#panel-standings');
    await expect(markedRow(viewer, 'Lyon', 'Withdrawn'), 'overall').toBeVisible({
      timeout: 30_000,
    });
    await expect(standings.getByRole('row').filter({ hasText: 'Paris' })).not.toContainText(
      'Withdrawn',
    );
    await standings.getByRole('button', { name: 'Per pool' }).click();
    // Only the per-Pool view has this hash and a region per Pool ("Pool A standings").
    await expect(viewer).toHaveURL(/#standings-by-pool$/);
    const pool = standings.getByRole('region', { name: / standings$/ });
    await expect(markedRow(pool, 'Lyon', 'Withdrawn'), 'per Pool').toBeVisible({
      timeout: 30_000,
    });
    await expect(pool.getByRole('row').filter({ hasText: 'Paris' })).not.toContainText('Withdrawn');
  });
  // The per-Pool row keeps Lyon's rank and its forfeits (Lyon–Metz by hand, Lyon–Paris by status).
  const overall = await readOverallStandings(api, cup.id);
  const lyon = (await poolRowsOf(api, cup.id)).find((row) => row.displayName === 'Lyon');
  expect(lyon).toMatchObject({
    rank: overall.find((row) => row.displayName === 'Lyon')!.rank,
    outStatus: 'withdrawn',
  });
  expect(lyon?.stats?.['F'], 'two forfeits').toBe(2);
}

/** The seats of the bracket are the teams' overall ranks, once the automatic fill has run. */
async function seatsFollowRanks(api: Api, cup: out.TeamCup, what: string) {
  const ranked = async () => {
    const rows = await readOverallStandings(api, cup.id);
    const slots = await readTeamBracket(api, cup.id);
    return {
      ranks: Object.fromEntries(rows.map((row) => [row.displayName, row.rank])),
      seats: out.seatsByName(cup, slots),
      slots,
    };
  };
  // Compared name by name, whatever the order of the keys.
  const same = (a: Record<string, number>, b: Record<string, number>) =>
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([name, seed]) => b[name] === seed);
  const read = await poll(ranked, (value) => same(value.seats, value.ranks), what, 40);
  expect(new Set(Object.values(read.ranks)).size, 'no two teams level').toBe(cup.teams.length);
  return read.slots;
}

/**
 * Step 5: the other bouts, then the automatic fill. Four teams for four seats: nobody can take
 * Lyon's seat, so this proves the fill seats it (1364) and that no seat is empty, not the drift
 * rule or the re-fill mode (step 8 and step 9's banner prove those).
 */
export async function stepFive(page: Page, api: Api, eventId: string, cup: out.TeamCup) {
  // Paris wins its two, Metz beats Nice: no two teams level, so each seat is one rank's.
  await out.fight(api, cup, await out.boutOf(api, cup, 'Paris', 'Nice'), 'Paris');
  await out.fight(api, cup, await out.boutOf(api, cup, 'Paris', 'Metz'), 'Paris');
  await out.fight(api, cup, await out.boutOf(api, cup, 'Nice', 'Metz'), 'Metz');
  const slots = await seatsFollowRanks(api, cup, 'the fill seats the four teams, Lyon included');
  expect(out.oneSided(slots), 'every first-round bout has two sides').toEqual([]);
  await out.expectBracketBanner(page, eventId, cup.id, 'none');
}

/** The Event page's count of a team Tournament's teams (ruling 1347). */
async function expectTeamCount(page: Page, eventId: string, cup: out.TeamCup, text: string) {
  await page.goto(`/org/${runContext().orgSlug}/events/${eventId}`);
  // The row has two links to the teams: the count, then "View".
  await expect(page.locator(`a[href*="teams?tournamentId=${cup.id}"]`).first()).toHaveText(text, {
    timeout: 30_000,
  });
}

type Bouts = Awaited<ReturnType<typeof stepOne>>;

/** Step 6: the counts, then Bring back, then the Pool ends again. */
export async function stepSix(
  page: Page,
  api: Api,
  eventId: string,
  cup: out.TeamCup,
  bouts: Bouts,
) {
  await expectTeamCount(page, eventId, cup, '3 team(s)');
  await out.openTeamsOf(page, eventId, cup);
  await out.bringBackOnScreen(page, 'Lyon');
  await answerOf(page, 'Lyon is back in. Pool forfeits taken back: 1.').toBeVisible({
    timeout: 30_000,
  });
  await expect(out.nameCellOf(page, 'Lyon')).toHaveText('Lyon', { timeout: 30_000 });
  const back = await poll(
    () => out.boutState(api, bouts.lyonParis.id),
    (bout) => bout.status === 'scheduled',
    'Lyon–Paris comes back',
  );
  expect(back).toMatchObject({ red_score: 0, blue_score: 0, winner_team_id: null });
  expect(await out.liveForfeit(api, bouts.lyonParis.id)).toBeNull();
  expect(await out.boutState(api, bouts.lyonMetz.id), 'Lyon–Metz still forfeited').toMatchObject({
    status: 'completed',
    end_reason: 'forfeit',
  });
  expect(await out.liveForfeit(api, bouts.lyonMetz.id)).toMatchObject({ auto_created: false });
  const lyon = (await poolRowsOf(api, cup.id)).find((row) => row.displayName === 'Lyon');
  expect(lyon?.outStatus, 'the badge is gone at the next read').toBeNull();
  await expectTeamCount(page, eventId, cup, '4 team(s)');
  await out.expectBracketBanner(page, eventId, cup.id, 'pending');

  const sequence = await nextExchangeSequence(api, bouts.lyonParis.id);
  await out.fight(api, cup, bouts.lyonParis, 'Paris', sequence);
  await seatsFollowRanks(api, cup, 'the re-fill seeds the four teams by their ranks');
  await out.expectBracketBanner(page, eventId, cup.id, 'none');
}

/**
 * Step 7: a Lyon bout reopened, Lyon disqualified; the re-fill seats the four teams by rank, Lyon
 * included. Nobody can replace it here, so this does not prove the re-fill mode (step 8 does).
 */
export async function stepSeven(
  page: Page,
  api: Api,
  eventId: string,
  cup: out.TeamCup,
  bouts: Bouts,
) {
  await resetMatch(api, bouts.lyonNice.id, 'e2e team out: reopened');
  const lyonId = cup.team('Lyon').id;
  expect(out.seatsOf(await readTeamBracket(api, cup.id)).has(lyonId), 'Lyon holds a slot').toBe(
    true,
  );
  await out.openTeamsOf(page, eventId, cup);
  await out.takeOutOnScreen(page, 'Lyon', 'disqualified');
  await answerOf(page, 'Lyon is out of the tournament. Pool bouts forfeited: 1.').toBeVisible({
    timeout: 30_000,
  });
  await expect(out.nameCellOf(page, 'Lyon')).toHaveText('Lyon Disqualified');
  const record = await poll(
    () => out.liveForfeit(api, bouts.lyonNice.id),
    (found) => found !== null,
    'Lyon–Nice is forfeited by the status',
  );
  expect(record).toEqual({
    id: expect.any(String),
    reason: 'conduct_violation',
    auto_created: true,
    forfeiting_team_id: lyonId,
    forfeiting_registration_id: null,
  });
  const { orgSlug } = runContext();
  await page.goto(`/org/${orgSlug}/events/${eventId}/pools?tournamentId=${cup.id}#standings`);
  await expect(markedRow(page, 'Lyon', 'Disqualified')).toBeVisible({ timeout: 30_000 });

  // Lyon's forfeit moves it down: the re-fill seats every team by rank, Lyon in a seeded slot.
  const slots = await seatsFollowRanks(api, cup, 'the re-fill seats the four teams by rank');
  expect(out.seatsOf(slots).has(lyonId), 'Lyon in a seeded slot').toBe(true);
  await out.expectBracketBanner(page, eventId, cup.id, 'none');
}
