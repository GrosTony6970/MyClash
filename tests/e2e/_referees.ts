import { expect } from '@playwright/test';
import { sleep, type Api } from './_api';
import {
  createBracketTournament,
  FORMAT,
  ensureRoster,
  generateBracket,
  readBracket,
  type Person,
} from './_bracket';
import { makeEventReferee } from './_team';

/**
 * The referee board over the API, for `66-referee-names-arrive.spec.ts`: an Event with its pistes and
 * its referees, who holds a role on a bout, and the wait for the worker that replaces one.
 * Deliberately free of workspace-package imports, like its siblings.
 *
 * Every referee here is an invented, unclaimed person with no follower, so the lock and the
 * replacement send nothing to anybody but the organisation's own admins.
 */

export const TABLE = 'arbitre_table';
export const ASSESSOR = 'arbitre_assesseur';

interface BoardSlot {
  role: string;
  allowedSkillIds: string[];
  assignment: { id: string; personId: string | null; status: string } | null;
}

/** One unit of the board: a Pool, a Swiss round on one piste, or a bracket bout. */
export interface BoardUnit {
  id: string;
  name: string;
  tournamentId: string;
  kind?: 'pool' | 'swiss' | 'bracket' | 'finals';
  bracketRound?: number;
  bracketPosition?: number;
  matches: Array<{
    id: string;
    scheduledAt: string | null;
    durationMinutes: number;
    liceId: string | null;
  }>;
  roleSlots: BoardSlot[];
}

export interface RefereeEvent {
  id: string;
  /** The pistes' ids, in order. */
  pistes: string[];
}

/** A `test` Event of the spec's own, with `pisteCount` pistes. */
export async function refereeEvent(
  api: Api,
  orgId: string,
  token: string,
  pisteCount: number,
): Promise<RefereeEvent> {
  const { id } = await api.json<{ id: string }>(
    await api.post(`organizations/${orgId}/events`, {
      data: {
        name: `E2E TEST (auto) names arrive — ${token}`,
        slug: `e2e-names-${token}`,
        startDate: '2099-04-01',
        endDate: '2099-04-02',
        city: 'Testville',
        country: 'FR',
        eventKind: 'test',
      },
    }),
  );
  const pistes: string[] = [];
  for (let n = 1; n <= pisteCount; n += 1) {
    const lice = await api.json<{ id: string }>(
      await api.post(`events/${id}/lices`, { data: { name: `Piste ${n}` } }),
    );
    pistes.push(lice.id);
  }
  return { id, pistes };
}

/** `persons.id` → `global_persons.id`, the id the referee board reads. */
export async function globalIdsOf(api: Api, eventId: string): Promise<Map<string, string>> {
  const persons = await api.json<Array<{ id: string; globalPersonId: string | null }>>(
    await api.get(`events/${eventId}/persons`),
  );
  return new Map(
    persons.flatMap((person) =>
      person.globalPersonId ? [[person.id, person.globalPersonId] as const] : [],
    ),
  );
}

/** People made on the roster, and what the board calls each: `givenName` → Global Person. */
export async function people(
  api: Api,
  eventId: string,
  names: readonly string[],
  familyName: string,
): Promise<{ roster: Person[]; globalOf: (givenName: string) => string }> {
  const roster = await ensureRoster(
    api,
    eventId,
    names.map((givenName) => ({ givenName, familyName })),
  );
  const globalIds = await globalIdsOf(api, eventId);
  return {
    roster,
    globalOf: (givenName) => {
      const person = roster.find((one) => one.givenName === givenName);
      const id = person && globalIds.get(person.id);
      if (!id) throw new Error(`${givenName} has no Global Person`);
      return id;
    },
  };
}

/** On the Event's referee list, with a qualification for each role. */
export async function qualify(
  api: Api,
  eventId: string,
  globalId: string,
  roles: readonly string[],
): Promise<void> {
  for (const role of roles) await makeEventReferee(api, eventId, globalId, role);
}

export async function boardUnits(api: Api, eventId: string): Promise<BoardUnit[]> {
  const board = await api.json<{ pools: BoardUnit[]; unscheduledPools: BoardUnit[] }>(
    await api.get(`events/${eventId}/referee-assignment-board`),
  );
  return [...board.pools, ...board.unscheduledPools];
}

