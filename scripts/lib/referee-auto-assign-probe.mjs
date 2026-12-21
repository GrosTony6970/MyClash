/**
 * What auto-assign writes (migration 0338, `replace_auto_referees`; rulings 1065 and 1072), on the Pool
 * and the people of the crew writes' probe (`referee-role-write-probe.mjs`, which runs these). Every
 * call is the service role's, and every case but the races is rolled back.
 *
 * The old duties go and the new ones land in one transaction, or nothing changes: a write that fails, a
 * locked Event, a duty written since the plan was made, a bout of the plan that started, was voided, is
 * gone, or came. Two Applies at once, a door that writes a referee and a Start being saved wait for
 * each other.
 */
import postgres from 'postgres';

import { rolledBack, rolledBackCase } from './lineup-write-kit.mjs';
import {
  ANNA,
  boardOf,
  BOUTS,
  DIRECTOR,
  dutiesOf,
  elsewhere,
  id,
  lay,
  LEO,
  MARC,
  onPool,
  PAUL,
  PEOPLE,
  POOL,
  same,
  STARTED,
  STARTS,
  write,
  ZOE,
} from './referee-role-write-table.mjs';
import { race } from './team-kind-race.mjs';

/** Every Pool and bout duty of the Event: what a plan is made on. */
const seenOf = async (q, event) =>
  (
    await q`SELECT id FROM referee_assignments
             WHERE event_id = ${event} AND scope_type IN ('pool', 'match')`
  ).map((r) => r.id);

const onWholePool = (person, role = DIRECTOR) => ({ person_id: person, role, pool_id: POOL });
const onBouts = (person, bouts, role = DIRECTOR) =>
  bouts.map((match) => ({ person_id: person, role, match_id: match }));

const apply = async (q, event, { seen, waiting = BOUTS, gone = [], rows = [] }) =>
  (
    await q`SELECT replace_auto_referees(${event}::uuid, ${seen}::uuid[], ${waiting}::uuid[],
                                         ${gone}::uuid[], ${q.json(rows)}) AS said`
  )[0].said;

const directors = (rows) => rows.filter((r) => r.role === DIRECTOR);
const idsOf = (rows) => rows.map((r) => r.id);

async function writtenCases({ watch, check, event }) {
  const autoCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  const othersOf = (rows) => rows.filter((r) => r.role !== DIRECTOR);
  await autoCase(
    'the old duties go, the new ones land as automatic ones, and every other duty stays',
    async (tx) => {
      const before = await lay(tx, event, STARTS['Paul on the Pool'], []);
      const gone = idsOf(directors(before));
      const seen = await seenOf(tx, event);
      const said = await apply(tx, event, { seen, gone, rows: [onWholePool(ANNA)] });
      const after = await dutiesOf(tx);
      return { said, now: directors(after), untouched: same(othersOf(before), othersOf(after)) };
    },
    ({ said, now, untouched }) =>
      said === 'done' &&
      now.length === 1 &&
      now[0].person_id === ANNA &&
      now[0].scope_type === 'pool' &&
      now[0].status === 'assigned' &&
      now[0].auto_assigned === true &&
      same(now[0].stored, []) &&
      untouched,
  );
  await autoCase(
    'rows on some bouts leave the holder of the whole Pool on every one, by hand as he was',
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool'], []);
      const seen = await seenOf(tx, event);
      const said = await apply(tx, event, { seen, rows: onBouts(ANNA, BOUTS.slice(3)) });
      const after = directors(await dutiesOf(tx));
      return {
        said,
        board: boardOf(after, BOUTS),
        paul: after.filter((r) => r.person_id === PAUL),
      };
    },
    ({ said, board, paul }) =>
      said === 'done' &&
      same(Object.values(board), [
        [PAUL],
        [PAUL],
        [PAUL],
        [PAUL, ANNA].sort(),
        [PAUL, ANNA].sort(),
      ]) &&
      paul.every((r) => r.match_id !== null && r.auto_assigned === false),
  );
}

