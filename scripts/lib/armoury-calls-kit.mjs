/**
 * What the cases of the Armoury call share (migration 0325, `armoury_start_call`, `armoury_roll`):
 * the rows, committed by `seed`, the two calls, and a transaction that is always rolled back. For
 * `armoury-calls-probe.mjs`, which runs the cases, and `armoury-calls-race.mjs`, the races.
 *
 * The rows, of a team Tournament of the cascade seed's Event, published, with an Armoury of one
 * longsword and one rapier: Lyon, Paris, Nantes, Nice and Marseille (teams of 3). Lyon fights Paris
 * (BOUT) and Nice (TWICE_BOUT), Nantes fights Nice (BOUT2); Lyon has no opponent yet (HALF_BOUT).
 * One bout per race, each Lyon against Paris and each in a committed call of its own. All
 * committed; the club delete takes them.
 */
const id = (n) => `ca5c0000-0000-4000-8000-0000000052${n}`;
export const TOURNAMENT = id('f1');
const PHASE = id('b1');
const COPY = id('d1');
export const LYON = id('11');
export const PARIS = id('12');
export const NANTES = id('13');
export const NICE = id('14');
export const MARSEILLE = id('15');
export const BOUT = id('31');
export const BOUT2 = id('32');
export const HALF_BOUT = id('33');
export const TWICE_BOUT = id('34');
export const RACE = {
  presses: id('35'),
  refillFirst: id('36'),
  rollFirst: id('37'),
  replace: id('38'),
};
/** The committed call of each race bout, by race. */
export const RACE_CALL = {};
export const NO_BOUT = id('ff');
export const USER = '11111111-1111-4111-8111-111111111111';
/** The id of press `n` (1 to 199). */
export const press = (n) => `ca5c0000-0000-4000-8000-0000000053${n.toString(16).padStart(2, '0')}`;

/** The Armoury of the seeded Tournament: one longsword, one rapier. */
export const STOCK = [
  { name: 'Longsword', count: 1 },
  { name: 'Rapier', count: 1 },
];

/** A seat of a press: bout, team, number, and what the press sends for it. */
export const seat = (bout, team, number, more = {}) => ({
  matchId: bout,
  teamId: team,
  number,
  ...more,
});

export async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind, armoury)
              VALUES (${TOURNAMENT}, ${event}, 'armoury-probe', 'Armoury probe', 'published', 'team',
                      ${watch.json(STOCK)})`;
  await watch`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'pool')`;
  await watch`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version,
                                       ruleset_config, scoring_config_json, digest)
              VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'armoury-probe')`;
  for (const [team, name] of [
    [LYON, 'Lyon'],
    [PARIS, 'Paris'],
    [NANTES, 'Nantes'],
    [NICE, 'Nice'],
    [MARSEILLE, 'Marseille'],
  ])
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${team}, ${TOURNAMENT}, ${name}, ${'armoury-' + name.toLowerCase()}, 3)`;
  const bouts = [
    [BOUT, LYON, PARIS],
    [BOUT2, NANTES, NICE],
    [HALF_BOUT, LYON, null],
    [TWICE_BOUT, LYON, NICE],
    ...Object.values(RACE).map((bout) => [bout, LYON, PARIS]),
  ];
  for (const [bout, red, blue] of bouts)
    await watch`INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id)
                VALUES (${bout}, ${PHASE}, ${COPY}, ${red}, ${blue})`;
  for (const [race, bout] of Object.entries(RACE)) {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      RACE_CALL[race] = await start(tx, [bout]);
    });
  }
}

/** `armoury_start_call` as the API calls it: the new call's id. */
export async function start(q, bouts, replace = false, tournament = TOURNAMENT) {
  const [row] = await q`SELECT armoury_start_call(${tournament}::uuid, ${bouts}::uuid[],
                                                  ${replace}::boolean, ${USER}::uuid) AS id`;
  return row.id;
}

