/**
 * Preparing a pool round (migration 0315). Run by the cascade probe (`db-cascade-probe.mjs`) on its
 * disposable replay.
 *
 * The story: Marie's Tournament has three pool rounds; round 1 is Pools 1 to 4. Each case makes its
 * own Tournament under the seed's Event, as the service role (the API's client), rolled back:
 *   - a bout that cannot be written leaves no phase of the round;
 *   - rounds 2 and 3 prepared, round 2 made from 4 to 5 Pools while round 1 is fought: round 2 is
 *     not drawn, no two Pools share a number, round 3 follows round 2;
 *   - a plan made from other Pools answers `stale`, and writes nothing;
 *   - a Pool of round 1 deleted: a prepared round 2 moves up, labels included; a drawn one stays,
 *     and the round 3 after it keeps its numbers too;
 *   - `anon` and `authenticated` may run none of the three functions.
 * Then two connections, on committed rows: both prepare round 2 at once; the second waits, then is
 * refused by the unique index (23505). The race Tournament goes with the seed's Event.
 */
import postgres from 'postgres';

import { rolledBack } from './lineup-write-kit.mjs';
import { writeRound } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

const THREE = {
  poolRounds: 3,
  cuts: [
    { goOn: 8, by: 'overall' },
    { goOn: 4, by: 'overall' },
  ],
  ranking: 'last-round',
};

