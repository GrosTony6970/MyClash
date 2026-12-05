/**
 * The write of who is on the piste (migration 0296, `record_match_lineup`): for one turn of a team
 * in a Match, the later tap wins, in one statement. Run by the cascade probe
 * (`db-cascade-probe.mjs`), which commits its seed on a disposable replay: the races
 * (`lineup-write-race.mjs`) need two connections that see each other's committed rows. The call
 * itself is in `lineup-write-kit.mjs`.
 *
 * The rows: a staff account of the seed's Event, and a team Tournament of it with four teams (Lyon
 * and Paris fight, Nantes is in no Match, Lille left one), a Slot of Lyon and one of Lille, a Match
 * of Lyon and Paris, and one of Lyon against nobody yet. All committed; the club delete takes them.
 *
 * What it checks, every call as the service role (the API's client):
 *   - a later tap overwrites the stored row: its id stays; who is on, the pad's id, the time of the
 *     tap, who sent it and `recorded_at` move; and a tap between the two then loses to it;
 *   - an overwrite that started before the row it overwrites was written: its `recorded_at` is
 *     after that row's, and not before its own statement (`now()` is the transaction's start);
 *   - a stored row whose `recorded_at` is ahead of the clock: an overwrite takes that time plus
 *     1 ms;
 *   - an earlier tap, and a tie, keep the stored row and are answered with it;
 *   - a replay of the stored tap changes nothing, `recorded_at` included;
 *   - a tap that corrects the stored one overwrites it, also when it is placed earlier
 *     (`lineup-correction-probe.mjs`);
 *   - two connections on one turn at once, forced to overlap (`team-kind-race.mjs`'s `race`): the
 *     second waits, and one row is left, the later tap's; an earlier tap that waits on a void of the
 *     row it would lose to is a new live row; a void waits on a tap that lost to its row;
 *   - a voided turn 1 allows a new turn 1;
 *   - a write, an overwrite and a correction add no row to the bout's timeline (`match_events`);
 *   - a team that is not a side of the Match, the same on a Match with one side empty, and a Match
 *     that is gone, are refused with their code, prefix and JSON `detail`, and no row is written;
 *   - a team with only a voided line-up of a Match that does not name it is deleted, and the row
 *     goes, with the Slot it names;
 *   - `anon` and `authenticated` cannot execute the function; `service_role` can.
 */
import { isDeepStrictEqual } from 'node:util';

import postgres from 'postgres';

import { lineupCorrections } from './lineup-correction-probe.mjs';
import {
  BOUT,
  EARLY,
  keptTheStored,
  LATE,
  LYON,
  record,
  rolledBack,
  rolledBackCase,
  said,
  SLOT,
  STAFF,
  storedThen,
  TAP,
  tapId,
  USER,
} from './lineup-write-kit.mjs';
import { lineupRaces } from './lineup-write-race.mjs';

const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000020f1';
const PHASE = 'ca5c0000-0000-4000-8000-0000000020b1';
const COPY = 'ca5c0000-0000-4000-8000-0000000020d1';
const PARIS = 'ca5c0000-0000-4000-8000-000000002012';
const NANTES = 'ca5c0000-0000-4000-8000-000000002013';
const LILLE = 'ca5c0000-0000-4000-8000-000000002014';
// Lyon's Slot 1 is the seed's Blue Fighter's (a Person may be on a team of two Tournaments), Lille's
// Slot 1 has nobody yet.
const LILLE_SLOT = 'ca5c0000-0000-4000-8000-000000002022';
const PERSON = 'ca5c0000-0000-4000-8000-000000000102';
const HALF_BOUT = 'ca5c0000-0000-4000-8000-000000002032';
// No bout has this id.
const NO_BOUT = 'ca5c0000-0000-4000-8000-0000000020ff';
const SIGNATURE =
  'public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)';

/** The rows every case reads, committed. */
async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'lineup-probe', 'Lineup probe', 'published', 'team')`;
  await watch`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'pool')`;
  await watch`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version,
                                       ruleset_config, scoring_config_json, digest)
              VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'lineup-probe')`;
  const teams = [
    [LYON, 'Lyon'],
    [PARIS, 'Paris'],
    [NANTES, 'Nantes'],
    [LILLE, 'Lille'],
  ];
  for (const [id, name] of teams)
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${id}, ${TOURNAMENT}, ${name}, ${name.toLowerCase()}, 3)`;
  await watch`INSERT INTO team_slots (id, team_id, tournament_id, position, person_id)
              VALUES (${SLOT}, ${LYON}, ${TOURNAMENT}, 1, ${PERSON}),
                     (${LILLE_SLOT}, ${LILLE}, ${TOURNAMENT}, 1, NULL)`;
  await watch`INSERT INTO event_staff_accounts (id, event_id, display_name, username, pin_hash)
              VALUES (${STAFF}, ${event}, 'Lineup probe', 'lineup-probe', 'none')`;
  await watch`INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id)
              VALUES (${BOUT}, ${PHASE}, ${COPY}, ${LYON}, ${PARIS}),
                     (${HALF_BOUT}, ${PHASE}, ${COPY}, ${LYON}, NULL)`;
}

