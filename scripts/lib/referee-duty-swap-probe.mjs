/**
 * The swap of one referee duty (migration 0312, `replace_referee_duty`). Run by the cascade probe
 * (`db-cascade-probe.mjs`) on its disposable replay. The rows it needs are committed under the seed's
 * Event, whose club delete takes them; its three referees are no club's and are deleted here.
 *
 * The story: Paul and Lena must leave a duty, Maya is free. Every call is the service role's (the
 * API's client), and each case but the race is rolled back.
 *
 * What it checks:
 *   - a duty on a whole Pool: Paul's row goes, Maya's has the same Pool and role, is automatic and
 *     holds no confirmed reason; the change names both, the row that went and the row that came;
 *   - a crew of three bouts: three rows, one per bout, each with its old row's role;
 *   - a confirmed duty stays confirmed, and its change says it was locked; an unlocked one says not;
 *   - a row already gone, or of another Event: `gone`, nothing written;
 *   - Maya has one duty more, or one less, than when she was judged: `stale`, nothing written;
 *   - nobody is free: the rows go, and the change says the place is empty;
 *   - no place takes the role any more: the rows go, and the change says `no_place`; a person given
 *     such a role is refused (0341, ruling 1075);
 *   - one change per duty and outcome;
 *   - no web role runs it;
 *   - two swaps that give Maya two duties AT ONCE, on two connections: the second waits for the
 *     first, then answers `stale`.
 */
import postgres from 'postgres';

import { rolledBack, rolledBackCase } from './lineup-write-kit.mjs';
import { race } from './team-kind-race.mjs';

// The 72xx range of the seed's ids: no other probe uses it.
const id = (n) => `ca5c0000-0000-4000-8000-0000000072${n}`;
// The seed's individual Tournament: its Pool phase, its copy of the rules, its Pool.
const PHASE = 'ca5c0000-0000-4000-8000-0000000000b1';
const COPY = 'ca5c0000-0000-4000-8000-0000000000d1';
const POOL = 'ca5c0000-0000-4000-8000-0000000000c1';
const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f1';

const PAUL = id('01');
const LENA = id('02');
const MAYA = id('03');
const BOUTS = [id('11'), id('12'), id('13')];
const ON_POOL = id('21');
const ON_BOUTS = [id('31'), id('32'), id('33')];
const LENAS = id('41');
const TABLE = 'arbitre_table';

async function seed(watch, event) {
  for (const [person, name] of [
    [PAUL, 'paul'],
    [LENA, 'lena'],
    [MAYA, 'maya'],
  ])
    await watch`INSERT INTO global_persons (id, slug, display_name, given_name, family_name)
                VALUES (${person}, ${`swap-probe-${name}`}, ${name}, ${name}, 'Swap')`;
  for (const bout of BOUTS)
    await watch`INSERT INTO matches (id, phase_id, match_rules_id) VALUES (${bout}, ${PHASE}, ${COPY})`;
  await watch`INSERT INTO referee_assignments (id, event_id, person_id, scope_type, pool_id, role, conflicts_jsonb)
              VALUES (${ON_POOL}, ${event}, ${PAUL}, 'pool', ${POOL}, ${TABLE},
                      '[{"code":"rest","label":"x"}]')`;
  for (const [i, bout] of BOUTS.entries())
    await watch`INSERT INTO referee_assignments (id, event_id, person_id, scope_type, match_id, role)
                VALUES (${ON_BOUTS[i]}, ${event}, ${PAUL}, 'match', ${bout}, ${`role-${i}`})`;
  await watch`INSERT INTO referee_assignments (id, event_id, person_id, scope_type, match_id, role)
              VALUES (${LENAS}, ${event}, ${LENA}, 'match', ${BOUTS[0]}, ${TABLE})`;
}

