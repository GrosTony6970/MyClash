import { test, expect, type Page } from '@playwright/test';
import { runContext } from './_context';
import { apiFor, type Api } from './_api';
import {
  createTeamPoolTournament,
  makeEventReferee,
  putTeamMembers,
  readTeamPoolBouts,
  TEAM_SIZE,
  type NamedTeam,
  type TeamMembers,
  type TeamTournament,
} from './_team';

/**
 * A team's named members, and the referee rule 8 they bring (run with E2E_TEAM_TOURNAMENT=1).
 *
 * Tournament A: four made-up teams (`_team.ts`) in one Pool, every seat named with a Person of
 * the Event, each linked to a Global Person, and a Reserve on the first team. The Reserve is an
 * Event referee with the role's skill. A Reserve fights the whole team Match (ruling 1106), so:
 *
 *   (a) on the crew of one bout of their team (`PUT matches/:id/referee-role-assignments`) the
 *       write is 409 `referee_impossible` with an `own_match` reason: the bout's team side;
 *   (b) on the crew of their team's Pool (`PUT pools/:id/referee-role-assignments`), the own-Pool
 *       rule on and no confirm, the write is 409 `referee_needs_confirmation` with an `own_pool`
 *       reason: the Pool's team seat. The Pool crew leaves out the bouts the Reserve fights, so
 *       the other teams' bouts ask.
 *
 * A Person on no team takes the same bout (a) with the same role: the 409 is the membership's.
 * Neither check needs bout times. A size cut below a named seat is refused with the seat and the
 * Person's name in `details.params`, the names the screen words in its language.
 *
 * The Pools page shows the cannot-check notice for Tournament B, where one team has an empty
 * seat, and not for Tournament A, where every seat is named.
 *
 * Builds its own `test` Event, as `21-referee-assign.spec.ts` does: the referee board reads the
 * whole Event, so in the shared throwaway Event it would judge what other specs left there.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

/** A system referee skill (`referee_skills`), as `21-referee-assign.spec.ts` uses it. */
const ROLE = 'arbitre_declarant';

/** The notice, in either locale of the admin account (`organizer.refereesPage.uncheckedFighters`). */
const NOTICE_TEXT =
  /MyClash cannot check these Fighters|MyClash ne peut pas vérifier ces combattants/;

interface Member {
  id: string;
  givenName: string;
  familyName: string;
  globalPersonId: string | null;
}

/** A 409 as the API's error filter sends it: the referee code on top, a team reason in details. */
interface Refusal {
  code?: string;
  details?: {
    reason?: string;
    params?: Record<string, unknown>;
    reasons?: Array<{ code: string }>;
  };
}

let createdEventId: string | null = null;

