/**
 * The presentation probe (migration 0358, rulings 1823, 1828, 1829, 1843): the press of the table
 * referee, and the two triggers that end a presentation, run on a freshly replayed database.
 *
 * Why it exists. "A bout that is not waiting for its start holds no step" and "one presentation on a
 * piste at a time" are rules of the database, because the status of a bout has many writers. No API
 * test can see them. This runs them: as the service role the API calls with, in one transaction that
 * is always rolled back, each scenario in its own savepoint.
 *
 * Run it after `pnpm db:migrations:replay`, on the same disposable database:
 *   DATABASE_URL=postgres://… pnpm db:presentation-probe
 *
 * What it checks:
 *   - a press gives the bout its step and ends the other presentation of its piste, and of no other;
 *   - a bout that starts loses its step and ends the others of its piste; a resumed or a reopened one,
 *     and a forfeit before the start, end no other bout's;
 *   - a step written on a bout that is not waiting is not kept, whoever writes it, and a reset or a
 *     forfeit taken back brings none back;
 *   - a press on a started bout, a locked one or an unknown one answers false and changes nothing;
 *     "Stop" is taken on a locked bout, and ends its own bout's presentation only;
 *   - a bout with no piste stands alone; a bout moves to a piste that has a presentation;
 *   - the values of the step and of the setting, and the setting of a new Tournament;
 *   - only the service role may press.
 * Each check counts itself; the probe fails when any fails, and when fewer ran than it declares. Two
 * calls at once need two connections: not here (the races are named in the migration's header).
 */
import postgres from 'postgres';

import {
  ROLLBACK,
  check,
  id,
  probeResult,
  refusal,
  rolledBack,
  scenario,
  words,
} from './lib/merge-probe-fixture.mjs';

const databaseUrl = process.env['DATABASE_URL'];
if (!databaseUrl) {
  console.error(
    'DATABASE_URL is required and must point at a disposable, freshly replayed database (pnpm db:migrations:replay).',
  );
  process.exit(1);
}

const sql = postgres(databaseUrl, { max: 1 });
const EXPECTED_CHECKS = 38;

const TOURNAMENT = id(30);
const PHASE = id(31);
const COPY = id(32);
const PISTE_1 = id(41);
const PISTE_2 = id(42);
/** Two bouts on Piste 1, one on Piste 2, two with no piste. */
const BOUT = { a: id(51), b: id(52), c: id(53), d: id(54), e: id(55) };

async function seed(tx) {
  await tx`INSERT INTO organizations (id, slug, name) VALUES (${id(20)}, 'presentation-probe-club', 'Presentation Probe Club')`;
  await tx`INSERT INTO events (id, organization_id, slug, name, start_date, end_date)
    VALUES (${id(21)}, ${id(20)}, 'presentation-probe', 'Presentation Probe', '2026-12-26', '2026-12-27')`;
  await tx`INSERT INTO lices (id, event_id, name) VALUES
    (${PISTE_1}, ${id(21)}, 'Piste 1'), (${PISTE_2}, ${id(21)}, 'Piste 2')`;
  await tx`INSERT INTO tournaments (id, event_id, slug, name) VALUES (${TOURNAMENT}, ${id(21)}, 'longsword', 'Longsword')`;
  await tx`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'single_elim')`;
  await tx`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest)
    VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'presentation-probe')`;
  for (const [bout, piste] of [
    [BOUT.a, PISTE_1],
    [BOUT.b, PISTE_1],
    [BOUT.c, PISTE_2],
    [BOUT.d, null],
    [BOUT.e, null],
  ])
    await tx`INSERT INTO matches (id, phase_id, match_rules_id, lice_id, status)
      VALUES (${bout}, ${PHASE}, ${COPY}, ${piste}, 'scheduled')`;
}

const press = async (q, bout, step) =>
  (await q`SELECT public.set_presentation_step(${bout}, ${step}::smallint) AS taken`)[0].taken;

/** A step written by hand, past the press: what a move or another writer can leave behind. */
const write = (q, bout, step) =>
  q`UPDATE matches SET presentation_step = ${step} WHERE id = ${bout}`;