/** `armoury_roll`: one press, its rows by `seq`. */
export const roll = (q, { call, client, seen, kind, seats, types = STOCK.length }) =>
  q`SELECT id, seq, client_uuid, match_id, team_id, number, kind, fixes_seq, face, faces, weapon,
           typed
      FROM armoury_roll(${call}::uuid, ${client}::uuid, ${seen}::int, ${kind}::text,
                        ${q.json(seats)}::jsonb, ${types}::int, ${USER}::uuid)`;

/** The live Match weapons of `bout`, as `team:number:weapon`, sorted. */
export const liveWeapons = async (q, bout) =>
  (
    await q`SELECT team_id, number, weapon FROM match_weapons
             WHERE match_id = ${bout} AND NOT voided`
  )
    .map((w) => `${w.team_id}:${w.number}:${w.weapon}`)
    .sort();

/**
 * The Match weapons of `bout` (or of one seat), voided ones too, as `weapon:voided_reason`, in the
 * order of the rolls that gave them (one transaction gives them all one `created_at`).
 */
export const allWeapons = async (q, bout, team = null, number = null) =>
  (
    await q`SELECT w.weapon, w.voided_reason FROM match_weapons w
              JOIN armoury_rolls r ON r.id = w.roll_id
             WHERE w.match_id = ${bout}
               AND (${team}::uuid IS NULL OR w.team_id = ${team})
               AND (${number}::int IS NULL OR w.number = ${number})
             ORDER BY r.seq, w.team_id`
  ).map((w) => `${w.weapon}:${w.voided_reason ?? 'live'}`);

export const rollCount = async (q, call) =>
  (await q`SELECT count(*)::int AS n FROM armoury_rolls WHERE call_id = ${call}`)[0].n;

const ROLLBACK = new Error('rollback');

/**
 * Runs `body(tx)` in a transaction it always rolls back. The body starts as the migrating role (it
 * may seed rows past RLS and grants) and calls `asService(tx)` before a call, as the API does.
 */
export async function rolledBack(watch, body) {
  let value;
  try {
    await watch.begin(async (tx) => {
      value = await body(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error };
  }
  return { value };
}

export const asService = (tx) => tx`SET LOCAL ROLE service_role`;
export const asOwner = (tx) => tx`RESET ROLE`;

/** A call inside a savepoint: its rows, or what it raised (the transaction goes on). */
export async function attempt(tx, body) {
  try {
    return { rows: await tx.savepoint((sp) => body(sp)) };
  } catch (error) {
    return { code: error.code, message: error.message, detail: error.detail };
  }
}

/** Did `refused` raise `code` with a message that starts with `prefix`? */
export const isRefusal = (refused, code, prefix) =>
  refused?.code === code && refused.message?.startsWith(prefix) === true;

/** A case whose `body` runs rolled back, then `holds(value)` judges it: one check. */
export async function rolledBackCase(watch, check, what, body, holds) {
  const result = await rolledBack(watch, body);
  const ok = result.error === undefined && holds(result.value);
  check(what, ok, result.error?.message ?? JSON.stringify(result.value));
}

/**
 * Gives `seats` a live weapon each, as rows a past press wrote (seq 1..n), past the function: the
 * held weapons a case starts from. Runs as the migrating role. Answers the call's roll count.
 */
export async function hold(tx, call, seats) {
  let seq = await rollCount(tx, call);
  for (const { matchId, teamId, number, weapon } of seats) {
    seq += 1;
    const [row] = await tx`
      INSERT INTO armoury_rolls (call_id, seq, client_uuid, match_id, team_id, number, kind, face,
                                 faces, weapon)
      VALUES (${call}, ${seq}, gen_random_uuid(), ${matchId}, ${teamId}, ${number}, 'weapon', 1, 1,
              ${weapon})
      RETURNING id`;
    await tx`INSERT INTO match_weapons (match_id, team_id, number, weapon, roll_id)
             VALUES (${matchId}, ${teamId}, ${number}, ${weapon}, ${row.id})`;
  }
  return seq;
}
