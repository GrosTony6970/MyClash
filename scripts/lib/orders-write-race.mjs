/**
 * The races of `record_match_orders` (migration 0301, "THE RACES"), for `orders-write-probe.mjs`: two
 * or three connections on one bout, on rows that probe COMMITS, each race on a bout of its own. The
 * overlap is made certain as `team-kind-race.mjs`'s `race` makes it: A holds its transaction open
 * until B is seen waiting on it.
 *   - two pairs at once: the second waits on the first's partial key and fails 23505; the first is
 *     the bout's pair (ruling 1255);
 *   - two skips at once, behind a pair being written (C holds the bout FOR SHARE): neither fails
 *     40P01, the mark is written, the pair is stored. A skip that read the bout FOR SHARE would hold
 *     that lock beside the other skip's, and each one's UPDATE would wait for the other;
 *   - a skip, then a pair at once: the pair waits; both are stored;
 *   - a re-fill, then a pair at once: the pair waits, reads the new teams and is refused
 *     `orders_not_a_side`; a pair, then a re-fill at once: the re-fill waits, then voids the pair
 *     (`refill`, 0300's trigger as 0301 re-creates it).
 */
import { blockedBy, pidOf, race, settle } from './team-kind-race.mjs';
import {
  MARSEILLE,
  pair,
  PARIS,
  pairId,
  place,
  RACE,
  record,
  refill,
  ROW,
  rowsOf,
} from './orders-write-kit.mjs';

// The Slot holders only: a race's first writer is not settled, so its pair stays clear of the
// rules the rolled-back cases break one by one (a Reserve's number among them).
const HOLDERS = pair([place(3, ROW.Chloe), place(1, ROW.Anna), place(2, ROW.Ben)]);
const write = (q, n, bout) => record(q, { client: pairId(n), bout, orders: HOLDERS });
const skip = (q, bout, n) => record(q, { client: pairId(n), bout, orders: null, skip: true });
const markOf = async (q, bout) =>
  (await q`SELECT orders_skipped_at IS NOT NULL AS marked FROM matches WHERE id = ${bout}`)[0]
    .marked;
const liveRows = async (q, bout) => (await rowsOf(q, bout)).filter((row) => !row.voided);

async function twoPairs(conns, check) {
  const bout = RACE.pairs;
  const { b, waited } = await race(
    conns,
    (tx) => write(tx, 5, bout),
    (sp) => write(sp, 6, bout),
  );
  check('two pairs of one bout at once: the second waits on the first', waited, 'not blocked');
  const rows = await liveRows(conns.watch, bout);
  check(
    'two pairs of one bout at once: the second fails 23505, the first is the pair',
    b.code === '23505' && rows.length === 6 && rows.every((row) => row.client_uuid === pairId(5)),
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** Is `pid` waiting on a lock another backend holds? For up to 5 s. */
async function waiting(watch, pid) {
  for (let waited = 0; waited < 5_000; waited += 25) {
    const [row] = await watch`SELECT cardinality(pg_blocking_pids(${pid}::int)) > 0 AS blocked`;
    if (row.blocked) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return false;
}

const asService = (conn, body) =>
  conn.begin(async (tx) => {
    await tx`SET LOCAL ROLE service_role`;
    return body(tx);
  });

/** C writes a pair and holds the bout FOR SHARE; A and B skip; both wait; C commits. */
async function twoSkips({ watch, connA, connB, connC }, check) {
  const bout = RACE.skips;
  const [aPid, bPid] = [await pidOf(connA), await pidOf(connB)];
  let a;
  let b;
  let bothWaited = false;
  await asService(connC, async (tx) => {
    const cPid = await pidOf(tx);
    await write(tx, 7, bout);
    a = settle(asService(connA, (sp) => skip(sp, bout, 8)));
    // A first: the two skips queue on the bout in that order.
    const aWaits = await blockedBy(watch, aPid, cPid);
    b = settle(asService(connB, (sp) => skip(sp, bout, 9)));
    bothWaited = aWaits && (await waiting(watch, bPid));
  });
  const [aDone, bDone] = [await a, await b];
  check('two skips behind a pair being written: both wait', bothWaited, 'not blocked');
  const rows = await liveRows(watch, bout);
  check(
    'two skips at once: neither fails (no 40P01), the mark is written, the pair is stored',
    aDone.code === undefined &&
      bDone.code === undefined &&
      (await markOf(watch, bout)) &&
      rows.length === 6,
    `${JSON.stringify(aDone)}; ${JSON.stringify(bDone)}; ${rows.length} rows`,
  );
}

async function skipAndPair(conns, check) {
  const bout = RACE.skipAndPair;
  const { b, waited } = await race(
    conns,
    (tx) => skip(tx, bout, 10),
    (sp) => write(sp, 11, bout),
  );
  check('a pair during a skip of its bout waits on it', waited, 'not blocked');
  check(
    'a skip and a pair at once: both are stored',
    b.code === undefined &&
      (await markOf(conns.watch, bout)) &&
      (await liveRows(conns.watch, bout)).length === 6,
    JSON.stringify(b),
  );
}

async function refillFirst(conns, check) {
  const bout = RACE.refillFirst;
  const { b, waited } = await race(
    conns,
    (tx) => refill(tx, bout, MARSEILLE, PARIS),
    (sp) => write(sp, 12, bout),
  );
  check('a pair during a re-fill of its bout waits on it', waited, 'not blocked');
  check(
    'a pair after a re-fill moved its team out is refused 23514 orders_not_a_side:',
    b.code === '23514' &&
      b.refused?.startsWith('orders_not_a_side:') === true &&
      (await liveRows(conns.watch, bout)).length === 0,
    JSON.stringify(b),
  );
}

async function pairFirst(conns, check) {
  const bout = RACE.pairFirst;
  const { b, waited } = await race(
    conns,
    (tx) => write(tx, 13, bout),
    (sp) => refill(sp, bout, MARSEILLE, PARIS),
  );
  check('a re-fill during a pair of its bout waits on it', waited, 'not blocked');
  const rows = await rowsOf(conns.watch, bout);
  check(
    "a re-fill after a pair voids it, as 'refill'",
    b.code === undefined &&
      rows.length === 6 &&
      rows.every((row) => row.voided && row.voided_reason === 'refill'),
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** Every race; 10 checks. */
export async function ordersRaces(conns, check) {
  await twoPairs(conns, check);
  await twoSkips(conns, check);
  await skipAndPair(conns, check);
  await refillFirst(conns, check);
  await pairFirst(conns, check);
}
