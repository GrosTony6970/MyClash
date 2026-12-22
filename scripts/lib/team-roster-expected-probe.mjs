/**
 * A roster save that says what it read (migration 0344, `replace_team_members` with `p_expected`): a
 * stale one is refused. Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay.
 * Every call as the service role (the API's client); each case rolled back, but the race.
 *
 * The rows, committed under the seed's Event (the club delete takes them): a team Tournament with
 * Lyon and Race, teams of 3. Lyon holds Anna on Slot 1, Captain, Ben on Slot 2 and Cleo in reserve;
 * Race holds Dan on Slot 1. Eve and Fay are Persons of the Event on no team.
 *
 * What it checks:
 *   - the roster as read, in another order: saved; so is a save with no `p_expected`;
 *   - a member, a Slot number, the Captain or the size that differs: `team_changed`, 23514, its
 *     detail, and the roster stays; so for a roster read before a Person's force delete;
 *   - a roster read with no `size` or no `members`, or with one of them null, is no roster:
 *     `team_changed`, on a team with no member too, and nothing else raises;
 *   - a logo, a name or a colour written in between refuses nothing;
 *   - the same save sent again passes; a live row with no Person is left out of the compare;
 *   - the race, on two connections: two saves from one read, the second waits on the first, then is
 *     refused, and the member the first added stays;
 *   - `team_roster_is` and the write are closed to the web roles.
 */
import postgres from 'postgres';

import { asService, attempt, isRefusal, rolledBack, rolledBackCase } from './armoury-calls-kit.mjs';
import { race } from './team-kind-race.mjs';
import { rosterOf, seat } from './team-roster-race.mjs';

// The 63xx range of the seed's ids: no other probe uses it.
const id = (n) => `ca5c0000-0000-4000-8000-0000000063${n}`;
const TOURNAMENT = id('f1');
const LYON = id('11');
const RACE = id('12');
const [ANNA, BEN, CLEO, DAN, EVE, FAY] = ['21', '22', '23', '24', '25', '26'].map(id);

const reserve = (person) => seat(person, null);
const LYON_READ = { size: 3, members: [seat(ANNA, 1, true), seat(BEN, 2), reserve(CLEO)] };
/** What Marc saves from that read: Eve on Slot 3. */
const WITH_EVE = [...LYON_READ.members, seat(EVE, 3)];
const RACE_READ = { size: 3, members: [seat(DAN, 1)] };

/** The write as the API calls it, with the roster read (null: none). */
const save = (q, team, size, members, expected) =>
  q`SELECT replace_team_members(${team}::uuid, ${size}::int, ${q.json(members)}, '[]'::jsonb,
                                '[]'::jsonb, ${expected === null ? null : q.json(expected)}::jsonb)`;

