/**
 * Undo and Redo of the day's plan (migration 0357, `apply_schedule_change`). Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: Alice drops bout C at 10:00. Bouts A and B move down, and the coloured Lunch bar goes. The
 * change is stored as four rows, each with where it was and where it is. Then:
 *   - Undo puts back all four, Lunch under its own id and in its colour; Redo does it all again;
 *   - somebody moved one of them since: `changed`, its row is named, nothing is written;
 *   - bout B has started: it stays and is named, the others go back;
 *   - a bout, a piste, a Tournament or a Workshop is no longer there: `gone`, nothing is written;
 *   - another person, another Event, a second press: no such change, nothing is written;
 *   - the web roles may not call the function (the table is the RLS probe's).
 * Each case is rolled back. Then on committed rows, two presses at once: the second waits, and finds the
 * change undone already.
 */
import postgres from 'postgres';

import { rolledBack, said } from './lineup-write-kit.mjs';
import { attempt } from './ruleset-pair-probe.mjs';
import { race } from './team-kind-race.mjs';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const id = (n) => `0357c000-0000-4000-8000-00000000000${n}`;
const [A, B, C, LUNCH, CHANGE, PISTE, OTHER_PISTE] = [1, 2, 3, 4, 5, 6, 7].map(id);
const at = (time) => `2026-10-01T${time}:00+00:00`;

const place = (time, over = {}) => ({
  lice_id: PISTE,
  scheduled_at: at(time),
  planned_duration_override_minutes: null,
  pinned: false,
  ...over,
});
/** What the change did: C from the other piste to 10:00, A and B ten minutes down. */
const BOUTS = [
  { id: A, from: place('10:00'), to: place('10:10') },
  { id: B, from: place('10:10'), to: place('10:20') },
  { id: C, from: place('15:00', { lice_id: OTHER_PISTE }), to: place('10:00', { pinned: true }) },
];
const LUNCH_BAR = {
  day_index: 0,
  sort_order: 3,
  block_type: 'break',
  label: 'Lunch in the yard',
  name_kind: null,
  competition_id: null,
  competition_phase: null,
  competition_round: 1,
  workshop_id: null,
  lice_count: 0,
  start_time: '12:00:00',
  end_time: '13:00:00',
  color_hex: '#336699',
  generated_at: '2026-09-30T08:00:00.123456+00:00',
};
const BARS = [{ id: LUNCH, from: LUNCH_BAR, to: null }];

const apply = async (q, event, { user = ALICE, redo = false } = {}) =>
  (await q`SELECT public.apply_schedule_change(${CHANGE}, ${event}, ${user}, ${redo}) AS out`)[0]
    .out;

/** The plan as four words: each bout's piste and time, then Lunch. */
async function plan(q) {
  const bouts = await q`
    SELECT right(id::text, 1) AS n, right(lice_id::text, 1) AS piste, pinned,
           to_char(scheduled_at AT TIME ZONE 'UTC', 'HH24:MI') AS time
      FROM matches WHERE id IN (${A}, ${B}, ${C}) ORDER BY id`;
  const bars = await q`
    SELECT label, color_hex, start_time::text AS start, generated_at IS NOT NULL AS made
      FROM event_programme_blocks WHERE id = ${LUNCH}`;
  return [
    ...bouts.map((b) => `${b.n}@${b.piste}/${b.time}${b.pinned ? '!' : ''}`),
    ...bars.map((b) => `${b.label} ${b.color_hex} ${b.start} ${b.made}`),
  ].join(', ');
}
const BEFORE = '1@6/10:00, 2@6/10:10, 3@7/15:00, Lunch in the yard #336699 12:00:00 true';
const AFTER = '1@6/10:10, 2@6/10:20, 3@6/10:00!';

/** The Event as the change left it, with the change on Alice's list. */
async function world(q, event, { bars = BARS } = {}) {
  await q`INSERT INTO lices (id, event_id, name) VALUES (${PISTE}, ${event}, 'Undo 1'),
                                                        (${OTHER_PISTE}, ${event}, 'Undo 2')`;
  const [{ tournament }] = await q`
    INSERT INTO tournaments (event_id, slug, name, status)
    VALUES (${event}, 'undo-probe', 'Undo probe', 'draft') RETURNING id AS tournament`;
  const [{ copy }] = await q`SELECT public.stamp_match_rules(${tournament}) AS copy`;
  const [{ phase }] = await q`
    INSERT INTO phases (tournament_id, type) VALUES (${tournament}, 'pool') RETURNING id AS phase`;
  for (const { id: bout, to } of BOUTS)
    await q`INSERT INTO matches (id, phase_id, match_rules_id, lice_id, scheduled_at, pinned)
            VALUES (${bout}, ${phase}, ${copy}, ${to.lice_id}, ${to.scheduled_at}, ${to.pinned})`;
  await q`INSERT INTO schedule_changes (id, event_id, user_id, kind, bars, bouts)
          VALUES (${CHANGE}, ${event}, ${ALICE}, 'move', ${q.json(bars)}, ${q.json(BOUTS)})`;
  return tournament;
}

