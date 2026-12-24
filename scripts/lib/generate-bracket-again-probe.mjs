/**
 * A bracket made again, and its history line (migration 0351; rulings 1087, 1088). For
 * `generate-bracket-probe.mjs`; each case is rolled back.
 *
 * The story: Marie makes the bracket again. The database saves it, and its answer is lost: the API cannot
 * know, and sends the same call again, with the same id for the new phase.
 *   - a redraw over one fought bout with its count: the old bracket goes, and one line says who, and how many
 *     bouts went;
 *   - the same call sent twice: `done` twice, and nothing written the second time;
 *   - its id in another Tournament: refused by the key;
 *   - a line that cannot be written stops the redraw.
 */
import { randomUUID } from 'node:crypto';

import {
  bracketWorld,
  drawnWorld,
  fought,
  generate,
  refuseLines,
  same,
  sorted,
  standing,
} from './generate-bracket-kit.mjs';
import { failing } from './generate-pools-probe.mjs';
import { rolledBackCase, USER } from './lineup-write-kit.mjs';

/** The history line of a redraw of `w`: the fields the API wrote before 0351. */
const isTheLine = (line, w, actor) =>
  line.actor_user_id === actor &&
  same(
    [line.action, line.entity_type, line.entity_id],
    ['phase.bracket_regenerated', 'phase', w.old],
  ) &&
  same(
    sorted(line.payload_json),
    sorted({ tournamentId: w.id, matchCount: 3, playedMatchCount: 2 }),
  );

/** A redraw over one fought bout, its count named; a voided one was played too. One check. */
const redraw = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a redraw with the count of its fought bout: the old bracket goes whole, and one line says who',
    async (tx) => {
      const w = await drawnWorld(tx, conns.event, 'bracket-again');
      await fought(tx, w);
      await tx`UPDATE matches SET status = 'voided' WHERE id = ${w.bouts[1]}`;
      const phase = randomUUID();
      const answer = await generate(tx, w, { replaces: w.old, discard: 1, phase, actor: USER });
      return { answer, w, phase, rows: JSON.parse(await standing(tx, w)) };
    },
    ({ answer, w, phase, rows }) =>
      same(answer, { answer: 'done' }) &&
      rows.lines?.length === 1 &&
      isTheLine(rows.lines[0], w, USER) &&
      rows.phases.length === 1 &&
      rows.phases[0].id === phase &&
      rows.bouts.every((bout) => bout.status === 'scheduled' && bout.lice_id === null) &&
      rows.referees === null &&
      rows.requests === null,
  );

/** The same call twice: a first press by nobody named, and a redraw. One check each. */
async function sentTwice(conns) {
  const cases = [
    ['a first press', bracketWorld, () => ({}), 0],
    ['a redraw', drawnWorld, (w) => ({ replaces: w.old }), 1],
  ];
  for (const [what, make, ask, lines] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what} sent twice: done twice, the same rows, ${lines} history line`,
      async (tx) => {
        const w = await make(tx, conns.event, 'bracket-twice');
        const sent = { ...ask(w), phase: randomUUID() };
        const first = await generate(tx, w, sent);
        const before = await standing(tx, w);
        const second = await generate(tx, w, sent);
        return { first, second, before, after: await standing(tx, w) };
      },
      ({ first, second, before, after }) => {
        const found = JSON.parse(after).lines ?? [];
        return (
          same([first, second], [{ answer: 'done' }, { answer: 'done' }]) &&
          before === after &&
          found.length === lines &&
          found.every((line) => line.actor_user_id === null)
        );
      },
    );
}

/** An id that stands in another Tournament: no `done`, and both keep what they had. One check. */
const idOfAnother = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'an id that stands in another Tournament is refused by the key, and nothing changes',
    async (tx) => {
      const w = await drawnWorld(tx, conns.event, 'bracket-mine');
      const other = await drawnWorld(tx, conns.event, 'bracket-theirs');
      const rows = async () => [await standing(tx, w), await standing(tx, other)];
      const before = await rows();
      const failed = await failing(tx, (sp) =>
        generate(sp, w, { replaces: w.old, phase: other.old }),
      );
      return { failed, before, after: await rows() };
    },
    ({ failed, before, after }) =>
      failed.code === '23505' && failed.message.includes('phases_pkey') && same(before, after),
  );

/** The history refuses the line: the redraw stops, and the old bracket stands. One check. */
const lineRefused = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a history line that cannot be written stops the redraw, and the old bracket stands',
    async (tx) => {
      const w = await drawnWorld(tx, conns.event, 'bracket-no-line');
      await fought(tx, w);
      const before = await standing(tx, w);
      await refuseLines(tx, 'phase.bracket_regenerated');
      const failed = await failing(tx, (sp) => generate(sp, w, { replaces: w.old, discard: 1 }));
      return { failed, before, after: await standing(tx, w) };
    },
    ({ failed, before, after }) =>
      failed.code === '23514' && failed.message.includes('probe_no_line') && before === after,
  );

export async function generateBracketAgainCases(conns) {
  await redraw(conns);
  await sentTwice(conns);
  await idOfAnother(conns);
  await lineRefused(conns);
}
