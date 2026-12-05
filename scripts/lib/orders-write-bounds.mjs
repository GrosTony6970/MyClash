/**
 * What one call of `record_match_orders` (migration 0301) may touch, for `orders-write-probe.mjs`:
 *   - both Orders of a pair or none (ruling 1252: the TV never shows half a pair). A check the
 *     owner adds inside the rolled-back case refuses Paris's rows only; the call must fail whole
 *     and leave no row of Lyon's. A function that wrote each team on its own and swallowed the
 *     second team's error would store Lyon's Order alone;
 *   - its own bout only (Call 29): the void of a `replaces` leaves another bout whose live pair
 *     carries the same pad id (an archive copy), and a pair whose pad id is another bout's live
 *     pair is no resend of it: it is stored on its own bout.
 */
import {
  attempt,
  BOUT,
  LYON,
  OTHER_BOUT,
  pairId,
  PARIS,
  record,
  rolledBackCase,
  rowsOf,
} from './orders-write-kit.mjs';

const X = pairId(1);
const Y = pairId(2);
const live = (rows, client) => rows.filter((row) => !row.voided && row.client_uuid === client);

/** The call in a savepoint: its rows, or the code and the constraint it failed on. */
const failure = (tx, sent) =>
  tx
    .savepoint((sp) => record(sp, sent))
    .then(
      (rows) => ({ rows }),
      (error) => ({ code: error.code, constraint: error.constraint_name }),
    );

async function bothOrNone(watch, check) {
  await rolledBackCase(
    watch,
    check,
    "a pair whose second team's rows fail is refused whole: no row of the first team stays",
    async (tx) => {
      // As the table's owner, then as the API: a check that only Paris's rows break.
      await tx`RESET ROLE`;
      // DDL takes no parameter; PARIS is the kit's constant id.
      await tx.unsafe(`ALTER TABLE match_orders ADD CONSTRAINT probe_no_paris
                         CHECK (team_id <> '${PARIS}'::uuid) NOT VALID`);
      await tx`SET LOCAL ROLE service_role`;
      const answer = await failure(tx, { client: X });
      return { answer, lyon: (await rowsOf(tx, BOUT)).filter((row) => row.team_id === LYON) };
    },
    ({ answer, lyon }) =>
      answer.code === '23514' && answer.constraint === 'probe_no_paris' && lyon.length === 0,
  );
}

async function ownBoutOnly(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a replacement voids nothing of another bout whose live pair carries the same pad id',
    async (tx) => {
      await record(tx, { client: X });
      // An archive copy of the bout: the same pair, the same pad id, on another bout.
      await tx`INSERT INTO match_orders (client_uuid, match_id, team_id, place, position, team_slot_id)
               SELECT client_uuid, ${OTHER_BOUT}, team_id, place, position, team_slot_id
                 FROM match_orders WHERE match_id = ${BOUT}`;
      const second = await attempt(tx, (sp) => record(sp, { client: Y, replaces: X }));
      return { second, other: await rowsOf(tx, OTHER_BOUT) };
    },
    ({ second, other }) =>
      second.rows?.length === 6 && other.length === 6 && live(other, X).length === 6,
  );
}

async function ownPairOfItsBout(watch, check) {
  await rolledBackCase(
    watch,
    check,
    "a pair whose pad id is another bout's live pair is stored on its own bout",
    async (tx) => {
      await record(tx, { client: X, bout: OTHER_BOUT });
      const answer = await record(tx, { client: X });
      return { answer, rows: await rowsOf(tx, BOUT) };
    },
    ({ answer, rows }) =>
      answer.length === 6 &&
      answer.every((row) => row.match_id === BOUT) &&
      live(rows, X).length === 6,
  );
}

/** Every case; 3 checks. */
export async function ordersBounds(watch, check) {
  await bothOrNone(watch, check);
  await ownBoutOnly(watch, check);
  await ownPairOfItsBout(watch, check);
}
