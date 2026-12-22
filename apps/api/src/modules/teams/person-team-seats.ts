import { ConflictException, Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AssignmentSummary, TeamSeat } from '@myclash/types/person-assignments';
import { sideKey } from '@myclash/types/side-key';
import { runningTeamBouts } from './team-bout-running';
import { isTeamPersonKeyViolation } from './team-member-refusals';
import { databaseFailed } from '../../common/database-failed';

/**
 * A Person on a team, when the Person is deleted (slice 1c-2a call 13, ruling 1107). The story:
 * Anna holds seat 2 of Lyon Blades (Team Open), and Lyon has fought. The organiser deletes Anna.
 *
 * - A plain delete refuses with a named 409 `person_in_team` that names Lyon and its Tournament.
 *   When Anna left every team she was on, her rows are retired, and the 409 is
 *   `person_fought_for_team` (ruling 1195).
 * - A force delete empties her seat (the seat stays, with no name) and takes her captain mark with
 *   it. It refuses only while a Lyon bout is running or paused: a completed team bout does not
 *   block, unlike a completed bout of her own as a Fighter.
 *
 * Team bouts never enter the report's `matchesAsFighter`: a force delete deletes every bout listed
 * there, and Lyon's bouts must survive Anna.
 */

/** Each row of the Person on a team, with its team and Tournament named. */
export const PERSON_SLOTS_SELECT =
  'team_id, tournament_id, position, is_captain, retired_at, teams(name, tournaments(name, event_id))';

type Embed<T> = T | T[] | null;
const first = <T>(value: Embed<T>): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

interface SlotRow {
  team_id: string;
  tournament_id: string;
  position: number | null;
  is_captain: boolean;
  retired_at: string | null;
  teams: Embed<{ name: string; tournaments: Embed<{ name: string; event_id: string }> }>;
}

interface PersonSlot extends TeamSeat {
  teamId: string;
  /** The Event of the team's Tournament: a name is never read out of another Event. */
  eventId: string | null;
  live: boolean;
}

const logger = new Logger('PersonTeamSeats');

/** Every row of the Person on a team, live or retired. Raises on error. */
async function slotsOf(db: SupabaseClient, personId: string): Promise<PersonSlot[]> {
  const { data, error } = await db
    .from('team_slots')
    .select(PERSON_SLOTS_SELECT)
    .eq('person_id', personId);
  if (error) throw databaseFailed('the read of team_slots', error);
  return ((data ?? []) as unknown as SlotRow[]).map((row) => {
    const team = first(row.teams);
    const tournament = first(team?.tournaments ?? null);
    return {
      teamId: row.team_id,
      teamName: team?.name ?? '',
      tournamentId: row.tournament_id,
      tournamentName: tournament?.name ?? '',
      eventId: tournament?.event_id ?? null,
      position: row.position,
      captain: row.is_captain,
      live: row.retired_at === null,
    };
  });
}

/** The report's team part: what a force delete empties, and the team bouts that stop it. */
export interface ReportTeamPart {
  teamSeats: TeamSeat[];
  /** The running or paused bouts of those teams, named as the report names a bout. */
  runningBouts: AssignmentSummary[];
}

/**
 * The Person's live seats and Reserve places in the Event and the running bouts of those teams,
 * scoped like the rest of the report: with `tournamentId`, that Tournament only. Withdrawing Anna
 * from the Longsword Open is then not stopped by a running Lyon bout, and lists no seat.
 */
