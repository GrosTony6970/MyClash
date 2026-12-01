/**
 * The delete cases of the cascade probe (`db-cascade-probe.mjs`, which commits the seed they run on):
 * the search for a key a cascade can trip by trigger order, the deletes that must succeed, and the
 * ones a key must refuse. `tryAndRollBack` is also what the photo cases are handed.
 */
import {
  BOUT,
  CLUB,
  DEFERRED_KEYS,
  EVENT,
  PHASE,
  REFUSALS,
  TOURNAMENT,
} from './cascade-probe-tables.mjs';

const ROLLBACK = new Error('rollback');

/**
 * The keys a cascade can trip by trigger order: child and parent both reached by a cascade from
 * one ancestor. `immediateOnly` false drops the timing filter (the positive control).
 */
async function trippableKeys({ sql }, immediateOnly) {
  const rows = await sql`
    WITH RECURSIVE fk AS (
      SELECT c.conname, c.conrelid AS child, c.confrelid AS parent, c.confdeltype, c.condeferred
        FROM pg_constraint c
       WHERE c.contype = 'f' AND c.connamespace = 'public'::regnamespace
    ),
    reach (anc, tbl) AS (
      SELECT DISTINCT parent, parent FROM fk
      UNION
      SELECT r.anc, f.child FROM reach r JOIN fk f ON f.parent = r.tbl AND f.confdeltype = 'c'
    )
    SELECT DISTINCT f.conname
      FROM fk f
      JOIN reach rp ON rp.tbl = f.parent AND rp.anc <> f.parent
      JOIN reach rc ON rc.tbl = f.child AND rc.anc = rp.anc
     WHERE f.confdeltype = 'r'
        OR (f.confdeltype = 'a' AND (NOT f.condeferred OR NOT ${immediateOnly}))
     ORDER BY f.conname`;
  return rows.map((row) => row.conname);
}

export async function noKeyTrippableByOrder({ sql, check }) {
  const left = await trippableKeys({ sql }, true);
  check('keys a cascade can trip by order', left.length === 0, left.join(', '));
  const all = await trippableKeys({ sql }, false);
  check(
    'the search finds the deferred keys without its timing filter',
    JSON.stringify(all) === JSON.stringify(DEFERRED_KEYS),
    `found ${all.join(', ') || 'none'}`,
  );
}

export async function rowExists(q, [table, column, id]) {
  const [row] =
    await q`SELECT count(*)::int AS n FROM ${q(table)} WHERE ${q(column)}::text = ${id}`;
  return row.n > 0;
}

/**
 * `statement` in a transaction of its own, the deferred checks forced in it, then rolled back.
 * Its error, or null; `after(tx)` reads the state before the rollback.
 */
export async function tryAndRollBack({ sql }, statement, after = async () => {}) {
  let observed;
  try {
    await sql.begin(async (tx) => {
      await statement(tx);
      await tx`SET CONSTRAINTS ALL IMMEDIATE`;
      observed = await after(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error, observed };
  }
  return { error: null, observed };
}

export async function deletesSucceed({ sql, check }) {
  const cases = [
    ['the Event', (tx) => tx`DELETE FROM events WHERE id = ${EVENT}`],
    ['the Tournament', (tx) => tx`DELETE FROM tournaments WHERE id = ${TOURNAMENT}`],
    ['the phase', (tx) => tx`DELETE FROM phases WHERE id = ${PHASE}`],
    ['the club', (tx) => tx`DELETE FROM organizations WHERE id = ${CLUB}`],
  ];
  for (const [what, statement] of cases) {
    const { error, observed } = await tryAndRollBack({ sql }, statement, (tx) =>
      rowExists(tx, ['matches', 'id', BOUT]),
    );
    check(`delete of ${what}`, error === null, error?.message ?? '');
    check(`delete of ${what} took the bout`, error !== null || observed === false, 'bout left');
  }
}

export async function refusalsHold({ sql, check }) {
  for (const [what, statement, keys] of REFUSALS) {
    const { error } = await tryAndRollBack({ sql }, statement);
    check(`delete of ${what} refused`, error?.code === '23503', error?.message ?? 'accepted');
    check(
      `delete of ${what} refused by its key`,
      keys.includes(error?.constraint_name),
      `refused by ${error?.constraint_name ?? 'nothing'}`,
    );
  }
}
