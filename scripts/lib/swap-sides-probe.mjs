/**
 * The colour swap (migration 0294, `swap_exchange_sides`, operator ruling 1193): one call swaps a
 * bout's two sides, its stored score, and every hit's colour and points (its slot stamps:
 * `swap-stamps-probe.mjs`). Run by the cascade probe (`db-cascade-probe.mjs`) on its committed seed,
 * as the service role (the API's client). A swap that must land runs in a transaction it rolls
 * back; a call that must be refused runs in one that would COMMIT, so "nothing is written" is read
 * from the committed rows.
 *
 * The story: the seed's second bout has Blue Fighter in red and Red Fighter in blue. Blue Fighter
 * lands two hits (1 and 2 points), Red Fighter one (1 point), and a 3-point hit of Red Fighter is
 * voided. The bout reads 3-1. Before 0294 the swap moved the Fighters and refused to move the hits
 * (a2d248881): the 3 points sat on Red Fighter.
 *
 * What it checks:
 *   - the call answers the bout's row as it now stands;
 *   - the bout's Registrations and its stored score swap;
 *   - every hit, the voided one too, swaps its colour and its two per-side points;
 *   - the score derived from the hits follows each Fighter: 3 for Blue Fighter, 1 for Red Fighter,
 *     and the stored score agrees with it;
 *   - a second call gives back the bout and its hits as they were, byte for byte;
 *   - a best-of series moves its closed rounds (0295): each round's two scores and its winner, a
 *     drawn round too, and the round wins; a second call gives them back, and a bout with no
 *     closed round keeps none;
 *   - a team bout swaps its two teams, and its winner stays the team that won;
 *   - a bout that is gone is refused with P0001 `match_not_found:`, and nothing is written;
 *   - a completed bout whose row says a forfeit record ended it, with that record live, is refused
 *     with P0001 `match_held_by_forfeit:` (ruling 322), and nothing is written; the same bout
 *     fought on to the board's own end beside the live record is swapped, and a record a reserve
 *     closed (0295) holds nothing;
 *   - `anon` and `authenticated` cannot execute the function; `service_role` can.
 */
export const BOUT = 'ca5c0000-0000-4000-8000-000000000302';
// The bout's red side (Blue Fighter's Registration) and blue side (Red Fighter's), as seeded.
const BLUE_FIGHTER = 'ca5c0000-0000-4000-8000-000000000202';
const RED_FIGHTER = 'ca5c0000-0000-4000-8000-000000000201';
export const TEAM_BOUT = 'ca5c0000-0000-4000-8000-000000000c31';
export const PROBE_TEAM = 'ca5c0000-0000-4000-8000-000000000c11';
export const RIVAL_TEAM = 'ca5c0000-0000-4000-8000-000000000c12';
// No bout has this id.
const NO_BOUT = 'ca5c0000-0000-4000-8000-0000000003ff';
// The seed's completed bout, which its live forfeit record names.
const HELD_BOUT = 'ca5c0000-0000-4000-8000-000000000301';
const HELD = 'match_held_by_forfeit:';
const ROLLBACK = new Error('rollback');

// sequence, colour, value, red delta, blue delta, voided
const HITS = [
  [1, 'red', 1, 1, 0, false],
  [2, 'red', 2, 2, 0, false],
  [3, 'blue', 1, 0, 1, false],
  [4, 'blue', 3, 0, 3, true],
];

/** Runs `body` as the service role in a transaction it always rolls back; its value or error. */
export async function rolledBack(sql, body) {
  let value;
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      value = await body(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error };
  }
  return { value };
}

async function seedHits(tx) {
  for (const [sequence, colour, value, red, blue, voided] of HITS)
    await tx`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at,
                                    first_striker_color, first_strike_value, red_score_delta,
                                    blue_score_delta, voided)
             VALUES (gen_random_uuid(), ${BOUT}, ${sequence}, 'clean', now(), ${colour}, ${value},
                     ${red}, ${blue}, ${voided})`;
  await tx`UPDATE matches SET red_score = 3, blue_score = 1 WHERE id = ${BOUT}`;
}

const sidesOf = async (tx, id) =>
  (
    await tx`SELECT red_registration_id AS red, blue_registration_id AS blue, red_team_id AS red_team,
                    blue_team_id AS blue_team, red_score, blue_score, winner_team_id
               FROM matches WHERE id = ${id}`
  )[0];

const hitsOf = async (tx) =>
  (
    await tx`SELECT sequence, first_striker_color, first_strike_value, red_score_delta,
                    blue_score_delta, voided
               FROM exchanges WHERE match_id = ${BOUT} ORDER BY sequence`
  ).map((row) => [
    row.sequence,
    row.first_striker_color,
    row.first_strike_value,
    row.red_score_delta,
    row.blue_score_delta,
    row.voided,
  ]);

