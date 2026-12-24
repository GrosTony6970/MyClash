/**
 * The races of `generate_bracket` (migration 0351, THE RACES), on two connections, on committed rows. Each
 * race makes its own Tournament; it goes with the seed's Event.
 *
 * Two that queue (`race`: the first call holds its locks, the second is seen waiting):
 *   - two first presses at once: the second waits, then reads `exists`, and one bracket stands. Without
 *     lock 1 both write one. Two redraws at once: the second reads `stale`;
 *   - the same redraw sent again while the first one is still open, its answer lost (ruling 1088): the second
 *     waits, then answers `done`, and one bracket and one history line stand;
 *   - a pad's Start of a bout not committed yet: the redraw waits, then counts it.
 * One that does not wait: while a redraw holds its locks, a pad saves a card on a Pool bout. The card names
 * the Tournament, whose row is held FOR NO KEY UPDATE; held FOR UPDATE, the pad waited (hard rule 3).
 * Those that cross (`crossed`: the other writer takes its FIRST lock, the redraw starts and waits on it, then
 * the other goes on to its next locks). With the locks of 0351 in another order Postgres would end one of
 * the two (40P01):
 *   - a save of the rules (`stamp_match_rules`), a list of teams (`save_teams`), the Pools generated
 *     (`generate_pools`), an Armoury call (`armoury_start_call`), "Delete bracket";
 *   - a referee write over two bouts, which it locks in id order (`write_referee_role`).
 * And the one the header names as a circle: a referee swap (0341) locks the duty, then its bout. Postgres
 * ends one of the two, and the other is whole.
 */
import { randomUUID } from 'node:crypto';

import postgres from 'postgres';

import {
  bracketWorld,
  brackets,
  drawnWorld,
  generate,
  refereeOf,
  same,
  standing,
} from './generate-bracket-kit.mjs';
import { pool } from './generate-pools-kit.mjs';
import { crossed } from './generate-pools-race.mjs';
import { DIRECTOR } from './referee-role-write-table.mjs';
import { race, settle } from './team-kind-race.mjs';

/** The bracket of `w` made again. */
const again = (w) => (q) => generate(q, w, { replaces: w.old });

async function twoPresses(conns) {
  const { watch, check, event } = conns;
  const w = await bracketWorld(watch, event, 'bracket-race-first');
  const first = await race(
    conns,
    (tx) => generate(tx, w),
    (sp) => generate(sp, w),
  );
  check(
    'two first presses at once: the second waits, reads `exists`, and one bracket stands',
    first.waited && same(first.b.value, { answer: 'exists' }) && (await brackets(watch, w)) === 1,
    JSON.stringify({ ...first, n: await brackets(watch, w) }),
  );
  const drawn = await drawnWorld(watch, event, 'bracket-race-again');
  const second = await race(conns, again(drawn), again(drawn));
  check(
    'two redraws at once: the second waits, reads `stale`, and one bracket stands',
    second.waited &&
      same(second.b.value, { answer: 'stale' }) &&
      (await brackets(watch, drawn)) === 1,
    JSON.stringify(second),
  );
}

async function sentAgainWhileOpen(conns) {
  const { watch, check, event } = conns;
  const w = await drawnWorld(watch, event, 'bracket-race-same');
  const call = (q) => generate(q, w, { replaces: w.old, phase });
  const phase = randomUUID();
  const { b, waited } = await race(conns, call, call);
  const { phases, lines } = JSON.parse(await standing(watch, w));
  check(
    'the same redraw sent again while the first is open: it waits, then `done`; one bracket, one line',
    waited &&
      same(b.value, { answer: 'done' }) &&
      same(
        phases.map((each) => each.id),
        [phase],
      ) &&
      lines?.length === 1,
    JSON.stringify({ b, waited, phases, lines }),
  );
}

async function startAndRedraw(conns) {
  const w = await drawnWorld(conns.watch, conns.event, 'bracket-race-start');
  const { b, waited } = await race(
    conns,
    (tx) => tx`UPDATE matches SET status = 'running', started_at = now() WHERE id = ${w.bouts[0]}`,
    again(w),
  );
  conns.check(
    "a pad's Start not committed yet, and the bracket made again: the redraw waits, then counts it",
    waited && same(b.value, { answer: 'count_changed', fought: 1 }),
    JSON.stringify(b),
  );
}

