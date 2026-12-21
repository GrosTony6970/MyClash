/**
 * Somebody taken off the Event's referee list (migration 0339, `remove_event_referee`; ruling 1066), on
 * the Pool and the people of the crew writes' probe (`referee-role-write-probe.mjs`, which runs these).
 * Every call is the service role's, and every case but the races is rolled back.
 *
 * Their duties and their list row go together, or nothing goes: a bout they refereed that has started,
 * by a row of its own or by the Pool's, keeps both; a locked Event keeps whoever holds a duty.
 */
import postgres from 'postgres';

import { rolledBack, rolledBackCase } from './lineup-write-kit.mjs';
import {
  BOUTS,
  DIRECTOR,
  dutiesOf,
  elsewhere,
  lay,
  LEO,
  MARC,
  onPool,
  PAUL,
  PEOPLE,
  same,
  STARTED,
  STARTS,
  TABLE,
  write,
  ZOE,
} from './referee-role-write-table.mjs';
import { race } from './team-kind-race.mjs';

const remove = async (q, event, person) =>
  (await q`SELECT remove_event_referee(${event}::uuid, ${person}::uuid) AS said`)[0].said;

const enlist = (q, event, person) =>
  q`INSERT INTO event_referees (event_id, person_id) VALUES (${event}, ${person})`;

const isListed = async (q, event, person) =>
  (await q`SELECT 1 FROM event_referees WHERE event_id = ${event} AND person_id = ${person}`)
    .length === 1;

/** Paul on the whole Pool, Marc on two bouts, Léo and Zoé at the table; everybody is on the list. */
const removal = ({ watch, check, event }, what, person, arrange, holds) =>
  rolledBackCase(
    { watch },
    check,
    what,
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool, Marc on two bouts'], []);
      for (const somebody of Object.keys(PEOPLE)) await enlist(tx, event, somebody);
      await arrange(tx);
      const before = await dutiesOf(tx);
      const said = await remove(tx, event, person);
      const after = await dutiesOf(tx);
      return {
        said,
        listed: await isListed(tx, event, person),
        untouched: same(before, after),
        left: after.filter((r) => r.person_id === person).length,
        others: same(
          before.filter((r) => r.person_id !== person),
          after.filter((r) => r.person_id !== person),
        ),
      };
    },
    holds,
  );

const statusOf = (bout, status) => (tx) =>
  tx`UPDATE matches SET status = ${status} WHERE id = ${bout}`;
const lock = (tx) =>
  tx`UPDATE referee_assignments SET status = 'confirmed' WHERE person_id = ${LEO}`;
const nothing = async () => {};
const gone = ({ said, listed, left, others }) => said === 'done' && !listed && left === 0 && others;
const kept =
  (word) =>
  ({ said, listed, untouched }) =>
    said === word && listed && untouched;

async function refereedCases(conns) {
  await removal(
    conns,
    'their duties and their list row go, and no other duty',
    PAUL,
    nothing,
    gone,
  );
  for (const status of STARTED) {
    await removal(
      conns,
      `a bout ${status} keeps whoever is on its whole Pool`,
      PAUL,
      statusOf(BOUTS[0], status),
      kept('has_refereed'),
    );
    await removal(
      conns,
      `a bout ${status} keeps whoever has a row of their own on it`,
      MARC,
      statusOf(BOUTS[1], status),
      kept('has_refereed'),
    );
  }
  // Marc holds Paul's role on bout 2: that one is Marc's, not Paul's.
  await removal(
    conns,
    'a started bout somebody else holds in that role keeps nobody of the Pool',
    PAUL,
    statusOf(BOUTS[1], 'completed'),
    gone,
  );
  await removal(
    conns,
    'and one somebody else holds in another role keeps them',
    LEO,
    async (tx) => {
      await tx`DELETE FROM referee_assignments WHERE person_id = ${ZOE} AND role = ${TABLE}`;
      await statusOf(BOUTS[1], 'completed')(tx);
    },
    kept('has_refereed'),
  );
}

async function lockedCases(conns) {
  const { event } = conns;
  await removal(
    conns,
    'a voided bout is no bout they refereed',
    PAUL,
    statusOf(BOUTS[0], 'voided'),
    gone,
  );
  await removal(conns, 'a locked Event keeps whoever holds a duty', PAUL, lock, kept('locked'));
  await removal(
    conns,
    'having refereed is said before the lock',
    PAUL,
    async (tx) => {
      await lock(tx);
      await statusOf(BOUTS[0], 'completed')(tx);
    },
    kept('has_refereed'),
  );
  await removal(
    conns,
    'somebody with no duty goes from a locked Event',
    ZOE,
    async (tx) => {
      await tx`DELETE FROM referee_assignments WHERE person_id = ${ZOE}`;
      await lock(tx);
    },
    gone,
  );
  await removal(
    conns,
    'somebody who is on no list goes with their duties',
    PAUL,
    (tx) => tx`DELETE FROM event_referees WHERE event_id = ${event} AND person_id = ${PAUL}`,
    gone,
  );
}

