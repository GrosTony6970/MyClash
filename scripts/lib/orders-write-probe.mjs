/**
 * The write of a team Match's declared orders (migration 0301, `record_match_orders`, rulings
 * 1252-1257 and 1306): the two Orders of a bout in one call, or the skip mark. Run by the cascade
 * probe (`db-cascade-probe.mjs`), which commits its seed on a disposable replay: the races
 * (`orders-write-race.mjs`) and the skip that writes once need committed rows. The rows and the call
 * are in `orders-write-kit.mjs`.
 *
 * What it checks, every call as the service role (the API's client):
 *   - a pair is stored whole, red's team first, by place, with who sent it, and is answered;
 *   - a resend of a stored pair answers that pair and writes no row (its own pair);
 *   - another pair is refused `orders_already_declared`; one that names the live pair in
 *     `replaces` voids it (`entered_again`) and is stored, until the bout has started: after a
 *     Start (`started_at`), or on a bout completed with no Start (a forfeit, a typed result), it is
 *     refused `orders_bout_started`; after a reset's columns it is taken again (ruling 1306);
 *   - a pair is stored both or none, and the void of a `replaces` touches only its own bout
 *     (`orders-write-bounds.mjs`);
 *   - a team that is not a side, a bout with one team, a bout that is gone, each number twice or
 *     missing, a team's size not kept, a member row twice, a member at a number she does not
 *     hold, and a second team's place out of range, are refused with their code, prefix and JSON
 *     `detail` (the call raises, so it writes nothing);
 *   - a Reserve at a number, a retired row at its number and a retired Reserve are stored;
 *   - a skip writes the mark once (a second leaves the mark and the bout's `updated_at`), leaves
 *     the pair and answers it, and is taken on a completed bout;
 *   - a re-fill voids the pair (`refill`), a colour swap does not, and a side cleared then filled
 *     with the same team leaves it voided;
 *   - the races (`orders-write-race.mjs`);
 *   - `anon` and `authenticated` cannot execute the function; `service_role` can.
 */
import postgres from 'postgres';

import {
  attempt,
  BOUT,
  HALF_BOUT,
  isRefusal,
  LYON,
  LYON_ORDER,
  NANTES,
  NO_BOUT,
  pair,
  pairId,
  PARIS,
  PARIS_ORDER,
  place,
  record,
  refill,
  rolledBackCase,
  ROW,
  rowsOf,
  seed,
  SKIP_BOUT,
  STAFF,
  USER,
} from './orders-write-kit.mjs';
import { ordersBounds } from './orders-write-bounds.mjs';
import { ordersRaces } from './orders-write-race.mjs';

const SIGNATURE = 'public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)';
const X = pairId(1);
const Y = pairId(2);

const shape = (rows) => rows.map((row) => [row.team_id, row.place, row.position, row.team_slot_id]);
const LYON_STORED = [
  [LYON, 1, 3, ROW.Chloe],
  [LYON, 2, 1, ROW.Anna],
  [LYON, 3, 2, ROW.Dan],
];
const PARIS_STORED = [
  [PARIS, 1, 3, null],
  [PARIS, 2, 1, null],
  [PARIS, 3, 2, null],
];
const STORED = [...LYON_STORED, ...PARIS_STORED];
const live = (rows, client) => rows.filter((row) => !row.voided && row.client_uuid === client);

async function storedWhole(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a pair is stored whole, red first by place, with who sent it, and answered',
    async (tx) => {
      const answer = await record(tx, { client: X, by: USER, staff: STAFF });
      return { answer, rows: await rowsOf(tx, BOUT) };
    },
    ({ answer, rows }) =>
      JSON.stringify(shape(answer)) === JSON.stringify(STORED) &&
      answer.every((row) => row.client_uuid === X && row.by_user_id === USER) &&
      answer.every((row) => row.staff_account_id === STAFF && row.voided === false) &&
      live(rows, X).length === 6 &&
      rows.length === 6,
  );
  await rolledBackCase(
    watch,
    check,
    'a resend of a stored pair answers that pair and writes no row',
    async (tx) => {
      const first = await record(tx, { client: X });
      const again = await record(tx, { client: X });
      return { first, again, rows: await rowsOf(tx, BOUT) };
    },
    ({ first, again, rows }) =>
      again.length === 6 &&
      JSON.stringify(again.map((row) => row.id)) === JSON.stringify(first.map((row) => row.id)) &&
      rows.length === 6,
  );
}

