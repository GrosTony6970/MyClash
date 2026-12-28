/**
 * The writes of a Pool's crew (migration 0336, `write_referee_role`, `take_off_referees`; rulings
 * 1064 and 1068). Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay. The
 * Pool it needs is committed under the seed's Event, whose club delete takes it; its referees are no
 * club's and are deleted here. Every call is the service role's (the API's client), and every case
 * but the races is rolled back.
 *
 * `referee-role-write-table.mjs` holds the table of cases: every start, state of the bouts and write
 * against a model of who holds the role on each bout. Beside it, here: what goes with a holder spread
 * over the bouts (his status, the reasons confirmed over, never automatic), a referee hurt after two
 * bouts, a locked Event, a bout started since, a web role, the worker's swap (0312) over rows written
 * here. The races are `referee-role-write-race.mjs`'s. What auto-assign writes (0338) runs on the same
 * Pool: `referee-auto-assign-probe.mjs`; so does a referee taken off the Event's list (0339):
 * `referee-off-list-probe.mjs`, and one changed on a locked board (0365):
 * `referee-through-lock-probe.mjs`.
 */
import { rolledBack, rolledBackCase } from './lineup-write-kit.mjs';
import {
  ANNA,
  boardOf,
  BOUTS,
  DIRECTOR,
  dutiesOf,
  id,
  lay,
  LEO,
  MARC,
  onPool,
  PAUL,
  PEOPLE,
  POOL,
  REASONS,
  same,
  STARTED,
  STARTS,
  STATES,
  TABLE,
  takeOff,
  takeOffTable,
  write,
  writeTable,
  ZOE,
} from './referee-role-write-table.mjs';
import { refereeRoleWriteRaces } from './referee-role-write-race.mjs';
import { autoAssignWriteCases } from './referee-auto-assign-probe.mjs';
import { offTheListCases } from './referee-off-list-probe.mjs';
import { throughLockCases } from './referee-through-lock-probe.mjs';

// The seed's individual Tournament: its Pool phase, its copy of the rules.
const PHASE = 'ca5c0000-0000-4000-8000-0000000000b1';
const COPY = 'ca5c0000-0000-4000-8000-0000000000d1';

async function seed(watch) {
  for (const [person, name] of Object.entries(PEOPLE))
    await watch`INSERT INTO global_persons (id, slug, display_name, given_name, family_name)
                VALUES (${person}, ${`role-probe-${name}`}, ${name}, ${name}, 'Role')`;
  await watch`INSERT INTO pools (id, phase_id, name, sort_order) VALUES (${POOL}, ${PHASE}, 'Role probe', 73)`;
  for (const bout of BOUTS)
    await watch`INSERT INTO matches (id, phase_id, pool_id, match_rules_id)
                VALUES (${bout}, ${PHASE}, ${POOL}, ${COPY})`;
}

const firstOf = (faults) => faults.slice(0, 5).join('\n      ');

async function tables({ watch, check, event }) {
  for (const [name, table, least] of [
    ['the table of writes', writeTable, 3000],
    ['the table of take-offs', takeOffTable, 100],
  ]) {
    const { value, error } = await rolledBack(watch, (tx) => table(tx, event));
    check(`${name} runs`, !error && value.ran >= least, error?.message ?? `${value?.ran} cases`);
    const faults = value?.faults ?? ['it did not run'];
    check(
      `${name} holds`,
      faults.length === 0,
      `${faults.length} wrong:\n      ${firstOf(faults)}`,
    );
    if (process.env['ROLE_PROBE_VERBOSE'])
      console.log(`${name}: ${value?.ran} cases, ${faults.length} wrong`);
  }
}

async function namedCases({ watch, check, event }) {
  const roleCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await roleCase(
    'a holder spread over the bouts keeps his status and the reasons confirmed over, and is not automatic',
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool'], []);
      await tx`UPDATE referee_assignments SET status = 'pending' WHERE person_id = ${PAUL}`;
      await write(tx, event, {
        pool: false,
        bouts: [BOUTS[0]],
        person: MARC,
        reasons: [{ code: 'cap', label: '9' }],
      });
      return dutiesOf(tx);
    },
    (rows) => {
      const paul = rows.filter((r) => r.person_id === PAUL);
      const marc = rows.filter((r) => r.person_id === MARC);
      return (
        paul.length === 4 &&
        paul.every(
          (r) => r.status === 'pending' && r.auto_assigned === false && same(r.stored, REASONS),
        ) &&
        marc.length === 1 &&
        marc[0].status === 'assigned' &&
        same(marc[0].stored, [{ code: 'cap', label: '9' }])
      );
    },
  );
  await roleCase(
    'a referee hurt after two bouts keeps them, and the next one takes the three others',
    async (tx) => {
      const [paul] = (
        await lay(tx, event, STARTS['Paul on the Pool'], STATES['two started'])
      ).filter((r) => r.person_id === PAUL);
      const answer = await takeOff(tx, event, [paul.id]);
      const said = await write(tx, event, { bouts: BOUTS.slice(2), person: MARC });
      return { answer, said, board: boardOf(await dutiesOf(tx), BOUTS) };
    },
    ({ answer, said, board }) =>
      said === 'done' &&
      same(answer, { gone: 3, said: 'done', stayed: 2 }) &&
      same(Object.values(board), [[PAUL], [PAUL], [MARC], [MARC], [MARC]]),
  );
}

