/**
 * The races of a roster that keeps its history (migration 0298), and the rows they and
 * `team-roster-history-probe.mjs` read. On COMMITTED rows, so on a disposable replay only.
 *
 * Every key on `team_slots` is checked at commit, so a writer that names a row waits, if it waits
 * for it, at its COMMIT. The races:
 *   - a line-up that names Ben commits while the save that drops him waits on it (the team row): his
 *     row is retired;
 *   - a hit that names Ben commits DURING the save: it waits, Ben's row is deleted, and the hit's
 *     commit fails 23503. A hit has no key on `teams`: the save's lock on the rows is all it waits on;
 *   - a line-up that names Ben during the save: its insert waits, on the team row (its key on `teams`
 *     is checked at once), then the same end. It shows what the team lock does, and stays green
 *     without the lock on the rows;
 *   - a hit during a force delete: as the hit during the save. The force delete locks the Person's
 *     teams (0304), but a hit has no key on `teams`: the lock on the rows is all it waits on.
 *
 * The overlap is made certain by a probe-only trigger: in a transaction that set
 * `roster_history.pause`, an UPDATE of `team_slots` waits on the advisory lock the probe's own
 * connection holds. The first UPDATE of a save, and of a force delete, is the retire: it holds its
 * locks and has read which rows are named, and has deleted nothing. The trigger exists only during
 * these races (`CASCADE_PROBE_DISPOSABLE=1`), and is dropped in a `finally`, also when one fails.
 */
import { blockedBy, pidOf, race, settle } from './team-kind-race.mjs';
import { replace, seat } from './team-roster-race.mjs';

// The advisory lock the probe trigger waits on.
const PAUSE_KEY = 298_298;

const id = (n) => `ca5c0000-0000-4000-8000-0000000030${n}`;
export const TOURNAMENT = id('f1');
// Another team Tournament, where Ben and David are on one team too (ruling 1112).
const ELSEWHERE = id('f2');
const THEIR_TEAM = id('18');
const PHASE = id('b1');
const COPY = id('d1');
// Lyon has a bout not started, against Race line; Nantes beat Lille.
export const LYON = id('11');
export const NANTES = id('12');
export const LILLE = id('13');
const RACE_FIRST = id('14');
const RACE_HIT = id('15');
const RACE_LINE = id('16');
const RACE_FREE = id('17');
export const BOUT = id('31');
const FINISHED = id('32');
const HIT_BOUT = id('33');
// Each Person of the seed, by id: what a check says is a name.
export const PEOPLE = {
  Anna: id('41'),
  Ben: id('42'),
  Cleo: id('43'),
  David: id('44'),
  Eve: id('45'),
  Fay: id('46'),
  Gil: id('47'),
  Hugo: id('48'),
  Ida: id('49'),
  FirstBen: id('51'),
  HitAnna: id('52'),
  HitBen: id('53'),
  LineAnna: id('54'),
  LineBen: id('55'),
  Free: id('56'),
};
const EVE_ROW = id('21');
const FREE_NAMED = id('22');
const FREE_PLAIN = id('23');

const TEAMS = [
  [LYON, 'lyon', [seat(PEOPLE.Anna, 1, true), seat(PEOPLE.Ben, 2), seat(PEOPLE.Cleo, null)]],
  [NANTES, 'nantes', [seat(PEOPLE.Fay, 1), seat(PEOPLE.Gil, 2)]],
  [LILLE, 'lille', [seat(PEOPLE.Hugo, 1), seat(PEOPLE.Ida, 2)]],
  [RACE_FIRST, 'race-first', [seat(PEOPLE.FirstBen, 1)]],
  [RACE_HIT, 'race-hit', [seat(PEOPLE.HitAnna, 1), seat(PEOPLE.HitBen, 2)]],
  [RACE_LINE, 'race-line', [seat(PEOPLE.LineAnna, 1), seat(PEOPLE.LineBen, 2)]],
  [RACE_FREE, 'race-free', []],
];

/** A team of the races leaves its whole roster: what each of their saves sends. */
const everyoneLeaves = (q, team) => replace(q, team, 3, []);

/**
 * The rows every case reads, committed: the teams, their starting rosters saved by the function, a
 * completed bout of Nantes (red) and Lille (blue), bouts of the others not started and with no
 * planned time (so a save deletes a row nothing names: a bout in play would retire it); Eve, who left
 * Lyon's Slot 2 on 1 October; the two rows of the Person the force delete race takes off; and the
 * team of another Tournament Ben and David are on.
 */