/** Each Registration's score from the hits that count: its side's points. */
async function derivedByFighter(tx) {
  const [score] = await tx`
    SELECT m.red_registration_id AS red, m.blue_registration_id AS blue,
           coalesce(sum(e.red_score_delta) FILTER (WHERE NOT e.voided), 0)::int AS red_points,
           coalesce(sum(e.blue_score_delta) FILTER (WHERE NOT e.voided), 0)::int AS blue_points
      FROM matches m LEFT JOIN exchanges e ON e.match_id = m.id
     WHERE m.id = ${BOUT}
     GROUP BY m.red_registration_id, m.blue_registration_id`;
  return { [score.red]: score.red_points, [score.blue]: score.blue_points };
}

export const swap = async (tx, id) => (await tx`SELECT * FROM swap_exchange_sides(${id})`)[0];

/** The bout and its hits before the swap, the call's answer, after one swap, after two. */
async function swappedTwice(tx) {
  await seedHits(tx);
  const before = { sides: await sidesOf(tx, BOUT), hits: await hitsOf(tx) };
  const answered = await swap(tx, BOUT);
  const once = {
    sides: await sidesOf(tx, BOUT),
    hits: await hitsOf(tx),
    derived: await derivedByFighter(tx),
  };
  await swap(tx, BOUT);
  const twice = { sides: await sidesOf(tx, BOUT), hits: await hitsOf(tx) };
  return { before, answered, once, twice };
}

const SWAPPED_HITS = [
  [1, 'blue', 1, 0, 1, false],
  [2, 'blue', 2, 0, 2, false],
  [3, 'red', 1, 1, 0, false],
  [4, 'red', 3, 3, 0, true],
];

async function boutWithHits(sql, check) {
  const { error, value } = await rolledBack(sql, swappedTwice);
  check('the swap of a bout with hits runs', error === undefined, error?.message ?? '');
  if (!value) return;
  const { before, answered, once, twice } = value;
  check(
    'the swap answers the bout as it now stands',
    answered?.id === BOUT && answered.red_registration_id === RED_FIGHTER,
    JSON.stringify(answered),
  );
  check(
    'the swap moves each Fighter to the other colour, with the stored score',
    once.sides.red === RED_FIGHTER &&
      once.sides.blue === BLUE_FIGHTER &&
      once.sides.red_score === 1 &&
      once.sides.blue_score === 3,
    JSON.stringify(once.sides),
  );
  check(
    'the swap moves every hit, the voided one too: its colour and its two points',
    JSON.stringify(once.hits) === JSON.stringify(SWAPPED_HITS),
    JSON.stringify(once.hits),
  );
  check(
    'the score from the hits follows each Fighter: 3 for Blue Fighter, 1 for Red Fighter',
    once.derived[BLUE_FIGHTER] === 3 && once.derived[RED_FIGHTER] === 1,
    JSON.stringify(once.derived),
  );
  check(
    'the stored score agrees with the hits',
    once.sides.red_score === once.derived[once.sides.red] &&
      once.sides.blue_score === once.derived[once.sides.blue],
    `${JSON.stringify(once.sides)} beside ${JSON.stringify(once.derived)}`,
  );
  check(
    'a second swap gives back the bout and its hits as they were',
    JSON.stringify(twice) === JSON.stringify(before),
    `${JSON.stringify(twice)}, not ${JSON.stringify(before)}`,
  );
}

// A best of 5 in its fourth round: red won two rounds, one was drawn at the doubles ceiling.
const CLOSED_ROUNDS = [
  { round: 1, redScore: 5, blueScore: 2, winnerColor: 'red', endReason: 'first_to_points' },
  { round: 2, redScore: 3, blueScore: 3, winnerColor: null, endReason: 'max_doubles_draw' },
  { round: 3, redScore: 4, blueScore: 1, winnerColor: 'red', endReason: 'time_limit' },
];
const SWAPPED_ROUNDS = [
  { round: 1, redScore: 2, blueScore: 5, winnerColor: 'blue', endReason: 'first_to_points' },
  { round: 2, redScore: 3, blueScore: 3, winnerColor: null, endReason: 'max_doubles_draw' },
  { round: 3, redScore: 1, blueScore: 4, winnerColor: 'blue', endReason: 'time_limit' },
];

/** The bout's round wins and its closed rounds, beside `expected`: the database compares the JSON. */
const roundsOf = async (tx, expected) =>
  (
    await tx`SELECT red_round_wins AS red, blue_round_wins AS blue, rounds_json::text AS said,
                    rounds_json IS NOT DISTINCT FROM ${expected && tx.json(expected)}::jsonb AS same
               FROM matches WHERE id = ${BOUT}`
  )[0];

