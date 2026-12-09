/**
 * "Refresh ratings"' write (migration 0304, Call 37, `refresh_team_member_ratings`): it writes a
 * rating only for a member still on her team, read in the same statement as the write, after it
 * waited for any roster save of the Tournament's teams. Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay: the race needs two connections that see each
 * other's committed rows. The rows are committed under the seed's Event; the club delete takes them.
 *
 * The story: Lyon holds Anna, Ben and Chloé. Marc presses "Refresh ratings" while a co-organiser
 * removes Ben. Ben has no history, so the save deletes his row of the team (0298). A rating row
 * written for Ben after that would name a Person on no row of the team: a Tournament archive
 * takes its Persons from `team_slots`, so its restore would be refused (`danglingReferences`).
 *
 * What it checks, every call as the service role (the API's client):
 *   1. Ben removed by a save first, then the refresh sends Anna and Ben: only Anna's row is written,
 *      and it answers 1;
 *   2. a retired row of a team (Paris's Eve, as 0298 leaves one with history) gets no rating;
 *   3. the race, made certain with `team-kind-race.mjs`'s `race`: connection A saves Lyon without
 *      Ben and does not commit; connection B's refresh with Anna and Ben waits on A (its FOR SHARE
 *      lock on the team rows); A commits; B answers 1 and Ben has no row. The wait alone proves
 *      nothing: without the lock B still waits, on its key check of Lyon's row, but after its
 *      insert read Ben as live, so it writes his row (seen on a run, T2);
 *   4. after the race, no rating row of the Tournament names a Person who holds no row of its team:
 *      an archive of it stays restorable;
 *   5. a rating sent for a team of another Tournament gets no row; a kept row moves 1490 to 1520,
 *      its `rated_at` with it;
 *   6. `anon` and `authenticated` calling it get 42501;
 *   7. the race of a force delete: connection A releases Anna (`release_person_team_rows`, her seat
 *      and her rating row go) and does not commit; connection B's refresh with Anna and Chloé waits
 *      on A (the release locks her teams FOR UPDATE); A commits; B answers 1 and Anna has no row.
 *      Without that lock B's insert reads Anna's seat as live, waits on her rating row A deletes,
 *      then inserts it again: a rating of a Person on no team.
 */
import postgres from 'postgres';

import { race } from './team-kind-race.mjs';
import { replace, seat } from './team-roster-race.mjs';

// The 62xx range of the seed's ids: no other probe uses it.
const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000062f1';
const ELSEWHERE = 'ca5c0000-0000-4000-8000-0000000062f2';
const LYON = 'ca5c0000-0000-4000-8000-000000006211';
const PARIS = 'ca5c0000-0000-4000-8000-000000006212';
// A team of the other Tournament.
const NANTES = 'ca5c0000-0000-4000-8000-000000006213';
const ANNA = 'ca5c0000-0000-4000-8000-000000006221';
const BEN = 'ca5c0000-0000-4000-8000-000000006222';
const CHLOE = 'ca5c0000-0000-4000-8000-000000006223';
const EVE = 'ca5c0000-0000-4000-8000-000000006224';
const FAY = 'ca5c0000-0000-4000-8000-000000006225';
const ROLLBACK = new Error('rollback');

const rated = (team, person, rating) => ({
  team_id: team,
  person_id: person,
  weapon: 'longsword',
  rating,
});

const refresh = (q, ratings) =>
  q`SELECT refresh_team_member_ratings(${TOURNAMENT}::uuid, ${q.json(ratings)}) AS written`;

