import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { poll } from './_pool';
import { publishTournamentAndEvent } from './_tournament';
import {
  createTeamPoolTournament,
  generateTeamBracket,
  playTeamBracket,
  playTeamPools,
  type TeamTournament,
} from './_team';

/**
 * A team Tournament of two pool rounds with levels, a team leaving round 2 and a Lower team moving
 * up, to its public final ranking (slice 6 part 2, ruling 1427; run with E2E_TEAM_TOURNAMENT=1).
 *
 * Eight made-up teams seeded 1 to 8 play round 1 in two Pools by seed (1, 4, 5, 8 and 2, 3, 6, 7),
 * every bout scored through the API as the pad scores it, the lower seed winning. On the Format tab
 * the organiser gives the cut levels, in the words of teams: 4 Upper, 2 Lower, places only. So
 * round 2 has an Upper Pool of seeds 1 to 4 and a Lower Pool of seeds 5 and 6; 7 and 8 go home
 * (both lost every bout alike, so the Lower line stops at 6: a tie there would wait for a pick).
 * Seed 4 is taken out before its first bout. "Replace" on its seat names the best Lower team
 * moving up (seeds 5 and 6 each won one bout alike: the tie-breaks pick one), and one of the
 * teams at home taking its Lower seat; one click does both. Round 2 is fought; the bracket of
 * four takes the Upper level alone, so its semi-finals are 1 against the team that moved up, and
 * 2-3, and the lower seed wins to the end.
 *
 * What only a whole run reaches: 0328's seat writers moving teams on the real database, the
 * reserve's reads by team, the ranking across rounds placing Upper teams above Lower ones, and
 * the bracket and the final ranking reading that order.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());
/** The deployed web-public host, as in `49-team-tournament.spec.ts`. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');
const NAMES = ['Lyon', 'Paris', 'Nice', 'Metz', 'Caen', 'Brest', 'Lille', 'Tours'];

let createdEventId: string | null = null;

interface Cup {
  eventId: string;
  eventSlug: string;
  tournament: TeamTournament;
  /** The teams' ids by seed, sorted: `seeds(1, 5)`. */
  seeds: (...n: number[]) => string[];
  poolsPage: string;
}

/** A public `club` Event with the eight teams in two Pools of round 1. */
async function aTeamCup(api: Api, token: string): Promise<Cup> {
  const { orgId, orgSlug } = runContext();
  const event = await api.json<{ id: string; slug: string }>(
    await api.post(`organizations/${orgId}/events`, {
      data: {
        name: `E2E TEST (auto) team levels — ${token}`,
        slug: `e2e-team-levels-${token}`,
        startDate: '2099-03-01',
        endDate: '2099-03-02',
        city: 'Testville',
        country: 'FR',
        eventKind: 'club',
      },
    }),
  );
  createdEventId = event.id;
  const tournament = await createTeamPoolTournament(api, event.id, {
    name: `Team Levels ${token}`,
    slug: `team-levels-${token}`,
    poolCount: 2,
    names: NAMES,
  });
  const ids = tournament.teams.map((team) => team.id);
  return {
    eventId: event.id,
    eventSlug: event.slug,
    tournament,
    seeds: (...n) => n.map((seed) => ids[seed - 1]!).sort(),
    poolsPage: `/org/${orgSlug}/events/${event.id}/pools?tournamentId=${tournament.id}`,
  };
}

interface LevelPool {
  tier: 'upper' | 'lower' | null;
  round: number;
  matches: Array<{ red_team_id: string | null; blue_team_id: string | null }>;
}

/** Round 2's teams by level, read from its Pools' bouts. */
async function levelsOf(api: Api, cup: Cup) {
  const pools = (
    await api.json<LevelPool[]>(
      await api.get(`tournaments/${cup.tournament.id}/pools-with-matches`),
    )
  ).filter((pool) => pool.round === 2);
  const of = (tier: 'upper' | 'lower') =>
    [
      ...new Set(
        pools
          .filter((pool) => pool.tier === tier)
          .flatMap((pool) => pool.matches.flatMap((b) => [b.red_team_id, b.blue_team_id])),
      ),
    ].sort();
  return { upper: of('upper'), lower: of('lower') };
}