test.describe('team members', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to name the members of a team');

  test('a named reserve cannot referee its own team, and an empty seat is told', async ({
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
          name: `E2E TEST (auto) team members — ${token}`,
          slug: `e2e-team-members-${token}`,
          startDate: '2099-05-01',
          endDate: '2099-05-02',
          city: 'Testville',
          country: 'FR',
          eventKind: 'test',
        },
      }),
    );
    createdEventId = event.id;
    // On by default (0097); said here, so the own-Pool case does not hang on a default.
    await api.ok(
      await api.put(`events/${event.id}/pool-assignment-settings`, {
        data: { enableOwnPoolRule: true },
      }),
    );

    // Four teams of TEAM_SIZE seats, a Reserve, and a Person on no team.
    const people: Member[] = [];
    for (let index = 0; index < 4 * TEAM_SIZE + 2; index++) {
      people.push(await aPerson(api, event.id, `Member${index + 1}`, `Tm${token}`));
    }
    const reserve = people[4 * TEAM_SIZE]!;
    const outsider = people[4 * TEAM_SIZE + 1]!;
    for (const person of people) {
      expect(person.globalPersonId, 'rule 8 sees a Person through a Global Person').toBeTruthy();
    }

    // ── Tournament A: every seat named, a Reserve on the first team ─────────
    const a = await createTeamPoolTournament(api, event.id, {
      name: `Members A ${token}`,
      slug: `members-a-${token}`,
      poolCount: 1,
    });
    const first = a.teams[0]!;
    const firstRoster = rosterOf(people, 0, TEAM_SIZE, [reserve.id]);
    for (const [index, team] of a.teams.entries()) {
      const roster = index === 0 ? firstRoster : rosterOf(people, index, TEAM_SIZE, []);
      const named = await api.json<NamedTeam>(await putTeamMembers(api, a.id, team.id, roster));
      expect(named.unchecked, `${team.name}: every seat named`).toBe(false);
    }

    await makeEventReferee(api, event.id, reserve.globalPersonId!, ROLE);
    await makeEventReferee(api, event.id, outsider.globalPersonId!, ROLE);

    // (a) One bout of the first team: the Reserve fights it.
    const ownBout = (await readTeamPoolBouts(api, a.id)).find(
      (bout) => bout.red_team_id === first.id || bout.blue_team_id === first.id,
    );
    if (!ownBout) throw new Error('the first team has no Pool bout');
    const crewOf = (refereeId: string) =>
      api.put(`matches/${ownBout.id}/referee-role-assignments`, {
        data: { role: ROLE, refereeId },
      });
    const onOwnBout = await crewOf(reserve.globalPersonId!);
    expect(onOwnBout.status(), (await onOwnBout.text()).slice(0, 300)).toBe(409);
    const boutRefusal = (await onOwnBout.json()) as Refusal;
    expect(boutRefusal.code).toBe('referee_impossible');
    expect(boutRefusal.details?.reasons?.map((reason) => reason.code)).toContain('own_match');
    await api.ok(await crewOf(outsider.globalPersonId!));

    // (b) The first team's Pool: the bouts the Reserve does not fight ask for a confirm.
    const pools = await api.json<Array<{ poolId: string }>>(
      await api.get(`tournaments/${a.id}/pools-with-matches`),
    );
    expect(pools, 'one Pool of four teams').toHaveLength(1);
    const onOwnPool = await api.put(`pools/${pools[0]!.poolId}/referee-role-assignments`, {
      data: { role: ROLE, refereeId: reserve.globalPersonId },
    });
    expect(onOwnPool.status(), (await onOwnPool.text()).slice(0, 300)).toBe(409);
    const poolRefusal = (await onOwnPool.json()) as Refusal;
    expect(poolRefusal.code).toBe('referee_needs_confirmation');
    expect(poolRefusal.details?.reasons?.map((reason) => reason.code)).toContain('own_pool');

    // A size cut below a named seat: the refusal names the seat and its Person.
    const cut = await putTeamMembers(api, a.id, first.id, { ...firstRoster, size: TEAM_SIZE - 1 });
    expect(cut.status(), (await cut.text()).slice(0, 300)).toBe(409);
    const cutRefusal = (await cut.json()) as Refusal;
    const lastSeated = people[TEAM_SIZE - 1]!;
    expect(cutRefusal.details?.reason).toBe('team_seat_above_size');
    expect(cutRefusal.details?.params).toMatchObject({
      seat: TEAM_SIZE,
      personName: `${lastSeated.givenName} ${lastSeated.familyName}`,
    });

    // ── Tournament B: the last team has an empty seat ───────────────────────
    const b = await createTeamPoolTournament(api, event.id, {
      name: `Members B ${token}`,
      slug: `members-b-${token}`,
      poolCount: 1,
    });
    const lastIndex = b.teams.length - 1;
    for (const [index, team] of b.teams.entries()) {
      const seated = index === lastIndex ? TEAM_SIZE - 1 : TEAM_SIZE;
      const named = await api.json<NamedTeam>(
        await putTeamMembers(api, b.id, team.id, rosterOf(people, index, seated, [])),
      );
      expect(named.unchecked, `${team.name}: unchecked only with an empty seat`).toBe(
        index === lastIndex,
      );
    }

    // ── The Pools page ──────────────────────────────────────────────────────
    const notice = page.getByRole('note').filter({ hasText: NOTICE_TEXT });
    await openPools(page, orgSlug, event.id, a);
    await expect(notice, 'Tournament A: every seat named, no notice').toHaveCount(0);
    await openPools(page, orgSlug, event.id, b);
    await expect(notice, 'Tournament B: an empty seat, the notice').toBeVisible();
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

/** A Person of the Event. Every Person the API makes gets a Global Person (`persons.service.ts`). */
async function aPerson(
  api: Api,
  eventId: string,
  givenName: string,
  familyName: string,
): Promise<Member> {
  return api.json<Member>(
    await api.post(`events/${eventId}/persons`, { data: { givenName, familyName } }),
  );
}

/**
 * Team `index`'s roster: the people `index * TEAM_SIZE` on, the first `seated` of them on seats 1
 * to `seated`, the first one Captain.
 */
function rosterOf(
  people: readonly Member[],
  index: number,
  seated: number,
  reserves: string[],
): TeamMembers {
  const seats = people
    .slice(index * TEAM_SIZE, index * TEAM_SIZE + seated)
    .map((person, at) => ({ position: at + 1, personId: person.id }));
  return { size: TEAM_SIZE, seats, reserves, captainPersonId: seats[0]!.personId };
}

/**
 * The Pools page on one Tournament, once its team list is read: until then the notice shows
 * (a note that goes quiet because MyClash could not look is the bug), so a check for no notice
 * before that read would prove nothing. The first team's name shows the Pool drawn.
 */
async function openPools(
  page: Page,
  orgSlug: string,
  eventId: string,
  tournament: TeamTournament,
): Promise<void> {
  const teamsRead = page.waitForResponse(
    (res) =>
      res.request().method() === 'GET' &&
      new URL(res.url()).pathname.endsWith(`/tournaments/${tournament.id}/teams`),
  );
  await page.goto(
    `/org/${orgSlug}/events/${eventId}/pools?tournamentId=${tournament.id}#configure`,
  );
  expect((await teamsRead).ok(), 'the Pools page read the teams').toBe(true);
  await expect(page.getByText(tournament.teams[0]!.name).first()).toBeVisible();
}
