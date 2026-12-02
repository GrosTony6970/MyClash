/**
 * A bracket re-fill voids the bout's line-ups (migration 0300, `matches_refill_voids_lineups`, ruling
 * 1199). Run by the cascade probe (`db-cascade-probe.mjs`), which commits its seed on a disposable
 * replay: the races (`lineup-refill-race.mjs`) need two connections that see each other's
 * committed rows, and a team delete is judged at its commit.
 *
 * The rows, committed, of a team Tournament of the seed's Event: Lyon fights Marseille (the bout
 * re-filled in the rolled-back cases), Paris fights Nantes (another bout), Toulouse and Bordeaux
 * each fight Nantes (the delete cases), each with a Slot; a live line-up row per side of the first
 * two bouts and of Toulouse's. The club delete takes them.
 *
 * What it checks, every write as the service role (the API's client):
 *   - Paris replaces Lyon: every line-up row of the bout is voided, `voided_reason = 'refill'`;
 *     another bout's rows are not; a new turn 1 of the team that stays is then a new row;
 *   - both sides emptied (a fed bout cleared): voided; one side cleared then filled: voided by the
 *     clear; an empty side filled (Lyon, none) → (Lyon, Paris): no re-fill, Lyon's row stays;
 *   - the colour swap (`swap_exchange_sides`) voids nothing, nor does a write that puts the old
 *     order back over it, nor a write of the same two teams;
 *   - an update of an individual bout touches no line-up row of any bout;
 *   - a voided hit of the re-filled bout loses its slot ids and keeps its numbers; a hit that still
 *     counts keeps both, and so does a voided hit of another bout;
 *   - a team named by a bout is not deleted; once a re-fill moved it out of its one bout, whose hits
 *     naming its Slot are voided, its delete commits; a hit that still counts and names its Slot
 *     refuses the delete;
 *   - no web role executes the trigger's function;
 *   - a re-fill and a line-up write at once, in either order (`lineup-refill-race.mjs`).
 */
import postgres from 'postgres';

import { record, rolledBack, said } from './lineup-write-kit.mjs';
import { lineupRefillRaces } from './lineup-refill-race.mjs';

const refillId = (n) => `ca5c0000-0000-4000-8000-0000000041${n}`;
const TOURNAMENT = refillId('f1');
const PHASE = refillId('b1');
const COPY = refillId('d1');
const LYON = refillId('11');
const MARSEILLE = refillId('12');
const PARIS = refillId('13');
const NANTES = refillId('14');
const TOULOUSE = refillId('15');
const BORDEAUX = refillId('16');
const SLOT = { LYON: refillId('21'), MARSEILLE: refillId('22'), PARIS: refillId('23') };
const TOULOUSE_SLOT = refillId('25');
const BORDEAUX_SLOT = refillId('26');
const BOUT = refillId('31');
const OTHER_BOUT = refillId('32');
const TOULOUSE_BOUT = refillId('35');
const BORDEAUX_BOUT = refillId('36');
// Lyon fights Marseille in each, with no line-up yet: one bout per order of the race.
const RACE_BOUTS = [refillId('37'), refillId('38')];
// Lyon won its quarter-final; the other side of its semi-final is not known yet.
const FILL_BOUT = refillId('39');
// The seed's individual bout (`swap-sides-probe.mjs`).
const SOLO_BOUT = 'ca5c0000-0000-4000-8000-000000000302';
const TAP = '2026-10-01T12:00:10Z';

const writeAsService = (watch, body) =>
  watch.begin(async (tx) => {
    await tx`SET LOCAL ROLE service_role`;
    return body(tx);
  });

const lineup = (tx, client, bout, team, slot) =>
  record(tx, { client: refillId(client), bout, team, slot, at: TAP });

const addHit = (tx, bout, sequence, voided, [redSlot, redAt, blueSlot, blueAt]) =>
  tx`INSERT INTO exchanges (client_uuid, match_id, sequence, type, occurred_at, first_striker_color,
                            red_score_delta, blue_score_delta, voided, red_team_slot_id,
                            red_position, blue_team_slot_id, blue_position)
     VALUES (gen_random_uuid(), ${bout}, ${sequence}, 'clean', now(), 'red', 1, 0, ${voided},
             ${redSlot}, ${redAt}, ${blueSlot}, ${blueAt})`;