/** The Format tab: two pool rounds, 4 Upper teams, 2 Lower, places only, said of teams. */
async function setLevels(page: Page, api: Api, cup: Cup) {
  const { orgSlug } = runContext();
  const id = cup.tournament.id;
  await page.goto(`/org/${orgSlug}/events/${cup.eventId}/tournaments/${id}/settings#format`);
  await page.getByRole('radio', { name: /^Two pool rounds, then single elimination/ }).check();
  await page.getByRole('checkbox', { name: /Levels: those who do not go on/ }).check();
  await page.getByRole('spinbutton', { name: 'Upper level: teams' }).fill('4');
  await page.getByRole('spinbutton', { name: /Lower level: teams/ }).fill('2');
  await page.getByRole('radio', { name: /Overall/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(
      async () =>
        (await api.json<{ format_json: unknown }>(await api.get(`tournaments/${id}`))).format_json,
    )
    .toMatchObject({
      poolRounds: 2,
      cuts: [{ goOn: 4, by: 'overall', tiers: { lower: 2, back: { way: 'places' } } }],
    });
}

/** The Pools page on round 2. */
async function roundTwo(page: Page, cup: Cup) {
  await page.goto(cup.poolsPage);
  await page
    .getByRole('navigation', { name: 'Pool rounds' })
    .getByRole('button', { name: 'Round 2' })
    .click();
}

/** Round 2 prepared, one Upper Pool and one Lower, then drawn. */
async function drawLevels(page: Page, cup: Cup) {
  await roundTwo(page, cup);
  await page.getByRole('spinbutton', { name: 'Number of Pools', exact: true }).fill('1');
  await page.getByRole('spinbutton', { name: 'Lower Pools: number of Pools' }).fill('1');
  await page.getByRole('button', { name: 'Prepare round 2' }).click();
  await expect(page.getByText('Round 2 is prepared: its names come with the draw.')).toBeVisible();
  await page.getByRole('button', { name: 'Draw round 2' }).click();
  await expect(page.getByText('Round 2 is drawn.').first()).toBeVisible();
}

/** The seed of the team called `name`. */
const seedOf = (name: string) => NAMES.indexOf(name) + 1;

/**
 * Seed 4 out, then "Replace" on its seat: the best Lower team (seed 5 or 6, level) moves up, a
 * team at home (seed 7 or 8, level) takes its seat. Both as the dialog names them.
 */
async function moveUpForMetz(
  page: Page,
  api: Api,
  cup: Cup,
): Promise<{ up: string; reserve: string }> {
  const metz = cup.tournament.teams[3]!.id;
  await api.ok(
    await api.patch(`tournaments/${cup.tournament.id}/teams/${metz}/out`, {
      data: { outStatus: 'withdrawn', expected: null },
    }),
  );
  await roundTwo(page, cup);
  const seat = page.locator('[draggable]').filter({ hasText: 'Metz' });
  await seat.getByRole('button', { name: 'Replace' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    /(Caen|Brest) moves up from Pool \d+ into the seat and the bouts of Metz/,
  );
  const words = (await dialog.textContent()) ?? '';
  const up = words.match(/(Caen|Brest) moves up/)?.[1];
  const reserve = words.match(/(Lille|Tours) \(place 7\)/)?.[1];
  expect(up && reserve, 'a Lower team moves up, a team at home takes its seat').toBeTruthy();
  await dialog.getByRole('button', { name: 'Replace' }).click();
  await expect(
    page.getByText(`${up} moves up; ${reserve} takes the seat left in the Lower Pool.`),
  ).toBeVisible();
  return { up: up!, reserve: reserve! };
}

/** Round 2 fought, the bracket of four from the Upper level, played to its champion. */
async function bracketOfUpper(api: Api, cup: Cup, up: string) {
  await playTeamPools(api, cup.tournament);
  const drawn = await generateTeamBracket(api, cup.tournament.id, 4);
  const semiFinals = drawn
    .filter((slot) => slot.round === 1)
    .map((slot) => [slot.redSideId, slot.blueSideId].sort());
  expect(semiFinals.sort(), 'semi-finals 1 v the team that moved up, and 2-3').toEqual(
    [cup.seeds(1, seedOf(up)), cup.seeds(2, 3)].sort(),
  );
  const played = await playTeamBracket(api, cup.tournament);
  const final = played.find((slot) => slot.round === 2 && slot.position === 1);
  expect(final?.winnerSideId, 'seed 1 is the champion').toBe(cup.seeds(1)[0]);
  await poll(
    async () =>
      (await api.json<{ status: string }>(await api.get(`tournaments/${cup.tournament.id}`)))
        .status,
    (status) => status === 'completed',
    'the Tournament completes once its bracket has a champion',
  );
}

/** The public final ranking: the four Upper teams first, in the bracket's order. */
async function upperFirstInPublic(page: Page, cup: Cup, up: string) {
  await page.goto(`${publicBase}/e/${cup.eventSlug}/t/${cup.tournament.slug}#finalranking`, {
    waitUntil: 'domcontentloaded',
  });
  const rows = page.locator('#panel-finalranking tbody tr');
  await expect(rows.nth(3)).toBeVisible({ timeout: 30_000 });
  for (const [index, name] of ['Lyon', 'Paris', 'Nice', up].entries()) {
    await expect(rows.nth(index)).toContainText(name);
  }
}

test.describe('team pool levels', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to play a team round with levels');

  test('a team round with levels: a team leaves, a Lower team moves up, the Upper level goes on', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const cup = await aTeamCup(api, Date.now().toString(36));
    await setLevels(page, api, cup);
    await publishTournamentAndEvent(api, cup.eventId, cup.tournament.id);

    await playTeamPools(api, cup.tournament);
    await drawLevels(page, cup);
    expect(await levelsOf(api, cup), 'seeds 1-4 Upper, 5-6 Lower').toEqual({
      upper: cup.seeds(1, 2, 3, 4),
      lower: cup.seeds(5, 6),
    });

    const { up, reserve } = await moveUpForMetz(page, api, cup);
    const stays = seedOf(up) === 5 ? 6 : 5;
    expect(await levelsOf(api, cup), 'the team that moved up Upper, the reserve Lower').toEqual({
      upper: cup.seeds(1, 2, 3, seedOf(up)),
      lower: cup.seeds(stays, seedOf(reserve)),
    });

    await bracketOfUpper(api, cup, up);
    await upperFirstInPublic(page, cup, up);
  });
});

// As `73-team-pool-rounds.spec.ts`: hidden as a test Event, or deleted with E2E_CLEANUP=1.
test.afterAll(async ({ playwright }) => {
  if (!createdEventId) return;
  const { baseURL } = runContext();
  const ctx = await playwright.request.newContext({
    baseURL,
    ignoreHTTPSErrors: true,
    storageState: 'tests/e2e/.auth/admin.json',
  });
  const res = CLEANUP
    ? await ctx.delete(`/api/v1/events/${createdEventId}?mode=hard`)
    : await ctx.patch(`/api/v1/events/${createdEventId}`, { data: { eventKind: 'test' } });
  if (!res.ok()) console.warn(`[e2e] could not tidy event ${createdEventId}: ${res.status()}`);
  await ctx.dispose();
});