async function edgeCases({ watch, check, event }) {
  const autoCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await autoCase(
    'a duty of another Event stays, though the call names it, and that Event being locked refuses nothing',
    async (tx) => {
      await lay(tx, event, STARTS['Paul on the Pool'], []);
      const seen = await seenOf(tx, event);
      const away = await elsewhere(tx, event, PAUL);
      const said = await apply(tx, event, { seen, gone: [away.duty], rows: [] });
      return { said, kept: idsOf(await dutiesOf(tx)).includes(away.duty) };
    },
    ({ said, kept }) => said === 'done' && kept,
  );
  await autoCase(
    'a write that fails takes nothing off',
    async (tx) => {
      const before = await lay(tx, event, STARTS['Paul on the Pool'], []);
      const seen = await seenOf(tx, event);
      const failed = await tx
        .savepoint((sp) =>
          apply(sp, event, { seen, gone: idsOf(before), rows: [onWholePool(id('97'))] }),
        )
        .then(
          () => 'it wrote',
          (error) => error.code,
        );
      return { failed, untouched: same(before, await dutiesOf(tx)) };
    },
    ({ failed, untouched }) => failed === '23503' && untouched,
  );
  await autoCase(
    'a Pool with no bout gets its crew',
    async (tx) => {
      await lay(tx, event, {}, []);
      await tx`UPDATE matches SET status = 'voided' WHERE pool_id = ${POOL}`;
      const seen = await seenOf(tx, event);
      const said = await apply(tx, event, { seen, waiting: [], rows: [onWholePool(ANNA)] });
      return { said, rows: directors(await dutiesOf(tx)) };
    },
    ({ said, rows }) => said === 'done' && rows.length === 1 && rows[0].person_id === ANNA,
  );
}

/** What is refused writes nothing, and says why in a word. */
const refusedCase = ({ watch, check, event }, what, answer, arrange, over = {}) =>
  rolledBackCase(
    { watch },
    check,
    what,
    async (tx) => {
      const laid = await lay(tx, event, STARTS['Paul on the Pool, Marc on two bouts'], []);
      const seen = await seenOf(tx, event);
      await arrange(tx, laid);
      const before = await dutiesOf(tx);
      const said = await apply(tx, event, {
        seen,
        gone: idsOf(directors(laid)),
        rows: [onWholePool(ZOE)],
        ...over,
      });
      return { said, untouched: same(before, await dutiesOf(tx)) };
    },
    ({ said, untouched }) => said === answer && untouched,
  );

async function refusedCases(conns) {
  const { event } = conns;
  const refused = (...args) => refusedCase(conns, ...args);
  await refused(
    'a locked Event refuses an Apply',
    'locked',
    (tx) => tx`UPDATE referee_assignments SET status = 'confirmed' WHERE person_id = ${LEO}`,
  );
  await refused('a duty written since refuses it', 'stale', (tx) => onPool(tx, event, ANNA));
  await refused(
    'a duty taken off since refuses it',
    'stale',
    (tx) => tx`DELETE FROM referee_assignments WHERE person_id = ${LEO}`,
  );
  for (const status of [...STARTED, 'voided'])
    await refused(
      `a bout ${status} since refuses it`,
      'changed',
      (tx) => tx`UPDATE matches SET status = ${status} WHERE id = ${BOUTS[4]}`,
    );
  await refused('a bout that is no more refuses it', 'changed', async () => {}, {
    waiting: [...BOUTS, id('98')],
  });
  await refused('a bout that came since refuses it', 'changed', async () => {}, {
    waiting: BOUTS.slice(1),
  });
  await refused(
    'a bout that came since in a Pool that had none refuses it',
    'changed',
    async () => {},
    { waiting: [] },
  );
}

async function closedCases({ watch, check, event }) {
  for (const role of ['anon', 'authenticated']) {
    const tried = await rolledBack(watch, async (tx) => {
      await tx`SET LOCAL ROLE ${tx(role)}`;
      await apply(tx, event, { seen: [] });
    });
    check(
      `${role} does not run replace_auto_referees`,
      tried.error?.code === '42501',
      tried.error?.message ?? 'it ran',
    );
  }
}

/** Committed: a Start being saved, a door that writes a referee, and two Applies at once. */
async function races({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  const empty = () =>
    watch`DELETE FROM referee_assignments WHERE person_id = ANY (${Object.keys(PEOPLE)}::uuid[])`;
  try {
    await empty();
    const seen = await seenOf(watch, event);
    const mine = (tx) => apply(tx, event, { seen, rows: [onWholePool(ZOE)] });
    for (const [what, first, answer] of [
      [
        'a Start being saved',
        (tx) => tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[0]}`,
        'changed',
      ],
      [
        'a referee being put on the empty bouts',
        (tx) => write(tx, event, { bouts: BOUTS.slice(2), person: MARC, replaced: [], seen: [] }),
        'stale',
      ],
      ['another Apply', (tx) => apply(tx, event, { seen, rows: [onWholePool(ANNA)] }), 'stale'],
    ]) {
      const { waited, b } = await race(conns, first, mine);
      check(`an Apply waits for ${what}`, waited, 'it did not wait');
      check(`and then answers ${answer}`, b.value === answer, b.refused ?? b.value);
      await empty();
      await watch`UPDATE matches SET status = 'scheduled' WHERE id = ${BOUTS[0]}`;
    }
  } finally {
    await conns.connA.end();
    await conns.connB.end();
  }
}

export async function autoAssignWriteCases(conns) {
  await writtenCases(conns);
  await edgeCases(conns);
  await refusedCases(conns);
  await closedCases(conns);
  await races(conns);
}
