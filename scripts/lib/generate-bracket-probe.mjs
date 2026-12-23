/**
 * Generate Bracket writes the whole bracket or nothing (migration 0351, `generate_bracket`; ruling 1087).
 * Run by the cascade probe (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: Marie generates the bracket of her Tournament, then generates it again. Each case makes its
 * own Tournament under the seed's Event, as the service role (the API's client), rolled back:
 *   - a first press, for Fighters and for teams, single elimination with a bye and the bronze match, and a
 *     double elimination with a play-in and the reset: every column of the phase, the slots and the bouts,
 *     and the answer. The slots sent are the fixture that the API's own test reads too;
 *   - a slot without one of its keys, or with the generator's names: refused, and nothing stands;
 *   - no slot at all, a type that is no bracket's, settings that are no object: refused on a redraw, and the
 *     OLD bracket stands;
 *   - a slot or a bout that cannot be written: no phase stands, and on a redraw the OLD bracket stays, its
 *     bouts with their times, pistes, referees and the correction request that waits on one;
 *   - a redraw over one fought bout with its count: the old bracket goes, and the answer counts it;
 *   - each refusal, with nothing changed: `stale`, `exists`, `count_changed`, a format without a bracket, a
 *     double elimination for teams;
 *   - `anon` and `authenticated` may not run it.
 * Then the races, on two connections: `generate-bracket-race.mjs`.
 */
import {
  bracketWorld,
  brackets,
  CONFIG,
  DOUBLE,
  drawnWorld,
  fought,
  generate,
  JSON_NULL,
  SINGLE,
  standing,
} from './generate-bracket-kit.mjs';
import { generateBracketRaces } from './generate-bracket-race.mjs';
import { failing } from './generate-pools-probe.mjs';
import { rolledBack, rolledBackCase, said } from './lineup-write-kit.mjs';

const same = (found, wanted) => JSON.stringify(found) === JSON.stringify(wanted);
/** The object without `keys`: what the database makes itself. */
const without = (row, ...keys) =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));
const sorted = (row) => Object.fromEntries(Object.entries(row).sort());
const NOWHERE = '00000000-0000-4000-8000-000000000000';

const NOBODY = {
  registration_a_id: null,
  registration_b_id: null,
  team_a_id: null,
  team_b_id: null,
};
/** A slot's row, every column of it but the ids the database makes. */
const slotRow = (slot) => ({
  round: slot.round,
  position: slot.position,
  source_a_type: slot.sourceAType,
  source_a_ref: slot.sourceARef,
  source_b_type: slot.sourceBType,
  source_b_ref: slot.sourceBRef,
  ...NOBODY,
});
/** The columns a bout of the bracket holds; every other column must be null or the table's default. */
const boutRow = (slot, w) => ({
  at: [slot.round, slot.position],
  match_rules_id: w.copy,
  match_number_label: String(slot.position),
  status: 'scheduled',
  red_score: 0,
  blue_score: 0,
});
/** The defaults of the columns that no bracket bout names (0001 and later). */
const BOUT_DEFAULTS = {
  side_order: 'red_left',
  current_round: 1,
  red_round_wins: 0,
  blue_round_wins: 0,
  awaiting_round_advance: false,
  earlier_rules_ids: [],
};

/** A bout's row with its slot's place, its empty columns left out. */
const heldOf = ({ row, round, position }) => ({
  at: [round, position],
  ...Object.fromEntries(
    Object.entries(
      without(row, 'id', 'phase_id', 'bracket_slot_id', 'created_at', 'updated_at'),
    ).filter(([, value]) => value !== null),
  ),
});

/** The bracket as stored: the phase, its slots and bouts in the order the bracket's read gives them. */
async function stored(q, w) {
  const [phase] = await q`SELECT to_jsonb(p) AS row FROM phases p WHERE p.tournament_id = ${w.id}`;
  const slots = await q`SELECT s.id, to_jsonb(s) AS row FROM bracket_slots s
                         WHERE s.phase_id = ${phase.row.id} ORDER BY s.round`;
  const bouts = await q`SELECT to_jsonb(m) AS row, s.round, s.position
                          FROM matches m JOIN bracket_slots s ON s.id = m.bracket_slot_id
                         WHERE m.phase_id = ${phase.row.id} ORDER BY s.round, s.position`;
  return { phase: phase.row, slots, bouts: bouts.map(heldOf) };
}