async function laterTap(conns, check) {
  const later = await rolledBack(conns.watch, (tx) => storedThen(tx, { at: LATE }));
  const { first, second, moved, rows } = later.value ?? {};
  check(
    'a later tap overwrites the stored row and keeps its id',
    later.error === undefined &&
      rows === 1 &&
      second.id === first.id &&
      second.client_uuid === tapId(2) &&
      second.position === 2 &&
      second.team_slot_id === null,
    said(later),
  );
  check(
    'a later tap writes its time and who sent it over the stored ones',
    later.error === undefined &&
      first.tap &&
      first.by_user_id === null &&
      first.staff_account_id === STAFF &&
      second.late &&
      second.by_user_id === USER &&
      second.staff_account_id === null,
    said(later),
  );
  check('its recorded_at moves forward', moved === true, said(later));
}

async function whichTapWins(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'a third tap between the two keeps the later one',
    async (tx) => {
      const { second } = await storedThen(tx, { at: LATE }, { at: EARLY });
      const [third] = await record(tx, { client: tapId(16), position: 3, at: TAP });
      return { first: second, second: third, rows: 1 };
    },
    keptTheStored,
  );
  await rolledBackCase(
    conns,
    check,
    'an earlier tap keeps the stored row and is answered with it',
    (tx) => storedThen(tx, { at: EARLY }),
    keptTheStored,
  );
  await rolledBackCase(
    conns,
    check,
    'a tie keeps the stored row and is answered with it',
    (tx) => storedThen(tx, {}),
    keptTheStored,
  );
  await rolledBackCase(
    conns,
    check,
    'a replay of the stored tap changes nothing, recorded_at included',
    (tx) => storedThen(tx, { client: tapId(1), position: 1, slot: SLOT, by: null, staff: STAFF }),
    keptTheStored,
  );
}

/** A stored row an hour ahead of the clock: the overwrite takes its time plus 1 ms. */
async function aheadOfTheClock(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'an overwrite of a row ahead of the clock takes its recorded_at plus 1 ms',
    async (tx) => {
      const [{ id }] = await record(tx, { client: tapId(1) });
      const [ahead] = await tx`UPDATE match_lineups SET recorded_at = now() + interval '1 hour'
                                WHERE id = ${id} RETURNING recorded_at::text AS recorded`;
      const [{ recorded }] = await record(tx, { client: tapId(2), at: LATE });
      const [{ exact }] = await tx`SELECT ${recorded}::timestamptz =
                                   ${ahead.recorded}::timestamptz + interval '1 millisecond' AS exact`;
      return { ahead: ahead.recorded, recorded, exact };
    },
    ({ exact }) => exact,
  );
}

/** A reset voids turn 1, and the Match fought again starts at turn 1. */
async function afterAReset(conns, check) {
  await rolledBackCase(
    conns,
    check,
    'a voided turn 1 allows a new turn 1',
    async (tx) => {
      const [first] = await record(tx, { client: tapId(1) });
      await tx`UPDATE match_lineups SET voided = true, voided_reason = 'reset' WHERE id = ${first.id}`;
      const [again] = await record(tx, { client: tapId(2), at: LATE });
      const [{ live, all }] = await tx`SELECT count(*) FILTER (WHERE NOT voided)::int AS live,
                                              count(*)::int AS all
                                         FROM match_lineups WHERE match_id = ${BOUT}`;
      return { first: first.id, again: again?.id, live, all };
    },
    ({ first, again, live, all }) =>
      again !== undefined && again !== first && live === 1 && all === 2,
  );
}

/**
 * A line-up is no row of the bout's timeline (0296): the repair of a lost Start reads the timeline's
 * last row (`late-press.ts`), so a line-up written after a Start must not stand between them. A new
 * tap, a later one that overwrites it and a correction of that one add no `match_events` row.
 */
