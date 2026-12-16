/**
 * Move-up (migration 0321, `move_up_pool_seat`; S2 part 3, decision 59). Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: round 2 has levels. Pool 5 is Upper, Ann v Ben; Pool 6 is Lower, Cleo v Dan; Eve went
 * home after round 1. Ann leaves before her first bout: Cleo, the best Lower Fighter, moves up into
 * Ann's seat, and Eve takes Cleo's. Rolled back, each case:
 *   - the move-up: Ann has no seat, Cleo sits in Pool 5 and fights Ben, Eve sits in Pool 6 and
 *     fights Dan, each bout a new one;
 *   - Cleo's Lower bout started: `up_started`, and nothing written;
 *   - Ann's own bout started, so the second step is refused after the first was written: `started`,
 *     and the first step is undone too (Cleo still in Pool 6, Eve in no Pool);
 *   - Ben, an Upper Fighter, named to move up: `not_tiers`;
 *   - a leaver with no seat: `gone`;
 *   - the web roles may not run it (42501).
 * Then on committed rows: two move-ups for Ann's seat at once: the second waits on the round's lock,
 * then reads `gone`.
 */
import postgres from 'postgres';

import { rolledBack, said } from './lineup-write-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

/** Round 2 drawn with levels: Pool 5 Upper (Ann v Ben), Pool 6 Lower (Cleo v Dan); Eve at home. */
async function moveUpWorld(q, event, slug) {
  const w = await drawWorld(q, event, slug, { round2Pools: 2 });
  const writes = await planOf(q, w, [w.reg.ann, w.reg.ben]);
  const [{ out }] = await q`SELECT public.write_pool_round(${w.r2}, ${null}, 0, ${w.copy},
                                        ${q.json(writes)}, ${q.json({ how: 'balanced' })}) AS out`;
  if (out !== 'done') throw new Error(`the draw answered ${out}`);
  await q`UPDATE pools SET tier = 'upper' WHERE phase_id = ${w.r2} AND name = 'Pool 5'`;
  const [{ pool6 }] =
    await q`UPDATE pools SET tier = 'lower' WHERE phase_id = ${w.r2} AND name = 'Pool 6'
                              RETURNING id AS pool6`;
  await q`INSERT INTO pool_members (pool_id, registration_id, seed)
          VALUES (${pool6}, ${w.reg.cleo}, 1), (${pool6}, ${w.reg.dan}, 2)`;
  const [{ lowerBout }] = await q`UPDATE matches SET red_registration_id = ${w.reg.cleo},
                                                     blue_registration_id = ${w.reg.dan}
                                   WHERE pool_id = ${pool6} RETURNING id AS "lowerBout"`;
  const [{ person }] = await q`INSERT INTO persons (event_id, given_name, family_name)
                               VALUES (${event}, 'eve', ${slug}) RETURNING id AS person`;
  const [{ eve }] = await q`INSERT INTO registrations (tournament_id, person_id)
                            VALUES (${w.id}, ${person}) RETURNING id AS eve`;
  return { ...w, reg: { ...w.reg, eve }, pool6, lowerBout };
}

const moveUp = async (q, w, out, up, into) =>
  (await q`SELECT public.move_up_pool_seat(${w.r2}, ${out}, ${up}, ${into}, ${w.copy}) AS out`)[0]
    .out;

/** Each Pool's seats, by name, and each bout's sides. */
async function roundOf(q, w) {
  const name = new Map(Object.entries(w.reg).map(([k, v]) => [v, k]));
  const seats = await q`SELECT p.name AS pool, pm.registration_id AS id FROM pool_members pm
                          JOIN pools p ON p.id = pm.pool_id WHERE p.phase_id = ${w.r2}
                         ORDER BY p.name, pm.seed`;
  const bouts = await q`SELECT m.id, p.name AS pool, m.red_registration_id AS red,
                               m.blue_registration_id AS blue
                          FROM matches m JOIN pools p ON p.id = m.pool_id
                         WHERE m.phase_id = ${w.r2} ORDER BY p.name`;
  return {
    seats: seats.map((s) => `${s.pool}:${name.get(s.id)}`),
    bouts: bouts.map((b) => ({
      id: b.id,
      pool: b.pool,
      red: name.get(b.red),
      blue: name.get(b.blue),
    })),
  };
}

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);
const BEFORE = ['Pool 5:ann', 'Pool 5:ben', 'Pool 6:cleo', 'Pool 6:dan'];

