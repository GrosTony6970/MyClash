/**
 * The races of the crew writes (migration 0336), on COMMITTED rows and two connections
 * (`referee-role-write-probe.mjs` seeds them and takes them away): a Start being saved is waited for,
 * by a Pool-wide write, a round's and a take-off; two writes of one Event at once run one after the
 * other; and two people who fill the same empty bouts at once do not both get them.
 */
import postgres from 'postgres';

import {
  BOUTS,
  dutiesOf,
  MARC,
  onPool,
  PAUL,
  PEOPLE,
  takeOff,
  write,
  ZOE,
} from './referee-role-write-table.mjs';
import { race } from './team-kind-race.mjs';

/** Two writes of one Event at once: on the same bouts, then on the same empty bouts. */
async function writeRaces(conns, check, event) {
  const { watch } = conns;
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

  await watch`DELETE FROM referee_assignments WHERE person_id = ANY (${Object.keys(PEOPLE)}::uuid[])`;
  const fill = (person) => (tx) =>
    write(tx, event, { bouts: BOUTS.slice(3), person, replaced: [], seen: [] });
  const both = await race(conns, fill(ZOE), fill(MARC));
  check(
    'two people who fill the same empty bouts: the second one is told that somebody came',
    both.waited && both.b.value === 'changed',
    both.b.refused ?? both.b.value,
  );
}

/** Committed: a Start being saved, and two writes at once. */
export async function refereeRoleWriteRaces({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await onPool(watch, event, PAUL);
    for (const [what, asked] of [
      ['a Pool-wide write', { bouts: BOUTS }],
      ["a round's write", { bouts: BOUTS, pool: false, waiting: true }],
    ]) {
      const start = await race(
        conns,
        (tx) => tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[0]}`,
        (tx) => write(tx, event, { ...asked, person: ZOE }),
      );
      check(`${what} waits for a Start being saved`, start.waited, 'it did not wait');
      check(
        `${what} then answers changed`,
        start.b.value === 'changed',
        start.b.refused ?? start.b.value,
      );
      await watch`UPDATE matches SET status = 'scheduled' WHERE id = ${BOUTS[0]}`;
    }

    const [paul] = await dutiesOf(watch);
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
    await writeRaces(conns, check, event);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
