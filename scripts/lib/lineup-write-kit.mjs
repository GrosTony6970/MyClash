/**
 * What the cases of a line-up's write share (migration 0296, `record_match_lineup`): the call, its
 * ids and times, and a case that is rolled back. For `lineup-write-probe.mjs`, which commits the rows
 * and runs the other two, `lineup-correction-probe.mjs` and `lineup-write-race.mjs`.
 */
export const LYON = 'ca5c0000-0000-4000-8000-000000002011';
export const BOUT = 'ca5c0000-0000-4000-8000-000000002031';
// Lyon's Slot 1.
export const SLOT = 'ca5c0000-0000-4000-8000-000000002021';
// The times of three taps, in order.
export const EARLY = '2026-10-01T12:00:00Z';
export const TAP = '2026-10-01T12:00:10Z';
export const LATE = '2026-10-01T12:00:20Z';

/** The pad's id of tap `n` of the three files. */
export const tapId = (n) => `ca5c0000-0000-4000-8000-0000000021${String(n).padStart(2, '0')}`;

/** The call: Lyon's turn 1 in `BOUT`, at number 1 with its Slot, but for what `sent` names. */
export const record = async (q, sent) => {
  const { client, bout, team, turn, position, slot, at, by, staff, rewrites, duel } = {
    bout: BOUT,
    team: LYON,
    turn: 1,
    position: 1,
    slot: SLOT,
    at: TAP,
    by: null,
    staff: null,
    rewrites: null,
    duel: null,
    ...sent,
  };
  return q`SELECT id, client_uuid, position, team_slot_id, occurred_at = ${EARLY}::timestamptz AS early,
                  occurred_at = ${TAP}::timestamptz AS tap, occurred_at = ${LATE}::timestamptz AS late,
                  by_user_id, staff_account_id, recorded_at::text AS recorded, duel
             FROM record_match_lineup(${client}::uuid, ${bout}::uuid, ${team}::uuid, ${turn}::int,
                                      ${position}::int, ${slot}::uuid, ${at}::timestamptz,
                                      ${by}::uuid, ${staff}::uuid, ${rewrites}::uuid,
                                      ${duel}::smallint)`;
};

/** Is time `a` after `b`? Both as Postgres wrote them: a JS Date would lose the microseconds. */
export const after = async (q, a, b) =>
  (await q`SELECT ${a}::timestamptz > ${b}::timestamptz AS yes`)[0].yes;

// Who sent a tap: an account (no key) or a PIN session's staff account.
export const USER = '11111111-1111-4111-8111-111111111111';
export const STAFF = 'ca5c0000-0000-4000-8000-000000002041';
const ROLLBACK = new Error('rollback');

/** Runs `body` as the service role in a transaction it always rolls back; its value or error. */
export async function rolledBack(watch, body) {
  let value;
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      value = await body(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error };
  }
  return { value };
}

export const said = ({ error, value }) => error?.message ?? JSON.stringify(value);

/** A case whose `body` runs rolled back, then `holds(value)` judges what it answered: one check. */
export async function rolledBackCase(conns, check, what, body, holds) {
  const result = await rolledBack(conns.watch, body);
  check(what, result.error === undefined && holds(result.value), said(result));
}

/**
 * A tap of a staff account on turn 1 stored, then another one sent by an account: both answers, and
 * whether time moved forward.
 */
export async function storedThen(tx, sent, before = {}) {
  const [first] = await record(tx, { client: tapId(1), staff: STAFF, ...before });
  const [second] = await record(tx, {
    client: tapId(2),
    position: 2,
    slot: null,
    by: USER,
    ...sent,
  });
  const moved = await after(tx, second.recorded, first.recorded);
  const [{ rows }] =
    await tx`SELECT count(*)::int AS rows FROM match_lineups WHERE match_id = ${BOUT}`;
  return { first, second, moved, rows };
}

export const keptTheStored = ({ first, second, rows }) =>
  rows === 1 && JSON.stringify(second) === JSON.stringify(first);