/** A Tournament of three rounds whose round 1 is Pools 1 to 4; its id and its rules copy. */
async function tournament(q, event, slug) {
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
            VALUES (${event}, ${slug}, ${slug}, 'draft', 'individual', ${q.json(THREE)}) RETURNING id`;
  const [{ phase }] =
    await q`INSERT INTO phases (tournament_id, type, round) VALUES (${id}, 'pool', 1) RETURNING id AS phase`;
  for (let n = 1; n <= 4; n++) {
    await q`INSERT INTO pools (phase_id, name, sort_order) VALUES (${phase}, ${`Pool ${n}`}, ${n - 1})`;
  }
  const [{ copy }] = await q`SELECT public.stamp_match_rules(${id}) AS copy`;
  return { id, phase, copy };
}

/** `count` Pools numbered from `first`, one bout each. */
const pools = (first, count) =>
  Array.from({ length: count }, (_, i) => ({
    name: `Pool ${first + i}`,
    sort_order: first - 1 + i,
    labels: [`L1-P${first + i}-M1`],
  }));

const prepare = async (q, t, round, list, copy = t.copy) =>
  (await q`SELECT public.prepare_pool_round(${t.id}, ${round}, ${q.json(list)}, ${copy}) AS out`)[0]
    .out;

/** The Pools of the Tournament, by round: [round, sort_order, name, labels]. */
const layout = (q, id) =>
  q`SELECT ph.round, p.sort_order, p.name,
           coalesce(string_agg(m.match_number_label, ',' ORDER BY m.match_number_label), '') AS labels
      FROM pools p JOIN phases ph ON ph.id = p.phase_id
      LEFT JOIN matches m ON m.pool_id = p.id
     WHERE ph.tournament_id = ${id}
     GROUP BY ph.round, p.sort_order, p.name
     ORDER BY p.sort_order`;

/** The plan of round 2 from its Pools to `size` of them, one bout each: what the API sends. */
async function growPlan(q, phaseId, size) {
  const now = await q`SELECT p.id, p.sort_order, m.id AS bout FROM pools p
                        LEFT JOIN matches m ON m.pool_id = p.id
                       WHERE p.phase_id = ${phaseId} ORDER BY p.sort_order`;
  const kept = now.map((row) => ({
    poolId: row.id,
    name: `Pool ${row.sort_order + 1}`,
    sortOrder: row.sort_order,
    removeBouts: [],
    bouts: [{ boutId: row.bout, label: `L1-P${row.sort_order + 1}-M1` }],
  }));
  const next = now.at(-1).sort_order + 1;
  const added = Array.from({ length: size - now.length }, (_, i) => ({
    poolId: null,
    name: `Pool ${next + i + 1}`,
    sortOrder: next + i,
    removeBouts: [],
    bouts: [{ boutId: null, label: `L1-P${next + i + 1}-M1` }],
  }));
  return {
    plannedPools: now.map((row) => row.id),
    plannedBouts: now.map((row) => row.bout),
    removePools: [],
    pools: [...kept, ...added],
  };
}

const write = (q, phaseId, copy, writes) =>
  writeRound(q, { r2: phaseId, copy }, writes, { draw: null });

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);

/** A bout that cannot be written leaves no phase. One check. */
async function failedPrepare({ watch, check, event }) {
  const failed = await rolledBack(watch, async (tx) => {
    const t = await tournament(tx, event, 'prepare-fails');
    const error = await tx
      .savepoint((sp) => prepare(sp, t, 2, pools(5, 2), '00000000-0000-4000-8000-000000000000'))
      .then(
        () => null,
        (e) => e,
      );
    const [{ n }] =
      await tx`SELECT count(*)::int AS n FROM phases WHERE tournament_id = ${t.id} AND round = 2`;
    return { code: error?.code ?? null, n };
  });
  check(
    'a bout that cannot be written leaves no phase of the round',
    // Refused by the bout's rules copy (a check of 0229's, or its key): the case is that it fails.
    failed.value?.code != null && failed.value.n === 0,
    JSON.stringify(failed.value ?? failed.error?.message),
  );
}

/** Round 2 made from 4 to 5 Pools while round 1 is fought. Three checks. */
async function grownRound({ watch, check, event }) {
  const grown = await rolledBack(watch, async (tx) => {
    const t = await tournament(tx, event, 'prepare-grow');
    await tx`INSERT INTO matches (phase_id, pool_id, match_rules_id, status)
             SELECT ${t.phase}, id, ${t.copy}, 'running' FROM pools WHERE phase_id = ${t.phase} LIMIT 1`;
    const r2 = (await prepare(tx, t, 2, pools(5, 4))).phaseId;
    await prepare(tx, t, 3, pools(9, 2));
    const answer = await write(tx, r2, t.copy, await growPlan(tx, r2, 5));
    const [{ drawn }] = await tx`SELECT drawn_at AS drawn FROM phases WHERE id = ${r2}`;
    return { answer, drawn, rows: await layout(tx, t.id) };
  });
  const rows = grown.value?.rows ?? [];
  check(
    'round 2 made from 4 to 5 Pools while round 1 is fought: done, and not drawn',
    grown.value?.answer === 'done' && grown.value.drawn === null,
    JSON.stringify(grown.value ?? grown.error?.message),
  );
  check(
    'no two Pools share a number, and round 3 follows round 2',
    same(
      rows.map((r) => [r.round, r.sort_order, r.name]),
      [
        ...[1, 2, 3, 4].map((n) => [1, n - 1, `Pool ${n}`]),
        ...[5, 6, 7, 8, 9].map((n) => [2, n - 1, `Pool ${n}`]),
        [3, 9, 'Pool 10'],
        [3, 10, 'Pool 11'],
      ],
    ),
    JSON.stringify(rows),
  );
  check(
    "round 3's labels follow its Pools' numbers",
    same(
      rows.filter((r) => r.round === 3).map((r) => r.labels),
      ['L1-P10-M1', 'L1-P11-M1'],
    ),
    JSON.stringify(rows),
  );
}

/** A plan made from other Pools. One check. */
async function staleWrite({ watch, check, event }) {
  const stale = await rolledBack(watch, async (tx) => {
    const t = await tournament(tx, event, 'prepare-stale');
    const r2 = (await prepare(tx, t, 2, pools(5, 2))).phaseId;
    const answer = await write(tx, r2, t.copy, {
      plannedPools: [],
      plannedBouts: [],
      removePools: [],
      pools: [],
    });
    const [{ n }] = await tx`SELECT count(*)::int AS n FROM pools WHERE phase_id = ${r2}`;
    return { answer, n };
  });
  check(
    'a plan made from other Pools answers stale, and writes nothing',
    stale.value?.answer === 'stale' && stale.value.n === 2,
    JSON.stringify(stale.value ?? stale.error?.message),
  );
}

/** A Pool of round 1 deleted, round 2 prepared or drawn. Two checks. */
async function renumbered({ watch, check, event }) {
  for (const drawn of [false, true]) {
    const moved = await rolledBack(watch, async (tx) => {
      const t = await tournament(tx, event, `renumber-${drawn ? 'drawn' : 'prepared'}`);
      const r2 = (await prepare(tx, t, 2, pools(5, 2))).phaseId;
      await prepare(tx, t, 3, pools(7, 1));
      if (drawn) await tx`UPDATE phases SET drawn_at = now() WHERE id = ${r2}`;
      await tx`DELETE FROM pools WHERE phase_id = ${t.phase} AND sort_order = 3`;
      const [{ n }] = await tx`SELECT public.renumber_prepared_rounds(${t.id}) AS n`;
      return { n, rows: await layout(tx, t.id) };
    });
    const later = (moved.value?.rows ?? [])
      .filter((r) => r.round > 1)
      .map((r) => [r.name, r.labels]);
    const wanted = drawn
      ? [
          ['Pool 5', 'L1-P5-M1'],
          ['Pool 6', 'L1-P6-M1'],
          ['Pool 7', 'L1-P7-M1'],
        ]
      : [
          ['Pool 4', 'L1-P4-M1'],
          ['Pool 5', 'L1-P5-M1'],
          ['Pool 6', 'L1-P6-M1'],
        ];
    check(
      drawn
        ? 'a Pool of round 1 deleted: a drawn round 2 stays, and round 3 after it too'
        : 'a Pool of round 1 deleted: prepared rounds 2 and 3 move up, labels included',
      same(later, wanted),
      JSON.stringify(moved.value ?? moved.error?.message),
    );
  }
}

/**
 * A write that names a Pool or a bout of another round (0319): refused 22023, nothing written. The
 * API builds its writes from the round's own Pools, so this is a caller's bug, never a race. Two
 * checks.
 */
async function foreignIds({ watch, check, event }) {
  const cases = [
    ['a Pool of round 1', (plan, r1) => plan.pools[0] && Object.assign(plan.pools[0], r1.pool)],
    ['a bout of round 1', (plan, r1) => Object.assign(plan.pools[0].bouts[0], r1.bout)],
  ];
  for (const [what, swap] of cases) {
    const refused = await rolledBack(watch, async (tx) => {
      const t = await tournament(tx, event, `foreign-${what.split(' ')[1]}`);
      const r2 = (await prepare(tx, t, 2, pools(5, 1))).phaseId;
      const [r1Pool] = await tx`SELECT id FROM pools WHERE phase_id = ${t.phase} LIMIT 1`;
      const [r1Bout] =
        await tx`INSERT INTO matches (phase_id, pool_id, match_number_label, status, match_rules_id)
                                VALUES (${t.phase}, ${r1Pool.id}, 'L1-P1-M1', 'scheduled', ${t.copy}) RETURNING id`;
      const plan = await growPlan(tx, r2, 1);
      swap(plan, { pool: { poolId: r1Pool.id }, bout: { boutId: r1Bout.id } });
      const error = await tx
        .savepoint((sp) => write(sp, r2, t.copy, plan))
        .then(
          () => null,
          (e) => e,
        );
      const [{ n }] =
        await tx`SELECT count(*)::int AS n FROM matches WHERE pool_id = ${r1Pool.id} OR phase_id = ${r2}`;
      return { code: error?.code ?? null, n };
    });
    check(
      `a write naming ${what} is refused 22023, and writes nothing`,
      refused.value?.code === '22023' && refused.value.n === 2,
      JSON.stringify(refused.value ?? refused.error?.message),
    );
  }
}

async function rolledBackCases(conns) {
  await failedPrepare(conns);
  await grownRound(conns);
  await staleWrite(conns);
  await renumbered(conns);
  await foreignIds(conns);
}

const CALLS = {
  prepare_pool_round: (q) =>
    q`SELECT public.prepare_pool_round(gen_random_uuid(), 2, '[]'::jsonb, gen_random_uuid())`,
  write_pool_round: (q) =>
    q`SELECT public.write_pool_round(gen_random_uuid(), NULL, 0, gen_random_uuid(), '{}'::jsonb, NULL,
                                      NULL, NULL)`,
  renumber_prepared_rounds: (q) => q`SELECT public.renumber_prepared_rounds(gen_random_uuid())`,
};

/** The web roles may run none of them: 42501 before any read. */
async function closedToTheWebRoles({ watch, check }) {
  for (const role of ['anon', 'authenticated']) {
    for (const [name, call] of Object.entries(CALLS)) {
      const result = await rolledBack(watch, async (tx) => {
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        return call(tx);
      });
      check(
        `${role} may not run ${name}`,
        result.error?.code === '42501',
        result.error?.message ?? 'ran',
      );
    }
  }
}

/** Committed: two organisers prepare round 2 at once. Two checks. */
async function race2({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const t = await tournament(watch, event, 'prepare-race');
    const { b, waited } = await race(
      conns,
      (tx) => prepare(tx, t, 2, pools(5, 2)),
      (sp) => prepare(sp, t, 2, pools(5, 2)),
    );
    check('two prepare round 2 at once: the second waits on the first', waited, 'not blocked');
    check(
      'two prepare round 2 at once: the second is refused 23505, one phase stands',
      b?.code === '23505',
      JSON.stringify(b),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolRoundDrawCases(conns) {
  await rolledBackCases(conns);
  await closedToTheWebRoles(conns);
  await race2(conns);
}
