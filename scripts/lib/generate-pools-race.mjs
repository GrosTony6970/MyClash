/**
 * The races of `generate_pools` (migration 0348, THE RACES), on two connections, on committed rows. Each
 * race makes its own Tournament; it goes with the seed's Event.
 *
 * Two that queue (`race`: the first call holds its locks, the second is seen waiting):
 *   - two presses at once: the second waits, then meets the first's phase (23505), one phase stands;
 *   - the same redraw sent again while the first one is still open, its answer lost (ruling 1088): the second
 *     waits, then answers `done` with the same Pools, and one phase and one history line stand;
 *   - round 2 drawn, and round 1 made again: whichever is second reads what the first committed;
 *   - a pad's Start of a bout not committed yet: the redraw waits, then counts it.
 * Two that cross (`crossed`: the other writer takes its FIRST lock, the redraw starts and waits on it, then
 * the other goes on to its next locks). With the locks of 0348 in another order the redraw would hold what
 * the other wants next, and Postgres would end one of them (40P01):
 *   - a save of the rules (`stamp_match_rules`), a list of teams (`save_teams`), a reserve's seat
 *     (`replace_pool_seat`), a draw of round 2 (`write_pool_round`);
 *   - a writer that locks two bouts in id order (an Armoury call, 0325), and one that locks two teams in id
 *     order (a Person's force delete, 0304).
 */
import { randomUUID } from 'node:crypto';

import postgres from 'postgres';

import { generate, layout, pool, standing, twoPools } from './generate-pools-kit.mjs';
import { drawWorld, planOf } from './pool-round-draw-world.mjs';
import { blockedBy, pidOf, race, settle } from './team-kind-race.mjs';

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);

/** A writer that takes `lock`, waits until `second` waits on it, then does `rest`: both outcomes. */
export async function crossed({ watch, connA, connB }, lock, rest, second) {
  const bPid = await pidOf(connB);
  let b;
  let waited = false;
  const a = await settle(
    connA.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      const aPid = await pidOf(tx);
      await lock(tx);
      b = settle(
        connB.begin(async (sp) => {
          await sp`SET LOCAL ROLE service_role`;
          return second(sp);
        }),
      );
      waited = await blockedBy(watch, bPid, aPid);
      return rest(tx);
    }),
  );
  return { a, b: await b, waited };
}

/** Round 1 made again from the phase `replaces`: Ann, Ben, Cleo and Dan in two Pools. */
const again =
  (w, replaces, discard = 0, phase = randomUUID()) =>
  (q) =>
    generate(q, w, twoPools(w), { replaces, discard, phase });

/** `drawWorld` whose round 1 was made by the call itself: two Pools, nothing fought. */
async function generated(conns, slug, more) {
  const w = await drawWorld(conns.watch, conns.event, slug, more);
  const r1 = randomUUID();
  await again(w, w.r1, 1, r1)(conns.watch);
  return { ...w, r1 };
}

async function twoPresses(conns) {
  const { watch, check, event } = conns;
  const w = await drawWorld(watch, event, 'generate-race-presses');
  await watch`DELETE FROM phases WHERE tournament_id = ${w.id}`;
  const { b, waited } = await race(conns, again(w, null), again(w, null));
  const [{ n }] = await watch`SELECT count(*)::int AS n FROM phases WHERE tournament_id = ${w.id}`;
  check('two presses at once: the second waits on the first', waited, 'not blocked');
  check(
    'two presses at once: the second is refused 23505, and one phase stands',
    b.code === '23505' && n === 1,
    JSON.stringify({ b, n }),
  );
}

async function sentAgainWhileOpen(conns) {
  const { watch, check, event } = conns;
  const w = await generated(conns, 'generate-race-same');
  const phase = randomUUID();
  const call = again(w, w.r1, 0, phase);
  const before = JSON.parse(await standing(watch, w)).lines?.length;
  const { b, waited } = await race(conns, call, call);
  const { phases, pools, lines } = JSON.parse(await standing(watch, w));
  const made = pools.filter((each) => each.phase_id === phase).map((each) => each.id);
  check(
    'the same redraw sent again while the first is open: it waits, then `done`; one phase, one line',
    waited &&
      b.value?.answer === 'done' &&
      same(b.value.pools.map((each) => each.id).sort(), made.sort()) &&
      made.length === 2 &&
      same(
        phases.filter((each) => each.round === 1).map((each) => each.id),
        [phase],
      ) &&
      lines?.length === before + 1,
    JSON.stringify({ b, waited, made, lines }),
  );
}

const draw = async (q, w) => {
  const writes = await planOf(q, w, [w.reg.ann, w.reg.ben]);
  const [{ out }] = await q`SELECT public.write_pool_round(${w.r2}, ${null}, 0, ${w.copy},
                                        ${q.json(writes)}, ${q.json({ how: 'balanced' })}) AS out`;
  return out;
};

async function drawAndRedraw(conns) {
  const { watch, check, event } = conns;
  const drawnFirst = await drawWorld(watch, event, 'generate-race-drawn');
  const late = await race(conns, (tx) => draw(tx, drawnFirst), again(drawnFirst, drawnFirst.r1, 1));
  check(
    'round 2 drawn, and round 1 made again at once: the redraw waits, then reads later_round_drawn',
    late.waited && same(late.b.value, { answer: 'later_round_drawn' }),
    JSON.stringify(late),
  );
  const madeFirst = await drawWorld(watch, event, 'generate-race-made');
  const early = await race(conns, again(madeFirst, madeFirst.r1, 1), (sp) => draw(sp, madeFirst));
  check(
    'round 1 made again, and round 2 drawn at once: the draw waits, then reads a round 1 not over',
    early.waited && early.b.value === 'not_over',
    JSON.stringify(early),
  );
}