/** The rows every case reads, committed. */
async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'refill-probe', 'Refill probe', 'published', 'team')`;
  await watch`INSERT INTO phases (id, tournament_id, type)
              VALUES (${PHASE}, ${TOURNAMENT}, 'single_elim')`;
  await watch`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version,
                                       ruleset_config, scoring_config_json, digest)
              VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'refill-probe')`;
  const teams = [
    [LYON, 'Lyon', SLOT.LYON],
    [MARSEILLE, 'Marseille', SLOT.MARSEILLE],
    [PARIS, 'Paris', SLOT.PARIS],
    [NANTES, 'Nantes', null],
    [TOULOUSE, 'Toulouse', TOULOUSE_SLOT],
    [BORDEAUX, 'Bordeaux', BORDEAUX_SLOT],
  ];
  for (const [id, name, slot] of teams) {
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${id}, ${TOURNAMENT}, ${name}, ${'refill-' + name.toLowerCase()}, 3)`;
    if (slot)
      await watch`INSERT INTO team_slots (id, team_id, tournament_id, position)
                  VALUES (${slot}, ${id}, ${TOURNAMENT}, 1)`;
  }
  const bouts = [
    [BOUT, LYON, MARSEILLE],
    [OTHER_BOUT, PARIS, NANTES],
    [TOULOUSE_BOUT, TOULOUSE, NANTES],
    [BORDEAUX_BOUT, BORDEAUX, NANTES],
    ...RACE_BOUTS.map((bout) => [bout, LYON, MARSEILLE]),
    [FILL_BOUT, LYON, null],
  ];
  for (const [id, red, blue] of bouts)
    await watch`INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id)
                VALUES (${id}, ${PHASE}, ${COPY}, ${red}, ${blue})`;
  await writeAsService(watch, async (tx) => {
    await lineup(tx, '51', BOUT, LYON, SLOT.LYON);
    await lineup(tx, '52', BOUT, MARSEILLE, SLOT.MARSEILLE);
    await lineup(tx, '53', OTHER_BOUT, PARIS, SLOT.PARIS);
    await lineup(tx, '54', OTHER_BOUT, NANTES, null);
    await lineup(tx, '55', TOULOUSE_BOUT, TOULOUSE, TOULOUSE_SLOT);
    await lineup(tx, '56', FILL_BOUT, LYON, SLOT.LYON);
    // The bout was reset: its hit is voided and keeps Toulouse's stamp.
    await addHit(tx, TOULOUSE_BOUT, 1, true, [TOULOUSE_SLOT, 1, null, null]);
    // This one still counts.
    await addHit(tx, BORDEAUX_BOUT, 1, false, [BORDEAUX_SLOT, 1, null, null]);
  });
}

/** Each line-up row of a bout: its team, whether voided and why, in a fixed order. */
const rowsOf = (tx, bout) =>
  tx`SELECT team_id, turn, voided, voided_reason FROM match_lineups
      WHERE match_id = ${bout} ORDER BY team_id, turn, voided`;

const allVoided = (rows, n) =>
  rows.length === n && rows.every((row) => row.voided && row.voided_reason === 'refill');
const noneVoided = (rows, n) => rows.length === n && rows.every((row) => !row.voided);

const refill = (tx, bout, red, blue) =>
  tx`UPDATE matches SET red_team_id = ${red}, blue_team_id = ${blue} WHERE id = ${bout}`;

/**
 * Paris replaces Lyon: the bout's rows, another bout's rows, and a new turn 1 of Marseille, the
 * team that stays: a row of its own beside the voided one (the turn's key is partial, 0296).
 */
async function parisReplacesLyon(watch, check) {
  const result = await rolledBack(watch, async (tx) => {
    await refill(tx, BOUT, PARIS, MARSEILLE);
    const voided = await rowsOf(tx, BOUT);
    const other = await rowsOf(tx, OTHER_BOUT);
    await lineup(tx, '61', BOUT, MARSEILLE, SLOT.MARSEILLE);
    const again = await tx`SELECT id, client_uuid, voided FROM match_lineups
                            WHERE match_id = ${BOUT} AND team_id = ${MARSEILLE} AND turn = 1
                            ORDER BY voided`;
    return { voided, other, again };
  });
  const { voided, other, again = [] } = result.value ?? {};
  check(
    "a re-fill voids every line-up row of the bout, as 'refill'",
    allVoided(voided ?? [], 2),
    said(result),
  );
  check("a re-fill leaves another bout's line-ups", noneVoided(other ?? [], 2), said(result));
  const [live, old] = again;
  check(
    'after a re-fill, a new turn 1 of the team that stays is a new row beside the voided one',
    again.length === 2 &&
      !live.voided &&
      old.voided &&
      live.id !== old.id &&
      live.client_uuid === refillId('61'),
    said(result),
  );
}

