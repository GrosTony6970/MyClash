/**
 * Generate Pools writes all the Pools of round 1 or none (migrations 0348 and 0352, `generate_pools`; rulings 1083, 1088).
 * Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: Marie generates the Pools of Ann, Ben, Cleo and Dan, then generates them again. Each case
 * makes its own Tournament under the seed's Event, as the service role (the API's client), rolled back:
 *   - a first press, for Fighters and for teams: every column of the phase, the Pools, the seats and the
 *     bouts, and the answer; a layout with nobody in it;
 *   - a bout of the last Pool that cannot be written: no phase stands, and on a redraw the OLD Pools,
 *     seats, bouts and the correction request that waits on one stay;
 *   - a redraw over one fought bout with its count: the old phase goes, a prepared round 2 takes the
 *     numbers after the new round 1;
 *   - the history line of a redraw, and the same call sent twice (ruling 1088):
 *     `generate-pools-again-probe.mjs`;
 *   - each refusal, with nothing changed, the history included: `stale`, `later_round_drawn`, `count_changed`, a phase that
 *     stands and was not named (23505), a format without Pools;
 *   - `anon` and `authenticated` may not run it.
 * Then the races, on two connections: `generate-pools-race.mjs`.
 */
import { randomUUID } from 'node:crypto';

import { generatePoolsAgainCases } from './generate-pools-again-probe.mjs';
import { generatePoolsRaces } from './generate-pools-race.mjs';
import {
  CONFIG,
  generate,
  layout,
  pool,
  standing,
  twoPools,
  waitingRequest,
} from './generate-pools-kit.mjs';
import { rolledBack, rolledBackCase, said } from './lineup-write-kit.mjs';
import { drawWorld } from './pool-round-draw-world.mjs';

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);
const NOWHERE = '00000000-0000-4000-8000-000000000000';

/** A Tournament with its four entrants and no phase. */
async function fresh(q, event, slug, kind) {
  const w = await drawWorld(q, event, slug, { kind });
  await q`DELETE FROM phases WHERE tournament_id = ${w.id}`;
  return w;
}

/** The outcome of a call that must fail, inside a case: its error; what it left is read after it. */
export const failing = (tx, call) =>
  tx.savepoint(call).then(
    (value) => ({ value }),
    (error) => ({ code: error.code, message: error.message }),
  );

/** Round 1 as stored, each row with every column the call writes; an entrant by its name. */
async function stored(q, w) {
  const name = Object.fromEntries(Object.entries(w.reg).map(([who, id]) => [id, who]));
  const [phase] =
    await q`SELECT id, type, round, sort_order, status, config_json AS config, drawn_at
                            FROM phases WHERE tournament_id = ${w.id}`;
  const seats =
    await q`SELECT p.name AS pool, p.sort_order, p.tier, s.seed, s.registration_id AS reg,
                               s.team_id AS team
                          FROM pools p LEFT JOIN pool_members s ON s.pool_id = p.id
                         WHERE p.phase_id = ${phase.id} ORDER BY p.sort_order, s.seed`;
  const bouts = await q`SELECT m.*, p.name AS pool FROM matches m JOIN pools p ON p.id = m.pool_id
                         WHERE m.phase_id = ${phase.id} ORDER BY m.match_number_label`;
  return {
    phase,
    seats: seats.map((s) => [s.pool, s.sort_order, s.tier, s.seed, name[s.reg], name[s.team]]),
    bouts: bouts.map((m) => ({
      row: [m.pool, m.match_number_label, m.status, m.red_score, m.blue_score],
      reg: [name[m.red_registration_id], name[m.blue_registration_id]],
      team: [name[m.red_team_id], name[m.blue_team_id]],
      ours: m.lice_id === w.lice && m.match_rules_id === w.copy && m.scheduled_at === null,
    })),
  };
}

/** The seats and bouts of `twoPools`, each entrant in the column of its kind. */
const seatsOf = (kind) =>
  [
    ['Pool 1', 0, null, 1, 'ann'],
    ['Pool 1', 0, null, 2, 'ben'],
    ['Pool 2', 1, null, 1, 'cleo'],
    ['Pool 2', 1, null, 2, 'dan'],
  ].map(([p, order, tier, seed, who]) =>
    kind === 'team'
      ? [p, order, tier, seed, undefined, who]
      : [p, order, tier, seed, who, undefined],
  );
const boutOf = (kind, n, sides) => ({
  row: [`Pool ${n}`, `L1-P${n}-M1`, 'scheduled', 0, 0],
  reg: kind === 'team' ? [undefined, undefined] : sides,
  team: kind === 'team' ? sides : [undefined, undefined],
  ours: true,
});