const status = (q, bout, to) => q`UPDATE matches SET status = ${to} WHERE id = ${bout}`;

/** The step of each bout, by its letter. */
async function steps(q) {
  const rows = await q`SELECT id, presentation_step AS step FROM matches WHERE phase_id = ${PHASE}`;
  const byId = new Map(rows.map((row) => [row.id, row.step]));
  return Object.fromEntries(Object.entries(BOUT).map(([letter, bout]) => [letter, byId.get(bout)]));
}

const NONE = { a: null, b: null, c: null, d: null, e: null };

async function pressing(tx) {
  await scenario(tx, async (q) => {
    check('a press is taken', await press(q, BOUT.a, 1), true);
    check('the next one too', await press(q, BOUT.a, 2), true);
    check('the bout holds the step it was given', await steps(q), { ...NONE, a: 2 });
    await press(q, BOUT.c, 3);
    check('a press on the other bout of the piste', await press(q, BOUT.b, 1), true);
    // 1843: one presentation on a piste, and Piste 2's goes on.
    check('leaves its own step on the piste', await steps(q), { ...NONE, b: 1, c: 3 });
    check('Stop on a bout with no step is taken', await press(q, BOUT.a, null), true);
    check("and ends no other bout's presentation", await steps(q), { ...NONE, b: 1, c: 3 });
    check('Stop ends its own', await press(q, BOUT.b, null), true);
    check('and nothing else', await steps(q), { ...NONE, c: 3 });
  });
}

async function starting(tx) {
  for (const to of ['running', 'paused']) {
    await scenario(tx, async (q) => {
      for (const bout of [BOUT.a, BOUT.b, BOUT.c, BOUT.d]) await write(q, bout, 2);
      await status(q, BOUT.a, to);
      check(`a bout now ${to} ends its step and the piste's`, await steps(q), {
        ...NONE,
        c: 2,
        d: 2,
      });
    });
  }
  // Only a start ends the others: the table may present the next bout while this one is fought.
  for (const [what, from, to] of [
    ['a resumed bout', 'paused', 'running'],
    ['a reopened bout', 'completed', 'running'],
    ['a forfeit before the start', 'scheduled', 'completed'],
  ]) {
    await scenario(tx, async (q) => {
      await status(q, BOUT.a, from);
      await press(q, BOUT.b, 1);
      await status(q, BOUT.a, to);
      check(`${what} ends no other bout's presentation`, await steps(q), { ...NONE, b: 1 });
    });
  }
  await scenario(tx, async (q) => {
    await write(q, BOUT.a, 1);
    await write(q, BOUT.e, 1);
    await status(q, BOUT.d, 'running');
    check('the start of a bout with no piste ends no other', await steps(q), {
      ...NONE,
      a: 1,
      e: 1,
    });
  });
}

async function onlyAWaitingBoutHoldsAStep(tx) {
  for (const state of ['running', 'paused', 'completed', 'voided']) {
    await scenario(tx, async (q) => {
      await status(q, BOUT.a, state);
      await write(q, BOUT.a, 2);
      check(`a step written on a ${state} bout is not kept`, await steps(q), NONE);
    });
  }
  await scenario(tx, async (q) => {
    await q`INSERT INTO matches (id, phase_id, match_rules_id, status, presentation_step)
      VALUES (${id(59)}, ${PHASE}, ${COPY}, 'running', 2)`;
    const [row] = await q`SELECT presentation_step AS step FROM matches WHERE id = ${id(59)}`;
    check('nor on a bout made in play', row.step, null);
  });
  for (const [what, through] of [
    ['started, then reset', 'running'],
    ['forfeited, then the forfeit taken back', 'completed'],
  ]) {
    await scenario(tx, async (q) => {
      await press(q, BOUT.a, 3);
      await status(q, BOUT.a, through);
      await status(q, BOUT.a, 'scheduled');
      check(`a presented bout ${what}, holds none`, await steps(q), NONE);
    });
  }
}

