/**
 * The corrections of an Armoury call (migration 0325, `armoury_roll`; the spec's call 5, rulings
 * 1420 and 1423), for `armoury-calls-probe.mjs`: set by hand, exchange, roll again, a fixed
 * initiative, and the rule two names are compared by. Each case rolled back.
 */
import {
  allWeapons,
  asService,
  attempt,
  BOUT,
  hold,
  isRefusal,
  liveWeapons,
  LYON,
  PARIS,
  press,
  roll,
  rolledBackCase,
  seat,
  start,
  TOURNAMENT,
} from './armoury-calls-kit.mjs';

const names = (rows) => rows.map((r) => `${r.number}:${r.weapon ?? 'none'}`);

async function setByHand(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'set by hand: the stock spelling, a second rapier past a rack of one kept',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      await asService(tx);
      const one = seat(BOUT, LYON, 1, { weapon: ' rapier ' });
      const two = seat(BOUT, LYON, 2, { weapon: 'RAPIER' });
      await roll(tx, { call, client: press(4), seen: 0, kind: 'set', seats: [one] });
      await roll(tx, { call, client: press(5), seen: 1, kind: 'set', seats: [two] });
      return liveWeapons(tx, BOUT);
    },
    (live) => live.join() === `${LYON}:1:Rapier,${LYON}:2:Rapier`,
  );
  await rolledBackCase(
    watch,
    check,
    'set by hand: a name that is not in the Armoury is refused armoury_weapon_unknown',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      await asService(tx);
      const seats = [seat(BOUT, LYON, 1, { weapon: 'Sabre' })];
      return attempt(tx, (sp) => roll(sp, { call, client: press(6), seen: 0, kind: 'set', seats }));
    },
    (refused) => isRefusal(refused, '23514', 'armoury_weapon_unknown:'),
  );
}

async function exchange(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'exchange: two seats swap their weapons, each row names its own seat; one empty seat is refused',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      const seen = await hold(tx, call, [
        { ...seat(BOUT, LYON, 1), weapon: 'Rapier' },
        { ...seat(BOUT, PARIS, 1), weapon: 'Longsword' },
      ]);
      await asService(tx);
      const pair = [seat(BOUT, LYON, 1), seat(BOUT, PARIS, 1)];
      const rows = await roll(tx, { call, client: press(7), seen, kind: 'exchange', seats: pair });
      const lonely = [seat(BOUT, LYON, 1), seat(BOUT, LYON, 3)];
      const lone = await attempt(tx, (sp) =>
        roll(sp, { call, client: press(8), seen: seen + 2, kind: 'exchange', seats: lonely }),
      );
      const own = await tx`SELECT bool_and(w.team_id = r.team_id AND w.number = r.number) AS own
                             FROM match_weapons w JOIN armoury_rolls r ON r.id = w.roll_id
                            WHERE w.match_id = ${BOUT} AND NOT w.voided`;
      return { rows: names(rows), live: await liveWeapons(tx, BOUT), lone, own: own[0].own };
    },
    ({ rows, live, lone, own }) =>
      rows.join() === '1:Longsword,1:Rapier' &&
      live.join() === [`${LYON}:1:Longsword`, `${PARIS}:1:Rapier`].sort().join() &&
      own === true &&
      isRefusal(lone, '23514', 'armoury_exchange_needs_two:'),
  );
}

/** Roll again: her own weapon goes back on the rack first (ruling 1420). */
async function rollAgain(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'roll again: her rapier is back on the rack first, the old row voided replaced; a longsword held elsewhere is "none left"',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      const seen = await hold(tx, call, [
        { ...seat(BOUT, LYON, 1), weapon: 'Rapier' },
        { ...seat(BOUT, LYON, 2), weapon: 'Longsword' },
      ]);
      await asService(tx);
      const once = [seat(BOUT, LYON, 1, { faces: [2] })];
      const twice = [seat(BOUT, LYON, 1, { faces: [1, 2] })];
      const first = await roll(tx, { call, client: press(9), seen, kind: 'weapon', seats: once });
      const second = await roll(tx, {
        call,
        client: press(10),
        seen: seen + 1,
        kind: 'weapon',
        seats: twice,
      });
      return {
        first: names(first),
        second: names(second),
        mine: await allWeapons(tx, BOUT, LYON, 1),
      };
    },
    ({ first, second, mine }) =>
      first.join() === '1:Rapier' &&
      second.join() === '1:none,1:Rapier' &&
      mine.join() === 'Rapier:replaced,Rapier:replaced,Rapier:live',
  );
}

/** Names compare by `armouryKey`'s rule (`@myclash/types/armoury`). */
async function nameKey(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a stock "Side  sword" and a held " side sword" are one type: the rack is empty',
    async (tx) => {
      await tx`UPDATE tournaments SET armoury = ${tx.json([{ name: 'Side  sword', count: 1 }])}
                WHERE id = ${TOURNAMENT}`;
      const call = await start(tx, [BOUT]);
      const seen = await hold(tx, call, [{ ...seat(BOUT, PARIS, 1), weapon: ' side sword' }]);
      await asService(tx);
      const seats = [seat(BOUT, LYON, 1, { faces: [1] })];
      return roll(tx, { call, client: press(15), seen, kind: 'weapon', seats, types: 1 });
    },
    (rows) => rows.length === 0,
  );
}

/** A fixed initiative (ruling 1423). */
async function fixes(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a fixed initiative is one more row naming the roll it fixes; the first row stays; bad fixes are refused',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      await asService(tx);
      const lyon = (more) => [seat(BOUT, LYON, 1, more)];
      const press1 = (n, seen, kind, seats) =>
        roll(tx, { call, client: press(n), seen, kind, seats });
      const [typed] = await press1(16, 0, 'initiative', lyon({ face: 14 }));
      const [other] = await press1(17, 1, 'initiative', [seat(BOUT, PARIS, 1, { faces: [9] })]);
      const [fix] = await press1(18, 2, 'initiative_fix', lyon({ face: 17, fixesSeq: typed.seq }));
      const fixOf = (fixesSeq, face = 17) =>
        attempt(tx, (sp) =>
          roll(sp, {
            call,
            client: press(19),
            seen: 3,
            kind: 'initiative_fix',
            seats: lyon({ face, fixesSeq }),
          }),
        );
      const [kept] = await tx`SELECT face FROM armoury_rolls WHERE id = ${typed.id}`;
      const bad = [await fixOf(other.seq), await fixOf(99), await fixOf(fix.seq)];
      return { typed, fix, kept: kept.face, bad, face: await fixOf(typed.seq, 21) };
    },
    ({ typed, fix, kept, bad, face }) =>
      typed.typed === true &&
      typed.face === 14 &&
      fix.kind === 'initiative_fix' &&
      fix.fixes_seq === typed.seq &&
      fix.face === 17 &&
      fix.typed === true &&
      kept === 14 &&
      bad.every((r) => isRefusal(r, '23514', 'armoury_fix_unknown_roll:')) &&
      isRefusal(face, '23514', 'armoury_face:'),
  );
}

/** Every correction; 6 checks. */
export async function armouryCorrections(watch, check) {
  await setByHand(watch, check);
  await exchange(watch, check);
  await rollAgain(watch, check);
  await nameKey(watch, check);
  await fixes(watch, check);
}
