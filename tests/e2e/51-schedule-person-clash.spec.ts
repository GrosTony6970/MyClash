import { test, expect } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import { ensureRoster, type Person } from './_bracket';
import { createPoolTournament, readPoolMatches } from './_pool';
import { createTeamPoolTournament, putTeamMembers, readTeamPoolBouts, TEAM_SIZE } from './_team';

/**
 * The schedule board warns when one person is booked in two places (rulings 1105, 1131; run with
 * E2E_TEAM_TOURNAMENT=1).
 *
 * Anna, a Person of the Event, holds a Registration in the individual Tournament "Longsword Open"
 * and is a named member (a Slot holder) of the first team of a team Tournament. In a Event on
 * Paris time (the board prints the Event's clock), on 2099-05-01:
 *
 *   - her Pool bouts sit on piste 1 at 13:30 and 14:40, 15 minutes each, so her Pool is busy
 *     from 13:30 to 14:55;
 *   - her team's bout sits on piste 3 at 14:10 to 14:25.
 *
 * The board's person check (`person-clashes.ts`) finds her in two places at 14:10 and says so in
 * the banner (`PersonConflictBanner.tsx`): one line, her name, then the two places, then "at 14:10" and the day.
 * The line is asserted by its i18n words (`organizer.schedulePage.grid.conflictSeg*`), in either
 * locale of the admin account, and by its two Tournament names.
 *
 * It is a warning only: the placements are saved by the API (nothing refused), and the grid read
 * holds every bout at the minute it was given.
 *
 * Deliberate break the controller applies to prove this goes red, then green: in
 * `apps/web-admin/app/org/[slug]/events/[eventId]/schedule/person-clashes.ts`, make
 * `peopleOnTwoSides` keep nobody (change `.filter((person) => person.sides.length >= 2)` to
 * `.filter((person) => person.sides.length >= 3)`). The banner then shows no line for Anna.
 *
 * Builds its own `test` Event: the board reads every bout of the Event, so in the shared
 * throwaway Event it would judge what other specs left there.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** The words of the line, `en` then `fr` (`conflictSegIsInBoth`, `conflictSegAnd`, `conflictSegAt`). */
const IS_IN_BOTH = /is in both|est à la fois dans/;
const AND = /\band\b|\bet\b/;

/** A bout's piste and start; every bout of this spec lasts BOUT_MINUTES (the sheet's length). */
const BOUT_MINUTES = 15;
/** 2099-05-01 on Paris time is UTC+2: the offset the placement carries. */
const at = (hhmm: string) => `2099-05-01T${hhmm}:00+02:00`;

let createdEventId: string | null = null;

interface PlacedBout {
  id: string;
  liceId: string | null;
  scheduledAt: string | null;
}

