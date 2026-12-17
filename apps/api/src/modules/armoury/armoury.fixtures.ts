import type { TeamRoster } from '../teams/team-roster-read';
import type { LinkRow, RollRow } from './armoury-view';

/**
 * The rows the Armoury's tests share: Lyon A (Anna at number 2, numbers 1 and 3 empty) meets Dijon B
 * (no names) in bout 1 of Pool A; teams of 3. Imported by the tests and nothing else.
 */
export const T = '00000000-0000-4000-8000-0000000000a1';
export const CALL = '00000000-0000-4000-8000-0000000000c1';
export const BOUT = '00000000-0000-4000-8000-0000000000b1';
export const BOUT2 = '00000000-0000-4000-8000-0000000000b2';
export const LYON = '00000000-0000-4000-8000-0000000000e1';
export const DIJON = '00000000-0000-4000-8000-0000000000e2';
export const PRESS = '00000000-0000-4000-8000-0000000000f1';

export const roster = (
  teamId: string,
  name: string,
  named: { position: number; name: string }[] = [],
): TeamRoster => ({
  teamId,
  tournamentId: T,
  name,
  slug: name.toLowerCase(),
  size: 3,
  seed: null,
  color: null,
  logoUrl: null,
  outStatus: null,
  members: named.map(({ position, name: member }, i) => ({
    teamSlotId: `slot-${i}`,
    personId: `person-${i}`,
    position,
    captain: false,
    name: member,
    globalPersonId: null,
    hemaRatingsId: null,
  })),
});

export const link = (matchId = BOUT, replaced = false): LinkRow => ({
  match_id: matchId,
  replaced,
  matches: { red_team_id: LYON, blue_team_id: DIJON, match_number_label: 'L1-P1-M01' },
});

export const rollRow = (seq: number, over: Partial<RollRow> = {}): RollRow => ({
  seq,
  match_id: BOUT,
  team_id: LYON,
  number: 2,
  kind: 'initiative',
  fixes_seq: null,
  face: 14,
  faces: 20,
  weapon: null,
  typed: false,
  ...over,
});
