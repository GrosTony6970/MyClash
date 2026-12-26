/**
 * The planner's save (migration 0356, `save_programme`). Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay.
 *
 * The story: the Event has Registration (no typed name) and Pools. The planner read them, then:
 *   - nobody changed them: 'saved', the bars are the ones sent, and another Event's bar stays;
 *   - somebody added a bar, moved one or deleted one: 'changed', and nothing is written;
 *   - a bar sent under the id of another Event's bar: that bar is left as it is;
 *   - the web roles may not call it.
 * Each case is rolled back. Then on committed rows, two saves at once from the same read: the second
 * waits, then answers 'changed', and the bars are the first one's.
 */
import postgres from 'postgres';

import { rolledBack, said } from './lineup-write-kit.mjs';
import { attempt } from './ruleset-pair-probe.mjs';
import { race } from './team-kind-race.mjs';

const REGISTRATION = '5a7e0000-0000-4000-8000-000000000001';
const POOLS = '5a7e0000-0000-4000-8000-000000000002';
const LUNCH = '5a7e0000-0000-4000-8000-000000000003';
const ELSEWHERE = '5a7e0000-0000-4000-8000-000000000009';

const bar = (id, sort_order, start_time, end_time, over = {}) => ({
  id,
  day_index: 0,
  sort_order,
  block_type: 'admin',
  label: null,
  name_kind: 'registration',
  competition_id: null,
  competition_phase: null,
  competition_round: 1,
  workshop_id: null,
  lice_count: 0,
  start_time,
  end_time,
  color_hex: null,
  ...over,
});
/** What the planner read. */
const SEEN = [
  bar(REGISTRATION, 0, '08:00', '09:00'),
  bar(POOLS, 1, '09:00', '12:00', { label: 'Pools', name_kind: null, color_hex: '#336699' }),
];
/** What it saves: Pools an hour longer, Lunch added, Registration gone. */
const SENT = [
  { ...SEEN[1], sort_order: 0, end_time: '13:00' },
  bar(LUNCH, 1, '13:00', '14:00', { block_type: 'break', name_kind: 'lunch' }),
];

const save = async (q, event, seen, bars) =>
  (await q`SELECT public.save_programme(${event}, ${q.json(seen)}, ${q.json(bars)}) AS out`)[0].out;

const put = (q, event, rows) =>
  q`INSERT INTO event_programme_blocks ${q(rows.map((row) => ({ ...row, event_id: event })))}`;

const barsOf = async (q, event) =>
  (
    await q`SELECT id, to_char(start_time, 'HH24:MI') AS "from", to_char(end_time, 'HH24:MI') AS "to"
             FROM event_programme_blocks WHERE event_id = ${event} ORDER BY sort_order, id`
  ).map((row) => `${row.id.slice(-1)} ${row.from}-${row.to}`);

/** The Event with the bars the planner read, and another Event with one. */
async function world(q, event) {
  const [{ other }] = await q`SELECT id AS other FROM events WHERE id <> ${event} LIMIT 1`;
  await q`DELETE FROM event_programme_blocks WHERE event_id IN (${event}, ${other})`;
  await put(q, event, SEEN);
  await put(q, other, [bar(ELSEWHERE, 0, '10:00', '11:00')]);
  return other;
}

async function untouched({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const other = await world(tx, event);
    const answer = await save(tx, event, SEEN, SENT);
    return { answer, bars: await barsOf(tx, event), elsewhere: await barsOf(tx, other) };
  });
  const v = result.value;
  check(
    'the bars are still the ones read: saved, the bars are the ones sent, another Event keeps its own',
    v?.answer === 'saved' &&
      v.bars.join() === '2 09:00-13:00,3 13:00-14:00' &&
      v.elsewhere.join() === '9 10:00-11:00',
    said(result),
  );
}

const CHANGES = {
  'a bar was added': (q, event) => put(q, event, [bar(LUNCH, 5, '12:00', '13:00')]),
  'a bar was moved': (q) =>
    q`UPDATE event_programme_blocks SET start_time = '09:30' WHERE id = ${POOLS}`,
  'a bar got a name': (q) =>
    q`UPDATE event_programme_blocks SET label = 'Gear check' WHERE id = ${REGISTRATION}`,
  'a bar was deleted': (q) => q`DELETE FROM event_programme_blocks WHERE id = ${REGISTRATION}`,
};

async function changed({ watch, check, event }) {
  for (const [what, change] of Object.entries(CHANGES)) {
    const result = await rolledBack(watch, async (tx) => {
      await world(tx, event);
      await change(tx, event);
      const before = await barsOf(tx, event);
      const answer = await save(tx, event, SEEN, SENT);
      return { answer, before, after: await barsOf(tx, event) };
    });
    const v = result.value;
    check(
      `${what} since: changed, and nothing is written`,
      v?.answer === 'changed' && v.before.join() === v.after.join(),
      said(result),
    );
  }
}

async function foreignId({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const other = await world(tx, event);
    await save(tx, event, SEEN, [...SENT, bar(ELSEWHERE, 2, '15:00', '16:00')]);
    return { bars: await barsOf(tx, event), elsewhere: await barsOf(tx, other) };
  });
  const v = result.value;
  check(
    "a bar sent under another Event's id leaves that bar where it is",
    v?.bars.length === 2 && v.elsewhere.join() === '9 10:00-11:00',
    said(result),
  );
}

async function grants({ watch, check, event }) {
  const result = await rolledBack(watch, async (tx) => {
    const call = (sp) => save(sp, event, [], []);
    const codes = [];
    for (const role of ['anon', 'authenticated']) codes.push((await attempt(tx, role, call))?.code);
    return codes;
  });
  check(
    'the web roles may not save a programme',
    result.value?.join() === '42501,42501',
    said(result),
  );
}

/** Committed: two organisers save at once, from the same read. Three checks. */
async function twoSaves({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await world(watch, event);
    const { b, waited } = await race(
      conns,
      (tx) => save(tx, event, SEEN, SENT),
      (sp) => save(sp, event, SEEN, [SEEN[0]]),
    );
    check('two saves at once: the second waits', waited, 'not blocked');
    check(
      'two saves at once: the second answers changed',
      b?.value === 'changed',
      JSON.stringify(b),
    );
    const bars = await barsOf(watch, event);
    check(
      "two saves at once: the bars are the first one's",
      bars.join() === '2 09:00-13:00,3 13:00-14:00',
      bars.join(),
    );
  } finally {
    await watch`DELETE FROM event_programme_blocks WHERE id IN (${REGISTRATION}, ${POOLS}, ${LUNCH}, ${ELSEWHERE})`;
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function saveProgrammeCases(conns) {
  await untouched(conns);
  await changed(conns);
  await foreignId(conns);
  await grants(conns);
  await twoSaves(conns);
}
