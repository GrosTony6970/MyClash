import type { MatchFormatConfig } from '@myclash/types';

/** A team Tournament's series of duels, per phase (`MatchFormatConfig.teamDuels`, slice 6). */
export type TeamDuels = NonNullable<MatchFormatConfig['teamDuels']>;

/** A team with fewer seats than duels: its name, its seats, and the duels it may have to fight. */
export interface SeatsShort {
  team: string;
  seats: number;
  duels: number;
}

/**
 * The teams with fewer seats than the most duels of a phase (slice 6 plan, Q2): "Paris has 3 seats
 * for 4 duels". A warning, never a refusal: the server takes any count from 1 to 10. A duel past
 * the seats goes to a Reserve who has not fought; with none, the pad offers "Duel lost: no
 * Fighter". No series of duels: none.
 */
export function seatsShort(
  teams: readonly { name: string; size: number }[],
  teamDuels: TeamDuels | null,
): SeatsShort[] {
  if (!teamDuels) return [];
  const duels = Math.max(teamDuels.pool.count, teamDuels.bracket.count, teamDuels.finals.count);
  return teams
    .filter((team) => team.size < duels)
    .map((team) => ({ team: team.name, seats: team.size, duels }));
}