const changesLeft = async (q) =>
  Number((await q`SELECT count(*) AS n FROM schedule_changes WHERE id = ${CHANGE}`)[0].n);

async function thereAndBack({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    await world(tx, event);
    const undone = await apply(tx, event);
    const back = await plan(tx);
    const twice = await apply(tx, event);
    const redone = await apply(tx, event, { redo: true });
    const again = await plan(tx);
    const undoneAgain = await apply(tx, event);
    return { undone, back, twice, redone, again, undoneAgain, last: await plan(tx) };
  });
  const v = result.value;
  check(
    'Undo puts back every bout, and the bar as it was',
    v?.undone?.answer === 'done' && v.undone.kept.length === 0 && v.back === BEFORE,
    said(result),
  );
  check('a second Undo of the same change does nothing', v?.twice === null, said(result));
  check(
    'Redo does the whole change again',
    v?.redone?.answer === 'done' && v.again === AFTER,
    said(result),
  );
  check(
    'a change done again can be undone again',
    v?.undoneAgain?.answer === 'done' && v.last === BEFORE,
    said(result),
  );
}

async function barAdded({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    await world(tx, event, { bars: [{ id: LUNCH, from: null, to: LUNCH_BAR }] });
    await tx`INSERT INTO event_programme_blocks ${tx({ ...LUNCH_BAR, id: LUNCH, event_id: event })}`;
    const answer = await apply(tx, event);
    return { answer, plan: await plan(tx) };
  });
  check(
    'Undo takes away a bar that the change added',
    result.value?.answer?.answer === 'done' &&
      result.value.plan === BEFORE.split(', ').slice(0, 3).join(', '),
    said(result),
  );
}

async function barEdited({ watch, check, event }) {
  const RED = { ...LUNCH_BAR, color_hex: '#cc0000', start_time: '12:30:00' };
  const edited = (rename) =>
    rolledBack(watch, async (tx) => {
      await world(tx, event, { bars: [{ id: LUNCH, from: LUNCH_BAR, to: RED }] });
      await tx`INSERT INTO event_programme_blocks ${tx({ ...RED, id: LUNCH, event_id: event })}`;
      if (rename) await tx`UPDATE event_programme_blocks SET label = 'Repas' WHERE id = ${LUNCH}`;
      const answer = await apply(tx, event);
      return { answer, plan: await plan(tx) };
    });
  const alone = await edited(false);
  check(
    'Undo gives a bar its colour and its hours back',
    alone.value?.answer?.answer === 'done' && alone.value.plan === BEFORE,
    said(alone),
  );
  const renamed = await edited(true);
  check(
    'somebody renamed that bar since: changed, and the new name stays',
    renamed.value?.answer?.answer === 'changed' &&
      renamed.value.answer.bars.join() === LUNCH &&
      renamed.value.plan === `${AFTER}, Repas #cc0000 12:30:00 true`,
    said(renamed),
  );
}

/** A bar of a Tournament or a Workshop deleted since cannot come back. */
async function barOfNothing({ watch, check, event }) {
  const of = {
    Tournament: { block_type: 'competition', competition_id: id(9) },
    Workshop: { block_type: 'workshop', workshop_id: id(9) },
  };
  for (const [what, columns] of Object.entries(of)) {
    const result = await rolledBack(watch, async (tx) => {
      const from = { ...LUNCH_BAR, ...columns };
      await world(tx, event, { bars: [{ id: LUNCH, from, to: null }] });
      return { answer: await apply(tx, event), plan: await plan(tx) };
    });
    check(
      `the ${what} of the bar is no longer there: gone, nothing is written`,
      result.value?.answer?.answer === 'gone' && result.value.plan === AFTER,
      said(result),
    );
  }
}

/** A second tab still shows the older change, and one of its bouts has moved again since, by her hand. */
async function olderPressed({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    await world(tx, event);
    await tx`UPDATE matches SET scheduled_at = ${at('11:00')} WHERE id = ${A}`;
    await tx`INSERT INTO schedule_changes (event_id, user_id, kind, created_at)
             VALUES (${event}, ${ALICE}, 'move', now() + interval '1 minute')`;
    return { answer: await apply(tx, event), left: await changesLeft(tx) };
  });
  check(
    'an older change pressed in a second tab: changed, and it stays on the list',
    result.value?.answer?.answer === 'changed' && result.value.left === 1,
    said(result),
  );
}