/** A first press. Three checks a kind. */
async function firstPress({ watch, check, event }, kind) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await fresh(tx, event, `generate-${kind}`, kind);
    const sent = randomUUID();
    const answer = await generate(tx, w, twoPools(w), { lice: w.lice, phase: sent });
    const { lines } = JSON.parse(await standing(tx, w));
    const ids = await tx`SELECT p.id FROM pools p JOIN phases ph ON ph.id = p.phase_id
                          WHERE ph.tournament_id = ${w.id} ORDER BY p.sort_order`;
    return { sent, lines, answer, ids: ids.map((row) => row.id), ...(await stored(tx, w)) };
  });
  const v = result.value;
  const what = kind === 'team' ? 'teams' : 'Fighters';
  check(
    `a first press for ${what} makes a pending Pool phase of round 1 with its settings`,
    same(
      [v?.phase.type, v?.phase.round, v?.phase.sort_order, v?.phase.status, v?.phase.drawn_at],
      ['pool', 1, 1, 'pending', null],
    ) && same(Object.entries(v.phase.config).sort(), Object.entries(CONFIG).sort()),
    said(result),
  );
  check(
    `a first press for ${what} seats them in order and writes their bouts, in the columns of the kind`,
    same(v?.seats, seatsOf(kind)) &&
      same(v?.bouts, [boutOf(kind, 1, ['ann', 'ben']), boutOf(kind, 2, ['cleo', 'dan'])]),
    said(result),
  );
  check(
    `a first press for ${what} is under the id sent, answers its Pools in order, and writes no history line`,
    v?.answer.answer === 'done' &&
      v.phase.id === v.sent &&
      v.lines === null &&
      same(
        v.answer.pools.map((p) => [p.id, p.name, p.matchCount]),
        [
          [v.ids[0], 'Pool 1', 1],
          [v.ids[1], 'Pool 2', 1],
        ],
      ),
    said(result),
  );
}

/** A layout with nobody in it, made before anybody is registered. One check. */
const emptyLayout = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a layout with nobody in it: its Pools stand, with no seat and no bout',
    async (tx) => {
      const w = await fresh(tx, conns.event, 'generate-empty', 'individual');
      const answer = await generate(tx, w, [pool(1, []), pool(2, [])]);
      return { answer, rows: await layout(tx, w) };
    },
    ({ answer, rows }) =>
      same(rows, ['1 Pool 1: ', '1 Pool 2: ']) &&
      same(
        answer.pools.map((p) => p.matchCount),
        [0, 0],
      ),
  );

/** `twoPools`, but the last bout names a side that is no id: Pool 1 is written before it fails. */
function brokenPools(w) {
  const pools = twoPools(w);
  pools[1].bouts[0].blue = 'nobody';
  return pools;
}

/** A bout that cannot be written, on a first press and on a redraw. Two checks. */
async function failures(conns) {
  const { check, event } = conns;
  await rolledBackCase(
    conns,
    check,
    'a bout of the last Pool that cannot be written leaves no phase and no Pool',
    async (tx) => {
      const w = await fresh(tx, event, 'generate-fails', 'individual');
      const failed = await failing(tx, (sp) => generate(sp, w, brokenPools(w)));
      return { failed, rows: await standing(tx, w) };
    },
    ({ failed, rows }) => failed.code === '22P02' && JSON.parse(rows).phases === null,
  );
  await rolledBackCase(
    conns,
    check,
    'a redraw that fails leaves the old Pools, seats, bouts and the request that waits on one',
    async (tx) => {
      const w = await drawWorld(tx, event, 'generate-again-fails');
      await waitingRequest(tx, w, event);
      const [{ old }] = await tx`SELECT id AS old FROM pools WHERE phase_id = ${w.r1} LIMIT 1`;
      await tx`INSERT INTO pool_members (pool_id, registration_id, seed) VALUES (${old}, ${w.reg.ann}, 1)`;
      const before = await standing(tx, w);
      const failed = await failing(tx, (sp) =>
        generate(sp, w, brokenPools(w), { replaces: w.r1, discard: 1 }),
      );
      return { failed, before, after: await standing(tx, w) };
    },
    ({ failed, before, after }) => {
      const rows = JSON.parse(before);
      return (
        failed.code === '22P02' &&
        after === before &&
        rows.seats.length === 1 &&
        rows.requests.length === 1
      );
    },
  );
}

/** A redraw over one fought bout, its count named, from 4 Pools to 2. Two checks. */
async function redraw({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await drawWorld(tx, event, 'generate-again', { round3: true });
    await waitingRequest(tx, w, event);
    const answer = await generate(tx, w, twoPools(w), { replaces: w.r1, discard: 1 });
    const rows = JSON.parse(await standing(tx, w));
    return {
      answer,
      old: w.r1,
      phases: rows.phases,
      requests: rows.requests,
      now: await layout(tx, w),
    };
  });
  const v = result.value;
  check(
    'a redraw with the count of its fought bout: the old phase and the request on it are gone',
    v?.answer.answer === 'done' &&
      v.phases.length === 3 &&
      v.phases.every((phase) => phase.id !== v.old) &&
      v.requests === null,
    said(result),
  );
  check(
    'a redraw from 4 Pools to 2: the prepared rounds take the numbers after them, labels included',
    same(v?.now, [
      '1 Pool 1: L1-P1-M1',
      '1 Pool 2: L1-P2-M1',
      '2 Pool 3: L1-P3-M1',
      '3 Pool 4: L1-P4-M1',
    ]),
    said(result),
  );
}

