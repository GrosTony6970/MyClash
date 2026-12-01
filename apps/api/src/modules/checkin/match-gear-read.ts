import type { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { teamRostersOf } from '../teams/team-roster-read';
import { matchNotFound } from '../matches/pad-refusals';
import type { GearMemberWho, GearSideWho } from './gear';
import { databaseFailed } from '../../common/database-failed';

const BOUT_SELECT =
  'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, phases!inner(tournament_id, tournaments!inner(weapon, event_id))';

interface BoutRow {
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  phases: unknown;
}

/** One bout as the pad's gear panel needs it: who stands on each side, and the weapon. */
export interface BoutGearSides {
  weapon: string | null;
  red: GearSideWho;
  blue: GearSideWho;
}

/**
 * Who stands on each side of one bout, scoped to this event, for the pad's gear panel.
 *
 * A side is a Registration or a team (ADR-022). A Fighter's side is her Person. A team side is its
 * named members, read through the one roster reader (`teamRostersOf`): Slot holders by Slot number,
 * then the Reserves (rulings 1113, 1136). Each team is read on its own, so an unknown roster
 * empties that side only: a failed read, a read that does not return the team, or a team of another
 * Tournament is `members: null`, the pad shows nothing for it, the other side still answers, and a
 * warning names the bout and the team. Unknown is never "no names yet": only a team read back with
 * no member is `[]`.
 *
 * A staff session is event-scoped, so a match in another event is not this account's to read
 * however valid its id — and it answers 404, not 403, so the response cannot be used to confirm the
 * match exists elsewhere.
 */
export async function boutGearSides(
  db: SupabaseClient,
  eventId: string,
  matchId: string,
  logger: Logger,
): Promise<BoutGearSides> {
  const { data, error } = await db
    .from('matches')
    .select(BOUT_SELECT)
    .eq('id', matchId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of matches', error);
  if (!data) throw matchNotFound();

  const row = data as unknown as BoutRow;
  const tournament = tournamentOf(row);
  if (!tournament || tournament.event_id !== eventId) {
    throw matchNotFound();
  }

  const persons = await personsByRegistration(
    db,
    [row.red_registration_id, row.blue_registration_id].filter(
      (id): id is string => typeof id === 'string',
    ),
  );
  const sideOf = async (
    registrationId: string | null,
    teamId: string | null,
  ): Promise<GearSideWho> =>
    teamId
      ? {
          kind: 'team',
          members: await membersOf(db, { matchId, tournamentId: tournament.id }, teamId, logger),
        }
      : {
          kind: 'individual',
          personId: registrationId ? (persons.get(registrationId) ?? null) : null,
        };

  // One side after the other: each team's read stands alone, so one failing leaves the other whole.
  const red = await sideOf(row.red_registration_id, row.red_team_id);
  const blue = await sideOf(row.blue_registration_id, row.blue_team_id);
  return { weapon: tournament.weapon, red, blue };
}

/**
 * The bout's Tournament. Many-to-one embeds come back as objects, but a mis-shaped one is an
 * array; both hops are normalised rather than the shape trusted.
 */
function tournamentOf(
  row: BoutRow,
): { id: string | null; weapon: string | null; event_id: string } | null {
  const phase = (Array.isArray(row.phases) ? row.phases[0] : row.phases) as {
    tournament_id?: string | null;
    tournaments?: unknown;
  } | null;
  const embed = phase?.tournaments;
  const tournament = (Array.isArray(embed) ? embed[0] : embed) as {
    weapon: string | null;
    event_id: string;
  } | null;
  return tournament ? { id: phase?.tournament_id ?? null, ...tournament } : null;
}

/**
 * The named members of the team on one side, or null when the server does not know them: the read
 * failed, or it did not return this team of this bout's Tournament. Null is "unknown", never "no
 * names yet": each null leaves a warning naming the bout and the team.
 */
async function membersOf(
  db: SupabaseClient,
  bout: { matchId: string; tournamentId: string | null },
  teamId: string,
  logger: Logger,
): Promise<GearMemberWho[] | null> {
  const unknown = (why: string): null => {
    logger.warn(
      `gear panel: the roster of team ${teamId} on bout ${bout.matchId} ${why}, so the pad shows nothing for that side`,
    );
    return null;
  };
  let rosters;
  try {
    rosters = await teamRostersOf(db, { teamIds: [teamId] });
  } catch (err) {
    return unknown(`was not read (${err instanceof Error ? err.message : String(err)})`);
  }
  // By id: a read that answers more than one row must not name another team.
  const roster = rosters.find((read) => read.teamId === teamId);
  if (!roster) return unknown('did not come back');
  // The database ties a bout's team to `teams` only, not to the bout's Tournament (0282).
  if (roster.tournamentId !== bout.tournamentId) return unknown('is of another Tournament');
  return roster.members.map(({ teamSlotId, personId, name, position }) => ({
    teamSlotId,
    personId,
    name,
    position,
  }));
}

async function personsByRegistration(
  db: SupabaseClient,
  registrationIds: string[],
): Promise<Map<string, string | null>> {
  if (registrationIds.length === 0) return new Map();
  const { data, error } = await db
    .from('registrations')
    .select('id,person_id')
    .in('id', registrationIds);
  if (error) throw databaseFailed('the read of registrations', error);
  return new Map(
    ((data ?? []) as Array<{ id: string; person_id: string | null }>).map((row) => [
      row.id,
      row.person_id,
    ]),
  );
}
