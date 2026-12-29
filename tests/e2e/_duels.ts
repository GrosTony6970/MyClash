import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type Locator, type Page } from '@playwright/test';
import { runContext } from './_context';
import type { Api } from './_api';
import { ensurePersons, POINT_CAP } from './_bracket';
import { aBlindBout } from './_blind';
import { publicBase } from './_fighters';
import { createPoolTournament, readPoolMatches } from './_pool';
import { createTeamPoolTournament, generateTeamBracket, playTeamPools } from './_team';
import * as lineUp from './_line-up';
import { clock, halt, primary } from './_swap';
import { tapHit } from './_survivor';
import { pressClock } from '../pad-press';

/**
 * A series of duels (slice 6, rulings 1238-1245 and 1308-1310) on the real pad, for
 * `58-team-duels.spec.ts`: the series set on a Tournament, "Who fights?", a duel scored to the
 * point cap (5, `_bracket.ts`), the next duel's Start, the server's reads and the axe checks of
 * the screens that show a duel bout. Lyon (Anna 1, Ben 2, Chloé 3; Reserve Dan) is the red team
 * and Paris (Xavier 1, Yann 2, Zoé 3) the blue one, as `_blind.ts` names them. The pad's words are
 * English (the browser's language); the TV's and the public page's are matched in EN and FR, as
 * `56` does. Deliberately free of workspace-package imports, like its siblings.
 */

export interface DuelPhase {
  count: number;
  fightAll: boolean;
}
/** `ruleset_config.matchFormat.teamDuels`. */
export interface TeamDuels {
  pool: DuelPhase;
  bracket: DuelPhase;
  finals: DuelPhase;
}

/** `pool` duels in the Pools, which fight all; `bracket` in the bracket and the finals, which stop. */
export const duelsOf = (pool: number, bracket = pool): TeamDuels => ({
  pool: { count: pool, fightAll: true },
  bracket: { count: bracket, fightAll: false },
  finals: { count: bracket, fightAll: false },
});

/** The series the Tournament stores, or undefined. */
export async function storedDuels(api: Api, tournamentId: string): Promise<unknown> {
  const row = await api.json<{ ruleset_config: { matchFormat?: { teamDuels?: unknown } } | null }>(
    await api.get(`tournaments/${tournamentId}`),
  );
  return row.ruleset_config?.matchFormat?.teamDuels;
}

/** The series by the settings save, as the screen sends a series turned on, before any bout. */
export async function setDuels(api: Api, tournamentId: string, teamDuels: TeamDuels) {
  await api.ok(
    await api.patch(`tournaments/${tournamentId}`, {
      data: { rulesetConfig: { matchFormat: { teamDuels } } },
    }),
  );
  expect(await storedDuels(api, tournamentId)).toEqual(teamDuels);
}

/**
 * Marc picks the "Series of duels" card, on the Tournament's match format, and saves (step 1). The
 * counts start at the team size, 3; the Pools fight all, the bracket and the finals stop.
 */
export async function switchOn(page: Page, api: Api, eventId: string, tournamentId: string) {
  const { orgSlug, baseURL } = runContext();
  await page.goto(
    `${baseURL}/org/${orgSlug}/events/${eventId}/tournaments/${tournamentId}/settings#match-rules`,
  );
  await page.getByRole('radio', { name: /^Series of duels/ }).check({ timeout: 30_000 });
  await expect(page.getByText('3 duels: plan about 3 times the bout length.')).toBeVisible();
  await expect(page.getByText('Duels are not sent to HEMA Ratings.')).toBeVisible();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(() => storedDuels(api, tournamentId), { timeout: 20_000 }).toEqual(duelsOf(3));
}

/** The open "Who fights?" (or "Wrong Fighter"), by its title. */
export const picker = (page: Page, title: string) => page.getByRole('dialog', { name: title });

/** A team's entry for `who` in the open picker. */
export const entry = (page: Page, corner: lineUp.Corner, who: string): Locator =>
  page
    .locator(`[data-testid="fighter-picker-side"][data-corner="${corner}"]`)
    .getByTestId('who-starts-entry')
    .filter({ hasText: who });

/** The picker holds `red` and `blue` as its answers, before any tap. */
export async function expectChosen(page: Page, red: string, blue: string, why: string) {
  await expect(entry(page, 'red', red), why).toHaveAttribute('aria-checked', 'true');
  await expect(entry(page, 'blue', blue), why).toHaveAttribute('aria-checked', 'true');
}

/** A member who fought another duel: shown so, and no tap picks her (ruling 1243). */
export async function expectFought(page: Page, corner: lineUp.Corner, who: string, duel: number) {
  const one = entry(page, corner, who);
  await expect(one).toContainText(`fought duel ${duel}`);
  await expect(one).toHaveAttribute('aria-disabled', 'true');
  // Playwright waits on an `aria-disabled` entry as on a disabled one: the tap is forced.
  await one.click({ force: true });
  await expect(one, 'a tap picks nobody who fought').toHaveAttribute('aria-checked', 'false');
}

