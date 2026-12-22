/**
 * The races of `save_teams` (migration 0344), on two connections, committed: the first call holds its
 * locks while the second starts.
 *
 *   - Two calls that swap Jon and Kim between Red and Blue, each from the same read, their lists in
 *     opposite order: the second waits, then is refused `team_changed`. Each team still holds one person.
 *   - A save of Red from the tab, which adds Hal, and a call that read Red before: the call waits, then is
 *     refused `team_changed`, and Hal stays.
 *   - Two calls that each make a team where one place is left: the second waits, then is refused
 *     `teams_full`.
 */
import postgres from 'postgres';

import { race } from './team-kind-race.mjs';
import { rosterOf, seat } from './team-roster-race.mjs';
import {
  BLUE,
  HAL,
  JON,
  KIM,
  RACES,
  READ,
  RED,
  asRows,
  reserve,
  saveTeams,
} from './save-teams-kit.mjs';

const RED_GETS_KIM = { id: RED, size: 3, members: [seat(KIM, 1)], expected: READ[RED] };
const BLUE_GETS_JON = { id: BLUE, size: 3, members: [seat(JON, 1)], expected: READ[BLUE] };

async function swapsAtOnce(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => saveTeams(tx, [RED_GETS_KIM, BLUE_GETS_JON], RACES),
    (sp) => saveTeams(sp, [BLUE_GETS_JON, RED_GETS_KIM], RACES),
  );
  check('two calls swap the same two people: the second waits', waited, 'not blocked');
  check(
    'two calls swap the same two people: the second is refused team_changed',
    b.code === '23514' && b.refused?.startsWith('team_changed:') === true,
    JSON.stringify(b),
  );
  const after = [await rosterOf(conns.watch, RED), await rosterOf(conns.watch, BLUE)];
  check(
    'two calls swap the same two people: they changed teams once, and nobody is lost',
    JSON.stringify(after) === JSON.stringify([asRows([seat(KIM, 1)]), asRows([seat(JON, 1)])]),
    JSON.stringify(after),
  );
}

/** After `swapsAtOnce`: Kim is alone on Red. */
async function tabAtOnce(conns, check) {
  const kim = [seat(KIM, 1)];
  const withHal = [...kim, reserve(HAL)];
  const stale = { id: RED, size: 3, members: [seat(KIM, 2)], expected: { size: 3, members: kim } };
  const { b, waited } = await race(
    conns,
    (tx) => tx`SELECT replace_team_members(${RED}::uuid, 3, ${tx.json(withHal)})`,
    (sp) => saveTeams(sp, [stale], RACES),
  );
  const after = await rosterOf(conns.watch, RED);
  check('a save from the tab and a call at once: the call waits', waited, 'not blocked');
  check(
    'a save from the tab and a call at once: the call is refused team_changed, and Hal stays',
    b.code === '23514' &&
      b.refused?.startsWith('team_changed:') === true &&
      JSON.stringify(after) === JSON.stringify(asRows(withHal)),
    JSON.stringify({ b, after }),
  );
}

async function lastPlaceTwice(conns, check) {
  await conns.watch`UPDATE tournaments SET max_participants = 3 WHERE id = ${RACES}`;
  const { b, waited } = await race(
    conns,
    (tx) => saveTeams(tx, [{ name: 'Green', slug: 'save-green', size: 3 }], RACES),
    (sp) => saveTeams(sp, [{ name: 'White', slug: 'save-white', size: 3 }], RACES),
  );
  check('two calls want the last place: the second waits', waited, 'not blocked');
  const [{ n }] =
    await conns.watch`SELECT count(*)::int AS n FROM teams WHERE tournament_id = ${RACES}`;
  check(
    'two calls want the last place: the second is refused teams_full, and there are 3 teams',
    b.code === '23514' && b.refused?.startsWith('teams_full:') === true && n === 3,
    JSON.stringify({ b, n }),
  );
}

export async function saveTeamsRaces({ databaseUrl, watch, check }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await swapsAtOnce(conns, check);
    await tabAtOnce(conns, check);
    await lastPlaceTwice(conns, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
