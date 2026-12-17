/**
 * The Armoury call (migration 0325, `armoury_start_call`, `armoury_roll`; rulings 1405, 1407-1411,
 * 1420-1423), run by the cascade probe on its disposable replay. Every call as the service role
 * (the API's client), each case rolled back unless it is a race (`armoury-calls-race.mjs`).
 *
 * What it checks:
 *   - the face rule, for every stock of 1 to 3 types with 0 to 2 of each held: a face gives its
 *     type while the type has some left, a face of a type with none left is refused
 *     `armoury_faces_spent` while another type has some, and an empty rack writes no row;
 *   - one press over three seats on a rack of one longsword and one rapier: a weapon, a "none left"
 *     then a weapon, and no row for the seat that comes when the rack is empty; a repeated press
 *     answers its rows and writes nothing; a press one behind is refused;
 *   - the corrections (`armoury-calls-corrections.mjs`);
 *   - the start's refusals, each by its code; a second call of a bout, refused or, with `replace`,
 *     taking it (the old link replaced, the old weapons voided `new_call`);
 *   - a re-fill voids both teams' weapons and takes the bout out of its call; a colour swap and a
 *     first fill void nothing;
 *   - a bout of the call deleted: its rolls and weapons go with it, and the next press writes;
 *   - the seat checks and the stock's number of types;
 *   - the races; no web role executes either function, the service role does.
 */
import postgres from 'postgres';

import {
  allWeapons,
  asOwner,
  asService,
  attempt,
  BOUT,
  BOUT2,
  HALF_BOUT,
  hold,
  isRefusal,
  liveWeapons,
  LYON,
  MARSEILLE,
  NANTES,
  NICE,
  NO_BOUT,
  PARIS,
  press,
  roll,
  rollCount,
  rolledBack,
  rolledBackCase,
  seat,
  seed,
  start,
  TOURNAMENT,
  TWICE_BOUT,
} from './armoury-calls-kit.mjs';
import { armouryCorrections } from './armoury-calls-corrections.mjs';
import { armouryRaces } from './armoury-calls-race.mjs';

const setStock = (tx, stock) =>
  tx`UPDATE tournaments SET armoury = ${stock === null ? null : tx.json(stock)}
      WHERE id = ${TOURNAMENT}`;
const names = (rows) => rows.map((r) => `${r.number}:${r.weapon ?? 'none'}`);
const TYPES = ['Longsword', 'Rapier', 'Sabre'];
const HOLDERS = [1, 2, 3].flatMap((n) => [seat(BOUT, LYON, n), seat(BOUT, PARIS, n)]);

/** One stock of `n` types (2 of each), `held[i]` of type i held, and one press of `face`. */
async function faceCase(watch, n, held, face) {
  const { error, value } = await rolledBack(watch, async (tx) => {
    await setStock(
      tx,
      TYPES.slice(0, n).map((name) => ({ name, count: 2 })),
    );
    const call = await start(tx, [BOUT, BOUT2]);
    const holders = [...HOLDERS];
    const given = held.flatMap((count, i) =>
      Array.from({ length: count }, () => ({ ...holders.shift(), weapon: TYPES[i] })),
    );
    const seen = await hold(tx, call, given);
    await asService(tx);
    const seats = [seat(BOUT2, NANTES, 1, { faces: [face] })];
    return attempt(tx, (sp) =>
      roll(sp, { call, client: press(1), seen, kind: 'weapon', seats, types: n }),
    );
  });
  if (error) return error.message;
  return value.rows
    ? `rows:${names(value.rows).join(',')}`
    : `refused:${value.message?.split(':')[0]}`;
}

/** Every stock of 1 to 3 types, 0 to 2 of each held, and every face: one check. */
async function faceRule(watch, check) {
  const failures = [];
  for (let n = 1; n <= 3; n += 1) {
    for (let mask = 0; mask < 3 ** n; mask += 1) {
      const held = Array.from({ length: n }, (_, i) => Math.floor(mask / 3 ** i) % 3);
      const left = held.map((count) => 2 - count);
      for (let face = 1; face <= n; face += 1) {
        const want =
          left[face - 1] > 0
            ? `rows:1:${TYPES[face - 1]}`
            : left.some((l) => l > 0)
              ? 'refused:armoury_faces_spent'
              : 'rows:';
        const got = await faceCase(watch, n, held, face);
        if (got !== want) failures.push(`${n} types, held ${held}, face ${face}: ${got} (${want})`);
      }
    }
  }
  check(
    'the face rule holds for every rack of 1 to 3 types and every face',
    failures.length === 0,
    failures.slice(0, 3).join('; '),
  );
}