/** A first press. Three checks each. */
async function firstPress({ watch, check, event }, what, { kind, type, slots }) {
  const result = await rolledBack(watch, async (tx) => {
    const w = await bracketWorld(tx, event, 'bracket-first', { kind, ending: type });
    const answer = await generate(tx, w, { slots, type });
    return { w, answer, ...(await stored(tx, w)) };
  });
  const v = result.value;
  const bronze = v?.slots[slots.findIndex((slot) => slot.bronze)]?.id;
  check(
    `${what}: a pending phase after the Pools, its settings${bronze ? ' with the bronze slot' : ' and no bronze slot'}`,
    same(
      sorted(without(v?.phase ?? {}, 'id', 'tournament_id', 'created_at', 'config_json')),
      sorted({ type, round: 1, sort_order: 2, status: 'pending', drawn_at: null }),
    ) &&
      same(
        sorted(v.phase.config_json),
        sorted({ ...CONFIG, ...(bronze ? { bronzeSlotId: bronze } : {}) }),
      ),
    said(result),
  );
  check(
    `${what}: every slot as sent, in the order sent, with nobody in it`,
    same(
      v?.slots.map(({ row }) => sorted(without(row, 'id', 'phase_id'))),
      slots.map((slot) => sorted(slotRow(slot))),
    ),
    said(result),
  );
  check(
    `${what}: one bout for each slot that has one, and the answer names the phase`,
    same(
      v?.bouts.map(sorted),
      slots.filter((s) => s.bout).map((s) => sorted({ ...BOUT_DEFAULTS, ...boutRow(s, v.w) })),
    ) &&
      same(sorted(v.answer), {
        answer: 'done',
        phaseId: v.phase.id,
        replaced: { played: 0, matches: 0 },
      }),
    said(result),
  );
}

/** A key that is not there, the generator's names, a boolean that is null. One check each. */
async function keysMissing(conns) {
  const cases = Object.keys(SINGLE[0]).map((key) => [
    `a slot without \`${key}\``,
    SINGLE.map((slot, i) => (i === 2 ? without(slot, key) : slot)),
  ]);
  cases.push(
    [
      'a slot with the names of the generator (homeSource)',
      SINGLE.map(({ sourceARef, sourceBRef, ...slot }) => ({
        ...slot,
        homeSource: sourceARef,
        awaySource: sourceBRef,
      })),
    ],
    ['a slot whose `bout` is null', SINGLE.map((slot) => ({ ...slot, bout: null }))],
    ['a slot whose `bronze` is null', SINGLE.map((slot) => ({ ...slot, bronze: null }))],
  );
  for (const [what, slots] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what} is refused, and no phase stands`,
      async (tx) => {
        const w = await bracketWorld(tx, conns.event, 'bracket-key');
        const failed = await failing(tx, (sp) => generate(sp, w, { slots }));
        return { failed, rows: await standing(tx, w) };
      },
      ({ failed, rows }) => failed.code === 'P0004' && JSON.parse(rows).phases === null,
    );
}

/** A call with nothing to write, on a redraw: the old bracket would go, and an empty one take its place. */
async function nothingSent(conns) {
  const cases = [
    ['an empty list of slots', { slots: [] }],
    ['no list of slots (SQL null)', { slots: null }],
    ['no list of slots (JSON null)', { slots: JSON_NULL }],
    ['the type of a Pool phase', { type: 'pool' }],
    ['no type', { type: null }],
    ['no settings (SQL null)', { config: null }],
    ['no settings (JSON null)', { config: JSON_NULL }],
  ];
  for (const [what, sent] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what} on a redraw is refused, and the old bracket stands`,
      async (tx) => {
        const w = await drawnWorld(tx, conns.event, 'bracket-nothing');
        const before = await standing(tx, w);
        const failed = await failing(tx, (sp) => generate(sp, w, { ...sent, replaces: w.old }));
        return { failed, before, after: await standing(tx, w) };
      },
      ({ failed, before, after }) => failed.code === 'P0004' && before === after,
    );
}

/** What cannot be written, sent on `w`: a slot, after the phase and the slots before it; a bout. */
const BROKEN = [
  [
    'a slot that cannot be written',
    () => ({ slots: SINGLE.map((s, i) => (i === 3 ? { ...s, position: 1 } : s)) }),
    '23505',
  ],
  // The rules of no Tournament: the bouts are refused, after the phase and every slot.
  ['a bout that cannot be written', (w) => ({ w: { ...w, copy: NOWHERE } }), '23514'],
];

/** On a first press and on a redraw. Two checks each. */
async function failures(conns) {
  const { check, event } = conns;
  for (const [what, broken, code] of BROKEN) {
    await rolledBackCase(
      conns,
      check,
      `${what} leaves no phase and no slot`,
      async (tx) => {
        const world = await bracketWorld(tx, event, 'bracket-fails');
        const { w = world, ...sent } = broken(world);
        const failed = await failing(tx, (sp) => generate(sp, w, sent));
        return { failed, rows: await standing(tx, w) };
      },
      ({ failed, rows }) => failed.code === code && JSON.parse(rows).phases === null,
    );
    await rolledBackCase(
      conns,
      check,
      `${what} on a redraw leaves the old bracket, its times, pistes, referees and requests`,
      async (tx) => {
        const world = await drawnWorld(tx, event, 'bracket-again-fails');
        await fought(tx, world);
        const before = await standing(tx, world);
        const { w = world, ...sent } = broken(world);
        const failed = await failing(tx, (sp) =>
          generate(sp, w, { ...sent, replaces: world.old, discard: 1 }),
        );
        return { failed, before, after: await standing(tx, world) };
      },
      ({ failed, before, after }) => {
        const rows = JSON.parse(before);
        return (
          failed.code === code &&
          after === before &&
          rows.slots.length === 4 &&
          rows.bouts.some((bout) => bout.lice_id && bout.scheduled_at) &&
          rows.referees.length === 1 &&
          rows.requests.length === 1
        );
      },
    );
  }
}