/** Paul refereed at another Event of the club too: there he stays on the list, and keeps his duty. */
const otherEventCase = ({ watch, check, event }) =>
  rolledBackCase(
    { watch },
    check,
    'what they did at another Event neither goes nor refuses',
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool'], []);
      await enlist(tx, event, PAUL);
      const away = await elsewhere(tx, event, PAUL);
      const said = await remove(tx, event, PAUL);
      return {
        said,
        listed: await isListed(tx, event, PAUL),
        listedThere: await isListed(tx, away.event, PAUL),
        left: (await dutiesOf(tx)).filter((r) => r.person_id === PAUL).map((r) => r.id),
        duty: away.duty,
      };
    },
    ({ said, listed, listedThere, left, duty }) =>
      said === 'done' && !listed && listedThere && same(left, [duty]),
  );

/** A role taken away keeps its row: one row per person, Event and role, whatever `active` says (0063). */
const roleGivenBackCase = ({ watch, check, event }) =>
  rolledBackCase(
    { watch },
    check,
    'a role taken away refuses a second row, and is given back on its own',
    async (tx) => {
      const give = (q) =>
        q`INSERT INTO referee_qualifications (event_id, person_id, role, active)
          VALUES (${event}, ${PAUL}, ${DIRECTOR}, true) RETURNING id`;
      const [{ id }] = await give(tx);
      await tx`UPDATE referee_qualifications SET active = false WHERE id = ${id}`;
      const second = await tx.savepoint(give).catch((error) => error);
      await tx`UPDATE referee_qualifications SET active = true, rating = null WHERE id = ${id}`;
      const rows = await tx`SELECT id FROM referee_qualifications
                             WHERE event_id = ${event} AND person_id = ${PAUL} AND active`;
      return {
        code: second.code,
        on: second.constraint_name,
        own: same(
          rows.map((r) => r.id),
          [id],
        ),
      };
    },
    ({ code, on, own }) => code === '23505' && on === 'referee_quals_person_event_role_idx' && own,
  );

async function closedCases({ watch, check, event }) {
  for (const role of ['anon', 'authenticated']) {
    const tried = await rolledBack(watch, async (tx) => {
      await tx`SET LOCAL ROLE ${tx(role)}`;
      await remove(tx, event, PAUL);
    });
    check(
      `${role} does not run remove_event_referee`,
      tried.error?.code === '42501',
      tried.error?.message ?? 'it ran',
    );
  }
}

/** Committed: a Start being saved on their Pool, and a duty being written to them. */
async function races({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  const people = Object.keys(PEOPLE);
  const empty = async () => {
    await watch`DELETE FROM referee_assignments WHERE person_id = ANY (${people}::uuid[])`;
    await watch`DELETE FROM event_referees WHERE person_id = ANY (${people}::uuid[])`;
    await watch`UPDATE matches SET status = 'scheduled' WHERE id = ANY (${BOUTS}::uuid[])`;
  };
  try {
    await empty();
    await enlist(watch, event, PAUL);
    await onPool(watch, event, PAUL, DIRECTOR);
    const start = await race(conns, statusOf(BOUTS[0], 'running'), (tx) => remove(tx, event, PAUL));
    check('a removal waits for a Start being saved', start.waited, 'it did not wait');
    check(
      'and then they have refereed',
      start.b.value === 'has_refereed' && (await isListed(watch, event, PAUL)),
      start.b.refused ?? start.b.value,
    );

    await empty();
    await enlist(watch, event, MARC);
    const given = await race(
      conns,
      (tx) => write(tx, event, { bouts: BOUTS, person: MARC }),
      (tx) => remove(tx, event, MARC),
    );
    check('a removal waits for a duty being given', given.waited, 'it did not wait');
    check(
      'and that duty goes with them',
      given.b.value === 'done' && (await dutiesOf(watch)).length === 0,
      given.b.refused ?? given.b.value,
    );
    await empty();
  } finally {
    await conns.connA.end();
    await conns.connB.end();
  }
}

export async function offTheListCases(conns) {
  await refereedCases(conns);
  await lockedCases(conns);
  await otherEventCase(conns);
  await roleGivenBackCase(conns);
  await closedCases(conns);
  await races(conns);
}
