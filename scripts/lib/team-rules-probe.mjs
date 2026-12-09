/**
 * Team rules on the roster write (migration 0304, slice 7a): the ratings frozen when a member is
 * named, and the acceptances stored with the roster. Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay, after the roster probes; its rows are
 * committed under the seed's Event, and the club delete takes them.
 *
 * The story: Lyon, a team of a team Tournament held in longsword. Marc names Anna and Ben; the API
 * read Anna's rating, 1490, and Ben's, 1300. Every call is the service role's (the API's client).
 *
 * What it checks:
 *   - a save with `p_ratings` stores each named member's row; a second save naming Anna again with
 *     longsword 1600 keeps 1490: the rating of the day she was named (ruling 1223);
 *   - the weapon changes to rapier: a save that keeps Anna and sends rapier 1350 replaces her row
 *     (rapier 1350, `rated_at` moved), so the list reads the rating the save was judged on;
 *   - a save without Ben deletes his row; a rating for a Person the save does not name is not
 *     stored;
 *   - `p_accepts` stores a row with its status; a second accept of one kind replaces its status
 *     and keys; an accept of `size` is stored (the API decides, Call 36); an unknown kind and an
 *     unknown status are refused 23514;
 *   - a team delete takes its ratings and acceptances; a Person's force delete takes her rating
 *     at its first step, the release of her seats;
 *   - the index on `person_id` exactly; a call with three arguments still runs; a team rules value
 *     that is no list is refused 23514; `anon` and `authenticated` calling the write get 42501.
 */
import { replace, seat } from './team-roster-race.mjs';

// The 61xx range of the seed's ids: no other probe uses it.
const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000061f1';
const LYON = 'ca5c0000-0000-4000-8000-000000006111';
const ANNA = 'ca5c0000-0000-4000-8000-000000006121';
const BEN = 'ca5c0000-0000-4000-8000-000000006122';
const CLEO = 'ca5c0000-0000-4000-8000-000000006123';
// Named by no save: a rating sent for her is not stored.
const DORA = 'ca5c0000-0000-4000-8000-000000006124';
// Who accepted: any id, the column keeps no key.
const MARC = '11111111-1111-4111-8111-111111111111';
const ROLLBACK = new Error('rollback');

const rated = (person, weapon, rating) => ({ person_id: person, weapon, rating });
const accept = (kind, status, key) => ({
  kind,
  status,
  roster_key: `roster-${key}`,
  rule_key: `rule-${key}`,
  accepted_by_user_id: MARC,
});

/** The roster write with all five parameters. */
const save = (q, size, members, ratings = [], accepts = []) =>
  q`SELECT replace_team_members(${LYON}::uuid, ${size}::int, ${q.json(members)},
                                ${q.json(ratings)}, ${q.json(accepts)})`;