/** A Pool whose every bout is voided is a Pool with no bout: its crew is one row on the Pool. */
async function noBoutCases({ watch, check, event }) {
  const roleCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  const noBout = (tx) => tx`UPDATE matches SET status = 'voided' WHERE pool_id = ${POOL}`;
  await roleCase(
    'a whole Pool with no live bout takes its crew, and a clear takes it off: one row, then none',
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool'], []);
      await noBout(tx);
      const put = await write(tx, event, { bouts: [], person: ZOE });
      const held = await dutiesOf(tx);
      const cleared = await write(tx, event, { bouts: [], person: null });
      return { put, held, cleared, left: await dutiesOf(tx) };
    },
    ({ put, held, cleared, left }) => {
      const directors = (rows) => rows.filter((r) => r.role === DIRECTOR).map((r) => r.person_id);
      return (
        put === 'done' &&
        same(directors(held), [ZOE]) &&
        cleared === 'done' &&
        directors(left).length === 0
      );
    },
  );
  await roleCase(
    'a Pool with no live bout: whom she replaces leaves the other role of the place, nobody else',
    async (tx) => {
      await lay(tx, event, {}, []);
      await noBout(tx);
      await onPool(tx, event, ANNA, TABLE);
      const said = await write(tx, event, {
        bouts: [],
        person: MARC,
        others: [TABLE],
        replaced: [LEO],
      });
      return { said, rows: await dutiesOf(tx) };
    },
    ({ said, rows }) => {
      const pool = rows.filter((r) => r.pool_id === POOL);
      return (
        said === 'done' &&
        same(pool.map((r) => PEOPLE[r.person_id]).sort(), ['anna', 'marc']) &&
        rows.length === 3
      );
    },
  );
}

/** Somebody takes the bouts nobody holds; the others keep who they had (ruling 1072). */
async function fillCase({ watch, check, event }) {
  await rolledBackCase(
    { watch },
    check,
    'the empty bouts are filled when nobody came since, and the others keep who they had',
    async (tx) => {
      const rows = await lay(tx, event, STARTS['Marc on two bouts'], []);
      const said = await write(tx, event, {
        bouts: [BOUTS[0], BOUTS[2], BOUTS[4]],
        person: ANNA,
        replaced: [],
        seen: rows.map((r) => r.id),
      });
      return { said, board: boardOf(await dutiesOf(tx), BOUTS) };
    },
    ({ said, board }) =>
      said === 'done' && same(Object.values(board), [[ANNA], [MARC], [ANNA], [MARC], [ANNA]]),
  );
}

/** One call that must be refused, after `arrange`: its answer, and that it wrote nothing. */
const refusedCase = ({ watch, check, event }, what, arrange, call, answer) =>
  rolledBackCase(
    { watch },
    check,
    what,
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool, Marc on two bouts'], []);
      await arrange(tx);
      const before = await dutiesOf(tx);
      const said = await call(tx, before);
      return { said, untouched: same(before, await dutiesOf(tx)) };
    },
    (left) => left.untouched && same(left.said, answer),
  );

/** What is refused writes nothing, and says why in a word. */
async function refusedCases(conns) {
  const { event } = conns;
  const refused = (...args) => refusedCase(conns, ...args);
  const lock = (tx) =>
    tx`UPDATE referee_assignments SET status = 'confirmed' WHERE person_id = ${LEO}`;
  const all = { bouts: BOUTS, person: ZOE };
  await refused(
    'a locked Event refuses a Pool-wide write',
    lock,
    (tx) => write(tx, event, all),
    'locked',
  );
  await refused(
    'a locked Event refuses a write of one bout',
    lock,
    (tx) => write(tx, event, { ...all, pool: false, bouts: [BOUTS[0]] }),
    'locked',
  );
  await refused(
    'a locked Event refuses a take-off',
    lock,
    (tx, rows) =>
      takeOff(
        tx,
        event,
        rows.map((r) => r.id),
      ),
    { gone: 0, said: 'locked', stayed: 0 },
  );
  for (const status of [...STARTED, 'voided'])
    await refused(
      `a bout ${status} since refuses a Pool-wide write`,
      (tx) => tx`UPDATE matches SET status = ${status} WHERE id = ${BOUTS[2]}`,
      (tx) => write(tx, event, all),
      'changed',
    );
  await refused(
    'a bout that is not in the Pool refuses a Pool-wide write',
    (tx) => tx`UPDATE matches SET pool_id = NULL WHERE id = ${BOUTS[2]}`,
    (tx) => write(tx, event, all),
    'changed',
  );
  await refusedForNothing(conns);
  await refused(
    'duties already gone take nothing off',
    async () => {},
    (tx) => takeOff(tx, event, [id('99')]),
    { gone: 0, said: 'done', stayed: 0 },
  );
}

