/**
 * The races of `record_match_lineup` (migration 0296), for `lineup-write-probe.mjs`: two connections
 * on one turn of a team in a Match, on rows that probe COMMITS.
 *
 * The races, each on a turn of its own:
 *   - an overwrite that started before the row it overwrites was written;
 *   - two taps of one turn at once;
 *   - a tap still being written, and the tap that corrects it, placed earlier: the second waits,
 *     and it is the one stored;
 *   - an earlier tap while a reset voids the turn it would lose to: the tap waits, the void
 *     commits, and the tap is a new live row;
 *   - a void while an earlier tap has just lost to the stored row: the tap holds that row, so the
 *     void waits, and the tap is answered with it.
 * The last two are why a call always answers one row.
 */
import { setTimeout as delay } from 'node:timers/promises';

import { after, BOUT, EARLY, LATE, LYON, record, tapId } from './lineup-write-kit.mjs';
import { race, settle } from './team-kind-race.mjs';

const voidTurn = (q, turn) =>
  q`UPDATE match_lineups SET voided = true, voided_reason = 'reset'
     WHERE match_id = ${BOUT} AND team_id = ${LYON} AND turn = ${turn} AND NOT voided RETURNING id`;

/** Every row of one turn of Lyon, the live one first. */
const rowsOf = (q, turn) =>
  q`SELECT id, client_uuid, voided FROM match_lineups
     WHERE match_id = ${BOUT} AND team_id = ${LYON} AND turn = ${turn} ORDER BY voided`;

/** A committed tap of `turn`, as the service role; its row. */
const stored = async (conn, turn, client) =>
  (
    await conn.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      return record(tx, { client, turn });
    })
  )[0];

/**
 * B's transaction starts, A writes turn 2 and commits, then B overwrites it. The 1 ms step alone
 * puts B after A's row, so B is also held to the clock of its own statement, read just before it.
 */
async function startedFirst({ connA, connB }, check) {
  const { value, refused: why } = await settle(
    connB.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      const a = await stored(connA, 2, tapId(3));
      // Past the 1 ms step: only the clock of the statement reads this late.
      await delay(50);
      const [{ statement }] = await tx`SELECT clock_timestamp()::text AS statement`;
      const [b] = await record(tx, { client: tapId(4), turn: 2, at: LATE });
      return {
        a,
        b,
        statement,
        afterRow: await after(tx, b.recorded, a.recorded),
        atStatement: await after(tx, b.recorded, statement),
      };
    }),
  );
  check(
    'an overwrite that started first is recorded after the row it overwrites, at its own statement',
    value?.b.id === value?.a.id && value?.afterRow === true && value?.atStatement === true,
    why ?? JSON.stringify(value),
  );
}

/** A writes turn 3 and holds its transaction open; B's later tap of the same turn waits on it. */
async function twoAtOnce(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => record(tx, { client: tapId(5), turn: 3 }),
    (sp) => record(sp, { client: tapId(6), turn: 3, at: LATE }),
  );
  check('two taps of one turn at once: the second waits on the first', waited, 'not blocked');
  const rows = await rowsOf(conns.watch, 3);
  check(
    'two taps of one turn at once: one row, the later tap',
    b.code === undefined && rows.length === 1 && rows[0].client_uuid === tapId(6),
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** A writes turn 6 and holds it open; B's tap names A's as the one it corrects, placed earlier. */
async function correctionAtOnce(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => record(tx, { client: tapId(19), turn: 6 }),
    (sp) => record(sp, { client: tapId(20), turn: 6, at: EARLY, rewrites: tapId(19) }),
  );
  check('a correction during the tap it names waits on it', waited, 'not blocked');
  const rows = await rowsOf(conns.watch, 6);
  check(
    'a correction during the tap it names: one row, the correction, at the time of that tap',
    b.value?.[0]?.tap === true && rows.length === 1 && rows[0].client_uuid === tapId(20),
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** A voids turn 4 and holds; B's EARLIER tap of it waits, A commits: B's tap is a new live row. */
async function tapDuringAVoid(conns, check) {
  const first = await stored(conns.connA, 4, tapId(8));
  const { b, waited } = await race(
    conns,
    (tx) => voidTurn(tx, 4),
    (sp) => record(sp, { client: tapId(9), turn: 4, at: EARLY }),
  );
  check('an earlier tap during a void waits on it', waited, 'not blocked');
  const rows = await rowsOf(conns.watch, 4);
  check(
    'an earlier tap during a void is answered with a new live row, its own',
    b.value?.length === 1 &&
      b.value[0].client_uuid === tapId(9) &&
      b.value[0].id !== first.id &&
      rows.length === 2 &&
      rows[0].id === b.value[0].id &&
      !rows[0].voided &&
      rows[1].id === first.id &&
      rows[1].voided,
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** A's earlier tap loses to turn 5's row and holds; B's void of that row waits for A's commit. */
async function voidDuringALostTap(conns, check) {
  const first = await stored(conns.connA, 5, tapId(14));
  let lost;
  const { value, refused: why } = await settle(
    race(
      conns,
      async (tx) => {
        lost = await record(tx, { client: tapId(15), turn: 5, at: EARLY });
      },
      (sp) => voidTurn(sp, 5),
    ),
  );
  check(
    'a void waits on a tap that lost to the row it voids',
    value?.waited === true,
    why ?? 'not blocked',
  );
  check(
    'the tap that lost is answered with the stored row, and the void then lands on it',
    lost?.length === 1 && lost[0].id === first.id && value?.b.value?.[0]?.id === first.id,
    why ?? `${JSON.stringify(lost)}; ${JSON.stringify(value.b)}`,
  );
}

/** Every race; 9 checks. */
export async function lineupRaces(conns, check) {
  await startedFirst(conns, check);
  await twoAtOnce(conns, check);
  await correctionAtOnce(conns, check);
  await tapDuringAVoid(conns, check);
  await voidDuringALostTap(conns, check);
}
