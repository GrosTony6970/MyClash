import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor } from './_api';
import { publishTournamentAndEvent } from './_tournament';
import {
  createTeamPoolTournament,
  generateTeamBracket,
  playTeamBracket,
  playTeamPools,
  readTeamPoolBouts,
} from './_team';

/**
 * A team Tournament of two pool rounds, from round 1 to its champion (slice 6 part 1, rulings
 * 1427 to 1436; run with E2E_TEAM_TOURNAMENT=1).
 *
 * Eight made-up teams seeded 1 to 8 play round 1 in two Pools by seed (1, 4, 5, 8 and 2, 3, 6, 7;
 * six bouts each), every bout scored through the API as the pad scores it, the lower seed winning.
 * The best 4 overall go on: seeds 1 to 4 (three wins, then two; the fifth has one). On the Pools
 * page the organiser asks one Pool for round 2 and draws it at random: the Pool holds those four
 * teams and its six bouts name teams, never a Registration.
 * Round 2 is fought; the bracket of four is seeded from the ranking after round 2 (the last
 * round's card), so semi-finals 1-4 and 2-3 again, and the lower seed wins to the end. On the
 * public page, the Pools tab shows round 2's Pool with the four teams that went on.
 *
 * What only a whole run reaches: 0327's round writer seating teams on the real database, the
 * Pools page sending "At random" with no club box, the round 2 team bouts scored by the ruleset
 * engine like round 1's, the bracket fill reading the last round by team, and the public page
 * reading a later round's seats by team.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());
/** The deployed web-public host, as in `49-team-tournament.spec.ts`. */
const publicBase = (process.env.E2E_PUBLIC_URL ?? 'https://app.myclash.fr').replace(/\/$/, '');
const NAMES = ['Lyon', 'Paris', 'Nice', 'Metz', 'Caen', 'Brest', 'Lille', 'Tours'];
const FOUR_GO_ON = {
  start: 'pools',
  poolRounds: 2,
  cuts: [{ goOn: 4, by: 'overall', tiers: null }],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: null,
  bracketSize: null,
};

let createdEventId: string | null = null;

/**
 * The public Pools tab: one Pool holds Lyon and Paris (round 1 parted them), and it is round 2's,
 * with the four teams that went on and none of the four that went home.
 */
async function roundTwoInPublic(page: Page, eventSlug: string, tournamentSlug: string) {
  await page.goto(`${publicBase}/e/${eventSlug}/t/${tournamentSlug}#pools`, {
    waitUntil: 'domcontentloaded',
  });
  const roundTwo = page
    .locator('a[id^="poollist-pool-"]')
    .filter({ hasText: 'Lyon' })
    .filter({ hasText: 'Paris' });
  await expect(roundTwo).toHaveCount(1, { timeout: 30_000 });
  for (const name of NAMES.slice(0, 4)) await expect(roundTwo).toContainText(name);
  for (const name of NAMES.slice(4)) await expect(roundTwo).not.toContainText(name);
}

test.describe('team pool rounds', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to play two pool rounds of teams');

  test('a team Tournament plays two pool rounds, the second drawn at random, then its bracket', async ({
    page,
    request,
  }) => {
    test.setTimeout(600_000);
    const api = apiFor(request);
    const { orgId, orgSlug } = runContext();
    const token = Date.now().toString(36);

    const event = await api.json<{ id: string; slug: string }>(
      await api.post(`organizations/${orgId}/events`, {
        data: {
          name: `E2E TEST (auto) team rounds — ${token}`,
          slug: `e2e-team-rounds-${token}`,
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
      name: `Team Rounds ${token}`,
      slug: `team-rounds-${token}`,
      poolCount: 2,
      names: NAMES,
    });
    const teamIds = tournament.teams.map((team) => team.id);
    await api.ok(await api.patch(`tournaments/${tournament.id}`, { data: { format: FOUR_GO_ON } }));
    await publishTournamentAndEvent(api, event.id, tournament.id);

    // ── Round 1: two Pools of four, six bouts each ─────────────────────────
    expect(await readTeamPoolBouts(api, tournament.id)).toHaveLength(12);
    await playTeamPools(api, tournament);

    // ── Round 2, drawn at random on the Pools page ─────────────────────────
    await page.goto(`/org/${orgSlug}/events/${event.id}/pools?tournamentId=${tournament.id}`);
    const rounds = page.getByRole('navigation', { name: 'Pool rounds' });
    await rounds.getByRole('button', { name: 'Round 2' }).click();
    await expect(page.getByText('Teams going on: 4 · Pools: 0')).toBeVisible();
    await expect(page.getByText('Keep clubs apart')).toHaveCount(0);
    await page.getByRole('spinbutton', { name: 'Number of Pools' }).fill('1');
    await page.getByRole('radio', { name: 'At random' }).check();
    await page.getByRole('button', { name: 'Draw round 2' }).click();
    await expect(page.getByText('Round 2 is drawn.')).toBeVisible();

    const roundTwo = (await readTeamPoolBouts(api, tournament.id)).filter(
      (bout) => bout.status !== 'completed',
    );
    expect(roundTwo).toHaveLength(6);
    expect(roundTwo.filter((bout) => !bout.red_team_id || !bout.blue_team_id)).toEqual([]);
    expect(
      new Set(roundTwo.flatMap((bout) => [bout.red_team_id, bout.blue_team_id])),
      'the round 2 Pool holds the four teams that went on',
    ).toEqual(new Set(teamIds.slice(0, 4)));

    // ── Round 2 fought, then the bracket of four from the last round ────────
    await playTeamPools(api, tournament);
    const drawn = await generateTeamBracket(api, tournament.id, 4);
    const semiFinals = drawn
      .filter((slot) => slot.round === 1)
      .map((slot) => [slot.redSideId, slot.blueSideId].sort());
    expect(semiFinals.sort()).toEqual(
      [[teamIds[0], teamIds[3]].sort(), [teamIds[1], teamIds[2]].sort()].sort(),
    );
    expect(drawn.filter((slot) => slot.redRegistrationId || slot.blueRegistrationId)).toEqual([]);
    const played = await playTeamBracket(api, tournament);
    const final = played.find((slot) => slot.round === 2 && slot.position === 1);
    expect(final?.winnerSideId, 'seed 1 is the champion').toBe(teamIds[0]);

    await roundTwoInPublic(page, event.slug, tournament.slug);
  });
});

// As `49-team-tournament.spec.ts`: hidden as a test Event, or deleted with E2E_CLEANUP=1.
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
