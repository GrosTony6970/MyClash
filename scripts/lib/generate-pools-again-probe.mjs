/**
 * The Pools made again, their history line, and the same call sent twice (migration 0352, ruling 1088). For
 * `generate-pools-probe.mjs`; each case is rolled back.
 *
 * The story: Marie makes the Pools again. The database saves them, and the answer is lost: the API cannot
 * know, and sends the same call again, with the same id for the new phase.
 *   - a redraw over one fought bout: one line says who, and how many bouts went;
 *   - the same call sent twice: `done` twice with the same Pools, and nothing written the second time;
 *   - its id in another Tournament: refused by the key;
 *   - a line that cannot be written stops the redraw.
 */
import { randomUUID } from 'node:crypto';

import { refuseLines, same, sorted } from './generate-bracket-kit.mjs';
import { generate, standing, twoPools } from './generate-pools-kit.mjs';
import { failing } from './generate-pools-probe.mjs';
import { rolledBackCase, USER } from './lineup-write-kit.mjs';
import { drawWorld } from './pool-round-draw-world.mjs';

/** One check: `drawWorld`'s round 1 holds one bout, completed; here two more, one of them voided. */
const line = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'the Pools made again: one history line says who, how many bouts went and how many were played',
    async (tx) => {
      const w = await drawWorld(tx, conns.event, 'pools-line');
      for (const status of ['scheduled', 'voided'])
        await tx`INSERT INTO matches (phase_id, match_rules_id, status)
                 VALUES (${w.r1}, ${w.copy}, ${status})`;
      await generate(tx, w, twoPools(w), { replaces: w.r1, discard: 1, actor: USER });
      return { w, lines: JSON.parse(await standing(tx, w)).lines };
    },
    ({ w, lines }) =>
      lines?.length === 1 &&
      same(
        [lines[0].actor_user_id, lines[0].action, lines[0].entity_type, lines[0].entity_id],
        [USER, 'phase.pools_regenerated', 'phase', w.r1],
      ) &&
      same(
        sorted(lines[0].payload_json),
        sorted({ tournamentId: w.id, matchCount: 3, playedMatchCount: 2 }),
      ),
  );

/** The same call twice: a first press and a redraw, for Fighters and for teams. One check each. */
async function sentTwice(conns) {
  const cases = [
    ['a first press', 'individual', false, 0],
    ['a redraw', 'individual', true, 1],
    ['a redraw for teams', 'team', true, 1],
  ];
  for (const [what, kind, again, lines] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what} sent twice: done twice with the same Pools, the same rows, ${lines} history line`,
      async (tx) => {
        const w = await drawWorld(tx, conns.event, 'pools-twice', { kind });
        if (!again) await tx`DELETE FROM phases WHERE tournament_id = ${w.id}`;
        const sent = { phase: randomUUID(), ...(again ? { replaces: w.r1, discard: 1 } : {}) };
        const first = await generate(tx, w, twoPools(w), sent);
        const before = await standing(tx, w);
        const second = await generate(tx, w, twoPools(w), sent);
        return { first, second, before, after: await standing(tx, w) };
      },
      ({ first, second, before, after }) => {
        const found = JSON.parse(after).lines ?? [];
        return (
          first.answer === 'done' &&
          same(
            first.pools.map((each) => [each.name, each.matchCount]),
            [
              ['Pool 1', 1],
              ['Pool 2', 1],
            ],
          ) &&
          same(first, second) &&
          before === after &&
          found.length === lines &&
          found.every((each) => each.actor_user_id === null)
        );
      },
    );
}

/** One check. */
const idOfAnother = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'the Pools under an id that stands in another Tournament: refused by the key, nothing changes',
    async (tx) => {
      const w = await drawWorld(tx, conns.event, 'pools-mine');
      const other = await drawWorld(tx, conns.event, 'pools-theirs');
      const rows = async () => [await standing(tx, w), await standing(tx, other)];
      const before = await rows();
      const failed = await failing(tx, (sp) =>
        generate(sp, w, twoPools(w), { replaces: w.r1, discard: 1, phase: other.r1 }),
      );
      return { failed, before, after: await rows() };
    },
    ({ failed, before, after }) =>
      failed.code === '23505' && failed.message.includes('phases_pkey') && same(before, after),
  );

/** One check. */
const lineRefused = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a history line that cannot be written stops the redraw, and the old Pools stand',
    async (tx) => {
      const w = await drawWorld(tx, conns.event, 'pools-no-line');
      const before = await standing(tx, w);
      await refuseLines(tx, 'phase.pools_regenerated');
      const failed = await failing(tx, (sp) =>
        generate(sp, w, twoPools(w), { replaces: w.r1, discard: 1 }),
      );
      return { failed, before, after: await standing(tx, w) };
    },
    ({ failed, before, after }) =>
      failed.code === '23514' && failed.message.includes('probe_no_line') && before === after,
  );

export async function generatePoolsAgainCases(conns) {
  await line(conns);
  await sentTwice(conns);
  await idOfAnother(conns);
  await lineRefused(conns);
}
