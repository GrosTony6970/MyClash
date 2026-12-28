/**
 * The table of cases of a Pool's crew writes (migration 0336), with the calls and the reads its named
 * cases share (`referee-role-write-probe.mjs`, which runs both).
 *
 * THE TABLE. Each start (who holds the director's role on the Pool or on its bouts, twelve ways:
 * nobody, one, two, bout rows, both) is taken with each state of the five bouts (all waiting; two
 * started; one paused and one voided; all over) and each write (which bouts, by whom, in whose place,
 * Pool-wide, on a round's waiting bouts or on one bout; for a place of one role, or of two). The
 * answer is compared with a model that knows no row: who holds the role on
 * each live bout, as the screens read it. It must be, on the bouts asked, who was there but those
 * replaced, and the new person; on every other bout, who was there. The other roles of the Pool are
 * the same rows after as before, but the second role of the place: there those replaced are gone from
 * the bouts asked, and nobody else. A voided bout never gets a row, and a Pool written whole, for
 * everybody, holds one row and no bout row. A take-off the same way: a bout
 * that has started keeps who it had.
 */
// The 73xx range of the seed's ids: no other probe uses it.
export const id = (n) => `ca5c0000-0000-4000-8000-0000000073${n}`;
export const POOL = id('01');
export const BOUTS = [1, 2, 3, 4, 5].map((n) => id(`1${n}`));
export const [PAUL, ANNA, MARC, ZOE, LEO] = [1, 2, 3, 4, 5].map((n) => id(`2${n}`));
export const PEOPLE = {
  [PAUL]: 'paul',
  [ANNA]: 'anna',
  [MARC]: 'marc',
  [ZOE]: 'zoe',
  [LEO]: 'leo',
};
export const DIRECTOR = 'arbitre_declarant';
export const TABLE = 'arbitre_table';
export const STARTED = ['running', 'paused', 'completed'];
export const REASONS = [{ code: 'rest', label: 'x' }];

export const onPool = (q, event, person, role = DIRECTOR) =>
  q`INSERT INTO referee_assignments (event_id, person_id, scope_type, pool_id, role, auto_assigned, conflicts_jsonb)
    VALUES (${event}, ${person}, 'pool', ${POOL}, ${role}, true, ${q.json(REASONS)}) RETURNING id`;

/**
 * Another Event of the same club, for one rolled-back case: `person` is on its referee list, and
 * refereed a bout there that is over, told and paid. Nothing written in the first Event may touch it.
 */
export async function elsewhere(tx, event, person) {
  const [other, pool, bout] = [id('02'), id('03'), id('19')];
  await tx`INSERT INTO events (id, organization_id, slug, name, start_date, end_date)
           SELECT ${other}, organization_id, 'role-probe-other', 'Role probe, elsewhere', start_date, end_date
             FROM events WHERE id = ${event}`;
  await tx`INSERT INTO pools (id, phase_id, name, sort_order)
           SELECT ${pool}, phase_id, 'Elsewhere', 74 FROM pools WHERE id = ${POOL}`;
  await tx`INSERT INTO matches (id, phase_id, pool_id, match_rules_id, status)
           SELECT ${bout}, phase_id, ${pool}, match_rules_id, 'completed' FROM matches WHERE id = ${BOUTS[0]}`;
  await tx`INSERT INTO event_referees (event_id, person_id) VALUES (${other}, ${person})`;
  const [duty] =
    await tx`INSERT INTO referee_assignments (event_id, person_id, scope_type, match_id, role, status)
                          VALUES (${other}, ${person}, 'match', ${bout}, ${DIRECTOR}, 'confirmed') RETURNING id`;
  return { event: other, duty: duty.id };
}

/** Every duty of the probe's people, as stored. */
export const dutiesOf = (q) =>
  q`SELECT id, person_id, scope_type, pool_id, match_id, role, status, auto_assigned, conflicts_jsonb AS stored
      FROM referee_assignments WHERE person_id = ANY (${Object.keys(PEOPLE)}::uuid[]) ORDER BY id`;

