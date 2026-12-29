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

/** A tier as the API sends it. */
const tier = (min_tokens, max_tokens, amount) => ({ min_tokens, max_tokens, amount });
const FIRST = [tier(0, 9, 0), tier(10, null, 10)];
const SECOND = [tier(0, 19, 5), tier(20, null, 20)];

const saveTiers = async (q, plan, tiers) => {
  const [row] = await q`SELECT public.replace_compensation_tiers(${plan},
    ${JSON.stringify(tiers)}::text::jsonb) AS saved`;
  return row.saved;
};
const storedTiers = async (q, plan) => {
  const rows = await q`SELECT min_tokens::float, max_tokens::float, amount::float
    FROM referee_compensation_tiers WHERE plan_id = ${plan} ORDER BY min_tokens`;
  return rows.map((row) => tier(row.min_tokens, row.max_tokens, row.amount));
};

/**
 * Two Saves of one pay plan's tiers at once (migration 0366), beside the medals for the same reason. The
 * plan goes with the fixture's club, by cascade. A tier has a key, its minimum: a refused list must leave
 * the old tiers, and an unknown plan must write nothing.
 */
export async function twoSavesOfOnePlan({ check, watch, race, club }) {
  const [{ id }] = await watch`INSERT INTO referee_compensation_plans (organization_id, name)
    VALUES (${club}, 'Race plan') RETURNING id`;
  await saveTiers(watch, id, [tier(0, null, 1)]);
  const { a, b, waited } = await race(
    (tx) => saveTiers(tx, id, FIRST),
    (sp) => saveTiers(sp, id, SECOND),
  );
  check('two Saves of one pay plan: the second waits on the first', waited, true);
  check(
    'two Saves of one pay plan: both are saved, and the second list stands alone',
    [a.value, b.value, await storedTiers(watch, id)],
    [true, true, SECOND],
  );
  const twice = await saveTiers(watch, id, [tier(0, 4, 1), tier(0, null, 2)]).catch((e) => e.code);
  check(
    'a list with one minimum twice is refused, and the tiers stay',
    [twice, await storedTiers(watch, id)],
    ['23505', SECOND],
  );
  const nobody = '00000000-0000-4000-8000-00000000dead';
  check(
    'a plan that is gone answers false, and nothing is written',
    [await saveTiers(watch, nobody, FIRST), await storedTiers(watch, id)],
    [false, SECOND],
  );
}