/** Pair X stored, then `then(tx)` on the bout; then pair Y naming X, or not; what each answered. */
async function secondPair(tx, { then = async () => {}, replaces = X, bout = BOUT }) {
  await record(tx, { client: X, bout });
  await then(tx);
  const second = await attempt(tx, (sp) => record(sp, { client: Y, bout, replaces }));
  return { second, rows: await rowsOf(tx, bout) };
}

const setBout = (tx, columns) => tx`UPDATE matches SET ${tx(columns)} WHERE id = ${BOUT}`;

async function replacements(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a second pair is refused P0001 orders_already_declared: and X stays live',
    (tx) => secondPair(tx, { replaces: null }),
    ({ second, rows }) =>
      isRefusal(second, 'P0001', 'orders_already_declared:', { matchId: BOUT }) &&
      live(rows, X).length === 6,
  );
  await rolledBackCase(
    watch,
    check,
    "a pair naming the live one before the Start voids it as 'entered_again' and is stored",
    (tx) => secondPair(tx, {}),
    ({ second, rows }) =>
      JSON.stringify(shape(second.rows ?? [])) === JSON.stringify(STORED) &&
      live(rows, Y).length === 6 &&
      rows.filter((row) => row.voided && row.voided_reason === 'entered_again').length === 6,
  );
}

/** "Started" is the bout as it is now: a Start, or a status past 'scheduled' (Call 5, ruling 1306). */
async function afterTheStart(watch, check) {
  const refusedAfter = (what, columns) =>
    rolledBackCase(
      watch,
      check,
      what,
      (tx) => secondPair(tx, { then: (q) => setBout(q, columns) }),
      ({ second, rows }) =>
        isRefusal(second, 'P0001', 'orders_bout_started:', { matchId: BOUT }) &&
        live(rows, X).length === 6,
    );
  await refusedAfter('a replacement after the Start is refused P0001 orders_bout_started:', {
    started_at: new Date('2026-10-01T12:00:00Z'),
  });
  await refusedAfter(
    'a replacement on a bout completed with no Start is refused P0001 orders_bout_started:',
    { status: 'completed' },
  );
  await rolledBackCase(
    watch,
    check,
    "a replacement after a reset's columns is taken again (ruling 1306)",
    (tx) =>
      secondPair(tx, {
        then: async (q) => {
          await setBout(q, { status: 'running', started_at: new Date('2026-10-01T12:00:00Z') });
          await setBout(q, { status: 'scheduled', started_at: null });
        },
      }),
    ({ second, rows }) => second.rows?.length === 6 && live(rows, Y).length === 6,
  );
}

/** Each refusal: what is sent, the code, the message's prefix and the whole `detail`. */
const REFUSALS = [
  [
    'a team that is not a side',
    { orders: [pair()[0], { teamId: NANTES, places: PARIS_ORDER }] },
    '23514',
    'orders_not_a_side:',
    { matchId: BOUT, teamId: NANTES },
  ],
  [
    'a bout with one team',
    { bout: HALF_BOUT },
    '23514',
    'orders_not_a_side:',
    { matchId: HALF_BOUT },
  ],
  ['a bout that is gone', { bout: NO_BOUT }, 'P0001', 'match_not_found:', { matchId: NO_BOUT }],
  ['a number twice', { orders: pair([place(1), place(2), place(2)]) }],
  ['a number missing', { orders: pair([place(1), place(2), place(4)]) }],
  ["a team's size not kept", { orders: pair([place(1), place(2), place(3), place(4)]) }],
  [
    'a member row twice',
    { orders: pair([place(1, ROW.Anna), place(2, ROW.Dan), place(3, ROW.Dan)]) },
  ],
  [
    'Anna, number 1, declared at number 2',
    { orders: pair([place(1), place(2, ROW.Anna), place(3)]) },
  ],
  [
    "a second team's place out of range, the first team's order whole",
    { orders: pair(LYON_ORDER, [...PARIS_ORDER, place(4)]) },
    '23514',
    'orders_incomplete:',
    { matchId: BOUT, teamId: PARIS },
  ],
].map(
  ([
    what,
    sent,
    code = '23514',
    prefix = 'orders_incomplete:',
    detail = { matchId: BOUT, teamId: LYON },
  ]) => ({ what, sent, code, prefix, detail }),
);

async function refused(watch, check, { what, sent, code, prefix, detail }) {
  await rolledBackCase(
    watch,
    check,
    `${what} is refused ${code} ${prefix}, and no row is written`,
    async (tx) => {
      const count = async () => (await tx`SELECT count(*)::int AS n FROM match_orders`)[0].n;
      const before = await count();
      const answer = await attempt(tx, (sp) => record(sp, { client: X, ...sent }));
      return { answer, before, after: await count() };
    },
    ({ answer, before, after }) => isRefusal(answer, code, prefix, detail) && after === before,
  );
}