/** Who holds a role on a bout, as the screens read it: the bout's row, else the Pool's. */
function holdersOn(rows, bout, role = DIRECTOR) {
  const of = (pick) => rows.filter((r) => r.role === role && pick(r)).map((r) => r.person_id);
  const own = of((r) => r.match_id === bout);
  return [...new Set(own.length > 0 ? own : of((r) => r.pool_id === POOL))].sort();
}
export const boardOf = (rows, bouts, role = DIRECTOR) =>
  Object.fromEntries(bouts.map((b) => [b, holdersOn(rows, b, role)]));
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const othersOf = (rows) => rows.filter((r) => r.role !== DIRECTOR);

/** `pool`: a Pool-wide write; `waiting`: about bouts that wait; `others`: the place's other roles. */
export const write = async (
  q,
  event,
  {
    pool = true,
    waiting = pool,
    bouts,
    person,
    others = [],
    replaced = null,
    seen = null,
    reasons = [],
    /** Through a locked board (0365). */
    through = false,
  },
) =>
  (
    await q`SELECT ${q(through ? 'write_referee_role_through_lock' : 'write_referee_role')}(${event}::uuid, ${DIRECTOR}, ${others}::text[],
                                      ${pool ? POOL : null}::uuid, ${bouts}::uuid[], ${waiting}::boolean,
                                      ${person}::uuid, ${replaced}::uuid[], ${seen}::uuid[],
                                      ${q.json(reasons)}) AS said`
  )[0].said;
export const takeOff = async (q, event, rows) =>
  (await q`SELECT take_off_referees(${event}::uuid, ${rows}::uuid[]) AS answer`)[0].answer;

/** The starts: the director's holders on the whole Pool, and on single bouts. */
export const STARTS = {
  nobody: {},
  'Paul on the Pool': { pool: [PAUL] },
  'Paul and Anna on the Pool': { pool: [PAUL, ANNA] },
  'Marc on two bouts': { bouts: { 1: [MARC], 3: [MARC] } },
  'Marc on every bout': { bouts: Object.fromEntries([0, 1, 2, 3, 4].map((n) => [n, [MARC]])) },
  'Paul on every bout': { bouts: Object.fromEntries([0, 1, 2, 3, 4].map((n) => [n, [PAUL]])) },
  'Marc and Anna on two bouts': { bouts: { 0: [MARC, ANNA], 2: [ANNA] } },
  'Paul on the Pool, Marc on two bouts': { pool: [PAUL], bouts: { 1: [MARC], 3: [MARC] } },
  'Paul and Anna on the Pool, Marc on one bout': { pool: [PAUL, ANNA], bouts: { 2: [MARC] } },
  'Paul on the Pool and on one of its bouts': { pool: [PAUL], bouts: { 2: [PAUL] } },
  'Paul and Anna, bout by bout': {
    bouts: Object.fromEntries([0, 1, 2, 3, 4].map((n) => [n, [PAUL, ANNA]])),
  },
  'Paul twice on the Pool': { pool: [PAUL, PAUL] },
};
export const STATES = {
  'all waiting': [],
  'two started': [
    ['completed', 0],
    ['running', 1],
  ],
  'one paused, one voided': [
    ['paused', 0],
    ['voided', 4],
  ],
  'all over': [0, 1, 2, 3, 4].map((n) => ['completed', n]),
};

/** Lays one start and one state, in few round trips: the table runs two thousand of them. */
export async function lay(tx, event, start, state) {
  const statuses = BOUTS.map((_bout, n) => state.find((s) => s[1] === n)?.[0] ?? 'scheduled');
  const bout = (person, n, role) => ({ person, match: BOUTS[n], pool: null, role });
  const pool = (person, role) => ({ person, match: null, pool: POOL, role });
  const rows = [
    ...(start.pool ?? []).map((person) => pool(person, DIRECTOR)),
    ...Object.entries(start.bouts ?? {}).flatMap(([n, people]) =>
      people.map((person) => bout(person, n, DIRECTOR)),
    ),
    // The other roles of the Pool: one on the whole Pool, one on a bout.
    pool(LEO, TABLE),
    bout(ZOE, 0, TABLE),
  ];
  await tx`DELETE FROM referee_assignments WHERE person_id = ANY (${Object.keys(PEOPLE)}::uuid[])`;
  await tx`UPDATE matches m SET status = laid.status
             FROM unnest(${BOUTS}::uuid[], ${statuses}::text[]) AS laid(id, status)
            WHERE m.id = laid.id AND m.status <> laid.status`;
  await tx`INSERT INTO referee_assignments
             (event_id, person_id, scope_type, pool_id, match_id, role, auto_assigned, conflicts_jsonb)
           SELECT ${event}, r.person, CASE WHEN r.pool IS NULL THEN 'match' ELSE 'pool' END, r.pool, r.match,
                  r.role, r.pool IS NOT NULL, ${tx.json(REASONS)}
             FROM jsonb_to_recordset(${tx.json(rows)})
               AS r(person uuid, pool uuid, match uuid, role text)`;
  return dutiesOf(tx);
}

