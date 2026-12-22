/**
 * team-ratings-action.ts — `refresh_team_ratings`, Claude's draft of "Refresh ratings" (slice S9, ruling
 * 1080.12): the rating of everybody on a team, read again from HEMA Ratings before the draw. The draft says
 * how many people; the report how many ratings were written, and which teams accepted as they are have other
 * numbers now. No rating of anybody is in the draft, in its words or in its report.
 *
 * The owner is its own pre-check (`checkRefresh`). It writes all the ratings in one call; when its judgement
 * of the teams after that call fails, it throws though they are written, and Apply says that part of it may
 * have run: a new draft writes the same ratings again.
 */
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import { z } from 'zod';
import { shownName } from '../persons/person-by-name';
import { ownerRefusal, shapeFaults } from './pool-round-action';
import type { RowKind, RowOwners } from './row-actions';
import { teamsGroundMisfit, teamsWritten } from './team-kinds';
import type { TeamsGround } from './teams-save-ground';
import { TEAMS_MOVED } from './teams-save-words';

type Action = Record<string, unknown>;

const REFRESH = z.strictObject({
  kind: z.literal('refresh_team_ratings'),
  tournamentId: z.string(),
  name: z.string().min(1),
  /** How many people are on a team, the Reserves too. */
  members: z.number().int().min(1),
});
type RefreshDraft = z.infer<typeof REFRESH>;

/** Why the ratings are not read again, by the owner's code. */
const SAID: Readonly<Record<string, string>> = {
  team_rule_no_rating:
    'This Tournament has no team rule on ratings, or no weapon, so MyClash takes no rating of its teams.',
  ratings_frozen_by_draw:
    'The Pools or the bracket of this Tournament are drawn, so the ratings of its teams stay as they were.',
  hema_ratings_not_synced:
    'HEMA Ratings has not been read on this server yet, so there is nothing to read the ratings from: ask ' +
    'again later.',
  team_rules_unreadable:
    'The stored team rules of this Tournament cannot be read: save new ones in MyClash to replace them.',
  entrant_kind_mismatch: TEAMS_MOVED,
  tournament_not_found: TEAMS_MOVED,
};

/** The `refresh_team_ratings` action of the Tournament as it is now, or why there is none. */
export async function refreshRatingsAction(
  { teamComposition }: Pick<RowOwners, 'teamComposition'>,
  { tournament }: TeamsGround,
): Promise<{ action: Action } | { refusal: string }> {
  const { id, name } = tournament;
  try {
    const { members } = await teamComposition.checkRefresh(id);
    if (members === 0) return { refusal: 'Nobody is on a team of this Tournament yet.' };
    return { action: { kind: 'refresh_team_ratings', tournamentId: id, name, members } };
  } catch (error) {
    const code = ownerRefusal(error)?.code ?? '';
    if (!Object.hasOwn(SAID, code)) throw error;
    return { refusal: SAID[code]! };
  }
}

async function refreshRatings(
  { teamComposition }: RowOwners,
  { tournamentId }: RefreshDraft,
): Promise<DraftReport> {
  const done = await teamsWritten(() => teamComposition.refreshRatings(tournamentId));
  return {
    ...{ done: [], skipped: [], notSaved: [] },
    ratings: { written: done.members, acceptedMoved: done.acceptedMoved.map(shownName) },
  };
}

export const REFRESH_TEAM_RATINGS: RowKind = {
  faults: (action) => shapeFaults(REFRESH, action, 'A draft of the ratings of teams'),
  misfit: (db, eventId, action, owners) =>
    teamsGroundMisfit(db, eventId, action, owners, (ground) =>
      refreshRatingsAction(owners, ground),
    ),
  apply: (owners, _eventId, _actorUserId, action) => refreshRatings(owners, action as RefreshDraft),
};

/** A `refresh_team_ratings` action in words, as the draft stored it. */
export function readableRatingsRefresh(action: Action): ReadableDraftAction {
  const { data } = REFRESH.safeParse(action);
  if (!data) return { kind: 'unsupported' };
  const { name, members } = data;
  return { kind: 'refresh_team_ratings', tournament: shownName(name) ?? undefined, members };
}
