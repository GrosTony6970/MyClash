import {
  seatKey,
  type ArmouryCallView,
  type ArmouryWeapon,
  type CallRoll,
  type CallRollKind,
  type CallSeat,
} from '@myclash/types/armoury';
import type { TeamRoster } from '../teams/team-roster-read';

/**
 * One call as the Armoury page shows it (spec "An Armoury call"), built from the rows the service
 * read. Pure. A seat for every number 1..size of both teams of every bout still in the call; an
 * empty Slot or a team with no names is a seat with no member name (Review Focus 2).
 */

export interface CallRow {
  id: string;
  started_at: string;
  closed_at: string | null;
}
export interface LinkRow {
  match_id: string;
  replaced: boolean;
  /** The bout's row, embedded (`matches(…)`). */
  matches: {
    red_team_id: string | null;
    blue_team_id: string | null;
    match_number_label: string | null;
  } | null;
}
export interface RollRow extends Record<string, unknown> {
  seq: number;
  match_id: string;
  team_id: string;
  number: number;
  kind: CallRollKind;
  fixes_seq: number | null;
  face: number | null;
  faces: number | null;
  weapon: string | null;
  typed: boolean;
}
export interface WeaponRow extends Record<string, unknown> {
  match_id: string;
  team_id: string;
  number: number;
  weapon: string;
}

const rollOf = (row: RollRow): CallRoll => ({
  seq: row.seq,
  matchId: row.match_id,
  teamId: row.team_id,
  number: row.number,
  kind: row.kind,
  fixesSeq: row.fixes_seq,
  face: row.face,
  faces: row.faces,
  weapon: row.weapon,
  typed: row.typed,
});

/** Her initiative faces in roll order, each through its latest fix (ruling 1423). */
function initiativeOf(rolls: readonly RollRow[], key: string): number[] {
  const own = rolls.filter((r) => seatKey(r.match_id, r.team_id, r.number) === key);
  const fixes = new Map<number, number>();
  for (const fix of own.filter((r) => r.kind === 'initiative_fix').sort((a, b) => a.seq - b.seq))
    fixes.set(fix.fixes_seq!, fix.face!);
  return own
    .filter((r) => r.kind === 'initiative')
    .sort((a, b) => a.seq - b.seq)
    .map((r) => fixes.get(r.seq) ?? r.face!);
}

/** The bouts still in the call, by their label then id: the order the seats are numbered in. */
const liveBouts = (links: readonly LinkRow[]) =>
  links
    .filter((l) => !l.replaced && l.matches?.red_team_id && l.matches.blue_team_id)
    .sort(
      (a, b) =>
        (a.matches?.match_number_label ?? '').localeCompare(b.matches?.match_number_label ?? '') ||
        a.match_id.localeCompare(b.match_id),
    );

export function callViewOf(
  call: CallRow,
  links: readonly LinkRow[],
  rolls: readonly RollRow[],
  weapons: readonly WeaponRow[],
  rosters: readonly TeamRoster[],
  stock: readonly ArmouryWeapon[] | null,
): ArmouryCallView {
  const rosterOf = new Map(rosters.map((r) => [r.teamId, r]));
  const weaponOf = new Map(
    weapons.map((w) => [seatKey(w.match_id, w.team_id, w.number), w.weapon]),
  );
  const seats: CallSeat[] = [];
  liveBouts(links).forEach((link, bout) => {
    const sides = [link.matches!.red_team_id!, link.matches!.blue_team_id!];
    sides.forEach((teamId, side) => {
      const roster = rosterOf.get(teamId);
      for (let number = 1; number <= (roster?.size ?? 0); number += 1) {
        const key = seatKey(link.match_id, teamId, number);
        seats.push({
          key,
          matchId: link.match_id,
          teamId,
          teamName: roster?.name ?? '',
          number,
          memberName: roster?.members.find((m) => m.position === number)?.name ?? null,
          order: bout * 100 + side * 20 + number,
          initiative: initiativeOf(rolls, key),
          weapon: weaponOf.get(key) ?? null,
        });
      }
    });
  });
  return {
    id: call.id,
    startedAt: call.started_at,
    closedAt: call.closed_at,
    seen: rolls.length,
    bouts: links.map((l) => ({
      matchId: l.match_id,
      redTeamId: l.matches?.red_team_id ?? null,
      blueTeamId: l.matches?.blue_team_id ?? null,
      replaced: l.replaced,
    })),
    seats,
    rolls: [...rolls].sort((a, b) => a.seq - b.seq).map(rollOf),
    stock: [...(stock ?? [])],
  };
}
