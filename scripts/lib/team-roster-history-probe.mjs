/**
 * What a roster save keeps, retires and deletes, and what a force delete leaves (migration 0298,
 * `replace_team_members` and `release_person_team_rows`, rulings 1181, 1194 and 1197). Run by the
 * cascade probe (`db-cascade-probe.mjs`) after `team-roster-probe.mjs`, on a disposable replay: the
 * races (`team-roster-history-race.mjs`, which also holds the rows) need two connections that see
 * each other's committed rows.
 *
 * The rows: a team Tournament of the seed's Event, with a phase, a copy of the rules, seven teams
 * and their bouts. Lyon has a bout not started and a member who left, Eve; Nantes (red) and Lille
 * (blue) have a completed one. All committed; the club delete takes them.
 *
 * What it checks, every call as the service role (the API's client). Each case runs rolled back,
 * with the keys checked at commit forced, and reads every row of its team: which row it is, its
 * number, its Person, the captain mark, and when it was retired; and that no row of another team
 * changed, of a team of another Tournament that holds two of the same Persons either:
 *   - a save that changes nothing keeps every row, the Reserve too, as it was (`created_at` too), and
 *     touches the team;
 *   - the captain mark moves between two kept rows, and goes when none is sent;
 *   - a member with no history is deleted, also when a hit names a kept member, when the team's bout
 *     has no plan or is planned later, and when a bout of two other teams is completed;
 *   - a member of a team whose bout is not completed is retired once it is running, paused, started,
 *     or its planned time has come;
 *   - a member a line-up names is retired; the one that replaces them is a new row; one who changes
 *     number too, and their captain mark goes;
 *   - each key that names a row retires it, alone, and an entry that is voided does too; the keys
 *     are those the catalog holds;
 *   - a member of a team with a completed bout is retired, red or blue;
 *   - a row retired before keeps its date, and a member who comes back is a new row;
 *   - a Person sent on two numbers is refused, not dropped;
 *   - a force delete: a row an entry names stays with no Person, retired, no captain, a Reserve's
 *     too, and one retired before keeps its date; a row nothing names goes, a retired one and
 *     one of another Tournament too;
 *   - no web role executes the two functions 0298 adds;
 *   - the races: see `team-roster-history-race.mjs`.
 */
import { isDeepStrictEqual } from 'node:util';

import postgres from 'postgres';

import { rolledBack } from './swap-sides-probe.mjs';
import {
  BOUT,
  hit,
  LILLE,
  lineUp,
  LYON,
  NANTES,
  PEOPLE,
  rosterHistoryRaces,
  rowOf,
  seedHistory,
  TOURNAMENT,
} from './team-roster-history-race.mjs';
import { replace, seat } from './team-roster-race.mjs';

const NAMES = Object.fromEntries(Object.entries(PEOPLE).map(([name, person]) => [person, name]));

/** Lyon's roster as the seed saved it, as a save sends it. */
const LYON_SENT = [seat(PEOPLE.Anna, 1, true), seat(PEOPLE.Ben, 2), seat(PEOPLE.Cleo, null)];
const ANNA_LIVE = ['Anna', 1, 'Anna', true, 'live'];
const BEN_LIVE = ['Ben', 2, 'Ben', false, 'live'];
const CLEO_LIVE = ['Cleo', null, 'Cleo', false, 'live'];
const EVE_LEFT = ['Eve', 2, 'Eve', false, 'before'];
const DAVID_NEW = ['new', 2, 'David', false, 'live'];
const BEN_LEFT = ['Ben', 2, 'Ben', false, 'now'];

const release = (tx, person) => tx`SELECT release_person_team_rows(${person})`;

/** Whose row each id is, before a case: the name of its Person. */
const ownersOf = async (tx) =>
  new Map(
    (await tx`SELECT id, person_id FROM team_slots WHERE tournament_id = ${TOURNAMENT}`).map(
      (row) => [row.id, NAMES[row.person_id]],
    ),
  );

/**
 * Every row of a team after a case: `[whose row it was before, or 'new'; number; Person; captain;
 * live, retired now, or retired before]`, the live ones first, by number then Reserves.
 */
async function rowsOf(tx, team, owners) {
  const rows = await tx`SELECT id, position, person_id, is_captain,
                               CASE WHEN retired_at IS NULL THEN 'live'
                                    WHEN retired_at = now() THEN 'now'
                                    WHEN retired_at = '2026-10-01' THEN 'before'
                                    ELSE retired_at::text END AS retired
                          FROM team_slots WHERE team_id = ${team} AND tournament_id = ${TOURNAMENT}`;
  return rows
    .map((row) => [
      owners.get(row.id) ?? 'new',
      row.position,
      NAMES[row.person_id] ?? null,
      row.is_captain,
      row.retired,
    ])
    .sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
}