async function seriesBout(sql, check) {
  const { error, value } = await rolledBack(sql, async (tx) => {
    await swap(tx, BOUT);
    const none = await roundsOf(tx, null);
    await tx`UPDATE matches SET red_round_wins = 2, blue_round_wins = 0, current_round = 4,
                                rounds_json = ${tx.json(CLOSED_ROUNDS)} WHERE id = ${BOUT}`;
    await swap(tx, BOUT);
    const once = await roundsOf(tx, SWAPPED_ROUNDS);
    await swap(tx, BOUT);
    return { none, once, twice: await roundsOf(tx, CLOSED_ROUNDS) };
  });
  const said = error?.message ?? JSON.stringify(value);
  check(
    'a swapped series moves its round wins and each closed round to the other colour',
    error === undefined && value.once.red === 0 && value.once.blue === 2 && value.once.same,
    said,
  );
  check(
    'a second swap gives back the closed rounds as they were',
    error === undefined && value.twice.red === 2 && value.twice.blue === 0 && value.twice.same,
    said,
  );
  check('a bout with no closed round keeps none', error === undefined && value.none.same, said);
}

async function teamBout(sql, check) {
  const { error, value } = await rolledBack(sql, async (tx) => {
    await swap(tx, TEAM_BOUT);
    return sidesOf(tx, TEAM_BOUT);
  });
  check(
    'a team bout swaps its two teams, and its winner stays the team that won',
    error === undefined &&
      value.red_team === RIVAL_TEAM &&
      value.blue_team === PROBE_TEAM &&
      value.winner_team_id === PROBE_TEAM,
    error?.message ?? JSON.stringify(value),
  );
}

/** Every bout and every hit, as one digest: what a committed write would change. */
const digest = async (q) =>
  (
    await q`SELECT md5(coalesce(string_agg(r, '|' ORDER BY r), '')) AS d
              FROM (SELECT m::text AS r FROM matches m UNION ALL SELECT e::text FROM exchanges e) x`
  )[0].d;

/**
 * A call the function must refuse, in a transaction that COMMITS if the call succeeds: refused
 * with P0001 and `prefix`, and every bout and hit as before.
 */
async function refusedWhole(sql, check, what, id, prefix) {
  const before = await digest(sql);
  let error;
  try {
    await sql.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      await swap(tx, id);
    });
  } catch (caught) {
    error = caught;
  }
  check(
    `${what} is refused with P0001 ${prefix}`,
    error?.code === 'P0001' && error.message?.startsWith(prefix) === true,
    error ? `${error.code} ${error.message}` : 'accepted and committed',
  );
  check(`${what}: nothing is written`, (await digest(sql)) === before, 'a row changed');
}

async function goneBout(sql, check) {
  await refusedWhole(sql, check, 'a bout that is gone', NO_BOUT, 'match_not_found:');
}

/**
 * The seed's first bout is completed and a live forfeit record names it. Its row says how it
 * ended: by the record (held, ruling 322), or fought on to the board's own end (not held).
 */
async function heldBout(sql, check) {
  await sql`UPDATE matches SET end_reason = 'forfeit' WHERE id = ${HELD_BOUT}`;
  try {
    await refusedWhole(sql, check, 'a bout a live forfeit record holds', HELD_BOUT, HELD);
  } finally {
    await sql`UPDATE matches SET end_reason = NULL WHERE id = ${HELD_BOUT}`;
  }
  const { error } = await rolledBack(sql, async (tx) => {
    await tx`UPDATE matches SET end_reason = 'first_to_points' WHERE id = ${HELD_BOUT}`;
    await swap(tx, HELD_BOUT);
  });
  check(
    'a bout fought on to its end beside a live record is swapped',
    error === undefined,
    error ? `${error.code} ${error.message}` : '',
  );
  // The seed's other record of it is closed by a reserve (0295): with the live one taken back, the
  // closed one holds nothing.
  const taken = await rolledBack(sql, async (tx) => {
    await tx`UPDATE match_forfeits SET voided_at = now()
              WHERE match_id = ${HELD_BOUT} AND replaced_at IS NULL`;
    await tx`UPDATE matches SET end_reason = 'forfeit' WHERE id = ${HELD_BOUT}`;
    await swap(tx, HELD_BOUT);
  });
  check(
    'a forfeit a reserve closed holds no bout',
    taken.error === undefined,
    taken.error ? `${taken.error.code} ${taken.error.message}` : '',
  );
}

async function whoRunsIt(sql, check) {
  const [row] = await sql`
    SELECT has_function_privilege('anon', 'public.swap_exchange_sides(uuid)', 'EXECUTE') AS anon,
           has_function_privilege('authenticated', 'public.swap_exchange_sides(uuid)', 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', 'public.swap_exchange_sides(uuid)', 'EXECUTE') AS service`;
  check(
    'no web role executes swap_exchange_sides; the service role does',
    !row.anon && !row.authenticated && row.service,
    JSON.stringify(row),
  );
}

/** Every case; 18 checks. */
export async function swapSidesCases({ sql, check }) {
  await boutWithHits(sql, check);
  await seriesBout(sql, check);
  await teamBout(sql, check);
  await goneBout(sql, check);
  await heldBout(sql, check);
  await whoRunsIt(sql, check);
}