/** The call; its one word. `noPlace`: no place of the unit takes the role any more (0341). */
const swap = async (q, event, rows, person, seen = [], noPlace = false) =>
  (
    await q`SELECT replace_referee_duty(${event}::uuid, ${rows}::uuid[], ${person}::uuid,
                                        ${seen}::uuid[], 'fights-in-it', 'Sabre · Pool 1',
                                        ${noPlace}::boolean) AS said`
  )[0].said;

const dutiesOf = (q, person) =>
  q`SELECT id, pool_id, match_id, role, status, auto_assigned, conflicts_jsonb AS stored
      FROM referee_assignments WHERE person_id = ${person} ORDER BY role`;
const changes = (q) => q`SELECT * FROM referee_duty_changes ORDER BY created_at`;

/** What a swap left: its answer, Paul's and Maya's duties, the changes. */
async function after(tx, event, rows, person, seen) {
  const said = await swap(tx, event, rows, person, seen);
  const [paul, maya, stored] = [
    await dutiesOf(tx, PAUL),
    await dutiesOf(tx, MAYA),
    await changes(tx),
  ];
  return { said, paul, maya, stored };
}

const untouched = ({ paul, stored }) => paul.length === 4 && stored.length === 0;

async function swapCases({ watch, check, event }) {
  const swapCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);

  await swapCase(
    'a Pool duty changes hands: the same Pool and role, automatic, no confirmed reason, and the change names both',
    (tx) => after(tx, event, [ON_POOL], MAYA, []),
    ({ said, paul, maya: [mine], stored: [change] }) =>
      said === 'done' &&
      !paul.some((row) => row.id === ON_POOL) &&
      mine.pool_id === POOL &&
      mine.role === TABLE &&
      mine.status === 'assigned' &&
      mine.auto_assigned === true &&
      mine.stored.length === 0 &&
      change.outcome === 'replaced' &&
      change.tournament_id === TOURNAMENT &&
      change.leaving_person_id === PAUL &&
      change.taking_person_id === MAYA &&
      change.first_row_id === ON_POOL &&
      change.new_row_ids.join() === mine.id &&
      change.was_locked === false &&
      change.told_at === null,
  );
  await swapCase(
    'a crew of three bouts changes hands whole, each bout with its role',
    (tx) => after(tx, event, ON_BOUTS, MAYA, []),
    ({ said, paul, maya, stored: [change] }) =>
      said === 'done' &&
      change.tournament_id === TOURNAMENT &&
      paul.length === 1 &&
      maya.map((row) => row.match_id).join() === BOUTS.join() &&
      maya.map((row) => row.role).join() === 'role-0,role-1,role-2' &&
      [...change.new_row_ids].sort().join() ===
        maya
          .map((row) => row.id)
          .sort()
          .join(),
  );
}

async function lockedAndEmptyCases({ watch, check, event }) {
  const swapCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await swapCase(
    'a confirmed duty stays confirmed, and its change says it was locked',
    async (tx) => {
      await tx`UPDATE referee_assignments SET status = 'confirmed' WHERE id = ${ON_POOL}`;
      return after(tx, event, [ON_POOL], MAYA, []);
    },
    ({ said, maya: [mine], stored: [change] }) =>
      said === 'done' && mine.status === 'confirmed' && change.was_locked === true,
  );
  await swapCase(
    'nobody is free: the rows go, and the change says the place is empty',
    (tx) => after(tx, event, [ON_POOL], null, []),
    ({ said, paul, maya, stored: [change] }) =>
      said === 'done' &&
      paul.length === 3 &&
      maya.length === 0 &&
      change.outcome === 'empty' &&
      change.tournament_id === TOURNAMENT &&
      change.taking_person_id === null &&
      change.new_row_ids.length === 0,
  );
  await swapCase(
    'no place takes the role any more: the rows go, and the change says so, not "empty" (0341)',
    async (tx) => {
      const said = await swap(tx, event, [ON_POOL], null, [], true);
      return { said, paul: await dutiesOf(tx, PAUL), stored: await changes(tx) };
    },
    ({ said, paul, stored: [change] }) =>
      said === 'done' &&
      paul.length === 3 &&
      change.outcome === 'no_place' &&
      change.taking_person_id === null,
  );
  const withPerson = await rolledBack(watch, (tx) => swap(tx, event, [ON_POOL], MAYA, [], true));
  check(
    'a person given a role of no place is refused (0341)',
    withPerson.error?.message === 'no_place_with_person',
    withPerson.error?.message ?? 'it ran',
  );
}