async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'roster-read', 'Roster read', 'draft', 'team')`;
  for (const [pid, name] of [ANNA, BEN, CLEO, DAN, EVE, FAY].map((pid, at) => [pid, `Read${at}`]))
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${pid}, ${event}, ${name}, 'Probe', ${`${name.toLowerCase()}@read.invalid`})`;
  for (const [team, name, { size, members }] of [
    [LYON, 'Lyon', LYON_READ],
    [RACE, 'Race', RACE_READ],
  ]) {
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${team}, ${TOURNAMENT}, ${name}, ${`read-${name.toLowerCase()}`}, ${size})`;
    await watch.begin(async (tx) => {
      await asService(tx);
      await save(tx, team, size, members, null);
    });
  }
}

/** Saves WITH_EVE as the service role; what it raised, and Lyon's roster after. */
async function after(tx, expected) {
  await asService(tx);
  const { code, message } = await attempt(tx, (sp) => save(sp, LYON, 3, WITH_EVE, expected));
  return { refused: code && `${code} ${message}`, roster: await rosterOf(tx, LYON) };
}

/** Reads that are the live roster: each save passes. */
const TAKEN = [
  {
    what: 'the roster as read, in another order',
    run: (tx) => after(tx, { ...LYON_READ, members: [...LYON_READ.members].reverse() }),
  },
  { what: 'no roster read sent (a Team draw)', run: (tx) => after(tx, null) },
  {
    what: 'a logo, a name and a colour written in between',
    run: async (tx) => {
      await tx`UPDATE teams SET name = 'Lyon Lions', color = 'red', logo_url = 'https://x.invalid/l.png',
                                updated_at = now() + interval '1 minute' WHERE id = ${LYON}`;
      return after(tx, LYON_READ);
    },
  },
  {
    what: 'the same save sent again, its first answer lost',
    run: async (tx) => {
      await after(tx, LYON_READ);
      return after(tx, LYON_READ);
    },
  },
];

async function taken(watch, check) {
  for (const { what, run } of TAKEN)
    await rolledBackCase(
      watch,
      check,
      `${what}: saved`,
      run,
      (value) => value.refused === undefined && value.roster.length === 4,
    );
  await rolledBackCase(
    watch,
    check,
    'a live row with no Person is left out of the compare',
    async (tx) => {
      await tx`INSERT INTO team_slots (team_id, tournament_id, position, person_id)
               VALUES (${LYON}, ${TOURNAMENT}, 3, NULL)`;
      await asService(tx);
      return (
        await tx`SELECT team_roster_is(${LYON}::uuid, 3, ${tx.json(LYON_READ.members)}) AS same`
      )[0].same;
    },
    (same) => same === true,
  );
}

/** What another organiser did since the read: `then` runs as the service role before the save. */
const STALE = [
  {
    what: 'a Reserve added since',
    then: (q) => save(q, LYON, 3, [...LYON_READ.members, reserve(FAY)], null),
  },
  {
    what: 'a Slot number moved since',
    then: (q) => save(q, LYON, 3, [seat(ANNA, 3, true), seat(BEN, 2), reserve(CLEO)], null),
  },
  {
    what: 'the Captain moved since',
    then: (q) => save(q, LYON, 3, [seat(ANNA, 1), seat(BEN, 2, true), reserve(CLEO)], null),
  },
  { what: 'the size changed since', then: (q) => save(q, LYON, 4, LYON_READ.members, null) },
  {
    what: 'a member force deleted since',
    then: (q) => q`SELECT release_person_team_rows(${CLEO}::uuid)`,
  },
];

async function refused(watch, check) {
  for (const { what, then } of STALE) {
    const { error, value } = await rolledBack(watch, async (tx) => {
      await asService(tx);
      await then(tx);
      const before = await rosterOf(tx, LYON);
      let raised = null;
      try {
        await tx.savepoint((sp) => save(sp, LYON, 3, WITH_EVE, LYON_READ));
      } catch (caught) {
        raised = { code: caught.code, message: caught.message, detail: caught.detail };
      }
      return { raised, same: JSON.stringify(before) === JSON.stringify(await rosterOf(tx, LYON)) };
    });
    check(
      `${what}: refused 23514 team_changed, the roster stays`,
      isRefusal(value?.raised, '23514', 'team_changed:') &&
        JSON.parse(value.raised.detail).teamId === LYON &&
        value.same,
      error?.message ?? JSON.stringify(value),
    );
  }
}

/** Half a roster read, sent for a team with no member: the one an empty list equals. */
const HALF_READ = [
  { what: 'no `members`', expected: { size: 3 } },
  { what: 'no `size`', expected: { members: [] } },
  { what: 'neither', expected: {} },
  { what: '`members` null', expected: { size: 3, members: null } },
  { what: '`members` that is no list', expected: { size: 3, members: {} } },
  { what: '`size` null', expected: { size: null, members: [] } },
];

async function halfRead(watch, check) {
  for (const { what, expected } of HALF_READ)
    await rolledBackCase(
      watch,
      check,
      `a roster read with ${what}, for a team with no member: refused 23514 team_changed`,
      async (tx) => {
        await asService(tx);
        await save(tx, LYON, 3, [], null);
        return after(tx, expected);
      },
      (value) => value.refused?.startsWith('23514 team_changed:') && value.roster.length === 0,
    );
}

/** Two saves from one read, at once: Ann adds Fay in reserve, Marc makes Dan the Captain. */
async function oneReadRace(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => save(tx, RACE, 3, [seat(DAN, 1), reserve(FAY)], RACE_READ),
    (sp) => save(sp, RACE, 3, [seat(DAN, 1, true)], RACE_READ),
  );
  check('two saves from one read: the second waits on the first', waited, 'not blocked');
  check(
    'two saves from one read: the second is refused team_changed',
    b.code === '23514' && b.refused?.startsWith('team_changed:') === true,
    JSON.stringify(b),
  );
  const after = await rosterOf(conns.watch, RACE);
  check(
    'two saves from one read: Fay stays, and Dan is no Captain',
    JSON.stringify(after) ===
      JSON.stringify([
        [1, DAN, false],
        [null, FAY, false],
      ]),
    JSON.stringify(after),
  );
}

async function closed(watch, check) {
  const [row] = await watch`
    SELECT bool_or(has_function_privilege(r.role, p.oid, 'EXECUTE')) AS web,
           count(DISTINCT p.oid)::int AS functions
      FROM pg_proc p, (VALUES ('anon'), ('authenticated')) AS r(role)
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('team_roster_is', 'replace_team_members')`;
  check(
    'no web role runs the roster compare or the write, each of one signature',
    row.web === false && row.functions === 2,
    JSON.stringify(row),
  );
}

/** Every case; each check counted by the caller's `check(label, ok, detail)`. */
export async function teamRosterExpectedCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await taken(watch, check);
    await refused(watch, check);
    await halfRead(watch, check);
    await closed(watch, check);
    await oneReadRace(conns, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
