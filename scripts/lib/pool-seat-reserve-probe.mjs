/**
 * A reserve takes a seat of a pool round (migration 0316, `replace_pool_seat`). Run by the cascade
 * probe (`db-cascade-probe.mjs`) after `pool-round-draw-names-probe.mjs`, on its disposable replay.
 *
 * The story: round 2 is drawn, Ann v Ben in Pool 5, on Piste 1 at 13:30 with a referee. Cleo and Dan
 * did not go on. Rolled back, each case:
 *   - Ann withdrew and MyClash forfeited her bout: Cleo takes her seat, and a new bout on the same
 *     piste, time and referee, to be fought; no old bout id and no forfeit of Ann's is left;
 *   - Ben withdrew and MyClash forfeited his bout: Cleo, in Ann's place, gets a bout to fight (the
 *     API's follow then forfeits it for Ben, Review Focus 3);
 *   - a bout running, one with a `started_at`, one completed with no forfeit: `started`;
 *   - a forfeit recorded by hand, a card not voided for Ben before the Start: `forfeit_recorded`;
 *   - every bout of the round ended, hers by an automatic forfeit: `round_over` (0318). Round 2
 *     keeps another Pool with a bout to fight, so no other case ends it;
 *     a voided card is no refusal;
 *   - each refusal writes nothing; Dan, who has no seat: `gone`; Ben, seated, or Cleo withdrawn,
 *     as the reserve: `taken`; the web roles run neither function.
 * Then on committed rows: a pad's Start not committed yet: Replace waits, then reads `started`; two
 * reserves at once for Ann's seat: the second waits, then reads `gone`; Cleo into Ann's seat and
 * into Dan's at once (Dan has no bout): the second waits on the round, then reads `taken`.
 */
import postgres from 'postgres';

import { rolledBack, said } from './lineup-write-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

/**
 * The drawn world: round 2's one bout is Ann (red) v Ben (blue). With `danInPool6`, round 2 has a
 * second Pool, where Dan sits alone, with no bout of his.
 */
async function reserveWorld(q, event, slug, { danInPool6 = false } = {}) {
  const w = await drawWorld(q, event, slug, { round2Pools: danInPool6 ? 2 : 1 });
  const writes = await planOf(q, w, [w.reg.ann, w.reg.ben]);
  const [{ out }] = await q`SELECT public.write_pool_round(${w.r2}, ${null}, 0, ${w.copy},
                                        ${q.json(writes)}, ${q.json({ how: 'balanced' })}) AS out`;
  if (out !== 'done') throw new Error(`the draw answered ${out}`);
  // Another Pool of round 2 still fighting, so a forfeit of Ann's ends no round (0318).
  const [{ open }] = await q`INSERT INTO pools (phase_id, name, sort_order)
                             VALUES (${w.r2}, 'Pool 9', 90) RETURNING id AS open`;
  const [{ openBout }] = await q`INSERT INTO matches (phase_id, match_rules_id, pool_id, status)
                                 VALUES (${w.r2}, ${w.copy}, ${open}, 'scheduled')
                                 RETURNING id AS "openBout"`;
  Object.assign(w, { open, openBout });
  if (danInPool6) {
    await q`INSERT INTO pool_members (pool_id, registration_id, seed)
            SELECT id, ${w.reg.dan}, 1 FROM pools WHERE phase_id = ${w.r2} AND name = 'Pool 6'`;
  }
  return w;
}

const replace = async (q, w, out, into) =>
  (await q`SELECT public.replace_pool_seat(${w.r2}, ${out}, ${into}, ${w.copy}) AS out`)[0].out;

const refusalOf = async (q, w, out) =>
  (await q`SELECT public.pool_seat_replace_refusal(${w.r2}, ${out}) AS out`)[0].out;

/** `who` out, and the bout completed by a forfeit MyClash made for them. */
async function forfeitedFor(q, w, who, winner, { auto = true } = {}) {
  await q`UPDATE registrations SET status = 'withdrawn', out_since = now() WHERE id = ${who}`;
  await q`UPDATE matches SET status = 'completed', winner_registration_id = ${winner}
           WHERE id = ${w.bout}`;
  await q`INSERT INTO match_forfeits (match_id, tournament_id, forfeiting_registration_id,
                                      winner_registration_id, reason, score_policy, auto_created)
          VALUES (${w.bout}, ${w.id}, ${who}, ${winner}, 'voluntary', 'fixed_loss', ${auto})`;
}

/** A card for `who` on the bout; voided when asked. */
const card = (q, w, who, voided = false) =>
  q`INSERT INTO match_penalties (client_uuid, match_id, tournament_id, registration_id, sequence,
                                 card, occurred_at, voided)
    VALUES (gen_random_uuid(), ${w.bout}, ${w.id}, ${who}, 1, 'yellow', now(), ${voided})`;

