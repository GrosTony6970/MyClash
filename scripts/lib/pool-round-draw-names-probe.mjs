/**
 * The draw of a pool round (migration 0315, `write_pool_round` with names). Run by the cascade probe
 * (`db-cascade-probe.mjs`) after `pool-round-draw-probe.mjs`, on its disposable replay.
 *
 * The story: round 1 is over (one bout, completed); round 2 is prepared, Pool 5, one bout on Piste 1
 * at 13:30 with a referee. Ann and Ben go on. Rolled back, each case:
 *   - the first draw names the bout in place: its piste, time and referee stay, the round is drawn,
 *     and each side written leaves one note (0311);
 *   - a bout of round 1 back in play: `not_over`;
 *   - a fought bout of round 2, and a new draw that names no count: `count_changed`; with the count,
 *     the bout is replaced: no old id left, the new one on the old piste, time and referee;
 *   - a draw made to fail at its last bout leaves nothing: not drawn, nobody named;
 *   - rounds 2 and 3 prepared, round 2 drawn with one Pool less: round 3 follows it.
 * Then two connections draw at once: the second waits, then reads `already_drawn`.
 */
import postgres from 'postgres';

import { rolledBack } from './lineup-write-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

const DRAW = { how: 'balanced' };

/** `write_pool_round` with a draw; its answer. */
const draw = async (q, w, writes, seen = null, discard = 0) =>
  (
    await q`SELECT public.write_pool_round(${w.r2}, ${seen}, ${discard}, ${w.copy},
                                           ${q.json(writes)}, ${q.json(DRAW)}) AS out`
  )[0].out;

/** Round 2's bouts: id, sides, piste, time, and the duties on each. */
const bouts = (q, w) =>
  q`SELECT m.id, m.red_registration_id AS red, m.blue_registration_id AS blue, m.lice_id AS lice,
           m.scheduled_at AS at, (SELECT count(*)::int FROM referee_assignments ra
                                   WHERE ra.match_id = m.id) AS duties
      FROM matches m WHERE m.phase_id = ${w.r2} ORDER BY m.match_number_label`;

async function firstDraw({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'draw-first');
    const answer = await draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.ben]));
    const [{ drawn }] =
      await tx`SELECT drawn_at IS NOT NULL AS drawn FROM phases WHERE id = ${w.r2}`;
    const [{ notes }] = await tx`SELECT count(*)::int AS notes FROM bout_name_arrivals
                                  WHERE match_id = ${w.bout}`;
    return { answer, drawn, notes, bouts: await bouts(tx, w), w };
  });
  const v = result.value;
  const [bout] = v?.bouts ?? [];
  check(
    'the first draw names the bout in place: its piste, time and referee stay, the round is drawn',
    v?.answer === 'done' &&
      v.drawn === true &&
      bout?.id === v.w.bout &&
      bout.lice === v.w.lice &&
      bout.at !== null &&
      bout.duties === 1 &&
      bout.red === v.w.reg.ann,
    JSON.stringify(v?.bouts ?? result.error?.message),
  );
  check(
    'each side the draw wrote leaves one note (0311)',
    v?.notes === 2,
    JSON.stringify(v?.notes),
  );
}