async function onePress(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'one press: a rapier, a "none left" then the longsword, no row once the rack is empty; a repeat writes nothing',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      await asService(tx);
      const seats = [
        seat(BOUT, LYON, 1, { faces: [2] }),
        seat(BOUT, LYON, 2, { faces: [2, 1] }),
        seat(BOUT, LYON, 3, { faces: [1] }),
      ];
      const sent = { call, client: press(2), seen: 0, kind: 'weapon', seats };
      const rows = names(await roll(tx, sent));
      const again = names(await roll(tx, sent));
      return { rows, again, count: await rollCount(tx, call), live: await liveWeapons(tx, BOUT) };
    },
    ({ rows, again, count, live }) =>
      rows.join() === '1:Rapier,2:none,2:Longsword' &&
      again.join() === rows.join() &&
      count === 3 &&
      live.length === 2,
  );
  await rolledBackCase(
    watch,
    check,
    'a press one behind the call is refused armoury_call_moved',
    async (tx) => {
      const call = await start(tx, [BOUT]);
      const seen = await hold(tx, call, [{ ...seat(BOUT, PARIS, 1), weapon: 'Rapier' }]);
      await asService(tx);
      const seats = [seat(BOUT, LYON, 1, { faces: [1] })];
      return attempt(tx, (sp) =>
        roll(sp, { call, client: press(3), seen: seen - 1, kind: 'weapon', seats }),
      );
    },
    (refused) => isRefusal(refused, '23514', 'armoury_call_moved:'),
  );
}

const STARTS = [
  ['armoury_off', 'a Tournament with no Armoury', (tx) => setStock(tx, null), [BOUT]],
  ['armoury_match_elsewhere', 'a bout of no Tournament of its', null, [BOUT, NO_BOUT]],
  ['armoury_side_unknown', 'a bout with a side to fill', null, [HALF_BOUT]],
  [
    'armoury_match_started',
    'a bout that started',
    (tx) => tx`UPDATE matches SET started_at = now() WHERE id = ${BOUT2}`,
    [BOUT, BOUT2],
  ],
  ['armoury_team_twice', 'one team in two bouts', null, [BOUT, TWICE_BOUT]],
];

async function starts(watch, check) {
  for (const [code, what, before, bouts] of STARTS) {
    await rolledBackCase(
      watch,
      check,
      `a start over ${what} is refused ${code}`,
      async (tx) => {
        if (before) await before(tx);
        await asService(tx);
        return attempt(tx, (sp) => start(sp, bouts));
      },
      (refused) => isRefusal(refused, '23514', `${code}:`),
    );
  }
  await rolledBackCase(
    watch,
    check,
    'a second call of a bout is refused; with replace it takes it, the old weapons voided new_call',
    async (tx) => {
      const old = await start(tx, [BOUT]);
      await hold(tx, old, [{ ...seat(BOUT, LYON, 1), weapon: 'Rapier' }]);
      await asService(tx);
      const refused = await attempt(tx, (sp) => start(sp, [BOUT]));
      const fresh = await start(tx, [BOUT], true);
      const links = await tx`SELECT call_id, replaced FROM armoury_call_matches
                              WHERE match_id = ${BOUT}`;
      return { refused, fresh, old, links, weapons: await allWeapons(tx, BOUT) };
    },
    ({ refused, fresh, old, links, weapons }) =>
      isRefusal(refused, '23514', 'armoury_match_has_weapons:') &&
      links.find((l) => l.call_id === old)?.replaced === true &&
      links.find((l) => l.call_id === fresh)?.replaced === false &&
      weapons.join() === 'Rapier:new_call',
  );
}

/** A call of `bout` in which Lyon 1 holds a rapier and Paris 1 a longsword. */
async function weaponed(tx, bout) {
  const call = await start(tx, [bout]);
  await hold(tx, call, [
    { ...seat(bout, LYON, 1), weapon: 'Rapier' },
    { ...seat(bout, PARIS, 1), weapon: 'Longsword' },
  ]);
  return call;
}