/** Each refusal: what the call answers, and that nothing changed. One check each. */
async function refusals(conns) {
  const { check, event } = conns;
  const drawn = (tx, w) => tx`UPDATE phases SET drawn_at = now() WHERE id = ${w.r2}`;
  const cases = [
    ['a phase that is gone', () => ({ replaces: NOWHERE }), { answer: 'stale' }],
    ['a phase of round 2', (w) => ({ replaces: w.r2 }), { answer: 'stale' }],
    [
      'round 2 drawn',
      (w) => ({ replaces: w.r1, discard: 1 }),
      { answer: 'later_round_drawn' },
      drawn,
    ],
    ['round 2 drawn and no round 1 named', () => ({}), { answer: 'later_round_drawn' }, drawn],
    [
      'one fought bout and a yes that named none',
      (w) => ({ replaces: w.r1 }),
      { answer: 'count_changed', fought: 1 },
    ],
    [
      'one fought bout and a yes that named two',
      (w) => ({ replaces: w.r1, discard: 2 }),
      { answer: 'count_changed', fought: 1 },
    ],
  ];
  for (const [i, [what, ask, wanted, prepare]] of cases.entries())
    await rolledBackCase(
      conns,
      check,
      `${what}: ${wanted.answer}, and nothing changes`,
      async (tx) => {
        const w = await drawWorld(tx, event, `generate-refused-${i}`);
        if (prepare) await prepare(tx, w);
        const before = await standing(tx, w);
        const answer = await generate(tx, w, twoPools(w), ask(w));
        return { answer, before, after: await standing(tx, w) };
      },
      ({ answer, before, after }) => same(answer, wanted) && before === after,
    );
}

/** One check. */
const otherTournament = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a phase of another Tournament is stale, and that Tournament keeps it',
    async (tx) => {
      const w = await drawWorld(tx, conns.event, 'generate-mine');
      const other = await drawWorld(tx, conns.event, 'generate-other');
      const before = await standing(tx, other);
      const answer = await generate(tx, w, twoPools(w), { replaces: other.r1, discard: 1 });
      return { answer, before, after: await standing(tx, other) };
    },
    ({ answer, before, after }) => answer.answer === 'stale' && before === after,
  );

/** What the tables refuse: a phase that stands and was not named, and a format. Two checks. */
async function refusedByTheTables(conns) {
  const { check, event } = conns;
  await rolledBackCase(
    conns,
    check,
    'a phase that stands and was not named: the unique key by its name, and nothing changes',
    async (tx) => {
      const w = await drawWorld(tx, event, 'generate-twice');
      const before = await standing(tx, w);
      const failed = await failing(tx, (sp) => generate(sp, w, twoPools(w)));
      return { failed, before, after: await standing(tx, w) };
    },
    ({ failed, before, after }) =>
      failed.code === '23505' &&
      failed.message.includes('phases_one_pool_phase_per_round') &&
      before === after,
  );
  await rolledBackCase(
    conns,
    check,
    'a format without Pools, saved meanwhile: refused by its name, and no phase stands',
    async (tx) => {
      const w = await fresh(tx, event, 'generate-no-pools', 'individual');
      const format = {
        start: 'none',
        poolRounds: 1,
        cuts: [],
        ranking: 'last-round',
        ending: 'single_elim',
      };
      await tx`UPDATE tournaments SET format_json = ${tx.json(format)} WHERE id = ${w.id}`;
      const failed = await failing(tx, (sp) => generate(sp, w, twoPools(w)));
      return { failed, rows: await standing(tx, w) };
    },
    ({ failed, rows }) =>
      failed.code === '23514' &&
      failed.message.startsWith('phase_not_in_format:') &&
      JSON.parse(rows).phases === null,
  );
}

/** The web roles may not run it: refused at the function's door, not by a table it would read. */
async function closedToTheWebRoles({ watch, check }) {
  for (const role of ['anon', 'authenticated']) {
    const result = await rolledBack(watch, async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      return generate(tx, { id: NOWHERE, copy: NOWHERE }, []);
    });
    check(
      `${role} may not run generate_pools`,
      result.error?.message === 'permission denied for function generate_pools',
      said(result),
    );
  }
}

export async function generatePoolsCases(conns) {
  await firstPress(conns, 'individual');
  await firstPress(conns, 'team');
  await emptyLayout(conns);
  await failures(conns);
  await redraw(conns);
  await generatePoolsAgainCases(conns);
  await refusals(conns);
  await otherTournament(conns);
  await refusedByTheTables(conns);
  await closedToTheWebRoles(conns);
  await generatePoolsRaces(conns);
}