async function refusals({ watch, check, event }) {
  const notOver = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'draw-not-over');
    await tx`UPDATE matches SET status = 'scheduled' WHERE phase_id = ${w.r1}`;
    return draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.ben]));
  });
  check(
    'a bout of round 1 back in play: not_over',
    notOver.value === 'not_over',
    JSON.stringify(notOver),
  );

  const again = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'draw-again');
    await draw(tx, w, await planOf(tx, w, [w.reg.ann, w.reg.ben]));
    await tx`UPDATE matches SET status = 'running' WHERE id = ${w.bout}`;
    // The drawn_at the page read, to the microsecond: as text, as PostgREST sends it (a JS Date
    // would drop the microseconds, and the round would read as drawn again meanwhile).
    const [{ seen }] = await tx`SELECT drawn_at::text AS seen FROM phases WHERE id = ${w.r2}`;
    const plan = await planOf(tx, w, [w.reg.ann, w.reg.cleo]);
    const uncounted = await draw(tx, w, plan, seen, 0);
    const counted = await draw(tx, w, plan, seen, 1);
    return { uncounted, counted, bouts: await bouts(tx, w), w };
  });
  const a = again.value;
  check(
    'a fought bout and a new draw that names no count: count_changed',
    a?.uncounted === 'count_changed',
    JSON.stringify(a?.uncounted ?? again.error?.message),
  );
  const [fresh] = a?.bouts ?? [];
  check(
    'with the count, the bout is replaced: no old id, the old piste, time and referee, the new names',
    a?.counted === 'done' &&
      a.bouts.length === 1 &&
      fresh.id !== a.w.bout &&
      fresh.lice === a.w.lice &&
      fresh.at !== null &&
      fresh.duties === 1 &&
      fresh.blue === a.w.reg.cleo,
    JSON.stringify(a?.bouts ?? again.error?.message),
  );
}

async function failed({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'draw-fails');
    const plan = await planOf(tx, w, [w.reg.ann, w.reg.ben]);
    // Its last bout names a Registration that does not exist.
    plan.pools.at(-1).bouts.at(-1).blue = '00000000-0000-4000-8000-000000000000';
    const error = await tx
      .savepoint((sp) => draw(sp, w, plan))
      .then(
        () => null,
        (e) => e,
      );
    const [phase] = await tx`SELECT drawn_at FROM phases WHERE id = ${w.r2}`;
    const named = await tx`SELECT id FROM matches WHERE phase_id = ${w.r2}
                            AND red_registration_id IS NOT NULL`;
    return { code: error?.code ?? null, drawn: phase.drawn_at, named: named.length };
  });
  const v = result.value;
  check(
    'a draw made to fail at its last bout leaves nothing: not drawn, nobody named',
    v?.code != null && v.drawn === null && v.named === 0,
    JSON.stringify(v ?? result.error?.message),
  );
}

async function roundThreeFollows({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'draw-three', { round2Pools: 2, round3: true });
    const plan = await planOf(tx, w, [w.reg.ann, w.reg.ben]);
    // One Pool less: Pool 6 goes, Ann and Ben fight in Pool 5.
    plan.removePools = [plan.pools.pop().poolId];
    const answer = await draw(tx, w, plan);
    const rows =
      await tx`SELECT ph.round, p.sort_order FROM pools p JOIN phases ph ON ph.id = p.phase_id
                           WHERE ph.tournament_id = ${w.id} AND ph.round > 1 ORDER BY p.sort_order`;
    return { answer, rows: rows.map((r) => [r.round, r.sort_order]) };
  });
  const v = result.value;
  check(
    'round 2 drawn with one Pool less: round 3 follows it (Pool 6)',
    v?.answer === 'done' &&
      JSON.stringify(v.rows) ===
        JSON.stringify([
          [2, 4],
          [3, 5],
        ]),
    JSON.stringify(v ?? result.error?.message),
  );
}

/** Committed: two organisers draw round 2 at once. Two checks. */
async function twoDraws({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const w = await drawWorld(watch, event, 'draw-race');
    const plan = await planOf(watch, w, [w.reg.ann, w.reg.ben]);
    const { b, waited } = await race(
      conns,
      (tx) => draw(tx, w, plan),
      (sp) => draw(sp, w, plan),
    );
    check('two draws at once: the second waits on the round lock', waited, 'not blocked');
    check(
      'two draws at once: the second reads already_drawn',
      b?.value === 'already_drawn',
      JSON.stringify(b),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolRoundDrawNamesCases(conns) {
  await firstDraw(conns);
  await refusals(conns);
  await failed(conns);
  await roundThreeFollows(conns);
  await twoDraws(conns);
}
