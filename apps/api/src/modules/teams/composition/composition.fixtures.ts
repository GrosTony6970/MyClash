import type { GenderCategory } from '@myclash/types/gender';
import type { MemberFact, RatingFact, TeamFacts } from './facts';

/**
 * Teams for the evaluator's stories, built as `teamFactsOf` answers them. Invented first names;
 * an id is the name in lower case.
 */

/** A rating taken (a number), taken and unrated, or not taken. */
export type Rated = number | 'unrated' | 'none';

export interface Named {
  name: string;
  club?: string;
  rated?: Rated;
  /** Absent: not known (null). */
  gender?: GenderCategory;
}

const ratingOf = (rated: Rated): RatingFact =>
  rated === 'none' ? { taken: false } : { taken: true, rating: rated === 'unrated' ? null : rated };

const memberOf = (named: Named, position: number | null): MemberFact => ({
  personId: named.name.toLowerCase(),
  position,
  clubId: named.club ?? null,
  rating: ratingOf(named.rated ?? 'none'),
  gender: named.gender ?? null,
});

/**
 * A team of `size` seats. `seats[i]` holds seat `i + 1`; a null leaves that seat empty. The
 * weapon is longsword unless said.
 */
export function factsOf(team: {
  size: number;
  seats?: (Named | null)[];
  reserves?: Named[];
  weapon?: string | null;
  mostDuels?: number | null;
}): TeamFacts {
  const seats = (team.seats ?? []).flatMap((named, index) =>
    named === null ? [] : [memberOf(named, index + 1)],
  );
  return {
    size: team.size,
    members: [...seats, ...(team.reserves ?? []).map((named) => memberOf(named, null))],
    weapon: team.weapon === undefined ? 'longsword' : team.weapon,
    mostDuels: team.mostDuels ?? null,
  };
}