// What somebody did since, the answer, and the rows it names.
const SINCE = {
  'a bout was moved': [
    (q) => q`UPDATE matches SET scheduled_at = ${at('11:00')} WHERE id = ${A}`,
    { answer: 'changed', bars: [], bouts: [A] },
  ],
  'a bout was pinned': [
    (q) => q`UPDATE matches SET pinned = true WHERE id = ${B}`,
    { answer: 'changed', bars: [], bouts: [B] },
  ],
  'the bar is there again': [
    (q, event) =>
      q`INSERT INTO event_programme_blocks ${q({ ...LUNCH_BAR, id: LUNCH, event_id: event })}`,
    { answer: 'changed', bars: [LUNCH], bouts: [] },
  ],
  'a bout is no longer there': [(q) => q`DELETE FROM matches WHERE id = ${B}`, { answer: 'gone' }],
  'the piste it came from is no longer there': [
    (q) => q`DELETE FROM lices WHERE id = ${OTHER_PISTE}`,
    { answer: 'gone' },
  ],
};

async function changedSince({ watch, check, event }) {
  for (const [what, [change, expected]] of Object.entries(SINCE)) {
    const result = await rolledBack(watch, async (tx) => {
      await world(tx, event);
      await change(tx, event);
      const before = await plan(tx);
      const answer = await apply(tx, event);
      return { answer, before, after: await plan(tx), left: await changesLeft(tx) };
    });
    const v = result.value;
    const says = Object.entries(expected).every(
      ([key, value]) => JSON.stringify(v?.answer?.[key]) === JSON.stringify(value),
    );
    check(
      `${what} since: ${expected.answer}, nothing is written, the change leaves the list`,
      says && v.before === v.after && v.left === 0,
      said(result),
    );
  }
}

async function started({ watch, check, event }) {
  for (const status of ['running', 'paused', 'completed']) {
    const result = await rolledBack(watch, async (tx) => {
      await world(tx, event);
      await tx`UPDATE matches SET status = ${status} WHERE id = ${B}`;
      const answer = await apply(tx, event);
      return { answer, plan: await plan(tx) };
    });
    const v = result.value;
    check(
      `a ${status} bout stays and is named, the others go back`,
      v?.answer?.answer === 'done' &&
        v.answer.kept.join() === B &&
        v.plan === BEFORE.replace('2@6/10:10', '2@6/10:20'),
      said(result),
    );
  }
}

async function notHers({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    await world(tx, event);
    const answers = [await apply(tx, event, { user: BOB }), await apply(tx, id(9))];
    return { answers, plan: await plan(tx) };
  });
  check(
    "another person's change, or another Event's, is not there to undo",
    result.value?.answers.every((answer) => answer === null) && result.value.plan === AFTER,
    said(result),
  );
}

async function grants({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const codes = [];
    for (const role of ['anon', 'authenticated'])
      codes.push((await attempt(tx, role, (sp) => apply(sp, event)))?.code);
    return codes;
  });
  check(
    'the web roles may not undo a change',
    result.value?.join() === '42501,42501',
    said(result),
  );
}

/** Committed: Undo pressed twice at once. */
async function twoPresses({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  let tournament;
  try {
    tournament = await world(watch, event);
    const press = (q) => apply(q, event);
    const { b, waited } = await race(conns, press, press);
    check('two presses at once: the second waits', waited, 'not blocked');
    check(
      'two presses at once: the second finds it undone',
      b !== undefined && !b.refused && b.value === null,
      JSON.stringify(b),
    );
    const now = await plan(watch);
    check('two presses at once: the plan went back once', now === BEFORE, now);
  } finally {
    await watch`DELETE FROM schedule_changes WHERE id = ${CHANGE}`;
    await watch`DELETE FROM event_programme_blocks WHERE id = ${LUNCH}`;
    if (tournament) await watch`DELETE FROM tournaments WHERE id = ${tournament}`;
    await watch`DELETE FROM lices WHERE id IN (${PISTE}, ${OTHER_PISTE})`;
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function scheduleChangesCases(conns) {
  await thereAndBack(conns);
  await barAdded(conns);
  await barEdited(conns);
  await barOfNothing(conns);
  await olderPressed(conns);
  await changedSince(conns);
  await started(conns);
  await notHers(conns);
  await grants(conns);
  await twoPresses(conns);
}