async function refusedCases({ watch, check, event }) {
  const swapCase = (what, body, holds) => rolledBackCase({ watch }, check, what, body, holds);
  await swapCase(
    'a duty with a row already gone answers gone, and nothing is written',
    (tx) => after(tx, event, [ON_POOL, id('99')], MAYA, []),
    (left) => left.said === 'gone' && untouched(left),
  );
  await swapCase(
    "another Event's duty answers gone, and nothing is written",
    (tx) => after(tx, id('98'), [ON_POOL], MAYA, []),
    (left) => left.said === 'gone' && untouched(left),
  );
  await swapCase(
    'a duty she got since she was judged answers stale, and nothing is written',
    async (tx) => {
      await tx`INSERT INTO referee_assignments (event_id, person_id, scope_type, match_id, role)
               VALUES (${event}, ${MAYA}, 'match', ${BOUTS[1]}, 'late')`;
      return after(tx, event, [ON_POOL], MAYA, []);
    },
    (left) => left.said === 'stale' && untouched(left),
  );
  await swapCase(
    'a duty she lost since she was judged answers stale too',
    (tx) => after(tx, event, [ON_POOL], MAYA, [id('97')]),
    (left) => left.said === 'stale' && untouched(left),
  );
}

async function storedOnceAndClosed({ watch, check, event }) {
  const again = await rolledBack(watch, async (tx) => {
    const started = () => tx`INSERT INTO referee_duty_changes
      (event_id, leaving_person_id, outcome, cause, unit_name, first_row_id, was_locked)
      VALUES (${event}, ${PAUL}, 'started', 'fights-then', 'Pool 1', ${ON_POOL}, false)`;
    await started();
    await started();
  });
  check('a started duty is stored once', again.error?.code === '23505', again.error?.message);
  for (const role of ['anon', 'authenticated']) {
    const tried = await rolledBack(watch, async (tx) => {
      await tx`SET LOCAL ROLE ${tx(role)}`;
      await swap(tx, event, [ON_POOL], MAYA);
    });
    check(`${role} runs no swap`, tried.error?.code === '42501', tried.error?.message ?? 'it ran');
  }
}

/** Committed: one person is given two duties by two checks at once. */
async function twoSwapsAtOnce({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {} };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    const { b, waited } = await race(
      conns,
      (tx) => swap(tx, event, [ON_POOL], MAYA),
      (tx) => swap(tx, event, [LENAS], MAYA),
    );
    check('a second swap of the Event waits for the first', waited, 'it did not wait');
    check(
      'the second swap that gives her a duty answers stale',
      b.value === 'stale',
      b.refused ?? b.value,
    );
    const held = await dutiesOf(watch, MAYA);
    check('she holds one duty after both', held.length === 1, `${held.length} duties`);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}

export async function refereeDutySwapCases(conns) {
  await seed(conns.watch, conns.event);
  try {
    await swapCases(conns);
    await lockedAndEmptyCases(conns);
    await refusedCases(conns);
    await storedOnceAndClosed(conns);
    await twoSwapsAtOnce(conns);
  } finally {
    await conns.watch`DELETE FROM referee_assignments WHERE person_id IN (${PAUL}, ${LENA}, ${MAYA})`;
    await conns.watch`DELETE FROM global_persons WHERE id IN (${PAUL}, ${LENA}, ${MAYA})`;
  }
}