/** A redraw over one fought bout, its count named; a voided one was played too. One check. */
const redraw = (conns) =>
  rolledBackCase(
    conns,
    conns.check,
    'a redraw with the count of its fought bout: the old bracket goes whole, and the answer counts it',
    async (tx) => {
      const w = await drawnWorld(tx, conns.event, 'bracket-again');
      await fought(tx, w);
      await tx`UPDATE matches SET status = 'voided' WHERE id = ${w.bouts[1]}`;
      const answer = await generate(tx, w, { replaces: w.old, discard: 1 });
      return { answer, old: w.old, rows: JSON.parse(await standing(tx, w)) };
    },
    ({ answer, old, rows }) =>
      same(sorted(answer.replaced), { matches: 3, played: 2 }) &&
      rows.phases.length === 1 &&
      rows.phases[0].id === answer.phaseId &&
      answer.phaseId !== old &&
      rows.bouts.every((bout) => bout.status === 'scheduled' && bout.lice_id === null) &&
      rows.referees === null &&
      rows.requests === null,
  );

/** Each refusal: what the call answers, and that nothing changed. One check each. */
async function refusals(conns) {
  const poolPhase = async (tx, w) =>
    (await tx`INSERT INTO phases (tournament_id, type) VALUES (${w.id}, 'pool') RETURNING id`)[0]
      .id;
  const otherBracket = async (tx) => (await drawnWorld(tx, conns.event, 'bracket-other')).old;
  const cases = [
    ['a bracket that is gone', () => ({ replaces: NOWHERE }), { answer: 'stale' }],
    [
      'the Pools in place of a bracket',
      async (tx, w) => ({ replaces: await poolPhase(tx, w) }),
      { answer: 'stale' },
    ],
    [
      'the bracket of another Tournament',
      async (tx) => ({ replaces: await otherBracket(tx) }),
      { answer: 'stale' },
    ],
    ['a bracket that stands and was not named', () => ({}), { answer: 'exists' }],
    [
      'one fought bout and a yes that named none',
      (_tx, w) => ({ replaces: w.old }),
      { answer: 'count_changed', fought: 1 },
    ],
    [
      'one fought bout and a yes that named two',
      (_tx, w) => ({ replaces: w.old, discard: 2 }),
      { answer: 'count_changed', fought: 1 },
    ],
  ];
  for (const [what, ask, wanted] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what}: ${wanted.answer}, and nothing changes`,
      async (tx) => {
        const w = await drawnWorld(tx, conns.event, 'bracket-refused');
        await fought(tx, w);
        const sent = await ask(tx, w);
        const before = await standing(tx, w);
        const answer = await generate(tx, w, sent);
        return { answer, before, after: await standing(tx, w) };
      },
      ({ answer, before, after }) => same(answer, wanted) && before === after,
    );
}

/** What the phase trigger refuses, saved after the API read the Tournament. One check each. */
async function refusedByTheTrigger(conns) {
  const cases = [
    ['a format without a bracket', { ending: 'none' }, {}, 'phase_not_in_format:'],
    [
      'a double elimination for teams',
      { kind: 'team' },
      { type: 'double_elim', slots: DOUBLE },
      'phase_fits_entrant_kind:',
    ],
  ];
  for (const [what, more, sent, prefix] of cases)
    await rolledBackCase(
      conns,
      conns.check,
      `${what}, saved meanwhile: refused by its name, and no phase stands`,
      async (tx) => {
        const w = await bracketWorld(tx, conns.event, 'bracket-no-format', more);
        const failed = await failing(tx, (sp) => generate(sp, w, sent));
        return { failed, n: await brackets(tx, w) };
      },
      ({ failed, n }) => failed.code === '23514' && failed.message.startsWith(prefix) && n === 0,
    );
}

/** The web roles may not run it: refused at the function's door, not by a table it would read. */
async function closedToTheWebRoles({ watch, check }) {
  for (const role of ['anon', 'authenticated']) {
    const result = await rolledBack(watch, async (tx) => {
      await tx.unsafe(`SET LOCAL ROLE ${role}`);
      return generate(tx, { id: NOWHERE, copy: NOWHERE });
    });
    check(
      `${role} may not run generate_bracket`,
      result.error?.message === 'permission denied for function generate_bracket',
      said(result),
    );
  }
}

export async function generateBracketCases(conns) {
  const single = { type: 'single_elim', slots: SINGLE };
  await firstPress(conns, 'three Fighters in four places', { kind: 'individual', ...single });
  await firstPress(conns, 'three teams in four places', { kind: 'team', ...single });
  await firstPress(conns, 'five Fighters in a double elimination', {
    kind: 'individual',
    type: 'double_elim',
    slots: DOUBLE,
  });
  await keysMissing(conns);
  await nothingSent(conns);
  await failures(conns);
  await redraw(conns);
  await refusals(conns);
  await refusedByTheTrigger(conns);
  await closedToTheWebRoles(conns);
  await generateBracketRaces(conns);
}