export async function seedHistory(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'roster-history', 'Roster history', 'draft', 'team')`;
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${ELSEWHERE}, ${event}, 'roster-elsewhere', 'Roster elsewhere', 'draft', 'team')`;
  await watch`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'pool')`;
  await watch`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version,
                                       ruleset_config, scoring_config_json, digest)
              VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'roster-history')`;
  for (const [name, person] of Object.entries(PEOPLE))
    await watch`INSERT INTO persons (id, event_id, given_name, family_name)
                VALUES (${person}, ${event}, ${name}, 'History')`;
  for (const [team, slug, members] of TEAMS) {
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${team}, ${TOURNAMENT}, ${slug}, ${slug}, 3)`;
    await replace(watch, team, 3, members);
  }
  await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
              VALUES (${THEIR_TEAM}, ${ELSEWHERE}, 'elsewhere', 'elsewhere', 3)`;
  await replace(watch, THEIR_TEAM, 3, [seat(PEOPLE.Ben, 1), seat(PEOPLE.David, 2)]);
  await watch`INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id, status)
              VALUES (${BOUT}, ${PHASE}, ${COPY}, ${LYON}, ${RACE_LINE}, 'scheduled'),
                     (${FINISHED}, ${PHASE}, ${COPY}, ${NANTES}, ${LILLE}, 'completed'),
                     (${HIT_BOUT}, ${PHASE}, ${COPY}, ${RACE_HIT}, ${RACE_FREE}, 'scheduled')`;
  await watch`INSERT INTO team_slots (id, team_id, tournament_id, position, person_id, retired_at)
              VALUES (${EVE_ROW}, ${LYON}, ${TOURNAMENT}, 2, ${PEOPLE.Eve}, '2026-10-01'),
                     (${FREE_NAMED}, ${RACE_FREE}, ${TOURNAMENT}, 1, ${PEOPLE.Free}, NULL),
                     (${FREE_PLAIN}, ${RACE_FREE}, ${TOURNAMENT}, 2, ${PEOPLE.Free}, '2026-10-01')`;
}

/** The row of `person` on a team of the Tournament of the cases. */
export const rowOf = async (q, person) =>
  (
    await q`SELECT id FROM team_slots
             WHERE person_id = ${person} AND tournament_id = ${TOURNAMENT}`
  )[0].id;

/** A hit of `bout`, stamped on one colour, or not. */
export const hit = (q, { bout = BOUT, red = null, blue = null, voided = false }) =>
  q`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at, voided,
                           red_team_slot_id, red_position, blue_team_slot_id, blue_position)
    VALUES (gen_random_uuid(), ${bout},
            (SELECT count(*) + 1 FROM exchanges WHERE match_id = ${bout}), 'clean', now(), ${voided},
            ${red}, ${red && 1}, ${blue}, ${blue && 1})`;

/** Turn 1 of `team` in `bout`: the member of `slot` is on the piste. */
export const lineUp = (q, { bout = BOUT, team = LYON, slot }) =>
  q`INSERT INTO match_lineups (client_uuid, match_id, team_id, turn, position, team_slot_id, occurred_at)
    VALUES (gen_random_uuid(), ${bout}, ${team}, 1, 1, ${slot}, now())`;

/** Each row of `ids`, in that order: live or retired, and with no Person; or gone. */
async function stateOf(watch, ids) {
  const rows = await watch`SELECT id, retired_at, person_id FROM team_slots
                            WHERE id IN ${watch(ids)}`;
  return ids.map((one) => {
    const row = rows.find((found) => found.id === one);
    if (!row) return 'gone';
    return `${row.retired_at ? 'retired' : 'live'}${row.person_id ? '' : ', no Person'}`;
  });
}

async function addPauseTrigger(watch) {
  // A function body takes no bind parameter: the key is a constant of this file.
  await watch.unsafe(`CREATE OR REPLACE FUNCTION public.roster_history_pause() RETURNS trigger
              LANGUAGE plpgsql AS $$
              BEGIN
                IF current_setting('roster_history.pause', true) = 'on' THEN
                  PERFORM pg_advisory_xact_lock(${PAUSE_KEY});
                END IF;
                RETURN NEW;
              END $$`);
  await watch`GRANT EXECUTE ON FUNCTION public.roster_history_pause() TO service_role`;
  await watch`CREATE TRIGGER roster_history_pause BEFORE UPDATE ON public.team_slots
              FOR EACH ROW EXECUTE FUNCTION public.roster_history_pause()`;
}

async function dropPauseTrigger(watch) {
  await watch`DROP TRIGGER IF EXISTS roster_history_pause ON public.team_slots`;
  await watch`DROP FUNCTION IF EXISTS public.roster_history_pause()`;
}

/**
 * `paused` runs on A until its first UPDATE of `team_slots` and is held there; `writer` then runs on
 * B, until it waits on A or ends; then A goes on. Whether A was held and B waited on it, whether B's
 * own statement had ended when it did (so its COMMIT waits), and both outcomes.
 */