/** A write of the bout's teams that is no re-fill, or a re-fill; what the bout's rows became. */
async function afterWrite(watch, check, what, write, holds) {
  const result = await rolledBack(watch, async (tx) => {
    await write(tx);
    return rowsOf(tx, BOUT);
  });
  check(what, result.value !== undefined && holds(result.value), said(result));
}

async function pairCases(watch, check) {
  await afterWrite(
    watch,
    check,
    'both sides emptied voids the line-ups',
    (tx) => refill(tx, BOUT, null, null),
    (rows) => allVoided(rows, 2),
  );
  await afterWrite(
    watch,
    check,
    'the colour swap voids nothing',
    (tx) => tx`SELECT FROM swap_exchange_sides(${BOUT})`,
    (rows) => noneVoided(rows, 2),
  );
  await afterWrite(
    watch,
    check,
    'the old order written back over a swap voids nothing',
    async (tx) => {
      await tx`SELECT FROM swap_exchange_sides(${BOUT})`;
      await refill(tx, BOUT, LYON, MARSEILLE);
    },
    (rows) => noneVoided(rows, 2),
  );
  await afterWrite(
    watch,
    check,
    'a write of the same two teams voids nothing',
    (tx) => refill(tx, BOUT, LYON, MARSEILLE),
    (rows) => noneVoided(rows, 2),
  );
}

/** A side cleared then filled, and an empty side filled: only the clear is a re-fill. */
async function fillCases(watch, check) {
  await afterWrite(
    watch,
    check,
    'a side cleared, then filled: the clear voided the line-ups, the team that stays included',
    async (tx) => {
      await refill(tx, BOUT, LYON, null);
      await refill(tx, BOUT, LYON, PARIS);
    },
    (rows) => allVoided(rows, 2),
  );
  const filled = await rolledBack(watch, async (tx) => {
    await refill(tx, FILL_BOUT, LYON, PARIS);
    return rowsOf(tx, FILL_BOUT);
  });
  check(
    "filling an empty side is no re-fill: Lyon's row stays",
    filled.value !== undefined && noneVoided(filled.value, 1),
    said(filled),
  );
}

/** Every line-up row of every bout, as text: an update that touched none leaves it the same. */
const everyRow = async (tx) =>
  JSON.stringify(
    await tx`SELECT id, voided, voided_reason, recorded_at::text FROM match_lineups ORDER BY id`,
  );

// A guard of shape: no single break turns it red. Each of the WHEN's three tests keeps a bout with
// no team out (its pair does not change, and it reads as a swap and as a fill), and the function
// voids its own bout's rows only, none here.
async function soloBout(watch, check) {
  const result = await rolledBack(watch, async (tx) => {
    const before = await everyRow(tx);
    await tx`UPDATE matches SET red_team_id = NULL, blue_team_id = NULL, scheduled_at = now()
              WHERE id = ${SOLO_BOUT}`;
    return { before, after: await everyRow(tx) };
  });
  check(
    "an individual bout's update touches no line-up row",
    result.value !== undefined && result.value.before === result.value.after,
    result.error?.message ?? 'a row changed',
  );
}