/** The bouts of one laid case, by what the writes may do with them. */
function boutsOf(state) {
  const statusOf = Object.fromEntries(state.map(([status, n]) => [BOUTS[n], status]));
  const live = BOUTS.filter((b) => statusOf[b] !== 'voided');
  const voided = BOUTS.filter((b) => statusOf[b] === 'voided');
  return { live, voided, waiting: live.filter((b) => !STARTED.includes(statusOf[b])) };
}

/** What every write must leave, whatever it was asked. */
function commonFaults(before, after, expected, { live, voided }, table = null) {
  const faults = [];
  const now = boardOf(after, live);
  if (!same(now, expected))
    faults.push(`holds ${JSON.stringify(now)}, not ${JSON.stringify(expected)}`);
  if (table === null) {
    if (!same(othersOf(before), othersOf(after))) faults.push('another role changed');
  } else if (!same(boardOf(after, live, TABLE), table))
    faults.push(`the other role is not ${JSON.stringify(table)}`);
  const onVoided = (rows) => rows.filter((r) => voided.includes(r.match_id)).length;
  if (onVoided(after) > onVoided(before)) faults.push('a voided bout got a row');
  return faults;
}

/** The place's second role: those replaced by name have left it on the bouts asked, nobody else. */
const expectTable = (rows, live, asked, { others, replaced }) =>
  others.length === 0
    ? null
    : Object.fromEntries(
        live.map((bout) => {
          const were = holdersOn(rows, bout, TABLE);
          const gone = asked.includes(bout) ? (replaced ?? []) : [];
          return [bout, were.filter((p) => !gone.includes(p))];
        }),
      );

const expectAfter = (rows, live, asked, { person, replaced }) =>
  Object.fromEntries(
    live.map((bout) => {
      const were = holdersOn(rows, bout);
      if (!asked.includes(bout)) return [bout, were];
      const stay = replaced === null ? [] : were.filter((p) => !replaced.includes(p));
      return [bout, [...new Set([...stay, ...(person ? [person] : [])])].sort()];
    }),
  );

const WHO = { Zoé: ZOE, Paul: PAUL, nobody: null };
const FOR_WHOM = { all: null, Paul: [PAUL], 'Paul and Marc': [PAUL, MARC], 'no one': [] };
// Whoever a write on a place of two roles replaces: Léo holds the table on the Pool, Zoé on a bout.
const FOR_WHOM_OF_TWO = { all: null, Léo: [LEO], 'Paul and Zoé': [PAUL, ZOE] };

/** The writes of the table for one start and one state of the bouts, each with its name. */
function writesOf({ live, waiting }) {
  const pool = { 'every waiting bout': waiting, 'all but her own': waiting.slice(1) };
  const asked = [
    ...Object.entries(pool).map(([name, bouts]) => ({ name, bouts, pool: true })),
    // As a Swiss round's: bout by bout, and only bouts that wait.
    { name: 'the waiting bouts of a round', bouts: waiting, pool: false, waiting: true },
    // One bout alone, a started one too: a correction.
    ...[live[0], live.at(-1)].map((bout) => ({ name: 'one bout', bouts: [bout], pool: false })),
  ].filter(({ bouts }) => bouts.length > 0);
  const places = [
    ...Object.entries(FOR_WHOM).map(([whom, replaced]) => ({ whom, replaced, others: [] })),
    ...Object.entries(FOR_WHOM_OF_TWO).map(([whom, replaced]) => ({
      whom: `${whom} in two roles`,
      replaced,
      others: [TABLE],
    })),
  ];
  return Object.entries(WHO).flatMap(([who, person]) =>
    places.flatMap(({ whom, ...place }) =>
      asked.map((call) => ({
        ...call,
        ...place,
        person,
        name: `${who} for ${whom}, ${call.name}`,
      })),
    ),
  );
}

