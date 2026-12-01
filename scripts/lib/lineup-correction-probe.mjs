/**
 * A tap that corrects an earlier one of the same pad (migration 0296, `p_rewrites`), for
 * `lineup-write-probe.mjs`, every call as the service role:
 *   - it overwrites the tap it names, also when it is placed earlier, and the turn's time does not go
 *     back: a replay of the corrected tap, placed no later than it, then changes nothing;
 *   - one that names another tablet's tap, the tap of another turn or a voided one is judged by the
 *     times alone, and the row it names is untouched. One that names none is the write probe's
 *     earlier tap.
 * The race of the two is in `lineup-write-race.mjs`.
 */
import {
  EARLY,
  keptTheStored,
  LATE,
  record,
  rolledBackCase,
  SLOT,
  storedThen,
  tapId,
  USER,
} from './lineup-write-kit.mjs';

/**
 * Anna's slow request stored first, at 4.0 s; Ben's, the tap that corrects her, is placed at 3.1 s
 * (0296, THE RACES). `before` writes the rows around them, and answers the tap Ben's one names.
 */
const correction = async (tx, before, at = EARLY) => {
  const rewrites = await before(tx);
  const answers = await storedThen(tx, { at, rewrites });
  const [named] = await tx`SELECT turn, voided, position, team_slot_id FROM match_lineups
                           WHERE client_uuid = ${rewrites}`;
  return { ...answers, named };
};
const annas = async () => tapId(1);

/** The named tap is the stored one. */
async function takesItsTurn(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'a correction placed earlier than the tap it names overwrites it, and the time does not go back',
    (tx) => correction(tx, annas),
    ({ first, second, moved, rows }) =>
      rows === 1 &&
      second.id === first.id &&
      second.client_uuid === tapId(2) &&
      second.position === 2 &&
      second.team_slot_id === null &&
      second.by_user_id === USER &&
      second.tap &&
      moved,
  );
  await rolledBackCase(
    conns,
    check,
    'a correction placed later than the tap it names takes its own time',
    (tx) => correction(tx, annas, LATE),
    ({ second, rows }) => rows === 1 && second.client_uuid === tapId(2) && second.late,
  );
  await rolledBackCase(
    conns,
    check,
    'a replay of the corrected tap changes nothing',
    async (tx) => {
      const { second } = await correction(tx, annas);
      const [replay] = await record(tx, { client: tapId(1) });
      return { first: second, second: replay, rows: 1 };
    },
    keptTheStored,
  );
}

/** The named tap is not the stored one: Ben's loses on time. */
async function judgedByTheTimes(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'a correction whose named tap another tablet overwrote is judged by the times',
    (tx) => correction(tx, async () => tapId(18)),
    keptTheStored,
  );
  await rolledBackCase(
    conns,
    check,
    'a correction that names the tap of another turn changes neither turn',
    (tx) =>
      correction(tx, async () => {
        const [other] = await record(tx, { client: tapId(18), turn: 2 });
        return other.client_uuid;
      }),
    ({ first, second, named, rows }) =>
      rows === 2 &&
      JSON.stringify(second) === JSON.stringify(first) &&
      named.turn === 2 &&
      named.position === 1 &&
      named.team_slot_id === SLOT,
  );
  await rolledBackCase(
    conns,
    check,
    'a correction that names a voided tap changes neither row',
    (tx) =>
      correction(tx, async () => {
        const [gone] = await record(tx, { client: tapId(18) });
        await tx`UPDATE match_lineups SET voided = true, voided_reason = 'reset' WHERE id = ${gone.id}`;
        return gone.client_uuid;
      }),
    ({ first, second, named, rows }) =>
      rows === 2 &&
      JSON.stringify(second) === JSON.stringify(first) &&
      named.voided &&
      named.position === 1 &&
      named.team_slot_id === SLOT,
  );
}

/** Every case; 6 checks. */
export async function lineupCorrections(conns, check) {
  await takesItsTurn(conns, check);
  await judgedByTheTimes(conns, check);
}
