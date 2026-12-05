/**
 * The duel of a line-up row (migration 0302, `record_match_lineup`'s `p_duel`; slice 6, Call 15),
 * for `db-cascade-probe.mjs`, run after `lineup-write-probe.mjs` on its committed seed: Lyon's turn
 * 1 in its bout, which holds no live row by then (other rows of the bout do: each case asks for its
 * own row by id and pad id, not for a count). Every call as the service role, rolled back:
 *   - a pick of duel 2 is stored with it; a pick of the extra duel, 11, too; a pick of no duel
 *     (a relay row, or a pad of before slice 6) is stored with none;
 *   - a tap that corrects the stored one moves its duel with it, also when it is placed earlier;
 *     a later tap of the turn takes its own duel; a tie keeps the stored row and its duel;
 *   - duel 0 and duel 12 are refused by the column's check (23514);
 *   - no web role executes the function of eleven arguments, and the one of ten is gone.
 */
import {
  EARLY,
  LATE,
  record,
  rolledBack,
  rolledBackCase,
  said,
  storedThen,
  tapId,
} from './lineup-write-kit.mjs';

const SIGNATURE =
  'public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)';
const OLD_SIGNATURE =
  'public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)';

/** One pick of Lyon's turn 1 for `duel`: the stored row's duel. */
async function storedAs(conns, check, what, duel) {
  await rolledBackCase(
    conns,
    check,
    what,
    async (tx) => (await record(tx, { client: tapId(31), duel }))[0],
    (row) => row.duel === duel,
  );
}

/** Duel 2 stored first, then a second tap of the turn: which duel the turn holds. */
async function secondTap(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'a correction of the turn, placed earlier, moves its duel with it: duel 2 becomes duel 3',
    (tx) => storedThen(tx, { at: EARLY, rewrites: tapId(1), duel: 3 }, { duel: 2 }),
    ({ first, second }) =>
      second.id === first.id &&
      second.client_uuid === tapId(2) &&
      first.duel === 2 &&
      second.duel === 3,
  );
  await rolledBackCase(
    conns,
    check,
    'a later tap of the turn takes its own duel',
    (tx) => storedThen(tx, { at: LATE, duel: 3 }, { duel: 2 }),
    ({ first, second }) =>
      second.id === first.id && second.client_uuid === tapId(2) && second.duel === 3,
  );
  await rolledBackCase(
    conns,
    check,
    'a tie keeps the stored row and its duel',
    (tx) => storedThen(tx, { duel: 3 }, { duel: 2 }),
    ({ first, second }) =>
      second.id === first.id && second.client_uuid === tapId(1) && second.duel === 2,
  );
}

/** A duel out of 1 to 11: the column's check refuses it, by name. */
async function refused(conns, check, duel) {
  const result = await rolledBack(conns.watch, (tx) => record(tx, { client: tapId(32), duel }));
  check(
    `duel ${duel} is refused 23514 by match_lineups_duel_check`,
    result.error?.code === '23514' && result.error.constraint_name === 'match_lineups_duel_check',
    said(result),
  );
}

async function whoRunsIt({ watch }, check) {
  const [row] = await watch`
    SELECT has_function_privilege('anon', ${SIGNATURE}, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', ${SIGNATURE}, 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', ${SIGNATURE}, 'EXECUTE') AS service,
           to_regprocedure(${OLD_SIGNATURE}) IS NULL AS old_gone`;
  check(
    'no web role executes record_match_lineup of eleven arguments; the service role does',
    !row.anon && !row.authenticated && row.service,
    JSON.stringify(row),
  );
  check('record_match_lineup of ten arguments is gone', row.old_gone, JSON.stringify(row));
}

/** Every case; 10 checks. */
export async function lineupDuelCases(conns, check) {
  await storedAs(conns, check, 'a pick of duel 2 is stored with it', 2);
  await storedAs(conns, check, 'a pick of the extra duel, 11, is stored with it', 11);
  await storedAs(conns, check, 'a pick of no duel is stored with none', null);
  await secondTap(conns, check);
  await refused(conns, check, 0);
  await refused(conns, check, 12);
  await whoRunsIt(conns, check);
}
