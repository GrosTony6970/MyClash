import { mostDuelsOf, type MatchFormatConfig } from '@myclash/types';

/** A team Tournament's series of duels, per phase (`MatchFormatConfig.teamDuels`, slice 6). */
export type TeamDuels = NonNullable<MatchFormatConfig['teamDuels']>;

const PHASES = ['pool', 'bracket', 'finals'] as const;

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/**
 * A stored series of duels, or null unless every phase holds a whole count and its `fightAll`. The
 * list read gives the row as stored, and an archive restore copies it raw: a hand-edited copy with
 * a phase missing must not throw on the Teams screen. Not the engine's schema: it would bring zod
 * and the rulesets barrel to every page that reads the teams.
 */
export function teamDuelsOf(value: unknown): TeamDuels | null {
  const phases = objectOf(value);
  const whole = PHASES.every((phase) => {
    const one = objectOf(phases?.[phase]);
    return Number.isInteger(one?.['count']) && typeof one?.['fightAll'] === 'boolean';
  });
  return whole ? (phases as TeamDuels) : null;
}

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
  const duels = mostDuelsOf(teamDuels);
  return teams
    .filter((team) => team.size < duels)
    .map((team) => ({ team: team.name, seats: team.size, duels }));
}