async function noTimelineRow(conns, check) {
  const timeline = async (q) => (await q`SELECT count(*)::int AS n FROM match_events`)[0].n;
  await rolledBackCase(
    conns,
    check,
    'a line-up write, an overwrite and a correction add no timeline row',
    async (tx) => {
      const before = await timeline(tx);
      await storedThen(tx, { at: LATE });
      await record(tx, { client: tapId(3), position: 3, at: EARLY, rewrites: tapId(2) });
      return { before, after: await timeline(tx) };
    },
    ({ before, after }) => after === before,
  );
}

const countAll = async (q) => (await q`SELECT count(*)::int AS n FROM match_lineups`)[0].n;

/** Each refusal: the pad's id and what else is sent, the code, the message's prefix and the whole `detail`. */
const REFUSALS = [
  {
    what: 'a team that is not a side of the bout',
    client: tapId(11),
    sent: { team: NANTES, slot: null },
    code: '23514',
    prefix: 'lineup_not_a_side:',
    detail: { matchId: BOUT, teamId: NANTES },
  },
  {
    what: 'a team that is not a side of a bout with one side empty',
    client: tapId(12),
    sent: { bout: HALF_BOUT, team: PARIS, slot: null },
    code: '23514',
    prefix: 'lineup_not_a_side:',
    detail: { matchId: HALF_BOUT, teamId: PARIS },
  },
  {
    what: 'a bout that is gone',
    client: tapId(13),
    sent: { bout: NO_BOUT },
    code: 'P0001',
    prefix: 'match_not_found:',
    detail: { matchId: NO_BOUT },
  },
];

/** Each refusal in a transaction that COMMITS if the call succeeds: "no row" is read committed. */
async function refused({ watch }, check, { what, client, sent, code, prefix, detail }) {
  const before = await countAll(watch);
  let error;
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      await record(tx, { client, turn: 9, ...sent });
      // The slot key is checked at commit: forced here, so an accepted call is named as one.
      await tx`SET CONSTRAINTS ALL IMMEDIATE`;
    });
  } catch (caught) {
    error = caught;
  }
  check(
    `${what} is refused ${code} ${prefix}`,
    error?.code === code &&
      error.message?.startsWith(prefix) === true &&
      isDeepStrictEqual(JSON.parse(error.detail ?? 'null'), detail),
    error ? `${error.code} ${error.message} ${error.detail}` : 'accepted and committed',
  );
  check(`${what}: no row is written`, (await countAll(watch)) === before, 'a row was written');
}

/** Lille was a side of BOUT once: its line-up, of its Slot, is voided, and no bout names it now. */
async function deletedTeam({ watch }, check) {
  await watch`INSERT INTO match_lineups (client_uuid, match_id, team_id, turn, position, team_slot_id,
                                         occurred_at, voided, voided_reason)
              VALUES (${tapId(7)}, ${BOUT}, ${LILLE}, 1, 1, ${LILLE_SLOT}, ${TAP}, true, 'refill')`;
  let error;
  try {
    await watch`DELETE FROM teams WHERE id = ${LILLE}`;
  } catch (caught) {
    error = caught;
  }
  const [{ rows }] =
    await watch`SELECT (SELECT count(*) FROM match_lineups WHERE team_id = ${LILLE})::int
                    + (SELECT count(*) FROM team_slots WHERE team_id = ${LILLE})::int AS rows`;
  check(
    'a team with only a voided line-up of a bout it left is deleted, and the row and its Slot go',
    error === undefined && rows === 0,
    error ? `${error.code} ${error.message}` : `${rows} rows left`,
  );
}

async function whoRunsIt({ watch }, check) {
  const [row] = await watch`
    SELECT has_function_privilege('anon', ${SIGNATURE}, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', ${SIGNATURE}, 'EXECUTE') AS authenticated,
           has_function_privilege('service_role', ${SIGNATURE}, 'EXECUTE') AS service`;
  check(
    'no web role executes record_match_lineup; the service role does',
    !row.anon && !row.authenticated && row.service,
    JSON.stringify(row),
  );
}

/** Every case; 33 checks. */
export async function lineupWriteCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await laterTap(conns, check);
    await whichTapWins(conns, check);
    await lineupCorrections(conns, check);
    await aheadOfTheClock(conns, check);
    await afterAReset(conns, check);
    await noTimelineRow(conns, check);
    await lineupRaces(conns, check);
    for (const spec of REFUSALS) await refused(conns, check, spec);
    await deletedTeam(conns, check);
    await whoRunsIt(conns, check);
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