async function refused(tx) {
  await scenario(tx, async (q) => {
    await status(q, BOUT.a, 'running');
    await press(q, BOUT.b, 1);
    check('a press on a running bout is refused', await press(q, BOUT.a, 2), false);
    check('and a Stop', await press(q, BOUT.a, null), false);
    check('and changes nothing', await steps(q), { ...NONE, b: 1 });
  });
  await scenario(tx, async (q) => {
    await write(q, BOUT.a, 2);
    await write(q, BOUT.b, 1);
    await q`UPDATE matches SET locked_at = now() WHERE id = ${BOUT.a}`;
    check('a press on a locked bout is refused', await press(q, BOUT.a, 3), false);
    check('and changes nothing either', await steps(q), { ...NONE, a: 2, b: 1 });
    check('Stop on a locked bout is taken', await press(q, BOUT.a, null), true);
    check('and ends its presentation', await steps(q), { ...NONE, b: 1 });
  });
  await scenario(tx, async (q) => {
    check('a press on an unknown bout is refused', await press(q, id(99), 1), false);
  });
}

async function pistes(tx) {
  await scenario(tx, async (q) => {
    await press(q, BOUT.a, 1);
    await press(q, BOUT.e, 1);
    check('a bout with no piste is presented', await press(q, BOUT.d, 2), true);
    check('and touches no other, with a piste or without', await steps(q), {
      ...NONE,
      a: 1,
      d: 2,
      e: 1,
    });
  });
  await scenario(tx, async (q) => {
    await press(q, BOUT.a, 1);
    await press(q, BOUT.c, 2);
    const moved = await refusal(
      q,
      (sp) => sp`UPDATE matches SET lice_id = ${PISTE_1} WHERE id = ${BOUT.c}`,
    );
    check('a presented bout moves to a piste that has a presentation', moved, null);
  });
}

async function values(tx) {
  await scenario(tx, async (q) => {
    const [{ from }] =
      await q`SELECT presentation_from AS from FROM tournaments WHERE id = ${TOURNAMENT}`;
    check('a new Tournament presents its final and bronze bout', from, 'finals');
    const step = await refusal(q, (sp) => press(sp, BOUT.a, 5));
    check('there is no step 5', step?.code, '23514');
    const setting = await refusal(
      q,
      (sp) => sp`UPDATE tournaments SET presentation_from = 'pools' WHERE id = ${TOURNAMENT}`,
    );
    check('nor a presentation from the Pools', setting?.code, '23514');
  });
}

async function onlyTheServiceRole(tx) {
  for (const role of ['anon', 'authenticated']) {
    await scenario(tx, async (q) => {
      const call = await refusal(q, async (sp) => {
        await sp`SELECT set_config('role', ${role}, true)`;
        await press(sp, BOUT.a, 1);
      });
      // The function's own refusal, by its name: past it, the table would refuse the role too.
      const denied = words('42501', 'permission denied for function set_presentation_step');
      check(`${role} is refused the press`, call, denied);
    });
  }
}

try {
  await rolledBack(() =>
    sql.begin(async (tx) => {
      await tx`SET LOCAL statement_timeout = '30s'`;
      await seed(tx);
      await pressing(tx);
      await starting(tx);
      await onlyAWaitingBoutHoldsAStep(tx);
      await refused(tx);
      await pistes(tx);
      await values(tx);
      await onlyTheServiceRole(tx);
      throw ROLLBACK;
    }),
  );
  const { checks, failures } = probeResult();
  if (checks !== EXPECTED_CHECKS)
    failures.push(
      `ran ${checks} checks, declares ${EXPECTED_CHECKS}: a scenario stopped early or grew`,
    );
  if (failures.length > 0) {
    console.error(
      `Presentation probe FAILED (${failures.length}):\n  - ${failures.join('\n  - ')}`,
    );
    process.exitCode = 1;
  } else {
    console.log(`Presentation probe passed: ${checks} checks of the press and its two triggers.`);
  }
} catch (error) {
  console.error(`Presentation probe could not run: ${error.message}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
