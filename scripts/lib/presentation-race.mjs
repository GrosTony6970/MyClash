/**
 * The races of a presented bout (migration 0368), for `scripts/db-fightbook-race-probe.mjs`: not
 * FightBook's, but they need the same two connections and committed rows. `pnpm db:presentation-probe`
 * runs the press and its triggers one call after another, and cannot show two at once.
 *
 *   - two presses on two bouts of one piste: the second waits on the piste's row, and one step is left;
 *   - a Start and a press on ANOTHER bout of its piste: the Start waits for nothing, and Postgres never
 *     has a deadlock to end by refusing it.
 *
 * `kit` is the race probe's: `check`, `watch`, `race` and the fixture's Event. The rows go with the
 * Event, by cascade.
 */
const row = (n) => `fb5a0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [TOURNAMENT, PHASE, COPY, PISTE, SEMI, FINAL] = [81, 82, 83, 84, 85, 86].map(row);
const SIDES = [row(87), row(88)];

async function seedPiste(watch, EVENT) {
  await watch.begin(async (tx) => {
    await tx`INSERT INTO lices (id, event_id, name) VALUES (${PISTE}, ${EVENT}, 'Piste 1')`;
    await tx`INSERT INTO tournaments (id, event_id, slug, name) VALUES (${TOURNAMENT}, ${EVENT}, 'longsword', 'Longsword')`;
    await tx`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'single_elim')`;
    await tx`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest)
      VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'presentation-race')`;
    for (const [at, side] of SIDES.entries()) {
      const person = row(91 + at);
      await tx`INSERT INTO persons (id, event_id, given_name, family_name) VALUES (${person}, ${EVENT}, ${`Fighter ${at}`}, 'Race')`;
      await tx`INSERT INTO registrations (id, tournament_id, person_id) VALUES (${side}, ${TOURNAMENT}, ${person})`;
    }
    for (const bout of [SEMI, FINAL])
      await tx`INSERT INTO matches (id, phase_id, match_rules_id, lice_id, status, red_registration_id, blue_registration_id)
        VALUES (${bout}, ${PHASE}, ${COPY}, ${PISTE}, 'scheduled', ${SIDES[0]}, ${SIDES[1]})`;
  });
}

export async function pressesAndAStart({ check, watch, race, EVENT }) {
  await seedPiste(watch, EVENT);
  const press = (q, bout, step) =>
    q`SELECT public.set_presentation_step(${bout}, ${step}::smallint) AS taken`.then(
      (rows) => rows[0].taken,
    );
  const start = (q, bout) =>
    q`UPDATE matches SET status = 'running' WHERE id = ${bout} RETURNING status`.then(
      (rows) => rows[0].status,
    );
  const bouts = async () => {
    const rows =
      await watch`SELECT id, status, presentation_step AS step FROM matches WHERE phase_id = ${PHASE}`;
    const of = (bout) => rows.find(({ id }) => id === bout);
    return [SEMI, FINAL].map((bout) => [of(bout).status, of(bout).step]);
  };

  const presses = await race(
    (tx) => press(tx, SEMI, 1),
    (sp) => press(sp, FINAL, 2),
  );
  check('two presses on one piste: the second waits on the first', presses.waited, true);
  check(
    'two presses on one piste: both are taken',
    [presses.a, presses.b],
    [{ value: true }, { value: true }],
  );
  check('two presses on one piste: one step is left, the second', await bouts(), [
    ['scheduled', null],
    ['scheduled', 2],
  ]);

  const started = await race(
    (tx) => press(tx, FINAL, 3),
    (sp) => start(sp, SEMI),
  );
  check('a Start during a press on another bout: it does not wait', started.waited, false);
  check(
    'a Start during a press on another bout: both are taken',
    [started.a, started.b],
    [{ value: true }, { value: 'running' }],
  );
  // The press ended after the Start: the table presents the next bout while this one is fought.
  check('a Start during a press on another bout: each keeps its own', await bouts(), [
    ['running', null],
    ['scheduled', 3],
  ]);
}