const sortKey = ([owner, position, , , retired]) =>
  `${retired === 'live' ? 0 : 1} ${position ?? 99} ${owner}`;

const othersOf = (tx, team) => tx`SELECT * FROM team_slots WHERE team_id <> ${team} ORDER BY id`;

const columnsOf = async (tx, team) => [
  ...(await tx`SELECT * FROM team_slots WHERE team_id = ${team} ORDER BY id`),
];

/**
 * A case on a team, rolled back: `body`, then every row of the team, and of the others: as they
 * were, but for those of the Person the case `releases`; and, when it is `untouched`, every column of
 * the team's rows as it was. One check.
 */
async function leaves(conns, check, { what, team = LYON, body, rows, releases, untouched }) {
  const { error, value } = await rolledBack(conns.watch, async (tx) => {
    const owners = await ownersOf(tx);
    const others = (await othersOf(tx, team)).filter((row) => row.person_id !== releases);
    const own = untouched && (await columnsOf(tx, team));
    await body(tx);
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
    const same =
      isDeepStrictEqual([...(await othersOf(tx, team))], others) &&
      (!untouched || isDeepStrictEqual(await columnsOf(tx, team), own));
    return { same, rows: await rowsOf(tx, team, owners) };
  });
  check(
    what,
    error === undefined && value.same && JSON.stringify(value.rows) === JSON.stringify(rows),
    error?.message ?? JSON.stringify(value),
  );
}

/** Lyon with David in Ben's place: the save every "a row stays or goes" case makes. */
const davidForBen = (tx) =>
  replace(tx, LYON, 3, [seat(PEOPLE.Anna, 1, true), seat(PEOPLE.David, 2), LYON_SENT[2]]);
const LYON_WITH_DAVID = [ANNA_LIVE, DAVID_NEW, CLEO_LIVE];

/**
 * Lyon's bout, not completed, given `set` (a constant of this file), then David in Ben's place, whom
 * nothing names: Ben is retired once the bout is in play, started, or its planned time has come (a
 * result typed later is told by the roster of that time, ruling 1194); deleted while still to come.
 */
const boutCases = () =>
  [
    ['was planned an hour ago', "scheduled_at = now() - interval '1 hour'", true],
    ['is planned now', 'scheduled_at = now()', true],
    ['is planned in an hour', "scheduled_at = now() + interval '1 hour'", false],
    ['is running', "status = 'running'", true],
    ['is paused', "status = 'paused'", true],
    ['has a start but is scheduled again', "started_at = now() - interval '1 hour'", true],
  ].map(([what, set, kept]) => ({
    what: `a member nothing names, whose team's bout ${what}, is ${kept ? 'retired' : 'deleted'}`,
    body: async (tx) => {
      await tx.unsafe(`UPDATE matches SET ${set} WHERE id = $1`, [BOUT]);
      await davidForBen(tx);
    },
    rows: kept ? [...LYON_WITH_DAVID, BEN_LEFT, EVE_LEFT] : [...LYON_WITH_DAVID, EVE_LEFT],
  }));