async function seed(watch, event) {
  for (const [id, slug] of [
    [TOURNAMENT, 'refresh-probe'],
    [ELSEWHERE, 'refresh-probe-elsewhere'],
  ])
    await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind, weapon)
                VALUES (${id}, ${event}, ${slug}, ${slug}, 'draft', 'team', 'longsword')`;
  for (const [id, tournament, name] of [
    [LYON, TOURNAMENT, 'Lyon Refresh'],
    [PARIS, TOURNAMENT, 'Paris Refresh'],
    [NANTES, ELSEWHERE, 'Nantes Refresh'],
  ])
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${id}, ${tournament}, ${name}, ${name.toLowerCase().replace(' ', '-')}, 3)`;
  for (const [id, name] of [
    [ANNA, 'Anna'],
    [BEN, 'Ben'],
    [CHLOE, 'Chloe'],
    [EVE, 'Eve'],
    [FAY, 'Fay'],
  ])
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${id}, ${event}, ${name}, 'Refresh', ${`${name.toLowerCase()}@refresh.invalid`})`;
}

/** Runs `body` as the service role, committed; its value. */
async function asService(watch, body) {
  let value;
  await watch.begin(async (tx) => {
    await tx`SET LOCAL ROLE service_role`;
    value = await body(tx);
  });
  return value;
}

const ratingOf = async (q, team, person) =>
  (
    await q`SELECT rating::int AS rating, rated_at FROM team_member_ratings
             WHERE team_id = ${team} AND person_id = ${person}`
  )[0] ?? null;

const LYON_WHOLE = [seat(ANNA, 1), seat(BEN, 2), seat(CHLOE, 3)];
const LYON_WITHOUT_BEN = [seat(ANNA, 1), seat(CHLOE, 3)];

async function benRemovedFirst(watch, check) {
  await asService(watch, (tx) => replace(tx, LYON, 3, LYON_WHOLE));
  await asService(watch, (tx) => replace(tx, LYON, 3, LYON_WITHOUT_BEN));
  const [{ written }] = await asService(watch, (tx) =>
    refresh(tx, [rated(LYON, ANNA, 1490), rated(LYON, BEN, 1400)]),
  );
  const anna = await ratingOf(watch, LYON, ANNA);
  check(
    '1. Ben removed first: the refresh writes only Anna, and answers 1',
    written === 1 && anna?.rating === 1490,
    JSON.stringify({ written, anna }),
  );
  check(
    '1. Ben removed first: Ben has no rating',
    (await ratingOf(watch, LYON, BEN)) === null,
    'written',
  );
}

async function retiredRow(watch, check) {
  await asService(watch, (tx) => replace(tx, PARIS, 3, [seat(EVE, 1), seat(FAY, 2)]));
  // The row 0298 leaves for a member who left with history: retired, not deleted.
  await watch`UPDATE team_slots SET retired_at = now(), is_captain = false
               WHERE team_id = ${PARIS} AND person_id = ${EVE}`;
  const [{ written }] = await asService(watch, (tx) => refresh(tx, [rated(PARIS, EVE, 1600)]));
  check(
    '2. a retired row gets no rating, and the refresh answers 0',
    written === 0 && (await ratingOf(watch, PARIS, EVE)) === null,
    JSON.stringify({ written }),
  );
}

async function saveAndRefreshRace(conns, check) {
  await asService(conns.watch, (tx) => replace(tx, LYON, 3, LYON_WHOLE));
  const { b, waited } = await race(
    conns,
    (tx) => replace(tx, LYON, 3, LYON_WITHOUT_BEN),
    (sp) => refresh(sp, [rated(LYON, ANNA, 1490), rated(LYON, BEN, 1400)]),
  );
  check('3. the race: the refresh waits on the save', waited, 'not blocked');
  check(
    '3. the race: the refresh then answers 1',
    b.value?.[0]?.written === 1,
    JSON.stringify(b.value ?? b),
  );
  check(
    '3. the race: Ben, removed by the save, has no rating',
    (await ratingOf(conns.watch, LYON, BEN)) === null,
    'written after the save deleted his row',
  );
}

async function archiveStaysValid(watch, check) {
  const [{ orphans }] = await watch`
    SELECT count(*)::int AS orphans
      FROM team_member_ratings r
      JOIN teams tm ON tm.id = r.team_id
     WHERE tm.tournament_id = ${TOURNAMENT}
       AND NOT EXISTS (SELECT 1 FROM team_slots s
                        WHERE s.team_id = r.team_id AND s.person_id = r.person_id)`;
  check(
    '4. no rating row names a Person who holds no row of its team: the archive stays restorable',
    orphans === 0,
    `${orphans} rating row(s) of a Person on no row of the team`,
  );
}

async function otherTournamentAndMove(watch, check) {
  await asService(watch, (tx) => replace(tx, NANTES, 3, [seat(FAY, 1)]));
  const before = await ratingOf(watch, LYON, ANNA);
  const [{ written }] = await asService(watch, (tx) =>
    refresh(tx, [rated(NANTES, FAY, 1800), rated(LYON, ANNA, 1520)]),
  );
  check(
    '5. a rating sent for a team of another Tournament gets no row',
    (await ratingOf(watch, NANTES, FAY)) === null,
    'written',
  );
  const after = await ratingOf(watch, LYON, ANNA);
  check(
    '5. a kept row moves 1490 to 1520, its rated_at with it, and the refresh answers 1',
    written === 1 &&
      before?.rating === 1490 &&
      after?.rating === 1520 &&
      after.rated_at > before.rated_at,
    JSON.stringify({ written, before, after }),
  );
}

async function releaseAndRefreshRace(conns, check) {
  const { b, waited } = await race(
    conns,
    (tx) => tx`SELECT release_person_team_rows(${ANNA}::uuid)`,
    (sp) => refresh(sp, [rated(LYON, ANNA, 1530), rated(LYON, CHLOE, 1450)]),
  );
  check('7. the race of a force delete: the refresh waits on the release', waited, 'not blocked');
  check(
    '7. the race of a force delete: the refresh then answers 1, Chloé only',
    b.value?.[0]?.written === 1 && (await ratingOf(conns.watch, LYON, CHLOE))?.rating === 1450,
    JSON.stringify(b.value ?? b),
  );
  check(
    '7. the race of a force delete: Anna, released, has no rating',
    (await ratingOf(conns.watch, LYON, ANNA)) === null,
    'written after the release deleted her seat and her rating',
  );
}

async function webRolesRefused(watch, check) {
  for (const role of ['anon', 'authenticated']) {
    let code = 'accepted';
    try {
      await watch.begin(async (tx) => {
        // `role` is one of the two names above, never input.
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await refresh(tx, [rated(LYON, ANNA, 1)]);
        throw ROLLBACK;
      });
    } catch (error) {
      code = error === ROLLBACK ? 'accepted' : error.code;
    }
    check(
      `6. ${role} calling refresh_team_member_ratings is refused 42501`,
      code === '42501',
      code,
    );
  }
}

/** Every case; each check counted by the caller's `check(label, ok, detail)`. */
export async function teamRatingsRefreshCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await benRemovedFirst(watch, check);
    await retiredRow(watch, check);
    await saveAndRefreshRace(conns, check);
    await archiveStaysValid(watch, check);
    await otherTournamentAndMove(watch, check);
    await releaseAndRefreshRace(conns, check);
    await webRolesRefused(watch, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