/** Hits of the bout and of another, then Paris replaces Lyon: each hit's two stamps. */
async function stampedHits(watch, check) {
  const result = await rolledBack(watch, async (tx) => {
    await addHit(tx, BOUT, 1, true, [SLOT.LYON, 1, SLOT.MARSEILLE, 2]);
    await addHit(tx, BOUT, 2, false, [SLOT.LYON, 1, SLOT.MARSEILLE, 2]);
    await addHit(tx, OTHER_BOUT, 1, true, [SLOT.PARIS, 3, null, null]);
    await refill(tx, BOUT, PARIS, MARSEILLE);
    // The slot keys, checked at commit, hold on every row left.
    await tx`SET CONSTRAINTS ALL IMMEDIATE`;
    return tx`SELECT match_id = ${BOUT} AS this_bout, voided, red_team_slot_id AS red,
                     red_position AS red_at, blue_team_slot_id AS blue, blue_position AS blue_at
                FROM exchanges WHERE match_id IN (${BOUT}, ${OTHER_BOUT})
               ORDER BY this_bout DESC, sequence`;
  });
  const [gone, counts, other] = result.value ?? [];
  const is = (row, want) => row !== undefined && JSON.stringify(row) === JSON.stringify(want);
  check(
    'a voided hit of the re-filled bout loses its slot ids and keeps its numbers',
    is(gone, { this_bout: true, voided: true, red: null, red_at: 1, blue: null, blue_at: 2 }),
    said(result),
  );
  check(
    'a hit that still counts keeps its slot ids and numbers',
    is(counts, {
      this_bout: true,
      voided: false,
      red: SLOT.LYON,
      red_at: 1,
      blue: SLOT.MARSEILLE,
      blue_at: 2,
    }),
    said(result),
  );
  check(
    'a voided hit of another bout keeps its slot id and number',
    is(other, {
      this_bout: false,
      voided: true,
      red: SLOT.PARIS,
      red_at: 3,
      blue: null,
      blue_at: null,
    }),
    said(result),
  );
}

/** Deletes `team` in a transaction that COMMITS if the delete holds at commit; the error. */
async function deleteTeam(watch, team) {
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      await tx`DELETE FROM teams WHERE id = ${team}`;
    });
    return undefined;
  } catch (error) {
    return error;
  }
}

const teamLeft = async (watch, team) =>
  (await watch`SELECT count(*)::int AS n FROM teams WHERE id = ${team}`)[0].n === 1;

async function teamDeletes(watch, check) {
  const named = await deleteTeam(watch, TOULOUSE);
  check(
    'a team a bout names is not deleted',
    named?.code === '23503' && (await teamLeft(watch, TOULOUSE)),
    named ? `${named.code} ${named.message}` : 'deleted',
  );
  await writeAsService(watch, (tx) => refill(tx, TOULOUSE_BOUT, PARIS, NANTES));
  const moved = await deleteTeam(watch, TOULOUSE);
  check(
    'a team a re-fill moved out of its one bout, its hits there voided, is deleted',
    moved === undefined && !(await teamLeft(watch, TOULOUSE)),
    moved ? `${moved.code} ${moved.message}` : 'still there',
  );
  await writeAsService(watch, (tx) => refill(tx, BORDEAUX_BOUT, PARIS, NANTES));
  const counted = await deleteTeam(watch, BORDEAUX);
  check(
    'a hit that still counts and names its Slot refuses the delete of a team a re-fill moved out',
    counted?.code === '23503' && (await teamLeft(watch, BORDEAUX)),
    counted ? `${counted.code} ${counted.message}` : 'deleted',
  );
}

async function whoRunsIt(watch, check) {
  // A function that is missing is named as such, not a crash of the probe.
  const [row] = await watch`
    SELECT f.oid IS NOT NULL AS present,
           has_function_privilege('anon', f.oid, 'EXECUTE') AS anon,
           has_function_privilege('authenticated', f.oid, 'EXECUTE') AS authenticated
      FROM (SELECT to_regprocedure('public.matches_refill_voids_lineups()')::oid AS oid) f`;
  check(
    'no web role executes matches_refill_voids_lineups',
    row.present && row.anon === false && row.authenticated === false,
    JSON.stringify(row),
  );
}

/** Every case; 22 checks. */
export async function lineupRefillCases({ databaseUrl, watch, check, event }) {
  const options = { max: 1, onnotice: () => {}, connection: { statement_timeout: 30_000 } };
  const conns = {
    watch,
    connA: postgres(databaseUrl, options),
    connB: postgres(databaseUrl, options),
  };
  try {
    await seed(watch, event);
    await parisReplacesLyon(watch, check);
    await pairCases(watch, check);
    await fillCases(watch, check);
    await soloBout(watch, check);
    await stampedHits(watch, check);
    await teamDeletes(watch, check);
    await whoRunsIt(watch, check);
    await lineupRefillRaces(conns, check, {
      bouts: RACE_BOUTS,
      lyon: LYON,
      paris: PARIS,
      clients: [refillId('71'), refillId('72')],
    });
  } finally {
    await Promise.all([conns.connA.end(), conns.connB.end()]);
  }
}