async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind, weapon)
              VALUES (${TOURNAMENT}, ${event}, 'team-rules-probe', 'Team rules probe', 'draft',
                      'team', 'longsword')`;
  await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
              VALUES (${LYON}, ${TOURNAMENT}, 'Lyon Rules', 'lyon-rules', 3)`;
  for (const [id, name] of [
    [ANNA, 'Anna'],
    [BEN, 'Ben'],
    [CLEO, 'Cleo'],
    [DORA, 'Dora'],
  ])
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${id}, ${event}, ${name}, 'Rules', ${`${name.toLowerCase()}@rules.invalid`})`;
}

/** Runs `body` as the service role, committed; its error, if any. */
async function asService(watch, body) {
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      await body(tx);
    });
    return null;
  } catch (error) {
    return error;
  }
}

/** Runs `body` as the service role in a transaction it rolls back; its value or error. */
async function rolledBack(watch, body) {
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

const ratingOf = async (q, person) =>
  (
    await q`SELECT weapon, rating::int AS rating, rated_at FROM team_member_ratings
             WHERE team_id = ${LYON} AND person_id = ${person}`
  )[0] ?? null;

const acceptsOf = async (q) =>
  (
    await q`SELECT kind, status, roster_key, rule_key FROM team_rule_exceptions
             WHERE team_id = ${LYON} ORDER BY kind`
  ).map((row) => [row.kind, row.status, row.roster_key, row.rule_key]);

const ANNA_BEN = [seat(ANNA, 1), seat(BEN, 2)];

async function frozenRatings(watch, check) {
  const first = await asService(watch, (tx) =>
    save(tx, 3, ANNA_BEN, [rated(ANNA, 'longsword', 1490), rated(BEN, 'longsword', 1300)]),
  );
  const anna = await ratingOf(watch, ANNA);
  const ben = await ratingOf(watch, BEN);
  check(
    'a save with ratings stores the row of each member it names',
    first === null && anna?.rating === 1490 && anna.weapon === 'longsword' && ben?.rating === 1300,
    first?.message ?? JSON.stringify({ anna, ben }),
  );

  const second = await asService(watch, (tx) =>
    save(tx, 3, ANNA_BEN, [rated(ANNA, 'longsword', 1600)]),
  );
  const kept = await ratingOf(watch, ANNA);
  // The save must be taken: a refused one also leaves 1490 and the old `rated_at`.
  check(
    'a second save naming Anna in longsword keeps her rating of the day she was named',
    second === null &&
      kept?.rating === 1490 &&
      kept.rated_at.getTime() === anna?.rated_at.getTime(),
    second?.message ?? JSON.stringify(kept),
  );

  await watch`UPDATE tournaments SET weapon = 'rapier' WHERE id = ${TOURNAMENT}`;
  await asService(watch, (tx) => save(tx, 3, ANNA_BEN, [rated(ANNA, 'rapier', 1350)]));
  const moved = await ratingOf(watch, ANNA);
  check(
    'the weapon changes: a save that keeps Anna and sends rapier 1350 replaces her row',
    moved?.weapon === 'rapier' && moved.rating === 1350 && moved.rated_at > kept?.rated_at,
    JSON.stringify(moved),
  );

  await asService(watch, (tx) =>
    save(tx, 3, [seat(ANNA, 1), seat(CLEO, 2)], [rated(DORA, 'rapier', 1700)]),
  );
  check('a save without Ben deletes his rating', (await ratingOf(watch, BEN)) === null, 'kept');
  check(
    'a rating for a Person the save does not name is not stored',
    (await ratingOf(watch, DORA)) === null,
    'stored',
  );
}

async function acceptances(watch, check) {
  const members = [seat(ANNA, 1), seat(CLEO, 2)];
  await asService(watch, (tx) => save(tx, 3, members, [], [accept('club_same', 'breaks', 1)]));
  let rows = await acceptsOf(watch);
  check(
    'an acceptance is stored with its status and keys',
    JSON.stringify(rows) === JSON.stringify([['club_same', 'breaks', 'roster-1', 'rule-1']]),
    JSON.stringify(rows),
  );

  await asService(watch, (tx) =>
    save(tx, 3, members, [], [accept('club_same', 'missing', 2), accept('size', 'breaks', 3)]),
  );
  rows = await acceptsOf(watch);
  check(
    'a second acceptance of one kind replaces its status and keys; one of size is stored',
    JSON.stringify(rows) ===
      JSON.stringify([
        ['club_same', 'missing', 'roster-2', 'rule-2'],
        ['size', 'breaks', 'roster-3', 'rule-3'],
      ]),
    JSON.stringify(rows),
  );

  // Slice 7b (0306): the women rule's acceptance is a known kind.
  const women = await rolledBack(watch, async (tx) => {
    await save(tx, 3, members, [], [accept('women', 'breaks', 6)]);
    return acceptsOf(tx);
  });
  check(
    'an acceptance of the women rule is stored',
    women.value?.some((row) => row[0] === 'women' && row[1] === 'breaks') === true,
    JSON.stringify(women.value ?? women.error?.message),
  );

  for (const [what, sent, constraint] of [
    ['an unknown kind', accept('age', 'breaks', 4), 'team_rule_exceptions_kind_known'],
    ['an unknown status', accept('reserves', 'meets', 5), 'team_rule_exceptions_status_known'],
  ]) {
    const { error } = await rolledBack(watch, (tx) => save(tx, 3, members, [], [sent]));
    check(
      `an acceptance of ${what} is refused 23514`,
      error?.code === '23514' && error.constraint_name === constraint,
      error ? `${error.code} ${error.constraint_name}` : 'accepted',
    );
  }
}

const countsOf = async (q) =>
  (
    await q`SELECT (SELECT count(*)::int FROM team_member_ratings WHERE team_id = ${LYON}) AS ratings,
                   (SELECT count(*)::int FROM team_rule_exceptions WHERE team_id = ${LYON}) AS accepts,
                   (SELECT count(*)::int FROM team_member_ratings WHERE person_id = ${ANNA}) AS anna`
  )[0];

async function cascades(watch, check) {
  const before = await countsOf(watch);
  const team = await rolledBack(watch, async (tx) => {
    await tx`DELETE FROM teams WHERE id = ${LYON}`;
    return countsOf(tx);
  });
  check(
    'a team delete takes its ratings and its acceptances',
    before.ratings > 0 &&
      before.accepts > 0 &&
      team.value?.ratings === 0 &&
      team.value.accepts === 0,
    JSON.stringify({ before, after: team.value ?? team.error?.message }),
  );
  // The force delete of a Person (ruling 1181): her team rows go first, then the Person. The
  // release alone takes her rating: a step after it may fail, and a rating of a Person on no team
  // makes a Tournament archive unrestorable.
  const person = await rolledBack(watch, async (tx) => {
    await tx`SELECT release_person_team_rows(${ANNA}::uuid)`;
    const released = await countsOf(tx);
    await tx`DELETE FROM persons WHERE id = ${ANNA}`;
    return { released, deleted: await countsOf(tx) };
  });
  check(
    "a Person's force delete takes her rating, at the release of her seats",
    before.anna === 1 && person.value?.released.anna === 0 && person.value.deleted.anna === 0,
    JSON.stringify({ before, after: person.value ?? person.error?.message }),
  );
}

async function shapeAndPosture(watch, check) {
  const [{ def }] = await watch`
    SELECT pg_get_indexdef(to_regclass('public.team_member_ratings_person_id_idx')) AS def`;
  check(
    'the index on team_member_ratings.person_id, exactly',
    def ===
      'CREATE INDEX team_member_ratings_person_id_idx ON public.team_member_ratings USING btree (person_id)',
    def,
  );

  const three = await rolledBack(watch, (tx) => replace(tx, LYON, 3, [seat(ANNA, 1)]));
  check(
    'a call with three arguments still runs (the two new ones default to none)',
    three.error === undefined,
    three.error?.message ?? '',
  );

  const { error } = await rolledBack(
    watch,
    (tx) => tx`UPDATE tournaments SET team_rules = '{}'::jsonb WHERE id = ${TOURNAMENT}`,
  );
  check(
    'team rules that are no list are refused 23514',
    error?.code === '23514' && error.constraint_name === 'tournaments_team_rules_is_list',
    error ? `${error.code} ${error.constraint_name}` : 'accepted',
  );

  for (const role of ['anon', 'authenticated']) {
    let code = 'accepted';
    try {
      await watch.begin(async (tx) => {
        // `role` is one of the two names above, never input.
        await tx.unsafe(`SET LOCAL ROLE ${role}`);
        await save(tx, 3, [seat(ANNA, 1)], [rated(ANNA, 'rapier', 1)], []);
        throw ROLLBACK;
      });
    } catch (caught) {
      code = caught === ROLLBACK ? 'accepted' : caught.code;
    }
    check(`${role} calling the roster write with ratings is refused 42501`, code === '42501', code);
  }
}

/** Every case; each check counted by the caller's `check(label, ok, detail)`. */
export async function teamRulesCases({ watch, check, event }) {
  await seed(watch, event);
  await frozenRatings(watch, check);
  await acceptances(watch, check);
  await cascades(watch, check);
  await shapeAndPosture(watch, check);
}