/** A bout started since on a round, a write of nothing, and a bout somebody filled since. */
async function refusedForNothing(conns) {
  const { event } = conns;
  const refused = (what, call, arrange = async () => {}) =>
    refusedCase(conns, what, arrange, (tx, rows) => write(tx, event, call(rows)), 'changed');
  const one = { pool: false, person: ZOE };
  for (const status of [...STARTED, 'voided'])
    await refused(
      `a bout ${status} since refuses a write of a round`,
      () => ({ ...one, waiting: true, bouts: BOUTS }),
      (tx) => tx`UPDATE matches SET status = ${status} WHERE id = ${BOUTS[2]}`,
    );
  await refused(
    'a write that does not say so is taken for one about bouts that wait',
    () => ({ ...one, waiting: null, bouts: BOUTS }),
    (tx) => tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[2]}`,
  );
  for (const person of [ZOE, null])
    for (const [what, bouts] of [
      ['no list of bouts', null],
      ['an empty list', []],
      ['a list that names no bout', [null]],
      ['a bout that is no more', [id('98')]],
    ])
      for (const pool of [true, false])
        await refused(
          `${what} is no ${person ? 'write' : 'clear'}${pool ? ' of a Pool with bouts' : ''}`,
          () => ({ pool, waiting: false, bouts, person }),
        );
  for (const [role, arrange] of [
    ['her role', (tx) => onPool(tx, event, ANNA)],
    ['another role of the place', (tx) => onPool(tx, event, ANNA, TABLE)],
  ])
    await refused(
      `somebody who came since in ${role} refuses the write of the empty bouts`,
      (rows) => ({
        bouts: [BOUTS[0]],
        person: ZOE,
        others: [TABLE],
        replaced: [],
        seen: rows.filter((r) => r.person_id !== ANNA).map((r) => r.id),
      }),
      arrange,
    );
}

/** Neither web role runs one of the three. */
async function closedCases({ watch, check, event }) {
  for (const role of ['anon', 'authenticated'])
    for (const [name, call] of [
      ['write_referee_role', (tx) => write(tx, event, { bouts: BOUTS, person: ZOE })],
      ['take_off_referees', (tx) => takeOff(tx, event, [])],
      [
        'spread_pool_referees',
        (tx) => tx`SELECT spread_pool_referees(${event}, ${POOL}, ${DIRECTOR})`,
      ],
    ]) {
      const tried = await rolledBack(watch, async (tx) => {
        await tx`SET LOCAL ROLE ${tx(role)}`;
        await call(tx);
      });
      check(
        `${role} does not run ${name}`,
        tried.error?.code === '42501',
        tried.error?.message ?? 'it ran',
      );
    }
}

/** The worker's swap (0312) over what these functions wrote: a Pool row, and rows bout by bout. */
async function workerCases({ watch, check, event }) {
  const swap = async (tx, rows, person) =>
    (
      await tx`SELECT replace_referee_duty(${event}::uuid, ${rows}::uuid[], ${person}::uuid, '{}'::uuid[],
                                           'fights-in-it', 'Sabre · Pool 1', false) AS said`
    )[0].said;
  for (const [what, bouts] of [
    ['a Pool row', BOUTS],
    ['bout rows', BOUTS.slice(1)],
  ])
    await rolledBackCase(
      { watch },
      check,
      `the worker replaces ${what} written here`,
      async (tx) => {
        await lay(tx, event, {}, []);
        await write(tx, event, { bouts, person: PAUL });
        const rows = (await dutiesOf(tx)).filter((r) => r.person_id === PAUL);
        const said = await swap(
          tx,
          rows.map((r) => r.id),
          ANNA,
        );
        return { said, count: rows.length, board: boardOf(await dutiesOf(tx), BOUTS) };
      },
      ({ said, count, board }) =>
        said === 'done' &&
        count === (bouts.length === 5 ? 1 : 4) &&
        BOUTS.every((b) => same(board[b], bouts.includes(b) ? [ANNA] : [])),
    );
}

export async function refereeRoleWriteCases(conns) {
  await seed(conns.watch);
  try {
    await tables(conns);
    await namedCases(conns);
    await noBoutCases(conns);
    await fillCase(conns);
    await refusedCases(conns);
    await throughLockCases(conns);
    await closedCases(conns);
    await workerCases(conns);
    await refereeRoleWriteRaces(conns);
    await autoAssignWriteCases(conns);
    await offTheListCases(conns);
  } finally {
    const people = Object.keys(PEOPLE);
    await conns.watch`DELETE FROM referee_assignments WHERE person_id = ANY (${people}::uuid[])`;
    await conns.watch`DELETE FROM global_persons WHERE id = ANY (${people}::uuid[])`;
  }
}
