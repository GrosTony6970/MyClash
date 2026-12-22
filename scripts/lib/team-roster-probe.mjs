/**
 * The roster write (migrations 0291 and 0298, `replace_team_members`): one call replaces a team's
 * whole roster, its named Slots and Reserves and its size, or refuses with a named reason. A save
 * keeps the row of a member who does not change, and retires a row with history: which rows stay is
 * `team-roster-history-probe.mjs`'s; here, only who is on which number after it. Run by the
 * cascade probe (`db-cascade-probe.mjs`), which commits its seed on a disposable replay: the races
 * need two connections that see each other's committed rows.
 *
 * The rows: a team Tournament of the seed's Event with six teams, seven Persons of that Event and
 * one of a second Event of the seed's club. All committed; the club delete takes them.
 *
 * What it checks, every call as the service role (the API's client):
 *   - each named refusal, in a savepoint, with SQLSTATE 23514, its message prefix and its whole
 *     JSON `detail`; every other check passes on that payload, so the named one is the one that
 *     fires (a missing Person also belongs to no Event: the Person check runs first);
 *   - a move (Slot 1 and Slot 2 swap their Persons), and a size cut with the cut Slot emptied in the
 *     same call, both succeed: row by row each breaks a unique index;
 *   - two teams of the Tournament name the same Person at once, forced to overlap on two
 *     connections (`team-kind-race.mjs`'s `race`): the second waits, then gets 23505 on
 *     `team_slots_one_team_per_person`;
 *   - two saves of the same team at once: the second waits on the team-row lock, then replaces
 *     the first's roster whole, with no 23505;
 *   - two teams name the same two Persons in opposite order at once: one 23505, no deadlock
 *     (40P01), with a probe-only trigger that holds the first save after one row
 *     (`team-roster-race.mjs`, which also holds the call itself);
 *   - `anon` and `authenticated` cannot execute the function; `service_role` can.
 */
import postgres from 'postgres';

import { race } from './team-kind-race.mjs';
import { oppositeOrderRace, replace, rosterOf, seat } from './team-roster-race.mjs';

const OTHER_EVENT = 'ca5c0000-0000-4000-8000-0000000010e2';
const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000010f1';
const LYON = 'ca5c0000-0000-4000-8000-000000001011';
const PARIS = 'ca5c0000-0000-4000-8000-000000001012';
const RACE_ONE = 'ca5c0000-0000-4000-8000-000000001013';
const RACE_TWO = 'ca5c0000-0000-4000-8000-000000001014';
const CROSS_ONE = 'ca5c0000-0000-4000-8000-000000001015';
const CROSS_TWO = 'ca5c0000-0000-4000-8000-000000001016';
// No team has this id.
const NO_TEAM = 'ca5c0000-0000-4000-8000-0000000010ff';
// Persons of the seed's Event, in `person_id` order.
const ANNA = 'ca5c0000-0000-4000-8000-000000001101';
const BEN = 'ca5c0000-0000-4000-8000-000000001102';
const CLEO = 'ca5c0000-0000-4000-8000-000000001103';
const DAN = 'ca5c0000-0000-4000-8000-000000001104';
const EVE = 'ca5c0000-0000-4000-8000-000000001105';
const FAY = 'ca5c0000-0000-4000-8000-000000001106';
const GIL = 'ca5c0000-0000-4000-8000-000000001107';
// A Person of the second Event; and an id no Person has.
const ZED = 'ca5c0000-0000-4000-8000-000000001109';
const GHOST = 'ca5c0000-0000-4000-8000-0000000011ff';
const ROLLBACK = new Error('rollback');

const reserve = (person, captain = false) => seat(person, null, captain);

const sizeOf = async (q, team) => (await q`SELECT size FROM teams WHERE id = ${team}`)[0].size;