/** A member offered: no "fought" mark, and a tap picks her. */
export async function expectOffered(page: Page, corner: lineUp.Corner, who: string, why: string) {
  const one = entry(page, corner, who);
  await expect(one, why).not.toHaveAttribute('aria-disabled', 'true');
  await one.click();
  await expect(one, why).toHaveAttribute('aria-checked', 'true');
}

/** Confirm: the picker closes. */
export async function confirm(page: Page): Promise<void> {
  await page.getByTestId('who-starts-confirm').click();
  await expect(lineUp.pickerSides(page), 'the picker closes at Confirm').toHaveCount(0);
}

/** The first duel's Start: "Who fights? Duel 1 of `total`", the seat 1 holders chosen. */
export async function startFirstDuel(page: Page, total: number): Promise<void> {
  await pressClock(primary(page));
  await expect(picker(page, `Who fights? Duel 1 of ${total}`)).toBeVisible();
  await expectChosen(page, 'Anna', 'Xavier', 'seat 1 against seat 1');
}

/** The break screen offers "Start duel `n`" (or the extra duel), and its tap asks who fights. */
export async function startDuel(page: Page, n: number | 'extra', total: number): Promise<void> {
  const start = page.getByTestId('start-next-round');
  const words = n === 'extra' ? 'Start the extra duel' : `Start duel ${n}`;
  await expect(start).toHaveText(new RegExp(`^${words} →$`), { timeout: 15_000 });
  await start.click();
  const title = n === 'extra' ? 'Who fights the extra duel?' : `Who fights? Duel ${n} of ${total}`;
  await expect(picker(page, title), 'asked at every duel’s Start').toBeVisible();
}

/**
 * The clock halted, so the hits are entered at a halt (as `56` scores): a duel's Start runs the
 * clock (`idle` only until the Start lands), a duel opened after a break waits halted.
 */
export async function atAHalt(page: Page): Promise<void> {
  await expect(clock(page)).toHaveAttribute('data-status', /^(running|halted)$/);
  if ((await clock(page).getAttribute('data-status')) === 'running') await halt(page);
}

/** Clean hits for `corner` worth `points` in all, +2 first. */
export async function score(page: Page, corner: lineUp.Corner, points: number): Promise<void> {
  for (let left = points; left > 0; left -= left >= 2 ? 2 : 1) {
    await tapHit(page, corner, left >= 2 ? 2 : 1);
  }
}

/** A duel fought at a halt to the cap: the loser's points first, then the winner's five. */
export async function fightDuel(page: Page, winner: lineUp.Corner, loserPoints: number) {
  await atAHalt(page);
  await score(page, winner === 'red' ? 'blue' : 'red', loserPoints);
  await score(page, winner, 5);
}

/** The pad's round chip: "Round 2/3", "Duel 2 of 3", "Extra duel", then the duels won. */
export const roundChip = (page: Page) =>
  page.locator('header').getByText(/^(Round \d+\/\d+|Duel \d+ of \d+|Extra duel)/);

/** The tablet's queue is empty: every row reached the server. */
export const drained = (page: Page) =>
  expect.poll(async () => (await lineUp.queuedRows(page)).length, { timeout: 30_000 }).toBe(0);

/** A bout as `GET /matches/:id` answers it: the fields a series of duels moves. */
export interface DuelBoutRow {
  status: string;
  red_score: number | null;
  blue_score: number | null;
  current_round: number | null;
  red_round_wins: number | null;
  blue_round_wins: number | null;
  winner_team_id: string | null;
  rounds_json: Array<Record<string, unknown>> | null;
}

export const readBout = (api: Api, matchId: string): Promise<DuelBoutRow> =>
  api.get(`matches/${matchId}`).then((res) => api.json<DuelBoutRow>(res));

/** The duel pill, "Duel 2 of 3 · 1–0" (EN) or "Duel 2 sur 3 · 1–0" (FR), a pause mark after. */
export const PILL = (current: number, total: number, red: number, blue: number) =>
  new RegExp(`^Duel ${current} (of|sur) ${total} · ${red}–${blue}`);

/** One duel's line, "1 Anna Lu… 5–2 Xavier Lu…", on the TV's strip and the public list. */
export const DUEL_LINE = (n: number, red: string, score: string, blue: string) =>
  new RegExp(`^${n}\\s*${red}\\s.*${score}\\s*${blue}\\s`);