const CASES = [
  {
    what: 'a save that changes nothing keeps every row',
    body: (tx) => replace(tx, LYON, 3, LYON_SENT),
    untouched: true,
    rows: [ANNA_LIVE, BEN_LIVE, CLEO_LIVE, EVE_LEFT],
  },
  {
    what: 'the captain mark moves between two kept rows',
    body: (tx) =>
      replace(tx, LYON, 3, [seat(PEOPLE.Anna, 1), seat(PEOPLE.Ben, 2, true), LYON_SENT[2]]),
    rows: [
      ['Anna', 1, 'Anna', false, 'live'],
      ['Ben', 2, 'Ben', true, 'live'],
      CLEO_LIVE,
      EVE_LEFT,
    ],
  },
  {
    what: 'the captain mark goes from a kept row when no captain is sent',
    body: (tx) => replace(tx, LYON, 3, [seat(PEOPLE.Anna, 1), ...LYON_SENT.slice(1)]),
    rows: [['Anna', 1, 'Anna', false, 'live'], BEN_LIVE, CLEO_LIVE, EVE_LEFT],
  },
  {
    what: 'a member nothing names is deleted, whose team has no completed bout',
    body: async (tx) => {
      await hit(tx, { red: await rowOf(tx, PEOPLE.Anna) });
      await davidForBen(tx);
    },
    rows: [...LYON_WITH_DAVID, EVE_LEFT],
  },
  ...boutCases(),
  {
    what: 'a member a line-up names is retired, and who replaces them is a new row',
    body: async (tx) => {
      await lineUp(tx, { slot: await rowOf(tx, PEOPLE.Ben) });
      await hit(tx, { red: await rowOf(tx, PEOPLE.Eve) });
      await davidForBen(tx);
    },
    rows: [...LYON_WITH_DAVID, BEN_LEFT, EVE_LEFT],
  },
  {
    what: 'a captain who becomes a Reserve: the row a line-up names is retired with no captain mark',
    body: async (tx) => {
      await lineUp(tx, { slot: await rowOf(tx, PEOPLE.Anna) });
      await replace(tx, LYON, 3, [
        seat(PEOPLE.Ben, 2),
        seat(PEOPLE.Cleo, null),
        seat(PEOPLE.Anna, null, true),
      ]);
    },
    rows: [
      BEN_LIVE,
      CLEO_LIVE,
      ['new', null, 'Anna', true, 'live'],
      ['Anna', 1, 'Anna', false, 'now'],
      EVE_LEFT,
    ],
  },
  {
    what: 'a member who comes back to their number is a new row, and the old one keeps its date',
    body: (tx) =>
      replace(tx, LYON, 3, [seat(PEOPLE.Anna, 1), seat(PEOPLE.Eve, 2, true), LYON_SENT[2]]),
    rows: [
      ['Anna', 1, 'Anna', false, 'live'],
      ['new', 2, 'Eve', true, 'live'],
      CLEO_LIVE,
      EVE_LEFT,
    ],
  },
  {
    what: 'a member of a team with a completed bout, its red side, is retired',
    team: NANTES,
    body: (tx) => replace(tx, NANTES, 3, [seat(PEOPLE.Fay, 1)]),
    rows: [
      ['Fay', 1, 'Fay', false, 'live'],
      ['Gil', 2, 'Gil', false, 'now'],
    ],
  },
  {
    what: 'a member of a team with a completed bout, its blue side, is retired',
    team: LILLE,
    body: (tx) => replace(tx, LILLE, 3, [seat(PEOPLE.Hugo, 1)]),
    rows: [
      ['Hugo', 1, 'Hugo', false, 'live'],
      ['Ida', 2, 'Ida', false, 'now'],
    ],
  },
  {
    what: 'a force delete of a captain a line-up names: no Person, retired, no captain mark',
    body: async (tx) => {
      await lineUp(tx, { slot: await rowOf(tx, PEOPLE.Anna) });
      await release(tx, PEOPLE.Anna);
    },
    rows: [BEN_LIVE, CLEO_LIVE, ['Anna', 1, null, false, 'now'], EVE_LEFT],
  },
  {
    what: 'a force delete of a Reserve a line-up names: no Person, no number, retired',
    body: async (tx) => {
      await lineUp(tx, { slot: await rowOf(tx, PEOPLE.Cleo) });
      await release(tx, PEOPLE.Cleo);
    },
    rows: [ANNA_LIVE, BEN_LIVE, EVE_LEFT, ['Cleo', null, null, false, 'now']],
  },
  {
    what: 'a force delete of a past member a line-up names: no Person, and the date stays',
    body: async (tx) => {
      await lineUp(tx, { slot: await rowOf(tx, PEOPLE.Eve) });
      await release(tx, PEOPLE.Eve);
    },
    rows: [ANNA_LIVE, BEN_LIVE, CLEO_LIVE, ['Eve', 2, null, false, 'before']],
  },
  {
    what: 'a force delete of a member nothing names deletes the row, and one of another Tournament',
    body: async (tx) => {
      await hit(tx, { red: await rowOf(tx, PEOPLE.Anna) });
      await release(tx, PEOPLE.Ben);
    },
    releases: PEOPLE.Ben,
    rows: [ANNA_LIVE, CLEO_LIVE, EVE_LEFT],
  },
  {
    what: 'a force delete of a past member nothing names deletes the row',
    body: (tx) => release(tx, PEOPLE.Eve),
    rows: [ANNA_LIVE, BEN_LIVE, CLEO_LIVE],
  },
];

/** A card or a protest of Lyon in its bout, stamped with `slot`. */
const card = (tx, slot) =>
  tx`INSERT INTO match_penalties (client_uuid, match_id, tournament_id, team_id, sequence, card,
                                  occurred_at, team_slot_id, position)
     VALUES (gen_random_uuid(), ${BOUT}, ${TOURNAMENT}, ${LYON}, 1, 'yellow', now(), ${slot}, 2)`;