/** A bout of a Pool of `w`, with one Fighter in it. */
async function poolBout(q, w) {
  const [{ person }] = await q`INSERT INTO persons (event_id, given_name, family_name)
                               VALUES (${w.event}, 'Ann', ${w.slug}) RETURNING id AS person`;
  const [{ ann }] = await q`INSERT INTO registrations (tournament_id, person_id)
                            VALUES (${w.id}, ${person}) RETURNING id AS ann`;
  const [{ phase }] = await q`INSERT INTO phases (tournament_id, type)
                              VALUES (${w.id}, 'pool') RETURNING id AS phase`;
  const [{ bout }] =
    await q`INSERT INTO matches (phase_id, match_rules_id, red_registration_id, status)
            VALUES (${phase}, ${w.copy}, ${ann}, 'running') RETURNING id AS bout`;
  return { ann, bout };
}

/** A pad saves a card and a hit on a Pool bout while a redraw holds its locks: neither waits. */
async function cardWhileDrawing({ watch, check, event, connA, connB }) {
  const w = await drawnWorld(watch, event, 'bracket-race-card');
  const { ann, bout } = await poolBout(watch, w);
  const saved = await connA.begin(async (tx) => {
    await tx`SET LOCAL ROLE service_role`;
    await again(w)(tx);
    return settle(
      connB.begin(async (sp) => {
        await sp`SET LOCAL ROLE service_role`;
        await sp`SET LOCAL lock_timeout = '1s'`;
        await sp`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at)
                 VALUES (gen_random_uuid(), ${bout}, 1, 'no_exchange', now())`;
        await sp`INSERT INTO match_penalties
                        (client_uuid, match_id, tournament_id, registration_id, sequence, card, occurred_at)
                 VALUES (gen_random_uuid(), ${bout}, ${w.id}, ${ann}, 1, 'yellow', now())`;
        return 'saved';
      }),
    );
  });
  check(
    'a card on a Pool bout while the bracket is made again: the pad does not wait',
    saved.value === 'saved',
    JSON.stringify(saved),
  );
}

/** One crossing: the redraw waited, both went through, and one bracket stands. */
async function bothPass(conns, what, w, lock, rest) {
  const { a, b, waited } = await crossed(conns, lock, rest, again(w));
  const n = await brackets(conns.watch, w);
  conns.check(
    `${what}, and the bracket made again: the redraw waits, both go through, no deadlock`,
    waited && !a.refused && b.value?.answer === 'done' && n === 1,
    JSON.stringify({ waited, a, b, n }),
  );
}

async function tournamentWriters(conns) {
  const { watch, event } = conns;
  const drawn = (slug, more) => drawnWorld(watch, event, `bracket-race-${slug}`, more);

  const rules = await drawn('rules');
  await bothPass(
    conns,
    'the rules saved',
    rules,
    (tx) => tx`UPDATE tournaments SET ruleset_config = '{"matchFormat": {"pointCap": 9}}'::jsonb
                WHERE id = ${rules.id}`,
    (tx) => tx`SELECT public.stamp_match_rules(${rules.id})`,
  );

  const teams = await drawn('teams', { kind: 'team' });
  const ids = await teamsIn(watch, teams);
  await bothPass(
    conns,
    'a list of teams saved',
    teams,
    (tx) => tx`SELECT 1 FROM tournaments WHERE id = ${teams.id} FOR UPDATE`,
    (tx) => tx`SELECT * FROM public.save_teams(${teams.id},
                 ${tx.json([{ id: ids[0], name: 'Lyon the Second' }])}) AS t(id)`,
  );

  const pools = await drawn('pools');
  await bothPass(
    conns,
    'the Pools generated',
    pools,
    (tx) =>
      tx`SELECT pg_advisory_xact_lock(hashtextextended('pool_rounds:' || ${pools.id}::text, 0)),
                (SELECT 1 FROM tournaments WHERE id = ${pools.id} FOR SHARE)`,
    (tx) => tx`SELECT public.generate_pools(${pools.id}, NULL, 0, ${pools.copy}, NULL,
                                            '{}'::jsonb, ${tx.json([pool(1, [])])})`,
  );
}

