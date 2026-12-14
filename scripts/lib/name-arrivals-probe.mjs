/**
 * The note written when a name enters a bout or a team (migration 0311, `bout_name_arrivals`). Run by
 * the cascade probe (`db-cascade-probe.mjs`) on its disposable replay. Every case is the service
 * role's (the API's client) and is rolled back; the rows it needs are of the seed's Event.
 *
 * The story: Anna, Ben and Cleo fight in the seed's individual Tournament. Paul wins his way into a
 * bout, is corrected out of it, a colour is swapped: only a name that was not there before is noted.
 *
 * What it checks:
 *   - a bout with no name writes 0; its red side set, 1; its blue side set after, 1; a bout inserted
 *     with both names, 2; a team side, 1 with the team;
 *   - the colour swap (`swap_exchange_sides`), a side cleared, the same side written again: 0; a
 *     side replaced: 1, the new name only;
 *   - a completed bout whose side is set: 0;
 *   - a note names the Event of the bout, and is not read before 10 seconds;
 *   - a roster saved with no change: 0; a member added: 1, hers; a member moved to another seat: 1;
 *     a member taken off: 0;
 *   - neither web role reads a row or writes one.
 */
import { rolledBack, rolledBackCase } from './lineup-write-kit.mjs';
import { replace, seat } from './team-roster-race.mjs';

// The 71xx range of the seed's ids: no other probe uses it.
const id = (n) => `ca5c0000-0000-4000-8000-0000000071${n}`;
// The seed's own individual Tournament, its Pool phase and its copy of the rules.
const PHASE = 'ca5c0000-0000-4000-8000-0000000000b1';
const COPY = 'ca5c0000-0000-4000-8000-0000000000d1';
const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f1';
// Its team Tournament, the same way.
const TEAM_PHASE = 'ca5c0000-0000-4000-8000-0000000000b2';
const TEAM_COPY = 'ca5c0000-0000-4000-8000-0000000000d2';
const TEAM_TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f2';

const PERSON = { anna: id('01'), ben: id('02'), cleo: id('03') };
const REG = { anna: id('11'), ben: id('12'), cleo: id('13') };
const LYON = id('21');
const BOUT = id('31');

/** Every note goes: the seed's own bouts and the cases before wrote some. */
const forget = (tx) => tx`DELETE FROM bout_name_arrivals`;

/** The rows each case starts from, with no note left. */
async function start(tx, event) {
  for (const [name, person] of Object.entries(PERSON)) {
    await tx`INSERT INTO persons (id, event_id, given_name, family_name)
             VALUES (${person}, ${event}, ${name}, 'Arrival')`;
    await tx`INSERT INTO registrations (id, tournament_id, person_id)
             VALUES (${REG[name]}, ${TOURNAMENT}, ${person})`;
  }
  await tx`INSERT INTO teams (id, tournament_id, name, slug, size)
           VALUES (${LYON}, ${TEAM_TOURNAMENT}, 'Lyon Arrivals', 'lyon-arrivals', 3)`;
  await forget(tx);
}

const addBout = (tx, red, blue, status = 'scheduled') =>
  tx`INSERT INTO matches (id, phase_id, match_rules_id, red_registration_id, blue_registration_id, status)
     VALUES (${BOUT}, ${PHASE}, ${COPY}, ${red}, ${blue}, ${status})`;

const sides = (tx, red, blue) =>
  tx`UPDATE matches SET red_registration_id = ${red}, blue_registration_id = ${blue}
      WHERE id = ${BOUT}`;

/** Who was noted, by id: the Registration, the team or the Person. */
const noted = async (tx) =>
  (
    await tx`SELECT coalesce(person_id, registration_id, team_id) AS who
               FROM bout_name_arrivals ORDER BY 1`
  ).map((row) => row.who);

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);

/** One act on a bout that starts as `[red, blue]`: the names it notes are exactly `wanted`. */
async function boutCase({ watch, check, event }, what, [red, blue], act, wanted, status) {
  await rolledBackCase(
    { watch },
    check,
    what,
    async (tx) => {
      await start(tx, event);
      await addBout(tx, red, blue, status);
      await forget(tx);
      await act(tx);
      return noted(tx);
    },
    (found) => same(found, wanted),
  );
}

async function insertedBout(conns) {
  const { check, event } = conns;
  await rolledBackCase(
    conns,
    check,
    'a bout inserted with no name writes no note, one with two names writes two',
    async (tx) => {
      await start(tx, event);
      await addBout(tx, null, null);
      const none = await noted(tx);
      await tx`DELETE FROM matches WHERE id = ${BOUT}`;
      await addBout(tx, REG.anna, REG.ben);
      const [{ ours, waits }] = await tx`
        SELECT bool_and(event_id = ${event} AND match_id = ${BOUT}) AS ours,
               bool_and(next_try_at = now() + interval '10 seconds') AS waits
          FROM bout_name_arrivals`;
      return [none, await noted(tx), ours, waits];
    },
    (found) => same(found, [[], [REG.anna, REG.ben], true, true]),
  );
}

