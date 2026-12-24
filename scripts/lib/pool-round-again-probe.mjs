/**
 * The history line of a pool round's draw, and the same draw sent twice (migration 0353, ruling 1089). Run
 * by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay; each case is rolled back, but the
 * race, whose Tournament goes with the seed's Event.
 *
 * The story: Marie draws round 2 again. The database saves the draw, and the answer is lost: the API cannot
 * know, and sends the same call again, with the same id for this write.
 *   - a first draw, a draw again over one fought bout, and one for teams: one line each, that says who and
 *     what was drawn, and the write's id beside the stored draw;
 *   - the same call sent twice: `done` twice, one set of Pools, and nothing written the second time;
 *   - another id after it, and the id of a draw that another one replaced: `already_drawn`, nothing changes;
 *   - a line that cannot be written stops the draw;
 *   - a preparation writes no line and no id;
 *   - the same call twice at once, on two connections: the second waits, then `done`.
 */
import { randomUUID } from 'node:crypto';

import postgres from 'postgres';

import { refuseLines, same, sorted } from './generate-bracket-kit.mjs';
import { standing } from './generate-pools-kit.mjs';
import { failing } from './generate-pools-probe.mjs';
import { rolledBackCase, USER } from './lineup-write-kit.mjs';
import { drawWorld, planOf, writeRound } from './pool-round-draw-world.mjs';
import { race } from './team-kind-race.mjs';

/** What the API stores of a draw (`DrawRecord`), of Ann and `other`. */
const recordOf = (w, other) => ({
  how: 'balanced',
  keepMetApart: true,
  keepClubsApart: false,
  seed: 7,
  field: [w.reg.ann, w.reg[other]],
  tiePicks: [],
  repeatedBouts: 0,
});

/** Ann and `other` drawn into Pool 5, as one press sends it: the plan, and the rest of the call. */
const pressOf = async (q, w, other, more = {}) => [
  await planOf(q, w, [w.reg.ann, w.reg[other]]),
  { draw: recordOf(w, other), write: randomUUID(), actor: USER, ...more },
];

/** Round 2 drawn with Ann and Ben, their bout fought: what a draw again reads. */
async function drawnAndFought(q, w) {
  const press = await pressOf(q, w, 'ben');
  const answer = await writeRound(q, w, ...press);
  if (answer !== 'done') throw new Error(`the first draw answered ${answer}`);
  await q`UPDATE matches SET status = 'completed' WHERE phase_id = ${w.r2}`;
  // An hour ago: one transaction has one `now()`, and the draw again would get the same time. Read as
  // text: a JS Date would drop the microseconds.
  const [{ seen }] = await q`UPDATE phases SET drawn_at = drawn_at - interval '1 hour'
                              WHERE id = ${w.r2} RETURNING drawn_at::text AS seen`;
  return { seen, discard: 1, first: press[1].write };
}

const linesOf = (rows) => JSON.parse(rows).lines ?? [];
const configOf = (rows, w) => JSON.parse(rows).phases.find(({ id }) => id === w.r2).config_json;
const poolsOf = (rows, w) => JSON.parse(rows).pools.filter((each) => each.phase_id === w.r2);

/**
 * A press sent twice: one draw, one line, and the second answer changes nothing. Three presses, two checks
 * each.
 */
async function sentTwice(conns) {
  const cases = [
    ['a first draw', 'individual', false],
    ['a draw again over a fought bout', 'individual', true],
    ['a draw again over a fought bout, for teams', 'team', true],
  ];
  for (const [i, [what, kind, again]] of cases.entries()) {
    let kept;
    await rolledBackCase(
      conns,
      conns.check,
      `${what}: one history line says who, the round and what was drawn; the id is beside the stored draw`,
      async (tx) => {
        const w = await drawWorld(tx, conns.event, `round-twice-${i}`, { kind });
        const over = again ? await drawnAndFought(tx, w) : {};
        const press = await pressOf(tx, w, 'cleo', over);
        const older = linesOf(await standing(tx, w)).map((line) => line.id);
        const first = await writeRound(tx, w, ...press);
        const before = await standing(tx, w);
        const second = await writeRound(tx, w, ...press);
        kept = { w, first, second, before, after: await standing(tx, w) };
        const lines = linesOf(before).filter((line) => !older.includes(line.id));
        return { w, lines, sent: press[1], config: configOf(before, w) };
      },
      ({ w, lines, sent, config }) =>
        lines.length === 1 &&
        same(
          [lines[0].actor_user_id, lines[0].action, lines[0].entity_type, lines[0].entity_id],
          [USER, 'phase.pool_round_drawn', 'phase', w.r2],
        ) &&
        same(sorted(lines[0].payload_json), sorted({ round: 2, again, ...sent.draw })) &&
        same(sorted(config.draw), sorted(sent.draw)) &&
        config.drawWrite === sent.write,
    );
    conns.check(
      `${what}, sent twice: done twice, one set of Pools, and nothing written the second time`,
      kept?.first === 'done' &&
        kept.second === 'done' &&
        kept.before === kept.after &&
        poolsOf(kept.after, kept.w).length === 1,
      JSON.stringify(kept),
    );
  }
}