/** The unit that holds a bout. */
export async function unitOf(api: Api, eventId: string, matchId: string): Promise<BoardUnit> {
  const unit = (await boardUnits(api, eventId)).find((u) =>
    u.matches.some((m) => m.id === matchId),
  );
  expect(unit, `bout ${matchId} is on the referee board`).toBeTruthy();
  return unit!;
}

/**
 * Who holds a role on the unit of a bout: the Global Person and the duty's status, `assigned` or
 * `confirmed` (locked); null when the place is empty.
 */
export async function holderOf(
  api: Api,
  eventId: string,
  matchId: string,
  role: string = TABLE,
): Promise<{ person: string | null; status: string } | null> {
  const unit = await unitOf(api, eventId, matchId);
  const held = unit.roleSlots.find((slot) => slot.allowedSkillIds.includes(role))?.assignment;
  return held ? { person: held.personId, status: held.status } : null;
}

/**
 * "Assign" on the referee board: one referee on the unit of a bout, its whole Pool, Swiss round or
 * bracket bout. The Discouraged reasons are confirmed, as the organiser does.
 */
export async function putOnUnit(
  api: Api,
  eventId: string,
  matchId: string,
  globalId: string,
  role: string = TABLE,
): Promise<void> {
  const { id: poolId } = await unitOf(api, eventId, matchId);
  await api.ok(
    await api.post(`events/${eventId}/referee-assignments`, {
      data: { poolId, personId: globalId, role, confirm: true },
    }),
  );
}

/** A bout on a piste at a time of the Event's first day, `HH:MM` in UTC. */
export async function placeBout(
  api: Api,
  matchId: string,
  liceId: string,
  hhmm: string,
): Promise<void> {
  await api.ok(
    await api.patch(`matches/${matchId}/schedule`, {
      data: { liceId, scheduledAt: `2099-04-01T${hhmm}:00.000Z` },
    }),
  );
}

/**
 * Waits for the worker: a note is read 10 s after the name came at the earliest, and the board is
 * judged once per duty, so a minute and a half is enough for every case here.
 */
export async function waitForHolder(
  api: Api,
  eventId: string,
  matchId: string,
  wanted: { person: string; status?: string } | null,
  what: string,
  role: string = TABLE,
): Promise<void> {
  await expect
    .poll(() => holderOf(api, eventId, matchId, role), {
      message: what,
      timeout: 90_000,
      intervals: [2_000],
    })
    .toEqual(
      wanted === null ? null : { person: wanted.person, status: wanted.status ?? 'assigned' },
    );
}

/** Two scans after the note could be read: long enough for a wrong replacement to show. */
export const letTheWorkerLook = () => sleep(25_000);

/** A bracket of `fighters`, seeded and filled, with no Pool before it. */
export async function aFilledCup(
  api: Api,
  eventId: string,
  key: string,
  fighters: Person[],
  size: number,
) {
  const cup = await createBracketTournament(api, eventId, {
    name: `Cup ${key}`,
    slug: `cup-${key}`,
    fighters,
    format: FORMAT.poolsSingle,
  });
  await generateBracket(api, cup.id, { phaseType: 'single_elim', qualifyCount: size });
  await api.ok(await api.post(`tournaments/${cup.id}/populate-bracket`, { data: {} }));
  const registrationOf = (person: Person) =>
    [...cup.personByRegistrationId].find(([, one]) => one.id === person.id)![0];
  return { id: cup.id, registrationOf };
}

/** The bout of a bracket place, and the colour a Registration has in it. */
export async function boutAt(api: Api, cupId: string, round: number, position: number) {
  const slot = (await readBracket(api, cupId)).slots.find(
    (one) => one.round === round && one.position === position,
  );
  expect(slot?.matchId, `round ${round}, place ${position} has a bout`).toBeTruthy();
  return slot!;
}

/** The round-1 bout a Registration fights, and its colour there. */
export async function firstBoutOf(api: Api, cupId: string, registrationId: string) {
  const slot = (await readBracket(api, cupId)).slots.find(
    (one) =>
      one.round === 1 && [one.redRegistrationId, one.blueRegistrationId].includes(registrationId),
  );
  expect(slot?.matchId, 'a round-1 bout').toBeTruthy();
  const colour = slot!.redRegistrationId === registrationId ? ('red' as const) : ('blue' as const);
  return { matchId: slot!.matchId!, position: slot!.position, colour };
}