/**
 * Every node `include` matches passes axe (WCAG 2.1 A and AA), and axe read the contrast of some
 * text there: a selector that matched nothing would pass in silence. A contrast axe could not
 * decide lands in `incomplete`: none may (as `56`).
 */
export async function expectAxeClean(page: Page, include: string, why: string): Promise<void> {
  const scan = () =>
    new AxeBuilder({ page })
      .include(include)
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
  // A page that fades its lines in shows them before axe can read their colours: scan again until
  // axe reads some text, then judge that last scan.
  let results = await scan();
  const read = () => results.passes.find((rule) => rule.id === 'color-contrast')?.nodes.length ?? 0;
  await expect
    .poll(
      async () => {
        if (read() === 0) results = await scan();
        return read();
      },
      { message: `${why}: axe read the text`, timeout: 10_000 },
    )
    .toBeGreaterThan(0);
  expect(
    results.violations.map((violation) => [violation.id, violation.nodes.map((n) => n.target)]),
    why,
  ).toEqual([]);
  const undecided = results.incomplete.find((rule) => rule.id === 'color-contrast');
  expect(
    undecided?.nodes.map((n) => [n.target, n.any.map((check) => check.message)]) ?? [],
    `${why}: axe decided`,
  ).toEqual([]);
}

/**
 * A page of the public site with no login, in its own context (`52`). Any path; `openPublic`
 * (`_blind-screens.ts`, slice 5's) opens a bout page the same way and is left as it is.
 */
export async function openAnonymous(browser: Browser, path: string) {
  const context = await browser.newContext({ ignoreHTTPSErrors: true, storageState: undefined });
  const viewer = await context.newPage();
  await viewer.goto(`${publicBase}${path}`, { waitUntil: 'domcontentloaded' });
  return { context, viewer };
}

/** The break screen's line after a duel: "Duel 1: Lyon". */
export const duelWonBy = (page: Page, n: number, team: string) =>
  expect(page.getByText(`Duel ${n}: ${team}`, { exact: true })).toBeVisible({ timeout: 15_000 });

/**
 * The public Tournament page's Pool list: the row of the bout (the one that names `side`, or the
 * only one) prints `cells`, red's then blue's. With `axe`, the list passes axe too.
 */
export async function expectPoolRow(
  browser: Browser,
  api: Api,
  where: { eventSlug: string; tournamentId: string; side?: string },
  cells: [string, string],
  axe: boolean,
) {
  const { slug } = await api.json<{ slug: string }>(
    await api.get(`tournaments/${where.tournamentId}`),
  );
  const path = `/e/${where.eventSlug}/t/${slug}#poolmatches`;
  const { context, viewer } = await openAnonymous(browser, path);
  try {
    const row = viewer.locator('tr[role="link"]', where.side ? { hasText: where.side } : {});
    await expect(row.locator('td.text-center'), 'the Pool list').toHaveText(cells, {
      timeout: 20_000,
    });
    if (axe) await expectAxeClean(viewer, 'table', 'the Pool list, the bout over');
  } finally {
    await context.close();
  }
}

/**
 * A team's points scored and conceded as the public Tournament page's Pool standings print them
 * (the "Per pool" table: wins, Pts+, Pts−, doubles).
 */
export async function expectStandingsPoints(
  browser: Browser,
  api: Api,
  where: { eventSlug: string; tournamentId: string; side: string },
  points: [string, string],
) {
  const { slug } = await api.json<{ slug: string }>(
    await api.get(`tournaments/${where.tournamentId}`),
  );
  const path = `/e/${where.eventSlug}/t/${slug}#standings`;
  const { context, viewer } = await openAnonymous(browser, path);
  try {
    await viewer.getByRole('button', { name: /^(Per pool|Par poule)$/ }).click();
    const pool = viewer.getByRole('region', { name: /standings$|^Classement / });
    const cells = pool.locator('tbody tr', { hasText: where.side }).locator('td.text-center');
    await expect(cells.nth(1), 'Pts+ on the Pool standings').toHaveText(points[0], {
      timeout: 20_000,
    });
    await expect(cells.nth(2), 'Pts− on the Pool standings').toHaveText(points[1]);
  } finally {
    await context.close();
  }
}

/** A team's points scored and conceded in the Pool standings. */
export async function pointsOf(api: Api, tournamentId: string, teamId: string) {
  type Row = { entrantId: string; stats: Record<string, number> };
  const body = await api.json<{ pools?: Array<{ rows: Row[] }> }>(
    await api.get(`tournaments/${tournamentId}/pool-standings?mode=by-pool`),
  );
  const row = body.pools?.flatMap((pool) => pool.rows).find((one) => one.entrantId === teamId);
  return { scored: row?.stats['ptsScored'], conceded: row?.stats['ptsConceded'] };
}