/** Every bout of the Pool, for everybody: one row on the Pool, or none, and no bout row left. */
function shapeFaults(after, call, { live }) {
  if (!call.pool || call.replaced !== null || call.bouts.length !== live.length) return [];
  const rows = after.filter((r) => r.role === DIRECTOR);
  const right = call.person
    ? rows.length === 1 && rows[0].scope_type === 'pool' && rows[0].person_id === call.person
    : rows.length === 0;
  return right ? [] : [`leaves ${rows.length} rows for a whole Pool`];
}

/** Every write of the table: what is wrong, and how many ran. */
export async function writeTable(tx, event) {
  const faults = [];
  let ran = 0;
  for (const [startName, start] of Object.entries(STARTS))
    for (const [stateName, state] of Object.entries(STATES)) {
      const bouts = boutsOf(state);
      for (const call of writesOf(bouts)) {
        const before = await lay(tx, event, start, state);
        const said = await write(tx, event, call);
        const after = await dutiesOf(tx);
        ran += 1;
        const wrong = [
          ...commonFaults(
            before,
            after,
            expectAfter(before, bouts.live, call.bouts, call),
            bouts,
            expectTable(before, bouts.live, call.bouts, call),
          ),
          ...shapeFaults(after, call, bouts),
          ...(said === 'done' ? [] : [`answers ${said}`]),
        ];
        if (wrong.length > 0)
          faults.push(`${startName}, ${stateName}, ${call.name}: ${wrong.join('; ')}`);
      }
    }
  return { faults, ran };
}

/** Every take-off of the table: one person's duties, every duty of the role, one bout row. */
export async function takeOffTable(tx, event) {
  const faults = [];
  let ran = 0;
  for (const [startName, start] of Object.entries(STARTS))
    for (const [stateName, state] of Object.entries(STATES))
      for (const [what, pick] of [
        ["Paul's duties", (r) => r.person_id === PAUL],
        ['every duty of the role', () => true],
        ['one bout row', (r, all) => r.id === all.find((x) => x.scope_type === 'match')?.id],
        ['the Pool rows', (r) => r.scope_type === 'pool'],
      ]) {
        const before = await lay(tx, event, start, state);
        const bouts = boutsOf(state);
        const mine = before.filter((r) => r.role === DIRECTOR);
        const taken = mine.filter((r) => pick(r, mine));
        if (taken.length === 0) continue;
        ran += 1;
        const answer = await takeOff(
          tx,
          event,
          taken.map((r) => r.id),
        );
        const after = await dutiesOf(tx);
        const gone = (bout) =>
          taken.filter((r) => r.pool_id === POOL || r.match_id === bout).map((r) => r.person_id);
        const expected = Object.fromEntries(
          bouts.live.map((bout) => {
            const were = holdersOn(before, bout);
            return [
              bout,
              bouts.waiting.includes(bout) ? were.filter((p) => !gone(bout).includes(p)) : were,
            ];
          }),
        );
        const wrong = commonFaults(before, after, expected, bouts);
        if (answer.said !== 'done') wrong.push(`answers ${answer.said}`);
        const nothing = same(before, after);
        if ((answer.gone === 0) !== nothing) wrong.push(`says ${answer.gone} went`);
        const started = bouts.live.filter((b) => !bouts.waiting.includes(b));
        const kept = started.some((b) => holdersOn(before, b).some((p) => gone(b).includes(p)));
        if (kept && answer.stayed === 0) wrong.push('says nothing stayed');
        if (!kept && answer.stayed > 0 && started.length === 0)
          wrong.push(`says ${answer.stayed} stayed`);
        if (wrong.length > 0)
          faults.push(`${startName}, ${stateName}, ${what}: ${wrong.join('; ')}`);
      }
  return { faults, ran };
}
