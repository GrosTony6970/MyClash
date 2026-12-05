/**
 * What the cases of the declared orders share (migration 0301, `record_match_orders`): the rows,
 * committed by `seed`, the call, and a case that is rolled back. For `orders-write-probe.mjs`, which
 * runs the cases, `orders-write-bounds.mjs`, what one call may touch, and `orders-write-race.mjs`,
 * which runs the races.
 *
 * The rows, of a team Tournament of the cascade seed's Event: Lyon (Anna 1, Ben 2, Chloé 3; Dan, a
 * Reserve; a row of number 2 and a Reserve row, both retired, of members who left), Paris (three
 * numbers, nobody named), Nantes (in no bout) and Marseille (the team a re-fill puts in). Lyon
 * fights Paris in the bout of the rolled-back cases, in a second one (the copy of a pair), in the
 * bout of the committed skips and in one bout per race; Lyon fights nobody yet in another. All
 * committed; the club delete takes them.
 */
import { isDeepStrictEqual } from 'node:util';

const id = (n) => `ca5c0000-0000-4000-8000-0000000051${n}`;
export const TOURNAMENT = id('f1');
const PHASE = id('b1');
const COPY = id('d1');
export const LYON = id('11');
export const PARIS = id('12');
export const NANTES = id('13');
export const MARSEILLE = id('14');
export const ROW = {
  Anna: id('21'),
  Ben: id('22'),
  Chloe: id('23'),
  Dan: id('24'),
  // Number 2 of a member who left, and a Reserve who left; neither names a Person any more.
  OldTwo: id('25'),
  OldReserve: id('26'),
};
const PEOPLE = { Anna: id('41'), Ben: id('42'), Chloe: id('43'), Dan: id('44') };
export const BOUT = id('31');
export const OTHER_BOUT = id('32');
export const HALF_BOUT = id('33');
export const SKIP_BOUT = id('34');
// One bout per race, each Lyon against Paris.
export const RACE = {
  pairs: id('35'),
  skips: id('36'),
  skipAndPair: id('37'),
  refillFirst: id('38'),
  pairFirst: id('39'),
};
export const STAFF = id('51');
// Who sent the pair: an account (no key).
export const USER = '11111111-1111-4111-8111-111111111111';
// No bout has this id.
export const NO_BOUT = id('ff');
/** The pad's id of pair `n` (1 to 31). */
export const pairId = (n) => id((0x60 + n).toString(16));

const place = (position, teamSlotId = null) => ({ position, teamSlotId });
/** Lyon: Chloé (3) first, then Anna (1), then Dan, the Reserve, as number 2. */
export const LYON_ORDER = [place(3, ROW.Chloe), place(1, ROW.Anna), place(2, ROW.Dan)];
/** Paris: 3, 1, 2, with nobody named. */
export const PARIS_ORDER = [place(3), place(1), place(2)];
export { place };

/** The two Orders as the API sends them: red's team, then blue's. */
export const pair = (lyon = LYON_ORDER, paris = PARIS_ORDER) => [
  { teamId: LYON, places: lyon },
  { teamId: PARIS, places: paris },
];

