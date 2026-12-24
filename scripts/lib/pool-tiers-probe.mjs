/**
 * A Pool's level (migration 0320). Run by the cascade probe (`db-cascade-probe.mjs`) on its
 * disposable replay.
 *
 * The story: Marie's Tournament has two pool rounds with levels; round 1 is Pools 1 to 4. Each case
 * makes its own Tournament under the seed's Event, as the service role (the API's client), rolled
 * back:
 *   - round 2 prepared as two Upper Pools and one Lower Pool keeps those levels;
 *   - a write of round 2 turns Pool 6 Lower and adds a Lower Pool 8: both read back;
 *   - a level the column does not know is refused (23514).
 */
import { rolledBack } from './lineup-write-kit.mjs';
import { writeRound } from './pool-round-draw-world.mjs';

const TWO = {
  poolRounds: 2,
  cuts: [{ goOn: 8, by: 'overall', tiers: { lower: null, back: { way: 'places' } } }],
  ranking: 'last-round',
};

/** A Tournament of two rounds whose round 1 is Pools 1 to 4; its id and its rules copy. */
async function tournament(q, event, slug) {
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
            VALUES (${event}, ${slug}, ${slug}, 'draft', 'individual', ${q.json(TWO)}) RETURNING id`;
  const [{ phase }] =
    await q`INSERT INTO phases (tournament_id, type, round) VALUES (${id}, 'pool', 1) RETURNING id AS phase`;
  for (let n = 1; n <= 4; n++) {
    await q`INSERT INTO pools (phase_id, name, sort_order) VALUES (${phase}, ${`Pool ${n}`}, ${n - 1})`;
  }
  const [{ copy }] = await q`SELECT public.stamp_match_rules(${id}) AS copy`;
  return { id, copy };
}

/** Round 2 prepared as Pools 5 and 6 Upper, 7 Lower, one bout each; its phase. */
async function prepared(q, t) {
  const pools = [
    ['Pool 5', 4, 'upper'],
    ['Pool 6', 5, 'upper'],
    ['Pool 7', 6, 'lower'],
  ].map(([name, sortOrder, tier]) => ({
    name,
    sort_order: sortOrder,
    tier,
    labels: [`L1-P${sortOrder + 1}-M1`],
  }));
  const [{ out }] =
    await q`SELECT public.prepare_pool_round(${t.id}, 2, ${q.json(pools)}, ${t.copy}) AS out`;
  return out.phaseId;
}

const tiersOf = async (q, phaseId) =>
  (await q`SELECT name, tier FROM pools WHERE phase_id = ${phaseId} ORDER BY sort_order`).map(
    (row) => [row.name, row.tier],
  );

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);

/** Prepared with levels. One check. */
async function preparedTiers({ watch, check, event }) {
  const found = await rolledBack(watch, async (tx) =>
    tiersOf(tx, await prepared(tx, await tournament(tx, event, 'tiers-prepared'))),
  );
  const wanted = [
    ['Pool 5', 'upper'],
    ['Pool 6', 'upper'],
    ['Pool 7', 'lower'],
  ];
  check(
    'round 2 prepared as two Upper Pools and one Lower keeps their levels',
    same(found.value, wanted),
    JSON.stringify(found.value ?? found.error?.message),
  );
}

/** Written again with other levels, and a new Lower Pool. One check. */
async function writtenTiers({ watch, check, event }) {
  const found = await rolledBack(watch, async (tx) => {
    const t = await tournament(tx, event, 'tiers-written');
    const r2 = await prepared(tx, t);
    const now = await tx`SELECT p.id, p.sort_order, m.id AS bout FROM pools p
                           JOIN matches m ON m.pool_id = p.id
                          WHERE p.phase_id = ${r2} ORDER BY p.sort_order`;
    const tierAt = ['upper', 'lower', 'lower'];
    const writes = {
      plannedPools: now.map((row) => row.id),
      plannedBouts: now.map((row) => row.bout),
      removePools: [],
      pools: [
        ...now.map((row, i) => ({
          poolId: row.id,
          name: `Pool ${row.sort_order + 1}`,
          sortOrder: row.sort_order,
          tier: tierAt[i],
          removeBouts: [],
          bouts: [{ boutId: row.bout, label: `L1-P${row.sort_order + 1}-M1` }],
        })),
        { poolId: null, name: 'Pool 8', sortOrder: 7, tier: 'lower', removeBouts: [], bouts: [] },
      ],
    };
    const answer = await writeRound(tx, { r2, copy: t.copy }, writes, { draw: null });
    return { answer, tiers: await tiersOf(tx, r2) };
  });
  const wanted = [
    ['Pool 5', 'upper'],
    ['Pool 6', 'lower'],
    ['Pool 7', 'lower'],
    ['Pool 8', 'lower'],
  ];
  check(
    'a write turns Pool 6 Lower and adds a Lower Pool 8',
    found.value?.answer === 'done' && same(found.value.tiers, wanted),
    JSON.stringify(found.value ?? found.error?.message),
  );
}

/** A level the column does not know. One check. */
async function unknownTier({ watch, check, event }) {
  const refused = await rolledBack(watch, async (tx) => {
    const t = await tournament(tx, event, 'tiers-unknown');
    const [{ phase }] = await tx`SELECT id AS phase FROM phases WHERE tournament_id = ${t.id}`;
    return tx
      .savepoint(
        (sp) =>
          sp`INSERT INTO pools (phase_id, name, sort_order, tier) VALUES (${phase}, 'Pool 9', 8, 'middle')`,
      )
      .then(
        () => null,
        (e) => e.code,
      );
  });
  check(
    'a level the column does not know is refused (23514)',
    refused.value === '23514',
    JSON.stringify(refused.value ?? refused.error?.message),
  );
}

export async function poolTiersCases(conns) {
  await preparedTiers(conns);
  await writtenTiers(conns);
  await unknownTier(conns);
}