async function startAndRedraw(conns) {
  const { check } = conns;
  const w = await generated(conns, 'generate-race-start');
  const { b, waited } = await race(
    conns,
    (tx) => tx`UPDATE matches SET status = 'running', started_at = now()
                WHERE phase_id = ${w.r1} AND match_number_label = 'L1-P1-M1'`,
    again(w, w.r1),
  );
  check(
    "a pad's Start not committed yet, and round 1 made again: the redraw waits, then counts it",
    waited && same(b.value, { answer: 'count_changed', fought: 1 }),
    JSON.stringify(b),
  );
}

/** One crossing: the redraw waited, both went through, and the two Pools stand. */
async function bothPass(conns, what, w, { lock, rest, second }) {
  const { a, b, waited } = await crossed(conns, lock, rest, second ?? again(w, w.r1));
  const rows = (await layout(conns.watch, w)).filter((row) => row.startsWith('1 '));
  conns.check(
    `${what}, and round 1 made again: the redraw waits, both go through, no deadlock`,
    waited && !a.refused && b.value?.answer === 'done' && rows.length === 2,
    JSON.stringify({ waited, a, b, rows }),
  );
  return { a, b };
}

async function rulesAndRedraw(conns) {
  const w = await generated(conns, 'generate-race-rules');
  await bothPass(conns, 'the rules saved', w, {
    lock: (
      tx,
    ) => tx`UPDATE tournaments SET ruleset_config = '{"matchFormat": {"pointCap": 9}}'::jsonb
                      WHERE id = ${w.id}`,
    rest: (tx) => tx`SELECT public.stamp_match_rules(${w.id})`,
  });
}

async function teamsAndRedraw(conns) {
  const w = await generated(conns, 'generate-race-teams', { kind: 'team' });
  const renamed = [
    { id: w.reg.dan, name: 'Dan the Second' },
    { id: w.reg.ann, name: 'Ann the Second' },
  ];
  await bothPass(conns, 'a list of teams saved', w, {
    lock: (tx) => tx`SELECT 1 FROM tournaments WHERE id = ${w.id} FOR UPDATE`,
    rest: (tx) => tx`SELECT * FROM public.save_teams(${w.id}, ${tx.json(renamed)}) AS t(id)`,
  });
}

async function reserveAndRedraw(conns) {
  const { watch } = conns;
  const w = await generated(conns, 'generate-race-reserve');
  await watch`DELETE FROM pool_members WHERE registration_id = ${w.reg.dan}`;
  const { a } = await bothPass(conns, "a reserve takes Ann's seat", w, {
    lock: (tx) => tx`SELECT 1 FROM phases WHERE id = ${w.r1} FOR NO KEY UPDATE`,
    rest: async (tx) =>
      (
        await tx`SELECT public.replace_pool_seat(${w.r1}, ${w.reg.ann}, ${w.reg.dan}, ${w.copy}) AS out`
      )[0].out,
  });
  conns.check("a reserve takes Ann's seat: written first", a.value === 'done', JSON.stringify(a));
}

/** Round 2 made again, not drawn, from the Pools it has: `write_pool_round` with no draw. */
async function roundTwoAndRedraw(conns) {
  const w = await generated(conns, 'generate-race-round');
  const writes = await planOf(conns.watch, w, []);
  for (const each of writes.pools) delete each.members;
  const { a } = await bothPass(conns, 'the Pools of round 2 written', w, {
    lock: (tx) =>
      tx`SELECT pg_advisory_xact_lock(hashtextextended('pool_rounds:' || ${w.id}::text, 0))`,
    rest: async (tx) =>
      (
        await tx`SELECT public.write_pool_round(${w.r2}, ${null}, 0, ${w.copy}, ${tx.json(writes)},
                                                NULL) AS out`
      )[0].out,
  });
  conns.check('the Pools of round 2: written first', a.value === 'done', JSON.stringify(a));
}

/** Two bouts of round 1, the later id written first: read in the table's order, they come out of id order. */
async function boutsInIdOrder(conns) {
  const { watch } = conns;
  const w = await generated(conns, 'generate-race-bouts');
  await watch`DELETE FROM matches WHERE phase_id = ${w.r1}`;
  const [low, high] = ['1', '2'].map((n) => `ca5c0000-0000-4000-8000-00000000830${n}`);
  for (const id of [high, low])
    await watch`INSERT INTO matches (id, phase_id, match_rules_id) VALUES (${id}, ${w.r1}, ${w.copy})`;
  const share = (id) => (tx) => tx`SELECT 1 FROM matches WHERE id = ${id} FOR SHARE`;
  await bothPass(conns, 'two bouts locked in id order', w, { lock: share(low), rest: share(high) });
}

/** The seats name the later team id first. */
async function teamsInIdOrder(conns) {
  const w = await generated(conns, 'generate-race-seats', { kind: 'team' });
  const [low, high] = Object.values(w.reg).sort();
  const hold = (id) => (tx) => tx`SELECT 1 FROM teams WHERE id = ${id} FOR UPDATE`;
  await bothPass(conns, 'two teams locked in id order', w, {
    lock: hold(low),
    rest: hold(high),
    second: (sp) => generate(sp, w, [pool(1, [high, low]), pool(2, [])], { replaces: w.r1 }),
  });
}

export async function generatePoolsRaces({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    check,
    event,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await twoPresses(conns);
    await sentAgainWhileOpen(conns);
    await drawAndRedraw(conns);
    await startAndRedraw(conns);
    await rulesAndRedraw(conns);
    await teamsAndRedraw(conns);
    await reserveAndRedraw(conns);
    await roundTwoAndRedraw(conns);
    await boutsInIdOrder(conns);
    await teamsInIdOrder(conns);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