/** Not the call that drew the round: refused, and nothing changes. Two checks. */
async function anotherId(conns) {
  const cases = [
    ['another id for the same draw', () => randomUUID()],
    // Sent late: the round was drawn again since.
    ['the id of a draw that another one replaced', (first) => first],
  ];
  for (const [i, [what, idOf]] of cases.entries())
    await rolledBackCase(
      conns,
      conns.check,
      `${what}: already_drawn, and nothing changes`,
      async (tx) => {
        const w = await drawWorld(tx, conns.event, `round-other-${i}`);
        const { first, ...over } = await drawnAndFought(tx, w);
        const [plan, sent] = await pressOf(tx, w, 'cleo', over);
        const drawn = await writeRound(tx, w, plan, sent);
        const before = await standing(tx, w);
        const late = await writeRound(tx, w, plan, { ...sent, write: idOf(first) });
        return { drawn, late, before, after: await standing(tx, w) };
      },
      ({ drawn, late, before, after }) =>
        drawn === 'done' && late === 'already_drawn' && before === after,
    );
}

/** A line that cannot be written, on a first draw and on a draw again. Two checks. */
async function lineRefused(conns) {
  for (const again of [false, true])
    await rolledBackCase(
      conns,
      conns.check,
      `a history line that cannot be written stops a ${again ? 'draw again' : 'first draw'}: nothing changes`,
      async (tx) => {
        const w = await drawWorld(tx, conns.event, `round-no-line-${again}`);
        const press = await pressOf(tx, w, 'cleo', again ? await drawnAndFought(tx, w) : {});
        const before = await standing(tx, w);
        await refuseLines(tx, 'phase.pool_round_drawn');
        const failed = await failing(tx, (sp) => writeRound(sp, w, ...press));
        return { failed, before, after: await standing(tx, w) };
      },
      ({ failed, before, after }) =>
        failed.code === '23514' && failed.message.includes('probe_no_line') && before === after,
    );
}

/** One check. */
const preparation = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a preparation writes its Pools, and no history line and no id',
    async (tx) => {
      const w = await drawWorld(tx, conns.event, 'round-prepared');
      const plan = await planOf(tx, w, []);
      for (const each of plan.pools) {
        delete each.members;
        each.name = 'Pool 5 prepared again';
      }
      const answer = await writeRound(tx, w, plan, { draw: null });
      const rows = await standing(tx, w);
      return { answer, lines: linesOf(rows), config: configOf(rows, w), pools: poolsOf(rows, w) };
    },
    ({ answer, lines, config, pools }) =>
      answer === 'done' &&
      lines.length === 0 &&
      !('draw' in (config ?? {})) &&
      !('drawWrite' in (config ?? {})) &&
      same(
        pools.map((each) => each.name),
        ['Pool 5 prepared again'],
      ),
  );

/** Committed: the first call is still open when the second arrives, its answer lost. One check. */
async function twiceAtOnce({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const w = await drawWorld(watch, event, 'round-race-same');
    const press = await pressOf(watch, w, 'ben');
    const call = (q) => writeRound(q, w, ...press);
    let first;
    const { b, waited } = await race(conns, async (tx) => (first = await call(tx)), call);
    const rows = await standing(watch, w);
    check(
      'the same draw sent again while the first is open: it waits, then `done`; one set of Pools, one line',
      waited &&
        first === 'done' &&
        b.value === 'done' &&
        linesOf(rows).length === 1 &&
        poolsOf(rows, w).length === 1 &&
        configOf(rows, w).drawWrite === press[1].write,
      JSON.stringify({ first, b, waited, lines: linesOf(rows) }),
    );
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function poolRoundAgainCases(conns) {
  await sentTwice(conns);
  await anotherId(conns);
  await lineRefused(conns);
  await preparation(conns);
  await twiceAtOnce(conns);
}