/** A team Pool bout of 3 duels in the run's Event, Lyon and Paris named. */
export async function aPoolDuelBout(api: Api, key: string) {
  const bout = await aBlindBout(api, key, { blind: false });
  await setDuels(api, bout.tournament.id, duelsOf(3));
  return bout;
}

/**
 * A team semi-final of 4 duels in the run's Event, Lyon (red) and Paris (blue) named with a
 * Reserve each, Dan and Will. The Pools fight one duel, which the API scores as one round.
 */
export async function aBracketDuelBout(api: Api, key: string): Promise<string> {
  const { eventId } = runContext();
  const token = Date.now().toString(36);
  const tournament = await createTeamPoolTournament(api, eventId, {
    name: `Team duels ${key} ${token}`,
    slug: `team-duels-${token}`,
    poolCount: 2,
  });
  await setDuels(api, tournament.id, duelsOf(1, 4));
  await playTeamPools(api, tournament);
  const semi = (await generateTeamBracket(api, tournament.id, 4)).find(
    (slot) => slot.round === 1 && slot.matchId && slot.redSideId && slot.blueSideId,
  );
  if (!semi?.matchId) throw new Error('no semi-final with two teams');
  const team = (teamId: string) => ({ eventId, tournamentId: tournament.id, teamId });
  const seats = (names: string[], reserve: string) => ({ seats: names, reserves: [reserve] });
  await lineUp.nameTeam(api, team(semi.redSideId!), seats(['Anna', 'Ben', 'Chloé'], 'Dan'));
  await lineUp.nameTeam(api, team(semi.blueSideId!), seats(['Xavier', 'Yann', 'Zoé'], 'Will'));
  return semi.matchId;
}

/** An individual Pool bout fought best of 3, in `eventId`: two Fighters, one Pool. */
export async function anIndividualBestOfBout(api: Api, eventId: string, key: string) {
  const token = Date.now().toString(36);
  const slug = `duels-best-of-${token}`;
  const fighters = await ensurePersons(api, eventId, 2);
  const tournament = await createPoolTournament(api, eventId, {
    name: `Best of 3 ${key} ${token}`,
    slug,
    fighters,
    poolCount: 1,
  });
  const bestOf = { pool: 3, bracket: 1, finals: 1 };
  await api.ok(
    await api.patch(`tournaments/${tournament.id}`, {
      data: { rulesetConfig: { matchFormat: { pointCap: POINT_CAP, bestOf } } },
    }),
  );
  const [bout] = await readPoolMatches(api, tournament.id);
  if (!bout) throw new Error('no Pool bout was generated');
  return { tournamentId: tournament.id, slug, matchId: bout.id };
}

/**
 * A penalty of the bout's list whose first offence is yellow and whose second is red, among the
 * entries the pad's picker draws (sorted by group and ref, the first 30, as `06` picks one).
 */
export async function ladderEntry(api: Api, matchId: string): Promise<string> {
  type Entry = { id: string; group_number: number; ref_number: string; sanctions: string[] };
  const list = await api.json<{ penalty_ruleset_entries?: Entry[] } | null>(
    await api.get(`matches/${matchId}/penalty-ruleset`),
  );
  const shown = [...(list?.penalty_ruleset_entries ?? [])]
    .sort(
      (a, b) =>
        a.group_number - b.group_number ||
        a.ref_number.localeCompare(b.ref_number, undefined, { numeric: true }),
    )
    .slice(0, 30);
  const ladder = shown.find((one) => one.sanctions[0] === 'yellow' && one.sanctions[1] === 'red');
  if (!ladder) throw new Error('no entry of the picker turns a second offence red');
  return ladder.id;
}

/** The bout's cards on the server, voided ones left out, in their order. */
export async function serverCards(api: Api, matchId: string): Promise<string[]> {
  const rows = await api.json<Array<{ card: string; voided?: boolean }>>(
    await api.get(`matches/${matchId}/penalties`),
  );
  return rows.filter((row) => !row.voided).map((row) => row.card);
}

/** A piste of the Event, and the bout's Pool on it: the live lists show the bout running there. */
export async function onAPiste(api: Api, eventId: string, tournamentId: string, matchId: string) {
  const lice = await api.json<{ id: string }>(
    await api.post(`events/${eventId}/lices`, { data: { name: `Duels ${Date.now() % 100000}` } }),
  );
  const pools = await api.json<Array<{ poolId: string; matches?: Array<{ id: string }> }>>(
    await api.get(`tournaments/${tournamentId}/pools-with-matches`),
  );
  const pool = pools.find((one) => one.matches?.some((match) => match.id === matchId));
  if (!pool) throw new Error(`no Pool holds bout ${matchId}`);
  await api.ok(await api.put(`pools/${pool.poolId}/lice`, { data: { liceId: lice.id } }));
}
