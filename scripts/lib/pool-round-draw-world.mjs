/**
 * A Tournament ready to draw its round 2, for the draw's probe (`pool-round-draw-names-probe.mjs`).
 * Round 1 is Pools 1 to 4, its one bout (Ann v Ben) completed. Round 2 is prepared: Pool 5 (and
 * Pool 6 when asked), one bout each with nobody in it; Pool 5's bout is on Piste 1 at 13:30 with a
 * referee. Round 3 is prepared after it when asked. Ann, Ben, Cleo and Dan are registered.
 *
 * And the one call of `write_pool_round` of every probe (`writeRound`).
 */
import { randomUUID } from 'node:crypto';

const THREE = {
  poolRounds: 3,
  cuts: [
    { goOn: 2, by: 'overall' },
    { goOn: 2, by: 'overall' },
  ],
  ranking: 'last-round',
};
const NAMES = ['ann', 'ben', 'cleo', 'dan'];

const pools = (first, count) =>
  Array.from({ length: count }, (_, i) => ({
    name: `Pool ${first + i}`,
    sort_order: first - 1 + i,
    labels: [`L1-P${first + i}-M1`],
  }));

async function registrations(q, event, id, slug) {
  const reg = {};
  for (const name of NAMES) {
    const [{ person }] = await q`INSERT INTO persons (event_id, given_name, family_name)
                                 VALUES (${event}, ${name}, ${slug}) RETURNING id AS person`;
    const [{ registration }] = await q`INSERT INTO registrations (tournament_id, person_id)
                                       VALUES (${id}, ${person}) RETURNING id AS registration`;
    reg[name] = registration;
  }
  return reg;
}

/** A team Tournament's four teams, named as the Fighters are (slice 6, ruling 1427). */
async function teams(q, id, slug) {
  const team = {};
  for (const name of NAMES) {
    const [{ row }] = await q`INSERT INTO teams (tournament_id, name, slug, size)
                              VALUES (${id}, ${name}, ${`${slug}-${name}`}, 3) RETURNING id AS row`;
    team[name] = row;
  }
  return team;
}

/**
 * The world; `round2Pools` Pools in round 2, and a prepared round 3 when `round3`. `kind: 'team'`:
 * a team Tournament, whose `reg` holds the four teams' ids and whose bouts name teams.
 */
export async function drawWorld(
  q,
  event,
  slug,
  { round2Pools = 1, round3 = false, kind = 'individual' } = {},
) {
  const [{ id }] =
    await q`INSERT INTO tournaments (event_id, slug, name, status, entrant_kind, format_json)
            VALUES (${event}, ${slug}, ${slug}, 'draft', ${kind}, ${q.json(THREE)}) RETURNING id`;
  const reg = kind === 'team' ? await teams(q, id, slug) : await registrations(q, event, id, slug);
  const [red, blue] =
    kind === 'team'
      ? ['red_team_id', 'blue_team_id']
      : ['red_registration_id', 'blue_registration_id'];
  const [{ r1 }] = await q`INSERT INTO phases (tournament_id, type, round)
                           VALUES (${id}, 'pool', 1) RETURNING id AS r1`;
  const poolIds = [];
  for (let n = 1; n <= 4; n++) {
    const [{ pool }] = await q`INSERT INTO pools (phase_id, name, sort_order)
                               VALUES (${r1}, ${`Pool ${n}`}, ${n - 1}) RETURNING id AS pool`;
    poolIds.push(pool);
  }
  const [{ copy }] = await q`SELECT public.stamp_match_rules(${id}) AS copy`;
  await q`INSERT INTO matches ${q({
    phase_id: r1,
    pool_id: poolIds[0],
    match_rules_id: copy,
    status: 'completed',
    [red]: reg.ann,
    [blue]: reg.ben,
  })}`;
  const [{ r2 }] =
    await q`SELECT (public.prepare_pool_round(${id}, 2, ${q.json(pools(5, round2Pools))},
                                                             ${copy}) ->> 'phaseId')::uuid AS r2`;
  if (round3) {
    await q`SELECT public.prepare_pool_round(${id}, 3, ${q.json(pools(5 + round2Pools, 1))}, ${copy})`;
  }
  const [{ bout }] = await q`SELECT m.id AS bout FROM matches m JOIN pools p ON p.id = m.pool_id
                              WHERE m.phase_id = ${r2} ORDER BY p.sort_order LIMIT 1`;
  const [{ lice }] = await q`INSERT INTO lices (event_id, name, sort_order)
                             VALUES (${event}, ${`Piste ${slug}`}, 0) RETURNING id AS lice`;
  await q`UPDATE matches SET lice_id = ${lice}, scheduled_at = '2026-12-19T13:30:00Z',
                             pinned = true WHERE id = ${bout}`;
  const [{ ref }] = await q`INSERT INTO global_persons (slug, display_name, given_name, family_name)
                            VALUES (${`ref-${slug}`}, 'Ref', 'Ref', ${slug}) RETURNING id AS ref`;
  await q`INSERT INTO referee_assignments (event_id, match_id, role, scope_type, person_id)
          VALUES (${event}, ${bout}, 'referee', 'match', ${ref})`;
  return { id, r1, r2, copy, bout, lice, reg };
}

/**
 * `write_pool_round` (0353) as the API calls it, on the phase `r2` with the rules `copy` of a world; its
 * answer. A draw, unless `draw` is null: `write` is the id of this write, a new one unless named, and
 * `actor` who pressed.
 */
export async function writeRound(
  q,
  { r2: phase, copy },
  writes,
  {
    draw = { how: 'balanced' },
    seen = null,
    discard = 0,
    write = draw && randomUUID(),
    actor = null,
  } = {},
) {
  const [{ out }] = await q`
    SELECT public.write_pool_round(${phase}, ${seen}, ${discard}, ${copy}, ${q.json(writes)},
                                   ${draw && q.json(draw)}, ${write}, ${actor}) AS out`;
  return out;
}

/**
 * The plan of a draw, as the API sends it: the round's first Pool takes `seats` (two: one bout,
 * home red, away blue), the others stay empty, every Pool and bout kept.
 */
export async function planOf(q, w, seats) {
  const rows =
    await q`SELECT p.id AS pool, p.name, p.sort_order, m.id AS bout, m.match_number_label AS label
                         FROM pools p JOIN matches m ON m.pool_id = p.id
                        WHERE p.phase_id = ${w.r2} ORDER BY p.sort_order`;
  return {
    plannedPools: rows.map((r) => r.pool),
    plannedBouts: rows.map((r) => r.bout),
    removePools: [],
    pools: rows.map((r, i) => ({
      poolId: r.pool,
      name: r.name,
      sortOrder: r.sort_order,
      members: i === 0 ? seats : [],
      removeBouts: [],
      bouts: [
        i === 0
          ? { boutId: r.bout, label: r.label, red: seats[0], blue: seats[1] }
          : { boutId: r.bout, label: r.label },
      ],
    })),
  };
}
