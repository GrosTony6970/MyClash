import { test, expect } from '@playwright/test';
import { apiFor } from './_api';
import * as blind from './_blind';
import { runContext } from './_context';
import * as writes from './_bout-writes';
import * as fighters from './_out-fighters';
import { createPoolTournament } from './_pool';
import { createTeamPoolTournament, readTeamPoolBouts } from './_team';
import * as out from './_team-out';

/**
 * A Pool writer forfeits the new bouts of an entrant who is out (slice 9, rulings 1375, 1378) on
 * the real server (run with E2E_TEAM_TOURNAMENT=1). Every Pool writer re-checks the out entrants
 * of the Tournament after its write and runs their status's follow: a bout written for a team out,
 * or for a withdrawn Fighter, is completed by forfeit with an automatic record. Each writer's
 * answer says `outFollowFailed: false`. The teams (Lyon, Paris, Nice, Rennes) and the Fighters
 * (Anna, Ben, Chloé) are invented. Everything goes through the API: each test makes its own Event,
 * flipped to `test` after (or deleted with `E2E_CLEANUP=1`).
 *
 *   1378. Pool A = Lyon, Paris, Nice; Rennes added after Generate. Marc takes Lyon out, then voids
 *      both of Lyon's records by hand: both bouts back to scheduled. Marc seats Rennes in Pool A:
 *      the Pool's bouts are made again with new ids, Lyon's three are forfeited, the three others
 *      stay scheduled.
 *   1375. Anna withdrawn; a bout of Anna v Ben made by hand in her Pool is forfeited at once.
 *
 * The race itself (a status written while the writer runs) cannot be timed from here: the end
 * state it leaves is checked on a real database outside the repo, and by the unit tests.
 */
const TEAM_TOURNAMENT = ['1', 'true', 'yes'].includes(
  (process.env.E2E_TEAM_TOURNAMENT ?? '').toLowerCase(),
);
const CLEANUP = ['1', 'true', 'yes'].includes((process.env.E2E_CLEANUP ?? '').toLowerCase());

test.describe('a Pool writer forfeits the new bouts of an entrant who is out', () => {
  test.skip(!TEAM_TOURNAMENT, 'set E2E_TEAM_TOURNAMENT=1 to check the Pool writers');

  test.afterAll(async ({ playwright }) => {
    const ctx = await playwright.request.newContext({
      baseURL: runContext().baseURL,
      ignoreHTTPSErrors: true,
      storageState: 'tests/e2e/.auth/admin.json',
    });
    await blind.hideOwnEvents(ctx, CLEANUP);
    await ctx.dispose();
  });

  // Breaks: the seat wrapper without its follow → Lyon's three new bouts stay scheduled.
  test('ruling 1378: a Pool made again forfeits Lyon’s new bouts, though its old ones were put back', async ({
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'pool-writers-seat');
    // Not published (no `out.aTeamCup`): the spec reads nothing public, so the Event stays hidden.
    const token = Date.now().toString(36);
    const made = await createTeamPoolTournament(api, event.id, {
      name: `Pool writers seat ${token}`,
      slug: `pool-writers-seat-${token}`,
      poolCount: 1,
      names: ['Lyon', 'Paris', 'Nice'],
    });
    const cup: out.TeamCup = {
      ...made,
      team: (name) => {
        const found = made.teams.find((one) => one.name === name);
        if (!found) throw new Error(`no team ${name}`);
        return found;
      },
    };
    const rennes = await api.json<{ id: string }>(
      await api.post(`tournaments/${cup.id}/teams`, { data: { name: 'Rennes', seed: 4 } }),
    );
    const lyon = cup.team('Lyon').id;
    const {
      pools: [poolA],
    } = await writes.poolsOf(api, cup.id);
    expect(writes.seatsOf(poolA!), 'Rennes is in no Pool yet').toEqual(
      ['Lyon', 'Paris', 'Nice'].map((name) => cup.team(name).id).sort(),
    );

    await api.ok(await out.setOut(api, cup, 'Lyon', 'withdrawn', null));
    const lyons = (await readTeamPoolBouts(api, cup.id)).filter(
      (bout) => bout.red_team_id === lyon || bout.blue_team_id === lyon,
    );
    expect(lyons, 'Lyon fights Paris and Nice').toHaveLength(2);
    for (const bout of lyons) {
      const now = await writes.boutNow(api, bout.id);
      expect(now.status, 'forfeited by Lyon’s status').toBe('completed');
      expect(now.record, 'Lyon’s automatic record').not.toBeNull();
      await writes.voidRecord(api, now.record!.id);
      expect(await writes.boutNow(api, bout.id), 'put back by hand').toEqual({
        status: 'scheduled',
        record: null,
      });
    }

    await writes.seatTeam(api, poolA!.id, rennes.id);

    const bouts = await readTeamPoolBouts(api, cup.id);
    expect(bouts, 'four teams, six bouts').toHaveLength(6);
    const old = new Set(lyons.map((bout) => bout.id));
    expect(
      bouts.filter((bout) => old.has(bout.id)),
      'the Pool was made again',
    ).toEqual([]);
    const states = await Promise.all(
      bouts.map(async (bout) => ({
        lyon: bout.red_team_id === lyon || bout.blue_team_id === lyon,
        ...(await writes.boutNow(api, bout.id)),
      })),
    );
    expect(states.filter((one) => one.lyon)).toEqual(
      Array.from({ length: 3 }, () => ({
        lyon: true,
        status: 'completed',
        record: {
          id: expect.any(String),
          reason: 'voluntary',
          auto_created: true,
          forfeiting_team_id: lyon,
          forfeiting_registration_id: null,
        },
      })),
    );
    expect(states.filter((one) => !one.lyon)).toEqual(
      Array.from({ length: 3 }, () => ({ lyon: false, status: 'scheduled', record: null })),
    );
  });

  // Breaks: the bout-by-hand wrapper without its follow → Anna's new bout stays scheduled.
  test('ruling 1375: a bout made by hand for a withdrawn Fighter is forfeited at once', async ({
    request,
  }) => {
    test.setTimeout(300_000);
    const api = apiFor(request);
    const event = await blind.anOwnEvent(api, 'pool-writers-bout');
    const three = (await fighters.sixFighters(api, event.id)).slice(0, 3);
    const token = Date.now().toString(36);
    const cup = await createPoolTournament(api, event.id, {
      name: `Pool writers ${token}`,
      slug: `pool-writers-${token}`,
      fighters: three,
      poolCount: 1,
    });
    const reg = (name: string) =>
      cup.registrationIdByPersonId.get(three.find((person) => person.givenName === name)!.id)!;
    await fighters.withdraw(api, reg('Anna'));
    const {
      phaseId,
      pools: [pool],
    } = await writes.poolsOf(api, cup.id);

    const made = await writes.boutByHand(
      api,
      { phaseId, poolId: pool!.id },
      reg('Anna'),
      reg('Ben'),
    );

    expect(await writes.boutNow(api, made)).toEqual({
      status: 'completed',
      record: {
        id: expect.any(String),
        reason: 'voluntary',
        auto_created: true,
        forfeiting_team_id: null,
        forfeiting_registration_id: reg('Anna'),
      },
    });
  });
});
