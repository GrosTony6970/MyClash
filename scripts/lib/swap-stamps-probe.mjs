/**
 * The colour swap moves the slot stamps (migration 0297, `swap_exchange_sides`): who was on the
 * piste for each colour when a hit landed, the Slot and the number. Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its committed seed, as the service role, in a transaction it rolls
 * back. The rest of the swap is `swap-sides-probe.mjs`'s.
 *
 * The story: the seed's team bout has the Probe team in red and the Rival team in blue. Each kind of
 * hit of it carries a stamp for both colours, or for one, or none.
 *
 * What it checks:
 *   - a clean hit, a double, a no-exchange row and a voided hit swap all four stamp columns, with
 *     the colour and the points;
 *   - a hit with no stamp keeps none;
 *   - another bout's stamped hit is untouched;
 *   - the bout's card and protest keep their stamp: they name their team, not a colour;
 *   - a second call gives every row back as it was.
 */
import { BOUT, PROBE_TEAM, RIVAL_TEAM, rolledBack, swap, TEAM_BOUT } from './swap-sides-probe.mjs';

const TEAM_TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f2';
// The Probe team's seeded Slot, and one this case adds for the Rival team.
const PROBE = 'ca5c0000-0000-4000-8000-000000000c21';
const RIVAL = 'ca5c0000-0000-4000-8000-000000000c22';

// sequence, type, colour, red delta, blue delta, voided, red Slot and number, blue Slot and number.
// The seed's own hit of the team bout is sequence 1.
const HITS = [
  [11, 'clean', 'red', 2, 0, false, PROBE, 1, RIVAL, 3],
  [12, 'double', null, 0, 0, false, null, 2, RIVAL, 4],
  [13, 'no_exchange', null, 0, 0, false, PROBE, 5, null, null],
  [14, 'clean', 'blue', 0, 1, true, PROBE, 6, RIVAL, 7],
  [15, 'clean', 'red', 1, 0, false, null, null, null, null],
];
const SWAPPED = [
  ['a clean hit swaps its stamps', [11, 'clean', 'blue', 0, 2, false, RIVAL, 3, PROBE, 1]],
  ['a double swaps its stamps', [12, 'double', null, 0, 0, false, RIVAL, 4, null, 2]],
  [
    'a no-exchange row swaps its stamps',
    [13, 'no_exchange', null, 0, 0, false, null, null, PROBE, 5],
  ],
  ['a voided hit swaps its stamps', [14, 'clean', 'red', 1, 0, true, RIVAL, 7, PROBE, 6]],
  ['a hit with no stamp keeps none', [15, 'clean', 'blue', 0, 1, false, null, null, null, null]],
];

const addHit = (tx, bout, [sequence, type, colour, red, blue, voided, ...stamps]) =>
  tx`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at, first_striker_color,
                            red_score_delta, blue_score_delta, voided, red_team_slot_id,
                            red_position, blue_team_slot_id, blue_position)
     VALUES (gen_random_uuid(), ${bout}, ${sequence}, ${type}, now(), ${colour}, ${red}, ${blue},
             ${voided}, ${stamps[0]}, ${stamps[1]}, ${stamps[2]}, ${stamps[3]})`;

const hitsOf = async (tx, bout) =>
  (
    await tx`SELECT sequence, type, first_striker_color, red_score_delta, blue_score_delta, voided,
                    red_team_slot_id, red_position, blue_team_slot_id, blue_position
               FROM exchanges WHERE match_id = ${bout} AND sequence > 10 ORDER BY sequence`
  ).map((row) => Object.values(row));

/** The stamped card and protest of the team bout (the seed's, of the Probe team). */
const entriesOf = async (tx) =>
  (
    await tx`SELECT 'card' AS what, team_id, team_slot_id, position FROM match_penalties
              WHERE match_id = ${TEAM_BOUT} AND position IS NOT NULL
             UNION ALL
             SELECT 'protest', team_id, team_slot_id, position FROM match_protests
              WHERE match_id = ${TEAM_BOUT} AND position IS NOT NULL
             ORDER BY what`
  ).map((row) => Object.values(row));

/** Both bouts' hits as they were, after one swap of the team bout, and the team bout's after two. */
async function swappedTwice(tx) {
  await tx`INSERT INTO team_slots (id, team_id, tournament_id, position)
           VALUES (${RIVAL}, ${RIVAL_TEAM}, ${TEAM_TOURNAMENT}, 1)`;
  for (const hit of HITS) await addHit(tx, TEAM_BOUT, hit);
  await addHit(tx, BOUT, HITS[0]);
  await swap(tx, TEAM_BOUT);
  const once = await hitsOf(tx, TEAM_BOUT);
  const other = await hitsOf(tx, BOUT);
  const entries = await entriesOf(tx);
  await swap(tx, TEAM_BOUT);
  const twice = await hitsOf(tx, TEAM_BOUT);
  // The Slots' keys, checked at commit, hold on every row written.
  await tx`SET CONSTRAINTS ALL IMMEDIATE`;
  return { once, other, entries, twice };
}

/** Every case; 8 checks. */
export async function swapStampsCases({ sql, check }) {
  const { error, value } = await rolledBack(sql, swappedTwice);
  const holds = (what, got, want) =>
    check(
      what,
      value !== undefined && JSON.stringify(got) === JSON.stringify(want),
      error?.message ?? JSON.stringify(got),
    );
  for (const [i, [what, want]] of SWAPPED.entries()) holds(what, value?.once[i], want);
  holds("the swap leaves another bout's stamps", value?.other, [HITS[0]]);
  holds("the swap leaves a card's and a protest's stamp", value?.entries, [
    ['card', PROBE_TEAM, PROBE, 1],
    ['protest', PROBE_TEAM, PROBE, 1],
  ]);
  holds('a second swap gives back the hits and their stamps', value?.twice, HITS);
}