/** The rows every case reads, committed. */
export async function seed(watch, event) {
  await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
              VALUES (${TOURNAMENT}, ${event}, 'orders-probe', 'Orders probe', 'published', 'team')`;
  await watch`INSERT INTO phases (id, tournament_id, type) VALUES (${PHASE}, ${TOURNAMENT}, 'pool')`;
  await watch`INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version,
                                       ruleset_config, scoring_config_json, digest)
              VALUES (${COPY}, ${TOURNAMENT}, 'TF_v1', '1.1.0', '{}', '{}', 'orders-probe')`;
  for (const [team, name] of [
    [LYON, 'Lyon'],
    [PARIS, 'Paris'],
    [NANTES, 'Nantes'],
    [MARSEILLE, 'Marseille'],
  ])
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${team}, ${TOURNAMENT}, ${name}, ${'orders-' + name.toLowerCase()}, 3)`;
  for (const [name, person] of Object.entries(PEOPLE))
    await watch`INSERT INTO persons (id, event_id, given_name, family_name)
                VALUES (${person}, ${event}, ${name}, 'Orders')`;
  await watch`INSERT INTO team_slots (id, team_id, tournament_id, position, person_id, retired_at)
              VALUES (${ROW.Anna}, ${LYON}, ${TOURNAMENT}, 1, ${PEOPLE.Anna}, NULL),
                     (${ROW.Ben}, ${LYON}, ${TOURNAMENT}, 2, ${PEOPLE.Ben}, NULL),
                     (${ROW.Chloe}, ${LYON}, ${TOURNAMENT}, 3, ${PEOPLE.Chloe}, NULL),
                     (${ROW.Dan}, ${LYON}, ${TOURNAMENT}, NULL, ${PEOPLE.Dan}, NULL),
                     (${ROW.OldTwo}, ${LYON}, ${TOURNAMENT}, 2, NULL, '2026-10-01'),
                     (${ROW.OldReserve}, ${LYON}, ${TOURNAMENT}, NULL, NULL, '2026-10-01')`;
  await watch`INSERT INTO event_staff_accounts (id, event_id, display_name, username, pin_hash)
              VALUES (${STAFF}, ${event}, 'Orders probe', 'orders-probe', 'none')`;
  const bouts = [
    [BOUT, PARIS],
    [OTHER_BOUT, PARIS],
    [HALF_BOUT, null],
    [SKIP_BOUT, PARIS],
    ...Object.values(RACE).map((bout) => [bout, PARIS]),
  ];
  for (const [bout, blue] of bouts)
    await watch`INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id)
                VALUES (${bout}, ${PHASE}, ${COPY}, ${LYON}, ${blue})`;
}

/** The call: pair `client` of `bout`, or a skip; the rows it answers. */
export const record = (q, sent) => {
  const { client, bout, orders, replaces, skip, by, staff } = {
    bout: BOUT,
    orders: pair(),
    replaces: null,
    skip: false,
    by: null,
    staff: null,
    ...sent,
  };
  return q`SELECT id, client_uuid, match_id, team_id, place, position, team_slot_id, voided,
                  voided_reason, by_user_id, staff_account_id
             FROM record_match_orders(${client}::uuid, ${bout}::uuid,
                                      ${orders === null ? null : q.json(orders)}::jsonb,
                                      ${replaces}::uuid, ${skip}::boolean, ${by}::uuid,
                                      ${staff}::uuid)`;
};

/** Every row of `bout`'s Orders: live ones first, then by team (Lyon first) and place. */
export const rowsOf = (q, bout) =>
  q`SELECT client_uuid, team_id, place, position, team_slot_id, voided, voided_reason
      FROM match_orders WHERE match_id = ${bout}
     ORDER BY voided, team_id = ${LYON} DESC, place`;

export const refill = (q, bout, red, blue) =>
  q`UPDATE matches SET red_team_id = ${red}, blue_team_id = ${blue} WHERE id = ${bout}`;

const ROLLBACK = new Error('rollback');

/** Runs `body` as the service role in a transaction it always rolls back; its value or error. */
export async function rolledBack(watch, body) {
  let value;
  try {
    await watch.begin(async (tx) => {
      await tx`SET LOCAL ROLE service_role`;
      value = await body(tx);
      throw ROLLBACK;
    });
  } catch (error) {
    if (error !== ROLLBACK) return { error };
  }
  return { value };
}

/** A call inside a savepoint: its rows, or what it raised (the transaction goes on). */
export async function attempt(tx, body) {
  try {
    return { rows: await tx.savepoint((sp) => body(sp)) };
  } catch (error) {
    return {
      code: error.code,
      message: error.message,
      detail: error.detail === undefined ? undefined : JSON.parse(error.detail),
    };
  }
}

export const said = ({ error, value }) => error?.message ?? JSON.stringify(value);

/** A case whose `body` runs rolled back, then `holds(value)` judges what it answered: one check. */
export async function rolledBackCase(watch, check, what, body, holds) {
  const result = await rolledBack(watch, body);
  check(what, result.error === undefined && holds(result.value), said(result));
}

/** Is `refused` the refusal `code` `prefix` with exactly `detail`? */
export const isRefusal = (refused, code, prefix, detail) =>
  refused?.code === code &&
  refused.message?.startsWith(prefix) === true &&
  isDeepStrictEqual(refused.detail, detail);
