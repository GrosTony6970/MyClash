/**
 * Part of check 25 of the RLS probe (`team-tables-probe.mjs` runs it): a slot stamp holds (migration
 * 0297): who was on the piste for a side when a hit, a card or a protest was recorded.
 *
 * Each write runs AS THE OWNER in a savepoint rolled back, on the seed's bout of the published team
 * Tournament and its team's captain Slot. A refusal is matched by the name of the check. For each
 * stamp (a hit's red one and its blue one, a card's, a protest's), refused: a Slot with no number, a
 * number 0, a number 11. Taken: number 1 with the Slot, number 10 with no Slot (ruling 1179).
 */

import { errorOf } from './match-rules-probe-kit.mjs';

// The seed's published team Tournament, its team, its captain's Slot and its bout
// (rls-probe-seed.sql).
const TEAM_TOURNAMENT = '77777777-0000-4000-8000-00000000007a';
const TEAM = '7ea00000-0000-4000-8000-00000000000a';
const SLOT = '75100000-0000-4000-8000-00000000000a';
const BOUT = 'dddddddd-0000-4000-8000-00000000007a';

const SHEET_ENTRY = { tournament_id: TEAM_TOURNAMENT, team_id: TEAM };

/** Each stamp: its two columns, its two checks, and what else its row holds. */
const STAMPS = [
  {
    what: "a hit's red stamp",
    table: 'exchanges',
    columns: ['red_team_slot_id', 'red_position'],
    hasNumber: 'exchanges_red_stamp_has_number',
    inRange: 'exchanges_red_position_check',
    row: { type: 'clean' },
  },
  {
    what: "a hit's blue stamp",
    table: 'exchanges',
    columns: ['blue_team_slot_id', 'blue_position'],
    hasNumber: 'exchanges_blue_stamp_has_number',
    inRange: 'exchanges_blue_position_check',
    row: { type: 'clean' },
  },
  {
    what: "a card's stamp",
    table: 'match_penalties',
    columns: ['team_slot_id', 'position'],
    hasNumber: 'match_penalties_stamp_has_number',
    inRange: 'match_penalties_position_check',
    row: { ...SHEET_ENTRY, card: 'yellow' },
  },
  {
    what: "a protest's stamp",
    table: 'match_protests',
    columns: ['team_slot_id', 'position'],
    hasNumber: 'match_protests_stamp_has_number',
    inRange: 'match_protests_position_check',
    row: SHEET_ENTRY,
  },
];

/** The stamps tried on one side: what it is, the Slot, the number, and which check refuses it. */
const triedOn = ({ hasNumber, inRange }) => [
  ['a Slot with no number', SLOT, null, hasNumber],
  ['number 0', SLOT, 0, inRange],
  ['number 11', SLOT, 11, inRange],
  ['number 1 with its Slot', SLOT, 1, null],
  ['number 10 with no Slot', null, 10, null],
];

/** A row of the stamp's table on the bout, stamped; the Slot's key, checked at commit, is forced. */
async function writeStamped(sp, { table, columns, row }, slot, number) {
  const full = {
    client_uuid: crypto.randomUUID(),
    match_id: BOUT,
    sequence: 1,
    occurred_at: new Date(),
    ...row,
    [columns[0]]: slot,
    [columns[1]]: number,
  };
  await sp`INSERT INTO ${sp(table)} ${sp(full)}`;
  await sp`SET CONSTRAINTS ALL IMMEDIATE`;
}

/** Each stamp taken or refused as it must not be, as a sentence; none when all is right. */
export async function slotStampFailures(tx) {
  const failures = [];
  for (const stamp of STAMPS) {
    for (const [tried, slot, number, refusedBy] of triedOn(stamp)) {
      const error = await errorOf(tx, (sp) => writeStamped(sp, stamp, slot, number));
      const by = error ? (error.constraint_name ?? error.message) : null;
      if (by !== refusedBy) {
        failures.push(
          `check 25: ${stamp.what}, ${tried}: ${by ? `refused by ${by}` : 'taken'}, not ${refusedBy ? `refused by ${refusedBy}` : 'taken'}`,
        );
      }
    }
  }
  return failures;
}
