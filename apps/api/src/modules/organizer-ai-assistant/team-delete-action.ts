/**
 * team-delete-action.ts — `delete_team`, Claude's draft that deletes one team (slice S9; rulings 1076,
 * 1080.11). Marie says "delete Lyon C". The draft holds the team, who is on it by name, and the Pools it
 * leaves: a team in a Pool with no Match leaves it. Its people stay on the Event.
 *
 * The owner is its own pre-check (`checkRemove`): a team that a Match or the bracket names is not deleted,
 * it is taken out. Apply asks the same again and compares the two whole.
 *
 * The race, accepted: somebody who comes onto the team between Apply's last check and the delete leaves it
 * without a word. The owner names its own two (`assertInNoBoutOrSlot`).
 */
import type { ReadableDraftAction } from '@myclash/types';
import { TEAM_OUT_STATUSES } from '@myclash/types/team-out';
import { z } from 'zod';
import { shownName } from '../persons/person-by-name';
import { readablePerson } from './draft-report';
import { storedReferee as person } from './pool-crew-draft';
import { ownerRefusal, shapeFaults } from './pool-round-action';
import type { RowKind, RowOwners } from './row-actions';
import { teamsGroundMisfit, teamsWritten } from './team-kinds';
import { personOf } from './teams-save-build';
import type { TeamsGround } from './teams-save-ground';
import { TEAMS_MOVED } from './teams-save-words';

type Action = Record<string, unknown>;

const DELETE = z.strictObject({
  kind: z.literal('delete_team'),
  tournamentId: z.string(),
  name: z.string().min(1),
  teamId: z.string(),
  team: z.string().min(1),
  out: z.enum(TEAM_OUT_STATUSES).nullable(),
  /** Everybody on it: the seats by number, then the Reserves. */
  members: z.array(person),
  /** The Pools it leaves, by name. */
  pools: z.array(z.string()),
});
type DeleteDraft = z.infer<typeof DELETE>;

/** Why the team is not deleted: a Match or the bracket names it. */
const inBouts = (team: string, out: boolean) =>
  `A Match or the bracket names ${team}, so it cannot be deleted. ` +
  (out
    ? 'It is out of the Tournament already, and it stays in its results.'
    : 'Take it out of the Tournament instead (draft_team_out): it then stays in the results, marked.');

/** The `delete_team` action of a team as it is now, or why there is none. */
export async function deleteTeamAction(
  { teams }: Pick<RowOwners, 'teams'>,
  ground: TeamsGround,
  teamId: string,
): Promise<{ action: Action } | { refusal: string }> {
  const { id, name } = ground.tournament;
  const team = ground.teams.find((one) => one.id === teamId);
  if (!team) return { refusal: TEAMS_MOVED };
  try {
    const { members, pools } = await teams.checkRemove(id, teamId);
    const action: DeleteDraft = {
      kind: 'delete_team',
      tournamentId: id,
      name,
      teamId,
      team: team.name,
      out: team.outStatus,
      members: members.map(({ personId }) => personOf(ground, personId)),
      pools,
    };
    return { action };
  } catch (error) {
    const refusal = ownerRefusal(error);
    if (!refusal) throw error;
    if (refusal.code !== 'team_in_bouts') return { refusal: TEAMS_MOVED };
    return { refusal: inBouts(shownName(team.name) ?? 'this team', team.outStatus !== null) };
  }
}

export const DELETE_TEAM: RowKind = {
  faults: (action) => shapeFaults(DELETE, action, 'A team delete'),
  misfit: (db, eventId, action, owners) =>
    teamsGroundMisfit(db, eventId, action, owners, (ground) =>
      deleteTeamAction(owners, ground, (action as DeleteDraft).teamId),
    ),
  apply: ({ teams }, _eventId, _actorUserId, action) => {
    const { tournamentId, teamId } = action as DeleteDraft;
    return teamsWritten(() => teams.remove(tournamentId, teamId));
  },
};

/** A `delete_team` action in words, as the draft stored it. */
export function readableTeamDelete(action: Action): ReadableDraftAction {
  const { data } = DELETE.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  return {
    kind: 'delete_team',
    tournament: shownName(data.name) ?? undefined,
    team: shownName(data.team) ?? undefined,
    ...(data.out && { out: data.out }),
    members: data.members.map((one) => readablePerson(one)),
    pools: data.pools.map((pool) => shownName(pool) ?? ''),
  };
}