/** Round 2 as it stands: its bouts, the seats, and the forfeits left on it. */
async function roundOf(q, w) {
  const bouts =
    await q`SELECT m.id, m.red_registration_id AS red, m.blue_registration_id AS blue, m.status,
                   m.lice_id AS lice, m.scheduled_at AS at, m.match_number_label AS label,
                   (SELECT count(*)::int FROM referee_assignments ra WHERE ra.match_id = m.id) AS duties
              FROM matches m WHERE m.phase_id = ${w.r2} AND m.pool_id <> ${w.open}`;
  const seats = await q`SELECT pm.registration_id AS id FROM pool_members pm
                          JOIN pools p ON p.id = pm.pool_id WHERE p.phase_id = ${w.r2}`;
  const [{ forfeits }] = await q`SELECT count(*)::int AS forfeits FROM match_forfeits f
                                   JOIN matches m ON m.id = f.match_id WHERE m.phase_id = ${w.r2}`;
  return { bouts, seats: seats.map((s) => s.id).sort(), forfeits };
}

const seatsOf = (...ids) => JSON.stringify([...ids].sort());

async function replaced({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await reserveWorld(tx, event, 'reserve-done');
    await forfeitedFor(tx, w, w.reg.ann, w.reg.ben);
    const refusal = await refusalOf(tx, w, w.reg.ann);
    const answer = await replace(tx, w, w.reg.ann, w.reg.cleo);
    return { refusal, answer, round: await roundOf(tx, w), w };
  });
  const v = result.value;
  const [bout] = v?.round.bouts ?? [];
  check(
    'Ann withdrew, her bout forfeited by MyClash: no refusal, and Cleo takes her seat',
    v?.refusal === null &&
      v.answer === 'done' &&
      JSON.stringify(v.round.seats) === seatsOf(v.w.reg.cleo, v.w.reg.ben),
    said(result),
  );
  check(
    "Cleo's bout is new, on Ann's piste, time and referee, with its label, to be fought",
    v?.round.bouts.length === 1 &&
      bout.id !== v.w.bout &&
      bout.red === v.w.reg.cleo &&
      bout.blue === v.w.reg.ben &&
      bout.lice === v.w.lice &&
      bout.at !== null &&
      bout.duties === 1 &&
      bout.label === 'L1-P5-M1' &&
      bout.status === 'scheduled',
    said(result),
  );
  check(
    "no forfeit of Ann's is left on the round: it went with her bout",
    v?.round.forfeits === 0,
    said(result),
  );
}

async function opponentOut({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await reserveWorld(tx, event, 'reserve-opponent-out');
    await forfeitedFor(tx, w, w.reg.ben, w.reg.ann);
    const answer = await replace(tx, w, w.reg.ann, w.reg.cleo);
    return { answer, round: await roundOf(tx, w), w };
  });
  const v = result.value;
  const [bout] = v?.round.bouts ?? [];
  check(
    "Ben withdrew first: Cleo, in Ann's place, has a bout v Ben to be fought (Review Focus 3)",
    v?.answer === 'done' &&
      bout?.red === v.w.reg.cleo &&
      bout.blue === v.w.reg.ben &&
      bout.status === 'scheduled',
    said(result),
  );
}