test.describe('schedule person clash', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to book one person in two places');

  test('the board names a person booked in a Pool and in a team bout at once', async ({
    page,
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const { orgId, orgSlug } = runContext();
    const token = Date.now().toString(36);

    const event = await api.json<{ id: string }>(
      await api.post(`organizations/${orgId}/events`, {
        data: {
          name: `E2E TEST (auto) person clash — ${token}`,
          slug: `e2e-person-clash-${token}`,
          startDate: '2099-05-01',
          endDate: '2099-05-02',
          city: 'Testville',
          country: 'FR',
          timezone: 'Europe/Paris',
          eventKind: 'test',
        },
      }),
    );
    createdEventId = event.id;

    // Every bout lasts BOUT_MINUTES: the Event's sheet is the one place a length is typed.
    await api.ok(
      await api.put(`events/${event.id}/programme/config`, {
        data: {
          poolMatchDurationMinutes: BOUT_MINUTES,
          eliminationMatchDurationMinutes: BOUT_MINUTES,
          finalsMatchDurationMinutes: BOUT_MINUTES,
          matchGapSeconds: 0,
          minRestMinutes: 0,
        },
      }),
    );
    const pistes: string[] = [];
    for (const number of [1, 2, 3]) {
      const piste = await api.json<{ id: string }>(
        await api.post(`events/${event.id}/lices`, { data: { name: `Piste ${number}` } }),
      );
      pistes.push(piste.id);
    }

    // Anna, three more Fighters for her Pool, and two more members for her team.
    const people = await ensureRoster(api, event.id, [
      { givenName: 'Anna', familyName: 'Roux' },
      ...[1, 2, 3].map((n) => ({ givenName: 'Pool', familyName: `Fighter${n}` })),
      ...[1, 2].map((n) => ({ givenName: 'Team', familyName: `Member${n}` })),
    ]);
    const anna = people[0]!;
    const poolFighters = people.slice(0, 4);
    const teamMembers = [anna, ...people.slice(4)];
    expect(teamMembers, 'one Person per seat').toHaveLength(TEAM_SIZE);

    // ── Anna's Pool: "Longsword Open", one Pool of four ─────────────────────
    const open = await createPoolTournament(api, event.id, {
      name: 'Longsword Open',
      slug: `longsword-open-${token}`,
      fighters: poolFighters,
      poolCount: 1,
    });
    const annaRegistration = open.registrationIdByPersonId.get(anna.id);
    if (!annaRegistration) throw new Error('Anna has no Registration in the Pool Tournament');
    const annaBouts = (await readPoolMatches(api, open.id)).filter(
      (bout) =>
        bout.red_registration_id === annaRegistration ||
        bout.blue_registration_id === annaRegistration,
    );
    expect(annaBouts.length, 'a Pool of four: Anna fights three bouts').toBe(3);

    // ── Her team: the first team of a team Tournament, Anna on seat 1 ───────
    const teamName = `Team Cup ${token}`;
    const cup = await createTeamPoolTournament(api, event.id, {
      name: teamName,
      slug: `team-cup-${token}`,
      poolCount: 2,
    });
    const team = cup.teams[0]!;
    await api.ok(await putSeats(api, cup.id, team.id, teamMembers));
    const teamBout = (await readTeamPoolBouts(api, cup.id)).find(
      (bout) => bout.red_team_id === team.id || bout.blue_team_id === team.id,
    );
    if (!teamBout) throw new Error('the first team has no Pool bout');

    // ── The placements, in one batch: nothing refuses them ──────────────────
    const placements = [
      { matchId: annaBouts[0]!.id, liceId: pistes[0]!, scheduledAt: at('13:30') },
      { matchId: annaBouts[1]!.id, liceId: pistes[0]!, scheduledAt: at('14:40') },
      { matchId: teamBout.id, liceId: pistes[2]!, scheduledAt: at('14:10') },
    ];
    const saved = await api.json<{ placed: number }>(
      await api.post(`events/${event.id}/schedule/placements`, { data: { placements } }),
    );
    expect(saved.placed, 'a warning only: every placement was saved').toBe(placements.length);
    const grid = await api.json<PlacedBout[]>(await api.get(`events/${event.id}/schedule`));
    for (const placement of placements) {
      const row = grid.find((bout) => bout.id === placement.matchId);
      expect(row?.liceId, `bout ${placement.matchId} kept its piste`).toBe(placement.liceId);
      expect(Date.parse(row?.scheduledAt ?? ''), `bout ${placement.matchId} kept its minute`).toBe(
        Date.parse(placement.scheduledAt),
      );
    }

    // ── The board: one line, Anna, the two places, 14:10 ────────────────────
    await page.goto(`/org/${orgSlug}/events/${event.id}/schedule`);
    const line = page.getByRole('listitem').filter({ hasText: IS_IN_BOTH });
    await expect(line, 'one line: Anna in two places').toHaveCount(1, { timeout: 30_000 });
    await expect(line.locator('strong')).toHaveText('Anna Roux');
    // The two places, in either order: her Pool, and the Pool of her team's bout.
    await expect(line.locator('em')).toHaveCount(2);
    const places = await line.locator('em').allTextContents();
    expect(places.some((place) => /^Pool .+ · Longsword Open$/.test(place))).toBe(true);
    expect(places.some((place) => place.endsWith(` · ${teamName}`))).toBe(true);
    await expect(line).toContainText(AND);
    await expect(line).toContainText(/ (at|à) 14:10 · /);
  });

  /** The Event is hard-deleted with `E2E_CLEANUP`; else kept, a `test` Event nobody sees. */
  test.afterAll(async ({ playwright }) => {
    if (!createdEventId || !CLEANUP) return;
    const { baseURL } = runContext();
    const ctx = await playwright.request.newContext({
      baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    const res = await ctx.delete(`/api/v1/events/${createdEventId}?mode=hard`);
    if (!res.ok()) console.warn(`[e2e] could not delete event ${createdEventId}: ${res.status()}`);
    await ctx.dispose();
  });
});

/** A team's roster: the people on seats 1 to their count, the first one Captain, no Reserve. */
function putSeats(api: Api, tournamentId: string, teamId: string, members: readonly Person[]) {
  const seats = members.map((person, index) => ({ position: index + 1, personId: person.id }));
  return putTeamMembers(api, tournamentId, teamId, {
    size: TEAM_SIZE,
    seats,
    reserves: [],
    captainPersonId: seats[0]!.personId,
  });
}