async function changedSides(conns) {
  const { anna, ben, cleo } = REG;
  await boutCase(conns, 'a first name is noted', [null, null], (tx) => sides(tx, anna, null), [
    anna,
  ]);
  await boutCase(
    conns,
    'a second name alone is noted',
    [anna, null],
    (tx) => sides(tx, anna, ben),
    [ben],
  );
  await boutCase(
    conns,
    'a side replaced notes the new name only',
    [anna, ben],
    (tx) => sides(tx, cleo, ben),
    [cleo],
  );
  await boutCase(
    conns,
    'a cleared side notes nothing',
    [anna, ben],
    (tx) => sides(tx, anna, null),
    [],
  );
  await boutCase(
    conns,
    'the same sides written again note nothing',
    [anna, ben],
    (tx) => sides(tx, anna, ben),
    [],
  );
  await boutCase(
    conns,
    'the colour swap notes nothing',
    [anna, ben],
    (tx) => tx`SELECT swap_exchange_sides(${BOUT}::uuid)`,
    [],
  );
  await boutCase(
    conns,
    'a name in a completed bout is not noted',
    [null, null],
    (tx) => sides(tx, anna, ben),
    [],
    'completed',
  );
}

async function teamSide({ watch, check, event }) {
  await rolledBackCase(
    { watch },
    check,
    'a team side is noted by its team',
    async (tx) => {
      await start(tx, event);
      await tx`INSERT INTO matches (id, phase_id, match_rules_id) VALUES (${BOUT}, ${TEAM_PHASE}, ${TEAM_COPY})`;
      await tx`UPDATE matches SET red_team_id = ${LYON} WHERE id = ${BOUT}`;
      return (
        await tx`SELECT match_id, team_id, registration_id, person_id FROM bout_name_arrivals`
      )[0];
    },
    (row) =>
      row?.match_id === BOUT && row.team_id === LYON && !row.registration_id && !row.person_id,
  );
}

/** Lyon is saved as Anna 1 and Ben 2, then as `members`: the Persons that second save notes. */
async function rosterCase({ watch, check, event }, what, members, wanted) {
  await rolledBackCase(
    { watch },
    check,
    what,
    async (tx) => {
      await start(tx, event);
      await replace(tx, LYON, 3, [seat(PERSON.anna, 1), seat(PERSON.ben, 2)]);
      await forget(tx);
      await replace(tx, LYON, 3, members);
      return noted(tx);
    },
    (found) => same(found, wanted),
  );
}

async function rosterCases(conns) {
  const { anna, ben, cleo } = PERSON;
  await rosterCase(
    conns,
    'a roster saved with no change notes nobody',
    [seat(anna, 1), seat(ben, 2)],
    [],
  );
  await rosterCase(
    conns,
    'a member added is noted, alone',
    [seat(anna, 1), seat(ben, 2), seat(cleo, 3)],
    [cleo],
  );
  await rosterCase(
    conns,
    'a member moved to another seat is noted again',
    [seat(anna, 1), seat(ben, 3)],
    [ben],
  );
  await rosterCase(conns, 'a member taken off notes nobody', [seat(anna, 1)], []);
}

async function closedToWebRoles({ watch, check, event }) {
  for (const role of ['anon', 'authenticated']) {
    const write = await rolledBack(watch, async (tx) => {
      await tx`SET LOCAL ROLE ${tx(role)}`;
      await tx`INSERT INTO bout_name_arrivals (event_id, match_id, registration_id)
               VALUES (${event}, ${BOUT}, ${REG.anna})`;
    });
    check(
      `${role} writes no note`,
      write.error?.code === '42501',
      write.error?.message ?? 'it did',
    );
    const read = await rolledBack(watch, async (tx) => {
      await start(tx, event);
      await addBout(tx, REG.anna, REG.ben);
      await tx`SET LOCAL ROLE ${tx(role)}`;
      return tx`SELECT id FROM bout_name_arrivals`;
    });
    // anon is answered no row (RLS, no rule); a signed-in reader has no read grant at all (0273).
    check(
      `${role} reads no note`,
      read.error ? read.error.code === '42501' : read.value.length === 0,
      read.error?.message ?? `read ${read.value?.length}`,
    );
  }
}

export async function nameArrivalsCases(conns) {
  await insertedBout(conns);
  await changedSides(conns);
  await teamSide(conns);
  await rosterCases(conns);
  await closedToWebRoles(conns);
}