export async function reportTeamPart(
  db: SupabaseClient,
  personId: string,
  eventId: string,
  tournamentId?: string,
): Promise<ReportTeamPart> {
  const slots = (await slotsOf(db, personId)).filter(
    (slot) =>
      slot.live &&
      slot.eventId === eventId &&
      (!tournamentId || slot.tournamentId === tournamentId),
  );
  if (slots.length === 0) return { teamSeats: [], runningBouts: [] };
  const byTeam = new Map(slots.map((slot) => [slot.teamId, slot]));
  const runningBouts: AssignmentSummary[] = [];
  for (const bout of await runningTeamBouts(db, [...byTeam.keys()])) {
    const sides = [sideKey(null, bout.red_team_id), sideKey(null, bout.blue_team_id)];
    const slot = sides.map((side) => (side === null ? undefined : byTeam.get(side))).find(Boolean);
    if (!slot) continue;
    runningBouts.push({
      matchId: bout.id,
      label: bout.match_number_label ?? '',
      status: bout.status,
      tournamentId: slot.tournamentId,
      tournamentName: slot.tournamentName,
    });
  }
  const teamSeats = slots.map(
    ({ teamName, tournamentId: id, tournamentName, position, captain }) => ({
      teamName,
      tournamentId: id,
      tournamentName,
      position,
      captain,
    }),
  );
  return { teamSeats, runningBouts };
}

/**
 * The teams named in a refusal: each once, with its Tournament, from the Person's Event only. A team
 * they left is not named.
 */
function personInTeam(slots: readonly PersonSlot[], eventId: string): ConflictException {
  const teams = new Map<string, { team: string; tournament: string }>();
  for (const slot of slots) {
    if (!slot.live || slot.eventId !== eventId) continue;
    teams.set(slot.teamId, { team: slot.teamName, tournament: slot.tournamentName });
  }
  return new ConflictException({
    reason: 'person_in_team',
    message: 'This Person is on a team. A force delete empties their seat.',
    params: { teams: [...teams.values()] },
  });
}

/**
 * Which of the two refusals the rows call for: `person_in_team` when one is live, or none is left to
 * read; `person_fought_for_team` when every row is of a team they left (rulings 1195, 1197; its
 * words, ruling 1277).
 */
function refusalOf(slots: readonly PersonSlot[], eventId: string): ConflictException {
  if (slots.length === 0 || slots.some((slot) => slot.live)) return personInTeam(slots, eventId);
  return new ConflictException({
    reason: 'person_fought_for_team',
    message:
      'This Person was on a team when one of its bouts was played or due. A force delete keeps those bouts and removes her name.',
  });
}

/**
 * A plain delete of a Person on a team, live row or retired: refused by name (`refusalOf`), before the
 * delete, which the deferred key would refuse at commit with a raw 400 otherwise. Null when the Person
 * has no row.
 */
export async function personInTeamRefusal(
  db: SupabaseClient,
  personId: string,
  eventId: string,
): Promise<ConflictException | null> {
  const slots = await slotsOf(db, personId);
  return slots.length === 0 ? null : refusalOf(slots, eventId);
}

/**
 * Force delete: the Person leaves every team, in one database call (0298
 * `release_person_team_rows`). A row that a hit, a card, a protest or a line-up names stays, retired,
 * with no Person and no captain mark: the bout keeps its hits and loses the name (ruling 1181).
 * Every other row goes, the retired ones too (ruling 1197). So each seat is empty. Called after every
 * check, before the Person delete.
 */
export async function deletePersonSlots(db: SupabaseClient, personId: string): Promise<void> {
  const { error } = await db.rpc('release_person_team_rows', { p_person_id: personId });
  if (error) throw databaseFailed('the call of release_person_team_rows', error);
}

/**
 * What a refused Person delete answers. THE RACE, named: a members write that names the Person
 * between the check (or the seat delete) and the Person delete fails the Person delete at commit
 * (23503 on the deferred key). The rows are read again and decide (`refusalOf`); a failed read is
 * `person_in_team` and names no team. Anything else: what `databaseFailed` answers.
 */
export async function personDeleteRefusal(
  db: SupabaseClient,
  personId: string,
  eventId: string,
  error: { code?: string | null; message?: string | null },
): Promise<Error> {
  if (!isTeamPersonKeyViolation(error)) return databaseFailed('the write of persons', error);
  try {
    return refusalOf(await slotsOf(db, personId), eventId);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logger.warn(
      `The teams of a refused Person delete were not read, the refusal names none: ${why}`,
    );
    return personInTeam([], eventId);
  }
}
