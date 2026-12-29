/**
 * One referee changed on a locked board (migration 0365), on the Pool of `referee-role-write-probe.mjs`,
 * which runs these cases. Each is rolled back.
 */
import { rolledBackCase } from './lineup-write-kit.mjs';
import {
  boardOf,
  BOUTS,
  DIRECTOR,
  dutiesOf,
  lay,
  LEO,
  MARC,
  PEOPLE,
  POOL,
  same,
  STARTS,
  TABLE,
  write,
} from './referee-role-write-table.mjs';

/** One referee is changed on a locked board (0365): the lock stays, and holds the new duty. */
export async function throughLockCases(conns) {
  await lockedCases(conns);
  await otherCases(conns);
}

const statusOf = (rows) =>
  Object.fromEntries(rows.map((r) => [`${PEOPLE[r.person_id]} ${r.role}`, r.status]));
/** Paul holds the Pool, Leo and Zoé their other roles, all in one status. */
async function laid(tx, event, status) {
  await lay(tx, event, STARTS['Paul on the Pool'], []);
  await tx`UPDATE referee_assignments SET status = ${status} WHERE person_id = ANY (${Object.keys(PEOPLE)}::uuid[])`;
}
const toMarc = { bouts: BOUTS, person: MARC, through: true };

async function lockedCases({ watch, check, event }) {
  const roleCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await roleCase(
    'through a locked board: the new duty is locked with the others',
    async (tx) => {
      await laid(tx, event, 'confirmed');
      return { said: await write(tx, event, toMarc), rows: await dutiesOf(tx) };
    },
    ({ said, rows }) =>
      said === 'done' &&
      same(
        boardOf(rows, BOUTS),
        boardOf([{ role: DIRECTOR, pool_id: POOL, person_id: MARC }], BOUTS),
      ) &&
      rows.every((r) => r.status === 'confirmed'),
  );
  await roleCase(
    'through a locked board: a duty that was open beside the locked ones stays open',
    async (tx) => {
      await laid(tx, event, 'confirmed');
      await tx`UPDATE referee_assignments SET status = 'assigned' WHERE person_id = ${LEO}`;
      await write(tx, event, toMarc);
      return statusOf(await dutiesOf(tx));
    },
    (status) =>
      status[`leo ${TABLE}`] === 'assigned' &&
      status[`marc ${DIRECTOR}`] === 'confirmed' &&
      status[`zoe ${TABLE}`] === 'confirmed',
  );
}

async function otherCases({ watch, check, event }) {
  const roleCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await roleCase(
    'through a locked board: a refusal writes nothing, and the board is locked as it was',
    async (tx) => {
      await laid(tx, event, 'confirmed');
      const before = await dutiesOf(tx);
      await tx`UPDATE matches SET status = 'running' WHERE id = ${BOUTS[2]}`;
      const said = await write(tx, event, toMarc);
      return { said, kept: same(before, await dutiesOf(tx)) };
    },
    ({ said, kept }) => said === 'changed' && kept,
  );
  await roleCase(
    'through a board nobody locked: the duties stay open',
    async (tx) => {
      await laid(tx, event, 'assigned');
      const said = await write(tx, event, toMarc);
      return { said, rows: await dutiesOf(tx) };
    },
    ({ said, rows }) => said === 'done' && rows.every((r) => r.status === 'assigned'),
  );
}
