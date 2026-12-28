/**
 * Two Saves of one Fighter's medals at once (migration 0343), for `scripts/db-fightbook-race-probe.mjs`:
 * not FightBook's, but it needs the same two connections and committed rows. Each Save replaces the
 * whole list, and medals have no unique key: when the second does not first wait for the person's row,
 * its delete misses what the first wrote, and both lists stay.
 *
 * `kit` is the race probe's: `check`, `watch`, `race` and the profiles `F`. The medals go with Marc's
 * profile, by cascade.
 */
export async function twoSavesOfOneFighter({ check, watch, race, F }) {
  const save = (q, competition) =>
    q`SELECT public.replace_fighter_manual_medals(${F.marc}, ${JSON.stringify([
      { competition, year: 2024, rank: 1, weapon: 'Longsword' },
    ])}::text::jsonb)`.then(() => 'saved');
  await save(watch, 'Old Cup');
  const { a, b, waited } = await race(
    (tx) => save(tx, 'First Cup'),
    (sp) => save(sp, 'Second Cup'),
  );
  check('two Saves: the second waits on the first', waited, true);
  const medals = await watch`SELECT competition FROM fighter_manual_medals
    WHERE global_person_id = ${F.marc} ORDER BY competition`;
  check(
    'two Saves: both are saved, and the second list stands alone',
    [a.value, b.value, medals.map((medal) => medal.competition)],
    ['saved', 'saved', ['Second Cup']],
  );
}

/**
 * Two Saves of one pay plan's tiers at once (migration 0366), beside the medals for the same reason. The
 * plan goes with the fixture's club, by cascade. A tier has a key, its minimum: a refused list must leave
 * the old tiers, and an unknown plan must write nothing.
 */
export async function twoSavesOfOnePlan({ check, watch, race, club }) {
  const [plan] = await watch`INSERT INTO referee_compensation_plans (organization_id, name)
    VALUES (${club}, 'Race plan') RETURNING id`;
  const save = (q, tiers, id = plan.id) =>
    q`SELECT public.replace_compensation_tiers(${id}, ${JSON.stringify(
      tiers.map(([min_tokens, max_tokens, amount]) => ({ min_tokens, max_tokens, amount })),
    )}::text::jsonb) AS saved`.then(([row]) => row.saved);
  const stored = async () =>
    (
      await watch`SELECT min_tokens::float AS min, max_tokens::float AS max, amount::float AS amount
        FROM referee_compensation_tiers WHERE plan_id = ${plan.id} ORDER BY min_tokens`
    ).map(({ min, max, amount }) => [min, max, amount]);
  await save(watch, [[0, null, 1]]);
  const { a, b, waited } = await race(
    (tx) =>
      save(tx, [
        [0, 9, 0],
        [10, null, 10],
      ]),
    (sp) =>
      save(sp, [
        [0, 19, 5],
        [20, null, 20],
      ]),
  );
  check('two Saves of one pay plan: the second waits on the first', waited, true);
  const second = [
    [0, 19, 5],
    [20, null, 20],
  ];
  check(
    'two Saves of one pay plan: both are saved, and the second list stands alone',
    [a.value, b.value, await stored()],
    [true, true, second],
  );
  const twice = await save(watch, [
    [0, 4, 1],
    [0, null, 2],
  ]).catch((error) => error.code);
  check(
    'a list with one minimum twice is refused, and the tiers stay',
    [twice, await stored()],
    ['23505', second],
  );
  const gone = await save(watch, [[0, null, 7]], '00000000-0000-4000-8000-00000000dead');
  check(
    'a plan that is gone answers false, and nothing is written',
    [gone, await stored()],
    [false, second],
  );
}