/** Ruling 1277, Call 34: a Reserve, a retired row at its own number and a retired Reserve. */
async function storedNames(watch, check) {
  const stored = (what, lyon) =>
    rolledBackCase(
      watch,
      check,
      what,
      (tx) => record(tx, { client: X, orders: pair(lyon) }),
      (rows) =>
        JSON.stringify(shape(rows.slice(0, 3))) ===
        JSON.stringify(lyon.map((p, i) => [LYON, i + 1, p.position, p.teamSlotId])),
    );
  await stored('Dan, a Reserve, at number 2 is stored', [
    place(1, ROW.Anna),
    place(2, ROW.Dan),
    place(3, ROW.Chloe),
  ]);
  await stored('a retired row of number 2 at 2 and a retired Reserve at 3 are stored', [
    place(1, ROW.Anna),
    place(2, ROW.OldTwo),
    place(3, ROW.OldReserve),
  ]);
}

const markOf = async (q, bout) =>
  (
    await q`SELECT orders_skipped_at::text AS mark, updated_at::text AS touched
              FROM matches WHERE id = ${bout}`
  )[0];

const skipAsService = (watch, client) =>
  watch.begin(async (tx) => {
    await tx`SET LOCAL ROLE service_role`;
    return record(tx, { client, bout: SKIP_BOUT, orders: null, skip: true });
  });

async function skips(watch, check) {
  await skipAsService(watch, pairId(3));
  const first = await markOf(watch, SKIP_BOUT);
  await skipAsService(watch, pairId(4));
  const second = await markOf(watch, SKIP_BOUT);
  check(
    "a second skip leaves the mark and the bout's updated_at as the first wrote them",
    first.mark !== null && second.mark === first.mark && second.touched === first.touched,
    JSON.stringify({ first, second }),
  );
  await rolledBackCase(
    watch,
    check,
    'a skip leaves the pair, answers it and writes the mark',
    async (tx) => {
      await record(tx, { client: X });
      const answer = await record(tx, { client: Y, orders: null, skip: true });
      return { answer, rows: await rowsOf(tx, BOUT), mark: (await markOf(tx, BOUT)).mark };
    },
    ({ answer, rows, mark }) =>
      JSON.stringify(shape(answer)) === JSON.stringify(STORED) &&
      live(rows, X).length === 6 &&
      mark !== null,
  );
  await rolledBackCase(
    watch,
    check,
    'a skip is taken on a completed bout',
    async (tx) => {
      await setBout(tx, { status: 'completed' });
      const answer = await record(tx, { client: Y, orders: null, skip: true });
      return { answer, mark: (await markOf(tx, BOUT)).mark };
    },
    ({ answer, mark }) => answer.length === 0 && mark !== null,
  );
}

async function refills(watch, check) {
  const after = (what, write, holds) =>
    rolledBackCase(
      watch,
      check,
      what,
      async (tx) => {
        await record(tx, { client: X });
        await write(tx);
        return rowsOf(tx, BOUT);
      },
      holds,
    );
  const allVoided = (rows) =>
    rows.length === 6 && rows.every((row) => row.voided && row.voided_reason === 'refill');
  await after(
    "a re-fill voids the pair, as 'refill'",
    (tx) => refill(tx, BOUT, NANTES, PARIS),
    allVoided,
  );
  await after(
    'a colour swap voids nothing',
    (tx) => tx`SELECT FROM swap_exchange_sides(${BOUT})`,
    (rows) => live(rows, X).length === 6,
  );
  await after(
    'a side cleared, then filled with the same team: the pair stays voided',
    async (tx) => {
      await refill(tx, BOUT, LYON, null);
      await refill(tx, BOUT, LYON, PARIS);
    },
    allVoided,
  );
}

async function whoRunsIt(watch, check) {
  const [row] = await watch`
    SELECT has_function_privilege('anon', ${SIGNATURE}, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', ${SIGNATURE}, 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', ${SIGNATURE}, 'EXECUTE') AS service`;
  check(
    'no web role executes record_match_orders; the service role does',
    !row.anon && !row.authenticated && row.service,
    JSON.stringify(row),
  );
}

/** Every case; 38 checks. */
export async function ordersWriteCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
    connC: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await storedWhole(watch, check);
    await replacements(watch, check);
    await afterTheStart(watch, check);
    await ordersBounds(watch, check);
    for (const spec of REFUSALS) await refused(watch, check, spec);
    await storedNames(watch, check);
    await skips(watch, check);
    await refills(watch, check);
    await ordersRaces(conns, check);
    await whoRunsIt(watch, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end(), conns.connC.end()]);
  }
}