async function armouryAndRedraw(conns) {
  const { watch, event } = conns;
  const armoury = await drawnWorld(watch, event, 'bracket-race-armoury', { kind: 'team' });
  const [red, blue] = await teamsIn(watch, armoury);
  const [bout] = armoury.bouts;
  await watch`UPDATE tournaments SET armoury = ${watch.json([{ name: 'Longsword', count: 2 }])}
               WHERE id = ${armoury.id}`;
  await watch`UPDATE matches SET red_team_id = ${red}, blue_team_id = ${blue} WHERE id = ${bout}`;
  await bothPass(
    conns,
    'an Armoury call',
    armoury,
    (tx) => tx`SELECT 1 FROM tournaments WHERE id = ${armoury.id} FOR SHARE`,
    (tx) => tx`SELECT public.armoury_start_call(${armoury.id}, ${[bout]}::uuid[], false, NULL)`,
  );
}

/** Two teams of a team Tournament. */
async function teamsIn(q, w) {
  const ids = [];
  for (const name of ['Lyon', 'Paris']) {
    const [{ id }] = await q`INSERT INTO teams (tournament_id, name, slug, size)
                             VALUES (${w.id}, ${name}, ${`${w.slug}-${name.toLowerCase()}`}, 3) RETURNING id`;
    ids.push(id);
  }
  return ids;
}

/** "Delete bracket", and the bracket made again: the redraw waits, then finds it gone. */
async function deleteAndRedraw(conns) {
  const w = await drawnWorld(conns.watch, conns.event, 'bracket-race-delete');
  const { b, waited } = await race(
    conns,
    (tx) => tx`DELETE FROM phases WHERE id = ${w.old}`,
    again(w),
  );
  conns.check(
    '"Delete bracket", and the bracket made again: the redraw waits, then reads `stale`',
    waited && same(b.value, { answer: 'stale' }) && (await brackets(conns.watch, w)) === 0,
    JSON.stringify(b),
  );
}

/**
 * Two bouts of the old bracket, the later id written first: read in the table's order, they come out of id
 * order. The referee write locks both in id order.
 */
async function refereeAndRedraw(conns) {
  const { watch, event } = conns;
  const w = await drawnWorld(watch, event, 'bracket-race-referee');
  await watch`DELETE FROM matches WHERE phase_id = ${w.old}`;
  const [low, high] = [randomUUID(), randomUUID()].sort();
  for (const id of [high, low])
    await watch`INSERT INTO matches (id, phase_id, match_rules_id) VALUES (${id}, ${w.old}, ${w.copy})`;
  const [{ person }] =
    await watch`INSERT INTO global_persons (slug, display_name, given_name, family_name)
                VALUES ('ref-bracket-race', 'Ref', 'Ref', 'Race') RETURNING id AS person`;
  await bothPass(
    conns,
    'a referee put on two bouts',
    w,
    (tx) => tx`SELECT 1 FROM matches WHERE id = ${low} FOR SHARE`,
    async (tx) => {
      const [{ said }] =
        await tx`SELECT public.write_referee_role(${event}, ${DIRECTOR}, '{}'::text[], NULL,
                          ${[low, high]}::uuid[], true, ${person}, NULL, NULL, '[]'::jsonb) AS said`;
      if (said !== 'done') throw new Error(`the referee write answered ${said}`);
    },
  );
}

/** The circle that 0351 names: Postgres ends the swap or the redraw, and what is left is whole. */
async function swapAndRedraw(conns) {
  const { watch, check, event } = conns;
  const w = await drawnWorld(watch, event, 'bracket-race-swap');
  const { duty } = await refereeOf(watch, w, w.bouts[0]);
  const { a, b, waited } = await crossed(
    conns,
    (tx) => tx`SELECT 1 FROM referee_assignments WHERE id = ${duty} FOR UPDATE`,
    (tx) => tx`SELECT 1 FROM matches WHERE id = ${w.bouts[0]} FOR KEY SHARE`,
    again(w),
  );
  const [row] = await watch`SELECT id FROM phases WHERE tournament_id = ${w.id}`;
  const redrawn = b.value?.answer === 'done';
  check(
    'a referee swap, and the bracket made again: one of the two ends 40P01, and one bracket stands',
    waited &&
      [a.code, b.code].filter((code) => code === '40P01').length === 1 &&
      (await brackets(watch, w)) === 1 &&
      (row.id === w.old) === !redrawn,
    JSON.stringify({ a, b, waited }),
  );
}

export async function generateBracketRaces({ databaseUrl, watch, check, event }) {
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
    await startAndRedraw(conns);
    await cardWhileDrawing(conns);
    await tournamentWriters(conns);
    await armouryAndRedraw(conns);
    await deleteAndRedraw(conns);
    await refereeAndRedraw(conns);
    await swapAndRedraw(conns);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
