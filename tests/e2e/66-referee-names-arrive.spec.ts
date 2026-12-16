import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { apiFor, type Api } from './_api';
import { boutByHand, poolsOf } from './_bout-writes';
import {
  createBracketTournament,
  FORMAT,
  generateBracket,
  nextExchangeSequence,
  POINT_CAP,
  readBracket,
  scoreMatch,
  type Person,
} from './_bracket';
import { runContext } from './_context';
import { createPoolTournament, playPoolPhase, poll, readPoolMatches, resetMatch } from './_pool';
import {
  aFilledCup,
  ASSESSOR,
  boardUnits,
  boutAt,
  firstBoutOf,
  holderOf,
  letTheWorkerLook,
  people,
  placeBout,
  putOnUnit,
  qualify,
  refereeEvent,
  TABLE,
  unitOf,
  waitForHolder,
  type BoardUnit,
  type RefereeEvent,
} from './_referees';
import { readSwiss } from './_swiss';
import { createTeamPoolTournament, putTeamMembers, readTeamPoolBouts } from './_team';

/**
 * A bracket prepared before anybody knows who fights in it, on the real server and its worker (run
 * with E2E_NAME_ARRIVALS=1). Spec: `docs/superpowers/archive/specs/2026-12-13-referees-without-names-design.md`.
 *
 * Marie lays out Sunday's bracket on Friday and puts Paul on semi-final 1 as its referee. Paul wins his
 * quarter-final: the worker takes him off within seconds and puts the best free referee in.
 *
 *   1. Bouts without names: four quarter-finals start together on four pistes, and each semi-final
 *      after both of its quarter-finals. Then the Pools are fought, the plan is locked, and Paul wins:
 *      Maya has his table, confirmed; his assessor's place is empty, nobody else is qualified for it.
 *   2. A duty in another Tournament at that time goes too. A result corrected before the worker looked
 *      takes nobody off.
 *   3. The other ways in: a reserve for a no-show, a seat moved in a Pool, a bout made by hand, a Swiss
 *      pairing changed, a member who joins a team.
 *   4. The worker stopped (E2E_WORKER_CONTAINER, an isolated stack only): a bout is saved and its winner
 *      advances, the duty waits, and the worker replaces it once it starts.
 *
 * Everything goes through the API, as the other server specs do. The note of a new name is ten seconds
 * old before it is read, so every wait is a poll (`waitForHolder`).
 */
const ON = ['1', 'true', 'yes'].includes((process.env.E2E_NAME_ARRIVALS ?? '').toLowerCase());
const WORKER = process.env.E2E_WORKER_CONTAINER ?? '';

const minutes = (iso: string) => Date.parse(iso) / 60_000;