/** The move-up. Two checks. */
async function movedUp({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await moveUpWorld(tx, event, 'move-up-done');
    const answer = await moveUp(tx, w, w.reg.ann, w.reg.cleo, w.reg.eve);
    return { answer, round: await roundOf(tx, w), w };
  });
  const v = result.value;
  check(
    "Ann leaves Upper: Cleo moves up into her seat, Eve takes Cleo's Lower seat",
    v?.answer === 'done' &&
      same([...v.round.seats].sort(), ['Pool 5:ben', 'Pool 5:cleo', 'Pool 6:dan', 'Pool 6:eve']),
    said(result),
  );
  const [upper, lower] = v?.round.bouts ?? [];
  check(
    'each moved Fighter gets a new bout in her new Pool: Cleo v Ben, Eve v Dan',
    upper?.red === 'cleo' &&
      upper.blue === 'ben' &&
      upper.id !== v.w.bout &&
      lower?.red === 'eve' &&
      lower.blue === 'dan' &&
      lower.id !== v.w.lowerBout,
    said(result),
  );
}

/** Each refusal writes nothing. Four checks. */
async function refusals({ watch, check, event }) {
  const cases = [
    [
      "Cleo's Lower bout started",
      'up_started',
      (tx, w) =>
        tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.lowerBout}`,
      (w) => [w.reg.ann, w.reg.cleo],
    ],
    [
      "Ann's own bout started: the second step refused, the first undone",
      'started',
      (tx, w) => tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.bout}`,
      (w) => [w.reg.ann, w.reg.cleo],
    ],
    [
      'Ben, an Upper Fighter, named to move up',
      'not_tiers',
      async () => {},
      (w) => [w.reg.ann, w.reg.ben],
    ],
    ['a leaver with no seat', 'gone', async () => {}, (w) => [w.reg.eve, w.reg.cleo]],
  ];
  for (const [what, wanted, before, who] of cases) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await moveUpWorld(tx, event, `move-up-${wanted}`);
      await before(tx, w);
      const [out, up] = who(w);
      const into = wanted === 'gone' ? w.reg.dan : w.reg.eve;
      const answer = await moveUp(tx, w, out, up, into);
      return { answer, round: await roundOf(tx, w) };
    });
    const v = result.value;
    check(
      `${what}: ${wanted}, and nothing written`,
      v?.answer === wanted && same(v.round.seats, BEFORE),
      said(result),
    );
  }
}

/** The web roles may not run it: 42501. One check. */
async function webRoles({ watch, check, event }) {
  const codes = [];
  for (const role of ['anon', 'authenticated']) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await moveUpWorld(tx, event, `move-up-${role}`);
      await tx`SET LOCAL ROLE ${tx.unsafe(role)}`;
      return tx
        .savepoint((sp) => moveUp(sp, w, w.reg.ann, w.reg.cleo, w.reg.eve))
        .then(
          () => 'ran',
          (e) => e.code,
        );
    });
    codes.push(result.value ?? said(result));
  }
  check(
    'the web roles may not run move_up_pool_seat (42501)',
    codes.every((code) => code === '42501'),
    JSON.stringify(codes),
  );
}

/** Committed: two move-ups for Ann's seat at once. Two checks. */
async function raced({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const w = await moveUpWorld(watch, event, 'move-up-race');
    const { b, waited } = await race(
      conns,
      (tx) => moveUp(tx, w, w.reg.ann, w.reg.cleo, w.reg.eve),
      (sp) => moveUp(sp, w, w.reg.ann, w.reg.dan, w.reg.eve),
    );
    check(
      "two move-ups for Ann's seat at once: the second waits on the round's lock",
      waited,
      'not blocked',
    );
    check(
      "two move-ups for Ann's seat at once: then reads gone",
      b?.value === 'gone',
      JSON.stringify(b),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolMoveUpCases(conns) {
  await movedUp(conns);
  await refusals(conns);
  await webRoles(conns);
  await raced(conns);
}