/** Each state that refuses: its answer, and the round unchanged. */
const REFUSED = [
  [
    'a bout of hers running: started',
    'started',
    (tx, w) => tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.bout}`,
  ],
  [
    'a bout of hers with a started_at, still scheduled: started',
    'started',
    (tx, w) => tx`UPDATE matches SET started_at = now() WHERE id = ${w.bout}`,
  ],
  [
    'a bout of hers completed with no forfeit: started',
    'started',
    (tx, w) =>
      tx`UPDATE matches SET status = 'completed', winner_registration_id = ${w.reg.ben}
          WHERE id = ${w.bout}`,
  ],
  [
    'a forfeit of hers recorded by hand: forfeit_recorded',
    'forfeit_recorded',
    (tx, w) => forfeitedFor(tx, w, w.reg.ann, w.reg.ben, { auto: false }),
  ],
  [
    'every bout of the round ended, hers by a forfeit MyClash made: round_over (0318)',
    'round_over',
    async (tx, w) => {
      await forfeitedFor(tx, w, w.reg.ann, w.reg.ben);
      await tx`UPDATE matches SET status = 'completed' WHERE id = ${w.openBout}`;
    },
  ],
  [
    'a yellow card for Ben before the Start: forfeit_recorded',
    'forfeit_recorded',
    (tx, w) => card(tx, w, w.reg.ben),
  ],
];

async function refusals({ watch, check, event }) {
  for (const [what, expected, state] of REFUSED) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await reserveWorld(tx, event, 'reserve-refused');
      await state(tx, w);
      const before = await roundOf(tx, w);
      const refusal = await refusalOf(tx, w, w.reg.ann);
      const answer = await replace(tx, w, w.reg.ann, w.reg.cleo);
      const after = await roundOf(tx, w);
      return { refusal, answer, unchanged: JSON.stringify(after) === JSON.stringify(before) };
    });
    const v = result.value;
    check(
      `${what}, read and written alike, and nothing is written`,
      v?.refusal === expected && v.answer === expected && v.unchanged,
      said(result),
    );
  }
  const voided = await rolledBack(watch, async (tx) => {
    const w = await reserveWorld(tx, event, 'reserve-voided-card');
    await card(tx, w, w.reg.ben, true);
    return replace(tx, w, w.reg.ann, w.reg.cleo);
  });
  check('a voided card is no refusal', voided.value === 'done', said(voided));
}

async function wrongSeats({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await reserveWorld(tx, event, 'reserve-wrong-seats');
    const gone = await replace(tx, w, w.reg.dan, w.reg.cleo);
    const seated = await replace(tx, w, w.reg.ann, w.reg.ben);
    await tx`UPDATE registrations SET status = 'withdrawn', out_since = now() WHERE id = ${w.reg.cleo}`;
    const out = await replace(tx, w, w.reg.ann, w.reg.cleo);
    return { gone, seated, out };
  });
  const v = result.value;
  check('Dan, who has no seat in the round: gone', v?.gone === 'gone', said(result));
  check(
    'Ben, seated in the round, or Cleo withdrawn, as the reserve: taken',
    v?.seated === 'taken' && v.out === 'taken',
    said(result),
  );
}

async function webRoles({ watch, check, event }) {
  const codes = [];
  for (const role of ['anon', 'authenticated']) {
    const result = await rolledBack(watch, async (tx) => {
      const w = await reserveWorld(tx, event, `reserve-${role}`);
      await tx`SET LOCAL ROLE ${tx.unsafe(role)}`;
      return tx
        .savepoint(async (sp) => {
          await sp`SELECT public.pool_seat_replace_refusal(${w.r2}, ${w.reg.ann})`;
        })
        .then(
          () => 'ran',
          (e) => e.code,
        )
        .then(async (first) => {
          const second = await tx
            .savepoint((sp) => replace(sp, w, w.reg.ann, w.reg.cleo))
            .then(
              () => 'ran',
              (e) => e.code,
            );
          return [first, second];
        });
    });
    codes.push(...(result.value ?? [said(result)]));
  }
  check(
    'the web roles run neither function (42501)',
    codes.length === 4 && codes.every((code) => code === '42501'),
    JSON.stringify(codes),
  );
}

/** Committed: a race on round 2 of a world of its own. Two checks. */
async function raced(
  { databaseUrl, watch, check, event },
  slug,
  first,
  second,
  what,
  expected,
  world = {},
) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const w = await reserveWorld(watch, event, slug, world);
    const { b, waited } = await race(
      conns,
      (tx) => first(tx, w),
      (sp) => second(sp, w),
    );
    check(`${what}: Replace waits on it`, waited, 'not blocked');
    check(`${what}: then reads ${expected}`, b?.value === expected, JSON.stringify(b));
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolSeatReserveCases(conns) {
  await replaced(conns);
  await opponentOut(conns);
  await refusals(conns);
  await wrongSeats(conns);
  await webRoles(conns);
  await raced(
    conns,
    'reserve-race-start',
    (tx, w) => tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.bout}`,
    (sp, w) => replace(sp, w, w.reg.ann, w.reg.cleo),
    "a pad's Start not committed yet",
    'started',
  );
  await raced(
    conns,
    'reserve-race-two',
    (tx, w) => replace(tx, w, w.reg.ann, w.reg.cleo),
    (sp, w) => replace(sp, w, w.reg.ann, w.reg.dan),
    "two reserves at once for Ann's seat",
    'gone',
  );
  // Dan has no bout to lock: the round's lock alone keeps Cleo out of a second seat.
  await raced(
    conns,
    'reserve-race-one-reserve',
    (tx, w) => replace(tx, w, w.reg.ann, w.reg.cleo),
    (sp, w) => replace(sp, w, w.reg.dan, w.reg.cleo),
    "Cleo into Ann's seat and Dan's at once",
    'taken',
    { danInPool6: true },
  );
}