test.describe('a referee whose name enters a bout', () => {
  test.skip(!ON, 'set E2E_NAME_ARRIVALS=1 to prepare brackets and wait for the worker');
  test.setTimeout(420_000);

  let api: Api;
  let event: RefereeEvent;
  let token: string;

  test.beforeEach(async ({ request }, info) => {
    api = apiFor(request);
    token = `${Date.now().toString(36)}-${info.parallelIndex}`;
    event = await refereeEvent(api, runContext().orgId, token, 4);
  });
  test.afterEach(async () => {
    if (process.env.E2E_CLEANUP) await api.delete(`events/${event.id}`);
  });

  test('a bracket is laid out with no name, and its referee is replaced when he fights in it', async () => {
    const cast = await people(
      api,
      event.id,
      ['Paul', 'Lena', 'Marc', 'Zoe', 'Ana', 'Ben', 'Eve', 'Dan', 'Maya'],
      'Semi',
    );
    const fighters = cast.roster.slice(0, 8);
    const cup = await createPoolTournament(api, event.id, {
      name: `Sabre ${token}`,
      slug: `sabre-${token}`,
      fighters,
      poolCount: 2,
    });
    await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: 8 });
    const bar = { dayIndex: 0, blockType: 'competition', liceCount: 4, competitionId: cup.id };
    for (const [label, competitionPhase, startTime, endTime] of [
      ['Pools', 'pool', '09:00', '12:00'],
      ['Bracket', 'bracket', '14:00', '18:00'],
    ]) {
      await api.ok(
        await api.post(`events/${event.id}/programme/blocks`, {
          data: { ...bar, label, competitionPhase, startTime, endTime },
        }),
      );
    }
    await api.ok(await api.post(`events/${event.id}/programme/generate`, { data: {} }));

    // ── The timetable of bouts with no name ──────────────────────────────────
    const inBracket = (await boardUnits(api, event.id)).filter((unit) => unit.bracketRound);
    const at = (round: number, position: number): BoardUnit =>
      inBracket.find((u) => u.bracketRound === round && u.bracketPosition === position)!;
    const quarters = [1, 2, 3, 4].map((position) => at(1, position).matches[0]!);
    expect(new Set(quarters.map((bout) => bout.scheduledAt)).size, 'one start for all four').toBe(
      1,
    );
    expect(new Set(quarters.map((bout) => bout.liceId)).size, 'four pistes').toBe(4);
    for (const position of [1, 2]) {
      const semi = at(2, position).matches[0]!;
      for (const feeder of [quarters[position * 2 - 2]!, quarters[position * 2 - 1]!]) {
        expect(
          minutes(semi.scheduledAt!),
          `semi-final ${position} waits for its feeders`,
        ).toBeGreaterThanOrEqual(minutes(feeder.scheduledAt!) + feeder.durationMinutes);
      }
    }

    // ── The Pools are fought: the bracket fills itself ───────────────────────
    await playPoolPhase(api, cup);
    const paul = cup.registrationIdByPersonId.get(fighters[0]!.id)!;
    await poll(
      () => readBracket(api, cup.id),
      (bracket) =>
        bracket.slots.some(
          (slot) =>
            slot.round === 1 && [slot.redRegistrationId, slot.blueRegistrationId].includes(paul),
        ),
      'the bracket filled itself with Paul in it',
    );

    // ── Paul referees the semi-final he may reach, in two roles; the plan is locked ──
    await qualify(api, event.id, cast.globalOf('Paul'), [TABLE, ASSESSOR]);
    await qualify(api, event.id, cast.globalOf('Maya'), [TABLE]);
    const quarter = await firstBoutOf(api, cup.id, paul);
    const semi = (await boutAt(api, cup.id, 2, Math.ceil(quarter.position / 2))).matchId!;
    for (const role of [TABLE, ASSESSOR]) {
      await putOnUnit(api, event.id, semi, cast.globalOf('Paul'), role);
    }
    await api.ok(await api.post(`events/${event.id}/lock-referee-assignments`));
    expect(await holderOf(api, event.id, semi)).toEqual({
      person: cast.globalOf('Paul'),
      status: 'confirmed',
    });

    await scoreMatch(api, quarter.matchId, quarter.colour, POINT_CAP);

    const maya = { person: cast.globalOf('Maya'), status: 'confirmed' };
    await waitForHolder(api, event.id, semi, maya, 'Maya has his table, and it is locked');
    await waitForHolder(api, event.id, semi, null, 'nobody is free to assess', ASSESSOR);
  });

  test('a duty in another Tournament at that time goes; a result corrected at once takes nobody off', async () => {
    const cast = await people(
      api,
      event.id,
      ['Anna', 'Lena', 'Marc', 'Zoe', 'Ali', 'Bea', 'Cyd', 'Max'],
      'Elsewhere',
    );
    const cup = await aFilledCup(api, event.id, token, cast.roster.slice(0, 4), 4);
    const other = await createPoolTournament(api, event.id, {
      name: `Longsword ${token}`,
      slug: `longsword-${token}`,
      fighters: cast.roster.slice(4, 7),
      poolCount: 1,
    });
    const final = (await boutAt(api, cup.id, 2, 1)).matchId!;
    await placeBout(api, final, event.pistes[0]!, '14:00');
    const poolBout = (await readPoolMatches(api, other.id))[0]!.id;
    await placeBout(api, poolBout, event.pistes[1]!, '14:00');
    for (const name of ['Anna', 'Max']) await qualify(api, event.id, cast.globalOf(name), [TABLE]);
    await putOnUnit(api, event.id, poolBout, cast.globalOf('Anna'));

    const anna = cup.registrationOf(cast.roster[0]!);
    const semi = await firstBoutOf(api, cup.id, anna);
    await scoreMatch(api, semi.matchId, semi.colour, POINT_CAP);
    await resetMatch(api, semi.matchId, 'wrong side');
    await letTheWorkerLook();
    expect(
      await holderOf(api, event.id, poolBout),
      'she is in no final: she keeps the Pool',
    ).toEqual({
      person: cast.globalOf('Anna'),
      status: 'assigned',
    });

    const next = await nextExchangeSequence(api, semi.matchId);
    await scoreMatch(api, semi.matchId, semi.colour, POINT_CAP, next);
    await waitForHolder(
      api,
      event.id,
      poolBout,
      { person: cast.globalOf('Max') },
      'she fights the final at that time: Max has the Pool',
    );
  });

  test('a reserve for a no-show', async () => {
    const cast = await people(
      api,
      event.id,
      ['Una', 'Dos', 'Tres', 'Cuatro', 'Rita', 'Max'],
      'Reserve',
    );
    const cup = await aFilledCup(api, event.id, token, cast.roster.slice(0, 5), 4);
    for (const name of ['Rita', 'Max']) await qualify(api, event.id, cast.globalOf(name), [TABLE]);
    const absent = cup.registrationOf(cast.roster[0]!);
    const bout = await firstBoutOf(api, cup.id, absent);
    await putOnUnit(api, event.id, bout.matchId, cast.globalOf('Rita'));
    await api.ok(
      await api.post(`matches/${bout.matchId}/forfeit`, {
        data: { forfeitingRegistrationId: absent, reason: 'voluntary', canContinue: false },
      }),
    );
    const seated = await boutAt(api, cup.id, 1, bout.position);
    expect([seated.redRegistrationId, seated.blueRegistrationId]).toContain(
      cup.registrationOf(cast.roster[4]!),
    );
    await waitForHolder(
      api,
      event.id,
      bout.matchId,
      { person: cast.globalOf('Max') },
      'Rita takes the place of the absent one: Max has the table',
    );
  });

  test('a seat moved in a Pool, and a bout made by hand', async () => {
    const names = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'Max'];
    const cast = await people(api, event.id, names, 'Seat');
    const cup = await createPoolTournament(api, event.id, {
      name: `Rapier ${token}`,
      slug: `rapier-${token}`,
      fighters: cast.roster.slice(0, 6),
      poolCount: 2,
    });
    const registration = (person: Person) => cup.registrationIdByPersonId.get(person.id)!;
    const { phaseId, pools } = await poolsOf(api, cup.id);
    const [home, away] = pools;
    const inPool = (pool: (typeof pools)[number]) =>
      cast.roster
        .slice(0, 6)
        .filter((person) => pool.members.some((seat) => seat.sideId === registration(person)));
    // One of the first Pool is on the crew of the second, and one of the second on the first's.
    const mover = inPool(home!)[0]!;
    const guest = inPool(away!)[0]!;
    const globalOf = (person: Person) => cast.globalOf(person.givenName);
    for (const id of [globalOf(mover), globalOf(guest), cast.globalOf('Max')]) {
      await qualify(api, event.id, id, [TABLE]);
    }
    const boutIn = async (poolId: string) =>
      (await boardUnits(api, event.id)).find((unit) => unit.id === poolId)!.matches[0]!.id;
    await putOnUnit(api, event.id, await boutIn(home!.id), globalOf(guest));

    // A bout made by hand in the first Pool puts the guest in it.
    await boutByHand(
      api,
      { phaseId, poolId: home!.id },
      registration(guest),
      registration(inPool(home!)[1]!),
    );
    const max = { person: cast.globalOf('Max') };
    await waitForHolder(
      api,
      event.id,
      await boutIn(home!.id),
      max,
      'the bout by hand: Max has Pool 1',
    );

    // A seat moved: the second Pool's bouts are made again, with the mover in them.
    await putOnUnit(api, event.id, await boutIn(away!.id), globalOf(mover));
    await api.ok(
      await api.post(`pools/${away!.id}/members`, {
        data: { registrationId: registration(mover) },
      }),
    );
    await waitForHolder(api, event.id, await boutIn(away!.id), max, 'the seat: Max has Pool 2');
  });

  test('a Swiss pairing changed by hand', async () => {
    const cast = await people(api, event.id, ['S1', 'S2', 'S3', 'S4', 'Max'], 'Swiss');
    const cup = await createBracketTournament(api, event.id, {
      name: `Swiss ${token}`,
      slug: `swiss-${token}`,
      fighters: cast.roster.slice(0, 4),
      format: FORMAT.swissSingle,
    });
    await api.ok(
      await api.post(`tournaments/${cup.id}/generate-swiss`, {
        data: { roundCount: 3, seedingStrategy: 'random' },
      }),
    );
    const [first, second] = (await readSwiss(api, cup.id)).rounds[0]!.matches;
    // Two pistes at two times: two units, so a Fighter of the first may referee the second.
    await placeBout(api, first!.id, event.pistes[0]!, '10:00');
    await placeBout(api, second!.id, event.pistes[1]!, '12:00');
    const mover = first!.redRegistrationId!;
    const moverName = cup.personByRegistrationId.get(mover)!.givenName;
    for (const name of [moverName, 'Max']) {
      await qualify(api, event.id, cast.globalOf(name), [TABLE]);
    }
    await putOnUnit(api, event.id, second!.id, cast.globalOf(moverName));
    await api.ok(
      await api.patch(`matches/${second!.id}/swiss-sides`, {
        data: {
          redRegistrationId: mover,
          blueRegistrationId: second!.blueRegistrationId,
          confirm: true,
        },
      }),
    );
    await waitForHolder(
      api,
      event.id,
      second!.id,
      { person: cast.globalOf('Max') },
      'the pairing puts the referee in the bout: Max has it',
    );
  });

  test('a member who joins a team', async () => {
    const cast = await people(api, event.id, ['Tara', 'Max'], 'Team');
    const cup = await createTeamPoolTournament(api, event.id, {
      name: `Teams ${token}`,
      slug: `teams-${token}`,
      poolCount: 2,
    });
    const bout = (await readTeamPoolBouts(api, cup.id)).find((one) => one.red_team_id)!;
    for (const name of ['Tara', 'Max']) await qualify(api, event.id, cast.globalOf(name), [TABLE]);
    await putOnUnit(api, event.id, bout.id, cast.globalOf('Tara'));
    const size = cup.teams.find((team) => team.id === bout.red_team_id)!.size;
    await api.ok(
      await putTeamMembers(api, cup.id, bout.red_team_id!, {
        size,
        seats: [{ position: 1, personId: cast.roster[0]!.id }],
        reserves: [],
        captainPersonId: null,
      }),
    );
    await waitForHolder(
      api,
      event.id,
      bout.id,
      { person: cast.globalOf('Max') },
      'Tara fights in that Pool now: Max has its table',
    );
  });

  test('with the worker stopped the winner advances, and the duty is replaced once it starts', async () => {
    test.skip(!WORKER, 'set E2E_WORKER_CONTAINER on an isolated stack to stop its worker');
    const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' });
    const cast = await people(api, event.id, ['Anna', 'Lena', 'Marc', 'Zoe', 'Max'], 'Stopped');
    const cup = await aFilledCup(api, event.id, token, cast.roster.slice(0, 4), 4);
    const final = (await boutAt(api, cup.id, 2, 1)).matchId!;
    for (const name of ['Anna', 'Max']) await qualify(api, event.id, cast.globalOf(name), [TABLE]);
    await putOnUnit(api, event.id, final, cast.globalOf('Anna'));
    const anna = cup.registrationOf(cast.roster[0]!);
    const semi = await firstBoutOf(api, cup.id, anna);

    docker('stop', WORKER);
    try {
      await scoreMatch(api, semi.matchId, semi.colour, POINT_CAP);
      const slot = await boutAt(api, cup.id, 2, 1);
      expect([slot.redRegistrationId, slot.blueRegistrationId], 'she is in the final').toContain(
        anna,
      );
      await letTheWorkerLook();
      expect((await holderOf(api, event.id, final))?.person, 'nobody looked yet').toBe(
        cast.globalOf('Anna'),
      );
    } finally {
      docker('start', WORKER);
    }
    await waitForHolder(
      api,
      event.id,
      final,
      { person: cast.globalOf('Max') },
      'the worker is back: Max has the final',
    );
    // The unit the board shows is the final's own.
    expect((await unitOf(api, event.id, final)).matches).toHaveLength(1);
  });
});
