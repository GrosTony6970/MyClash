/**
 * A bracket re-fill and a line-up write of its bout AT ONCE (migrations 0296 and 0300), for
 * `lineup-refill-probe.mjs`, on two connections, on rows that probe COMMITS. The overlap is made
 * certain as `team-kind-race.mjs`'s `race` makes it: A holds its transaction open until B is seen
 * waiting on it.
 *
 * Each order on a bout of its own, where Lyon fights Marseille and Paris takes Lyon's place. Lyon's
 * write is a turn with NO stored row: a write of a stored turn would lock that row, and the re-fill's
 * void would wait on it with or without the bout's lock. Only a new row shows the lock of the bout:
 * `record_match_lineup` reads the bout's teams FOR SHARE, which the re-fill's FOR NO KEY UPDATE
 * conflicts with; the line-up's own key on the bout takes FOR KEY SHARE, which it does not.
 *   - the re-fill first: Lyon's write waits on it, then reads the new teams and is refused
 *     `lineup_not_a_side` (23514); the bout holds no live Lyon row;
 *   - the write first: the re-fill waits on it, then its trigger sees the new row and voids it,
 *     `voided_reason = 'refill'`.
 */
import { record } from './lineup-write-kit.mjs';
import { race } from './team-kind-race.mjs';

const replaceLyon = (q, bout, paris) =>
  q`UPDATE matches SET red_team_id = ${paris} WHERE id = ${bout}`;

const writeLyon = (q, { bout, lyon, client }) =>
  record(q, { client, bout, team: lyon, turn: 2, slot: null });

const lyonRows = (q, bout, lyon) =>
  q`SELECT voided, voided_reason FROM match_lineups WHERE match_id = ${bout} AND team_id = ${lyon}`;

async function refillFirst(conns, check, { bout, lyon, paris, client }) {
  const { b, waited } = await race(
    conns,
    (tx) => replaceLyon(tx, bout, paris),
    (sp) => writeLyon(sp, { bout, lyon, client }),
  );
  check('a line-up write during a re-fill of its bout waits on it', waited, 'not blocked');
  check(
    'a line-up write after a re-fill moved its team out is refused 23514 lineup_not_a_side:',
    b.code === '23514' && b.refused?.startsWith('lineup_not_a_side:') === true,
    JSON.stringify(b),
  );
  const live = (await lyonRows(conns.watch, bout, lyon)).filter((row) => !row.voided);
  check(
    'a line-up write during a re-fill leaves no live row of the team that left',
    live.length === 0,
    JSON.stringify(live),
  );
}

async function writeFirst(conns, check, { bout, lyon, paris, client }) {
  const { b, waited } = await race(
    conns,
    (tx) => writeLyon(tx, { bout, lyon, client }),
    (sp) => replaceLyon(sp, bout, paris),
  );
  check('a re-fill during a line-up write of its bout waits on it', waited, 'not blocked');
  const rows = await lyonRows(conns.watch, bout, lyon);
  check(
    "a re-fill after a line-up write voids the row it wrote, as 'refill'",
    b.code === undefined &&
      rows.length === 1 &&
      rows[0].voided === true &&
      rows[0].voided_reason === 'refill',
    `${JSON.stringify(b)}; ${JSON.stringify(rows)}`,
  );
}

/** Both orders; 5 checks. */
export async function lineupRefillRaces(conns, check, { bouts, lyon, paris, clients }) {
  await refillFirst(conns, check, { bout: bouts[0], lyon, paris, client: clients[0] });
  await writeFirst(conns, check, { bout: bouts[1], lyon, paris, client: clients[1] });
}