const protest = (tx, slot) =>
  tx`INSERT INTO match_protests (client_uuid, match_id, tournament_id, team_id, sequence,
                                 occurred_at, team_slot_id, position)
     VALUES (gen_random_uuid(), ${BOUT}, ${TOURNAMENT}, ${LYON}, 1, now(), ${slot}, 2)`;
/** Place 1 of Lyon's declared order in its bout: `slot` fights as number 2 (0301). */
const order = (tx, slot) =>
  tx`INSERT INTO match_orders (client_uuid, match_id, team_id, place, position, team_slot_id)
     VALUES (gen_random_uuid(), ${BOUT}, ${LYON}, 1, 2, ${slot})`;

/** Each key on `team_slots`, and an entry that names a row through it alone. */
const KEYS = [
  ['exchanges_blue_team_slot_id_fkey', "a hit's blue stamp", (tx, blue) => hit(tx, { blue })],
  ['exchanges_red_team_slot_id_fkey', "a hit's red stamp", (tx, red) => hit(tx, { red })],
  ['match_lineups_team_slot_id_fkey', 'a line-up', (tx, slot) => lineUp(tx, { slot })],
  ['match_orders_team_slot_id_fkey', 'an order', order],
  ['match_penalties_team_slot_id_fkey', "a card's stamp", card],
  ['match_protests_team_slot_id_fkey', "a protest's stamp", protest],
];

async function eachKey(conns, check) {
  const rows = await conns.watch`SELECT conname FROM pg_constraint
                                  WHERE contype = 'f' AND confrelid = 'public.team_slots'::regclass
                                  ORDER BY conname`;
  const found = rows.map((row) => row.conname);
  check(
    'every key on team_slots has a case that retires a row',
    JSON.stringify(found) === JSON.stringify(KEYS.map(([key]) => key)),
    JSON.stringify(found),
  );
  const entries = [
    ...KEYS.map(([, what, name]) => [what, name]),
    ['a voided hit', (tx, red) => hit(tx, { red, voided: true })],
  ];
  for (const [what, name] of entries)
    await leaves(conns, check, {
      what: `${what} alone makes the row it names stay, retired`,
      body: async (tx) => {
        await name(tx, await rowOf(tx, PEOPLE.Ben));
        await davidForBen(tx);
      },
      rows: [...LYON_WITH_DAVID, BEN_LEFT, EVE_LEFT],
    });
}

async function teamTouched(conns, check) {
  const { error, value } = await rolledBack(conns.watch, async (tx) => {
    await replace(tx, LYON, 4, LYON_SENT);
    return tx`SELECT size, updated_at = now() AS touched FROM teams WHERE id = ${LYON}`;
  });
  check(
    'a save that keeps every row still writes the size and the time of the team',
    value?.[0].size === 4 && value[0].touched === true,
    error?.message ?? JSON.stringify(value),
  );
}

async function sentTwice(conns, check) {
  const { error } = await rolledBack(conns.watch, (tx) =>
    replace(tx, LYON, 3, [...LYON_SENT, seat(PEOPLE.Anna, 3)]),
  );
  check(
    'a kept Person sent on a second number is refused 23505 on team_slots_one_team_per_person',
    error?.code === '23505' && error.constraint_name === 'team_slots_one_team_per_person',
    error ? `${error.code} ${error.message}` : 'accepted',
  );
}

async function whoRunsThem({ watch }, check) {
  for (const signature of [
    'public.release_person_team_rows(uuid)',
    'public.team_slot_is_referenced(uuid)',
  ]) {
    const [row] = await watch`
      SELECT has_function_privilege('anon', ${signature}, 'EXECUTE') AS anon,
             has_function_privilege('authenticated', ${signature}, 'EXECUTE') AS authenticated,
             has_function_privilege('service_role', ${signature}, 'EXECUTE') AS service`;
    check(
      `no web role executes ${signature}; the service role does`,
      !row.anon && !row.authenticated && row.service,
      JSON.stringify(row),
    );
  }
}

/** Every case; 43 checks. */
export async function teamRosterHistoryCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seedHistory(watch, event);
    for (const spec of CASES) await leaves(conns, check, spec);
    await teamTouched(conns, check);
    await sentTwice(conns, check);
    await eachKey(conns, check);
    await whoRunsThem(conns, check);
    await rosterHistoryRaces(conns, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
