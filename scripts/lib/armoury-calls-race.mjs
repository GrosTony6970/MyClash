/**
 * The races of the Armoury call (migration 0325, "THE RACES"), for `armoury-calls-probe.mjs`: two
 * connections on one bout, on rows the seed COMMITS, each race on a bout and a call of its own. The
 * overlap is made certain as `team-kind-race.mjs`'s `race` makes it: A holds its transaction open
 * until B is seen waiting on it.
 *   - two presses at the same step for the last longsword: the second waits on the call's lock,
 *     then is refused `armoury_call_moved`; one live weapon;
 *   - a re-fill, then a roll at once: the roll waits, then is refused; no live weapon of the team
 *     that left;
 *   - a roll, then a re-fill at once: the re-fill waits, then voids the new weapon (`refill`);
 *   - a roll of the old call, then a start that replaces it at once: the start waits, then voids
 *     the old call's weapon (`new_call`).
 */
import { race } from './team-kind-race.mjs';
import {
  liveWeapons,
  LYON,
  MARSEILLE,
  PARIS,
  press,
  RACE,
  RACE_CALL,
  roll,
  seat,
  start,
} from './armoury-calls-kit.mjs';

const weaponOf = (q, race, team, n, face) =>
  roll(q, {
    call: RACE_CALL[race],
    client: press(n),
    seen: 0,
    kind: 'weapon',
    seats: [seat(RACE[race], team, 1, { faces: [face] })],
  });
const refill = (q, bout) => q`UPDATE matches SET red_team_id = ${MARSEILLE} WHERE id = ${bout}`;

async function twoPresses(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => weaponOf(tx, 'presses', LYON, 40, 1),
    (sp) => weaponOf(sp, 'presses', PARIS, 41, 1),
  );
  check('two presses of one call at once: the second waits on the call', waited, 'not blocked');
  const live = await liveWeapons(conns.watch, RACE.presses);
  check(
    'two presses at the same step: the second is refused armoury_call_moved, one weapon given',
    b.code === '23514' &&
      b.refused?.startsWith('armoury_call_moved:') === true &&
      live.join() === `${LYON}:1:Longsword`,
    `${JSON.stringify(b)}; ${live.join()}`,
  );
}

async function refillFirst(conns, check) {
  const bout = RACE.refillFirst;
  const { b, waited } = await race(
    conns,
    (tx) => refill(tx, bout),
    (sp) => weaponOf(sp, 'refillFirst', LYON, 42, 1),
  );
  check('a roll during a re-fill of its bout waits on it', waited, 'not blocked');
  const live = await liveWeapons(conns.watch, bout);
  check(
    'a roll after a re-fill moved its team out is refused, and Lyon holds no weapon of the bout',
    b.code === '23514' &&
      /^armoury_(match_left_call|seat_not_in_match):/.test(b.refused ?? '') &&
      !live.some((w) => w.startsWith(LYON)),
    `${JSON.stringify(b)}; ${live.join()}`,
  );
}

async function rollFirst(conns, check) {
  const bout = RACE.rollFirst;
  const { b, waited } = await race(
    conns,
    (tx) => weaponOf(tx, 'rollFirst', LYON, 43, 1),
    (sp) => refill(sp, bout),
  );
  check('a re-fill during a roll of its bout waits on it', waited, 'not blocked');
  const live = await liveWeapons(conns.watch, bout);
  check(
    'a re-fill after a roll voids the new weapon: Lyon holds no weapon of the bout',
    b.code === undefined && live.length === 0,
    `${JSON.stringify(b)}; ${live.join()}`,
  );
}

async function replaceAndRoll(conns, check) {
  const bout = RACE.replace;
  const { b, waited } = await race(
    conns,
    (tx) => weaponOf(tx, 'replace', LYON, 44, 1),
    (sp) => start(sp, [bout], true),
  );
  check('a start that replaces a call waits on a roll of it', waited, 'not blocked');
  const live = await liveWeapons(conns.watch, bout);
  const [voided] = await conns.watch`
    SELECT count(*)::int AS n FROM match_weapons
     WHERE match_id = ${bout} AND voided_reason = 'new_call'`;
  check(
    'a start that replaces a call after its roll voids the old weapon (new_call)',
    b.code === undefined && live.length === 0 && voided.n === 1,
    `${JSON.stringify(b)}; ${live.join()}; ${voided.n} voided`,
  );
}

/** Every race; 8 checks. */
export async function armouryRaces(conns, check) {
  await twoPresses(conns, check);
  await refillFirst(conns, check);
  await rollFirst(conns, check);
  await replaceAndRoll(conns, check);
}
