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
 * here, and the races: a Start being saved is waited for, and two writes of one Event at once run one
 * after the other.
 */
import postgres from 'postgres';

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
  takeOff,
  takeOffTable,
  write,
  writeTable,
  ZOE,
} from './referee-role-write-table.mjs';
import { race } from './team-kind-race.mjs';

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
    ['the table of writes', writeTable, 1500],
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
  await refused(
    'duties already gone take nothing off',
    async () => {},
    (tx) => takeOff(tx, event, [id('99')]),
    { gone: 0, said: 'done', stayed: 0 },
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
                                           'fights-in-it', 'Sabre · Pool 1') AS said`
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

/** Committed: a Start being saved, and two writes at once. */
async function races({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await onPool(watch, event, PAUL);
    const start = await race(
      conns,
      (tx) => tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[0]}`,
      (tx) => write(tx, event, { bouts: BOUTS, person: ZOE }),
    );
    check('a Pool-wide write waits for a Start being saved', start.waited, 'it did not wait');
    check('and answers changed', start.b.value === 'changed', start.b.refused ?? start.b.value);

    const [paul] = await dutiesOf(watch);
    await watch`UPDATE matches SET status = 'scheduled' WHERE id = ${BOUTS[0]}`;
    const off = await race(
      conns,
      (tx) => tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[0]}`,
      (tx) => takeOff(tx, event, [paul.id]),
    );
    check('a take-off waits for a Start being saved', off.waited, 'it did not wait');
    const kept = await dutiesOf(watch);
    check(
      'and the bout that started keeps its referee',
      kept.length === 1 && kept[0].person_id === PAUL && kept[0].match_id === BOUTS[0],
      JSON.stringify(kept),
    );

    await watch`UPDATE matches SET status = 'scheduled' WHERE id = ${BOUTS[0]}`;
    const two = await race(
      conns,
      (tx) => write(tx, event, { bouts: BOUTS, person: ZOE }),
      (tx) => write(tx, event, { bouts: BOUTS, person: MARC }),
    );
    check('a second write of the Event waits for the first', two.waited, 'it did not wait');
    const last = await dutiesOf(watch);
    check(
      'and the Pool has one director after both',
      two.b.value === 'done' && last.length === 1 && last[0].person_id === MARC,
      JSON.stringify(last),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function refereeRoleWriteCases(conns) {
  await seed(conns.watch);
  try {
    await tables(conns);
    await namedCases(conns);
    await refusedCases(conns);
    await closedCases(conns);
    await workerCases(conns);
    await races(conns);
  } finally {
    const people = Object.keys(PEOPLE);
    await conns.watch`DELETE FROM referee_assignments WHERE person_id = ANY (${people}::uuid[])`;
    await conns.watch`DELETE FROM global_persons WHERE id = ANY (${people}::uuid[])`;
  }
}
