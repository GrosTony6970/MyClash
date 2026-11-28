import type { RosterMember, TeamRoster } from './team-roster-read';

/**
 * A team's rating (ruling 1109): the average weighted HEMA rating of its rated Slot holders. A
 * Slot holder is a live member on a numbered seat. A Reserve does not count, a seat with nobody
 * named does not count, and a Slot holder with no rating does not count. A team with no rated
 * Slot holder has no rating: it is absent from the map, and every order puts it last.
 *
 * Pure: the rosters come from `teamRostersOf`, the ratings from `resolveWeightedRatings` for the
 * ids `slotHolderHemaIds` names. No weapon on the Tournament gives no rating, so no team is rated.
 */

type RatedRoster = Pick<TeamRoster, 'teamId' | 'members'>;

const slotHolders = (roster: RatedRoster): RosterMember[] =>
  roster.members.filter((member) => member.position !== null);

/** The HEMA Ratings ids of every Slot holder of the rosters, each once: the ids to rate. */
export function slotHolderHemaIds(rosters: readonly RatedRoster[]): string[] {
  const ids = rosters.flatMap((roster) => slotHolders(roster).map((m) => m.hemaRatingsId));
  return [...new Set(ids.filter((id): id is string => id !== null))];
}

/** Each rated team's rating, by team id. */
export function teamRatings(
  rosters: readonly RatedRoster[],
  ratingsByHemaId: ReadonlyMap<string, number>,
): Map<string, number> {
  const ratings = new Map<string, number>();
  for (const roster of rosters) {
    const rated = slotHolders(roster).flatMap((member) => {
      const rating =
        member.hemaRatingsId === null ? undefined : ratingsByHemaId.get(member.hemaRatingsId);
      return rating === undefined ? [] : [rating];
    });
    if (rated.length === 0) continue;
    ratings.set(roster.teamId, rated.reduce((sum, rating) => sum + rating, 0) / rated.length);
  }
  return ratings;
}