async function refills(watch, check) {
  await rolledBackCase(
    watch,
    check,
    "a re-fill voids both teams' weapons (refill) and takes the bout out of its call",
    async (tx) => {
      const call = await weaponed(tx, BOUT);
      await tx`UPDATE matches SET red_team_id = ${MARSEILLE} WHERE id = ${BOUT}`;
      const [link] = await tx`SELECT replaced FROM armoury_call_matches WHERE call_id = ${call}`;
      return { weapons: await allWeapons(tx, BOUT), replaced: link.replaced };
    },
    ({ weapons, replaced }) =>
      weapons.join() === 'Rapier:refill,Longsword:refill' && replaced === true,
  );
  await rolledBackCase(
    watch,
    check,
    'a colour swap and a first fill void no weapon',
    async (tx) => {
      await weaponed(tx, BOUT);
      await tx`UPDATE matches SET red_team_id = ${PARIS}, blue_team_id = ${LYON} WHERE id = ${BOUT}`;
      const call = await start(tx, [BOUT2]);
      await tx`INSERT INTO armoury_call_matches (call_id, match_id) VALUES (${call}, ${HALF_BOUT})`;
      await hold(tx, call, [{ ...seat(HALF_BOUT, LYON, 1), weapon: 'Rapier' }]);
      await tx`UPDATE matches SET blue_team_id = ${MARSEILLE} WHERE id = ${HALF_BOUT}`;
      return { swapped: await liveWeapons(tx, BOUT), filled: await liveWeapons(tx, HALF_BOUT) };
    },
    ({ swapped, filled }) => swapped.length === 2 && filled.length === 1,
  );
}

async function boutDeleted(watch, check) {
  await rolledBackCase(
    watch,
    check,
    'a bout of the call deleted takes its rolls and weapons, and the next press writes',
    async (tx) => {
      const call = await start(tx, [BOUT, BOUT2]);
      await asService(tx);
      const lyon = [seat(BOUT, LYON, 1, { faces: [1] })];
      const nantes = [seat(BOUT2, NANTES, 1, { faces: [2] })];
      await roll(tx, { call, client: press(11), seen: 0, kind: 'weapon', seats: lyon });
      await roll(tx, { call, client: press(12), seen: 1, kind: 'weapon', seats: nantes });
      await asOwner(tx);
      await tx`DELETE FROM matches WHERE id = ${BOUT}`;
      const seen = await rollCount(tx, call);
      const gone = (
        await tx`SELECT count(*)::int AS n FROM match_weapons WHERE match_id = ${BOUT}`
      )[0].n;
      await asService(tx);
      const nice = [seat(BOUT2, NICE, 1, { faces: [7] })];
      const next = await roll(tx, {
        call,
        client: press(13),
        seen,
        kind: 'initiative',
        seats: nice,
      });
      return { seen, gone, next };
    },
    ({ seen, gone, next }) => seen === 1 && gone === 0 && next.length === 1 && next[0].seq === 3,
  );
}

const SEATS = [
  ['armoury_seat_not_in_match', 'a team that is not a side', seat(BOUT, NANTES, 1), 2],
  ['armoury_seat_above_size', 'a number above the team', seat(BOUT, LYON, 4), 2],
  ['armoury_match_left_call', 'a bout that is not in the call', seat(BOUT2, NANTES, 1), 2],
  ['armoury_call_moved', 'a stock of another number of types', seat(BOUT, LYON, 1), 3],
];

async function seatChecks(watch, check) {
  for (const [code, what, one, types] of SEATS) {
    await rolledBackCase(
      watch,
      check,
      `a press for ${what} is refused ${code}`,
      async (tx) => {
        const call = await start(tx, [BOUT]);
        await asService(tx);
        const seats = [{ ...one, faces: [3] }];
        return attempt(tx, (sp) =>
          roll(sp, { call, client: press(14), seen: 0, kind: 'initiative', seats, types }),
        );
      },
      (refused) => isRefusal(refused, '23514', `${code}:`),
    );
  }
}

async function whoRunsThem(watch, check) {
  const rows = await watch`
    SELECT f, has_function_privilege('anon', f, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', f, 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', f, 'EXECUTE') AS service
      FROM unnest(ARRAY['public.armoury_start_call(uuid, uuid[], boolean, uuid)',
                        'public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)']) f`;
  check(
    'no web role executes armoury_start_call or armoury_roll; the service role does',
    rows.every((r) => !r.anon && !r.authenticated && r.service),
    JSON.stringify(rows),
  );
}

/** Every case. */
export async function armouryCallsCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await faceRule(watch, check);
    await onePress(watch, check);
    await armouryCorrections(watch, check);
    await starts(watch, check);
    await refills(watch, check);
    await boutDeleted(watch, check);
    await seatChecks(watch, check);
    await armouryRaces(conns, check);
    await whoRunsThem(watch, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