async function heldRace({ watch, connA, connB }, paused, writer) {
  const [aPid, bPid, watchPid] = [await pidOf(connA), await pidOf(connB), await pidOf(watch)];
  await watch`SELECT pg_advisory_lock(${PAUSE_KEY})`;
  let a;
  let b;
  let held = false;
  let waited = false;
  let written = false;
  let waitedAt = 'nowhere';
  try {
    a = settle(
      connA.begin(async (tx) => {
        await tx`SET LOCAL ROLE service_role`;
        await tx`SELECT set_config('roster_history.pause', 'on', true)`;
        return paused(tx);
      }),
    );
    held = await blockedBy(watch, aPid, watchPid);
    b = settle(
      connB.begin(async (sp) => {
        await sp`SET LOCAL ROLE service_role`;
        await writer(sp);
        written = true;
      }),
    );
    waited = held && (await blockedBy(watch, bPid, aPid));
    if (waited) waitedAt = written ? 'commit' : 'insert';
  } finally {
    await watch`SELECT pg_advisory_unlock(${PAUSE_KEY})`;
  }
  return { held, waitedAt, a: await a, b: await b };
}

/**
 * The three held races: what A does, what B writes, where B waits, the key its commit fails on, and
 * the rows left. In each, the first row of `ids` is named by a committed hit of `bout`, the second
 * by nothing until B.
 */
async function heldRaces(watch) {
  const [hitAnna, hitBen] = [await rowOf(watch, PEOPLE.HitAnna), await rowOf(watch, PEOPLE.HitBen)];
  const [lineAnna, lineBen] = [
    await rowOf(watch, PEOPLE.LineAnna),
    await rowOf(watch, PEOPLE.LineBen),
  ];
  return [
    {
      what: 'a hit during a save that drops its member',
      ids: [hitAnna, hitBen],
      bout: HIT_BOUT,
      paused: (tx) => everyoneLeaves(tx, RACE_HIT),
      writer: (sp) => hit(sp, { bout: HIT_BOUT, red: hitBen }),
      waitsAt: 'commit',
      key: 'exchanges_red_team_slot_id_fkey',
      left: ['retired', 'gone'],
    },
    {
      what: 'a line-up during a save that drops its member',
      ids: [lineAnna, lineBen],
      bout: BOUT,
      paused: (tx) => everyoneLeaves(tx, RACE_LINE),
      writer: (sp) => lineUp(sp, { team: RACE_LINE, slot: lineBen }),
      waitsAt: 'insert',
      key: 'match_lineups_team_slot_id_fkey',
      left: ['retired', 'gone'],
    },
    {
      what: 'a hit during a force delete of its member',
      ids: [FREE_NAMED, FREE_PLAIN],
      bout: HIT_BOUT,
      paused: (tx) => tx`SELECT release_person_team_rows(${PEOPLE.Free})`,
      writer: (sp) => hit(sp, { bout: HIT_BOUT, blue: FREE_PLAIN }),
      waitsAt: 'commit',
      key: 'exchanges_blue_team_slot_id_fkey',
      left: ['retired, no Person', 'gone'],
    },
  ];
}

/** One held race: three checks. */
async function oneHeldRace(conns, check, { what, ids, bout, paused, writer, waitsAt, key, left }) {
  await hit(conns.watch, { bout, red: ids[0] });
  const { held, waitedAt, a, b } = await heldRace(conns, paused, writer);
  check(
    `${what}: held before its delete, and the writer waits at its ${waitsAt}`,
    held && waitedAt === waitsAt,
    `held ${held}, waited at ${waitedAt}`,
  );
  check(
    `${what}: it succeeds, and the writer's commit fails 23503 on ${key}`,
    a.code === undefined && b.code === '23503' && b.constraint === key,
    `${JSON.stringify(a)}; ${JSON.stringify(b)}`,
  );
  const after = await stateOf(conns.watch, ids);
  check(
    `${what}: the row a hit named before stays, retired, and the other is gone`,
    JSON.stringify(after) === JSON.stringify(left),
    JSON.stringify(after),
  );
}

/** A line-up that names Ben, not committed yet; the save that drops him waits, then retires him. */
async function lineUpFirst(conns, check) {
  const ben = await rowOf(conns.watch, PEOPLE.FirstBen);
  const { b, waited } = await race(
    conns,
    (tx) => lineUp(tx, { team: RACE_FIRST, slot: ben }),
    (sp) => everyoneLeaves(sp, RACE_FIRST),
  );
  check('a line-up just before a save: the save waits on it', waited, 'not blocked');
  const after = await stateOf(conns.watch, [ben]);
  check(
    'a line-up just before a save: the row it names is retired',
    b.code === undefined && after[0] === 'retired',
    `${JSON.stringify(b)}; ${JSON.stringify(after)}`,
  );
}

/** Every race; 11 checks. */
export async function rosterHistoryRaces(conns, check) {
  await lineUpFirst(conns, check);
  try {
    await addPauseTrigger(conns.watch);
    for (const spec of await heldRaces(conns.watch)) await oneHeldRace(conns, check, spec);
  } finally {
    await dropPauseTrigger(conns.watch);
  }
}
