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