/** The rows every case reads, committed. */
async function seed(watch, event) {
  await watch`INSERT INTO events (id, organization_id, slug, name, start_date, end_date, status, event_kind)
              SELECT ${OTHER_EVENT}, organization_id, 'roster-probe-other', 'Roster other', start_date,
                     end_date, 'published', 'standard'
                FROM events WHERE id = ${event}`;
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'roster-probe', 'Roster probe', 'draft', 'team')`;
  const teams = [
    [LYON, 'Lyon Blades'],
    [PARIS, 'Paris Steel'],
    [RACE_ONE, 'Race one'],
    [RACE_TWO, 'Race two'],
    [CROSS_ONE, 'Cross one'],
    [CROSS_TWO, 'Cross two'],
  ];
  for (const [id, name] of teams)
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${id}, ${TOURNAMENT}, ${name}, ${name.toLowerCase().replace(' ', '-')}, 3)`;
  const persons = [
    [ANNA, event, 'Anna'],
    [BEN, event, 'Ben'],
    [CLEO, event, 'Cleo'],
    [DAN, event, 'Dan'],
    [EVE, event, 'Eve'],
    [FAY, event, 'Fay'],
    [GIL, event, 'Gil'],
    [ZED, OTHER_EVENT, 'Zed'],
  ];
  for (const [id, eventId, name] of persons)
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${id}, ${eventId}, ${name}, 'Roster', ${`${name.toLowerCase()}@roster.invalid`})`;
}

/** Runs `body` as the service role in a transaction it always rolls back; its value or error. */
async function rolledBack(watch, body) {
  let value;
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      value = await body(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error };
  }
  return { value };
}

/** Lyon's and Paris's rosters, committed: every refusal and success case starts from them. */
async function startingRosters(watch, check) {
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      await replace(tx, PARIS, 3, [seat(DAN, 1)]);
      await replace(tx, LYON, 3, [seat(ANNA, 1), seat(BEN, 2), seat(CLEO, 3, true)]);
    });
    check('the starting rosters are saved', true, '');
  } catch (error) {
    check('the starting rosters are saved', false, error.message);
  }
}

/**
 * Each refusal: the team, the size and the members sent, the prefix and the whole `detail`. Every
 * check other than the named one passes on its payload.
 */
const REFUSALS = [
  {
    what: 'a team deleted during the save',
    call: (q) => replace(q, NO_TEAM, 3, [seat(ANNA, 1)]),
    prefix: 'team_not_found:',
    detail: { teamId: NO_TEAM },
  },
  {
    what: 'a Person deleted after the page loaded',
    call: (q) => replace(q, LYON, 3, [seat(ANNA, 1), seat(GHOST, 2)]),
    prefix: 'team_member_gone:',
    detail: { personId: GHOST },
  },
  {
    what: 'a Person of another Event',
    call: (q) => replace(q, LYON, 3, [seat(ANNA, 1), seat(ZED, 2)]),
    prefix: 'team_member_of_event:',
    detail: { personId: ZED },
  },
  {
    what: 'a Slot above the size',
    call: (q) => replace(q, LYON, 2, [seat(ANNA, 1), seat(BEN, 3)]),
    prefix: 'team_seat_above_size:',
    detail: { position: 3, personId: BEN, size: 2 },
  },
  {
    what: 'more than 10 Slots and Reserves',
    call: (q) => replace(q, LYON, 8, [seat(ANNA, 1), reserve(BEN), reserve(CLEO), reserve(EVE)]),
    prefix: 'team_members_cap:',
    detail: { size: 8, reserves: 3 },
  },
  {
    what: 'a Person of another team of the Tournament',
    call: (q) => replace(q, LYON, 3, [seat(ANNA, 1), seat(DAN, 2)]),
    prefix: 'team_member_elsewhere:',
    detail: { personId: DAN, teamId: PARIS, teamName: 'Paris Steel' },
  },
];

/** An object's JSON with its keys sorted: jsonb orders keys its own way (shorter first). */
const byKey = (value) =>
  JSON.stringify(
    value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort()) : value,
  );

async function refusals(watch, check) {
  for (const spec of REFUSALS) {
    const { error } = await rolledBack(watch, (tx) => tx.savepoint((sp) => spec.call(sp)));
    check(
      `${spec.what}: refused 23514 with ${spec.prefix}`,
      error?.code === '23514' && error.message?.startsWith(spec.prefix) === true,
      error ? `${error.code} ${error.message}` : 'accepted',
    );
    let detail;
    try {
      detail = JSON.parse(error?.detail ?? 'null');
    } catch {
      detail = error?.detail;
    }
    check(
      `${spec.what}: its detail`,
      byKey(detail) === byKey(spec.detail),
      `${JSON.stringify(detail)}, not ${JSON.stringify(spec.detail)}`,
    );
  }
}

/** Saves that break a unique index row by row: each succeeds, and leaves the roster sent. */
const SAVES = [
  {
    what: 'a move of Slot 1 and Slot 2',
    size: 3,
    members: [seat(ANNA, 2), seat(BEN, 1), seat(CLEO, 3, true)],
    after: [
      [1, BEN, false],
      [2, ANNA, false],
      [3, CLEO, true],
    ],
  },
  {
    what: 'a size cut with Slot 3 emptied, the captain moved',
    size: 2,
    members: [seat(ANNA, 1), seat(BEN, 2, true)],
    after: [
      [1, ANNA, false],
      [2, BEN, true],
    ],
  },
];

async function saves(watch, check) {
  for (const spec of SAVES) {
    const { error, value } = await rolledBack(watch, async (tx) => {
      await replace(tx, LYON, spec.size, spec.members);
      return { size: await sizeOf(tx, LYON), roster: await rosterOf(tx, LYON) };
    });
    check(`${spec.what}: saved`, error === undefined, error?.message ?? '');
    check(
      `${spec.what}: the size and the roster after`,
      JSON.stringify(value) === JSON.stringify({ size: spec.size, roster: spec.after }),
      JSON.stringify(value),
    );
  }
}

/** Two teams name Eve at once: the second waits, then the unique index refuses it. */
async function samePersonRace(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => replace(tx, RACE_ONE, 3, [seat(EVE, 1)]),
    (sp) => replace(sp, RACE_TWO, 3, [seat(EVE, 1)]),
  );
  check(
    'the same Person on two teams at once: the second waits on the first',
    waited,
    'not blocked',
  );
  check(
    'the same Person on two teams at once: the second gets 23505 on team_slots_one_team_per_person',
    b.code === '23505' && b.constraint === 'team_slots_one_team_per_person',
    JSON.stringify(b),
  );
  const after = [await rosterOf(conns.watch, RACE_ONE), await rosterOf(conns.watch, RACE_TWO)];
  check(
    'the same Person on two teams at once: the first team holds her, the second nobody',
    JSON.stringify(after) === JSON.stringify([[[1, EVE, false]], []]),
    JSON.stringify(after),
  );
}

/**
 * Two saves of the same team at once (Race one, which holds Eve on Slot 1 after the race above):
 * the second waits on the first's team-row lock (`for update`), then replaces the roster the
 * first left, whole: no 23505. Without the lock the second would delete the rows of before the
 * first, keep the first's, and add its own on top: a 23505 or a union of both rosters.
 */
async function sameTeamRace(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => replace(tx, RACE_ONE, 3, [seat(EVE, 2)]),
    (sp) => replace(sp, RACE_ONE, 2, [seat(EVE, 1, true)]),
  );
  check('two saves of the same team at once: the second waits on the first', waited, 'not blocked');
  check(
    'two saves of the same team at once: the second is taken, no 23505',
    b.code === undefined,
    JSON.stringify(b),
  );
  const after = {
    size: await sizeOf(conns.watch, RACE_ONE),
    roster: await rosterOf(conns.watch, RACE_ONE),
  };
  check(
    'two saves of the same team at once: the later wins whole, its size and its roster',
    JSON.stringify(after) === JSON.stringify({ size: 2, roster: [[1, EVE, true]] }),
    JSON.stringify(after),
  );
}

/** Only the service role executes the function: a web role is refused (42501). */
async function webRolesRefused(watch, check) {
  const signature = 'public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb)';
  const [row] = await watch`
    SELECT has_function_privilege('anon', ${signature}::regprocedure, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', ${signature}::regprocedure, 'EXECUTE') AS authed,
           has_function_privilege('service_role', ${signature}::regprocedure, 'EXECUTE') AS service`;
  check(
    'only service_role may execute replace_team_members',
    row.anon === false && row.authed === false && row.service === true,
    JSON.stringify(row),
  );
  for (const role of ['anon', 'authenticated']) {
    let code = 'accepted';
    try {
      await watch.begin(async (tx) => {
        // `role` is one of the two names above, never input.
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await replace(tx, LYON, 3, [seat(ANNA, 1)]);
        throw ROLLBACK;
      });
    } catch (error) {
      code = error === ROLLBACK ? 'accepted' : error.code;
    }
    check(`${role} calling replace_team_members is refused 42501`, code === '42501', code);
  }
}

/** Every case; each check counted by the caller's `check(label, ok, detail)`. */
export async function teamRosterCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await startingRosters(watch, check);
    await refusals(watch, check);
    await saves(watch, check);
    await webRolesRefused(watch, check);
    await samePersonRace(conns, check);
    await sameTeamRace(conns, check);
    await oppositeOrderRace(conns, check, [CROSS_ONE, CROSS_TWO], [FAY, GIL]);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
