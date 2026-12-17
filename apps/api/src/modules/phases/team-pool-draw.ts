import { BadRequestException } from '@nestjs/common';
import { mulberry32, snakeSeed } from '@myclash/rules/scheduling';
import type { EntrantKind } from '../events/tournament-kind';

/**
 * How Pools of teams are drawn (decision 13 of the design, rulings 971 and 1109). A team has no
 * club, so the club and skill spread of individual Pools does not apply: the organiser picks a
 * spread by seed (snake), by the team's rating (`teamRatings`, snake), or a random draw.
 */
export type TeamSpread = 'seed' | 'rating' | 'random';

/**
 * What a team draw stores in its phase's `config_json`: a random draw keeps its seed, to replay.
 * A draw by rating stores no rating: the ratings change with each sync, as a Fighter's do.
 */
export type TeamDraw =
  { teamSpread: 'seed' } | { teamSpread: 'rating' } | { teamSpread: 'random'; drawSeed: number };

/** A draw as `orderTeams` deals it: a draw by rating carries each rated team's rating. */
export type TeamOrder =
  | Exclude<TeamDraw, { teamSpread: 'rating' }>
  | { teamSpread: 'rating'; ratings: ReadonlyMap<string, number> };

/** A team as the draw reads it (`teams(id, seed, created_at)`). */
export interface DrawTeam {
  id: string;
  seed: number | null;
  created_at: string;
}

/** The fields of a Pool generation the team draw judges. */
export interface TeamDrawFields {
  teamSpread?: TeamSpread;
  seed?: number;
  enforceSchoolSeparation?: boolean;
  enforceSkillBalance?: boolean;
}

const refused = (field: string, message: string) =>
  new BadRequestException({ code: 'entrant_kind_field', field, message });

/**
 * The team draw a Pool generation asks for, or null for an individual Tournament. Throws 400 for a
 * field the kind refuses: a team spread on an individual Tournament; on a team Tournament, no
 * spread, a club or skill spread, or a draw seed with a spread by seed or by rating (each draws
 * nothing).
 *
 * A random draw takes the body's `seed`, else `drawSeed()`, the server's. The individual path's
 * default of 42 (`localSearch`) is not a team default: a body with no seed gets a new draw.
 */
export function teamDrawOf(
  kind: EntrantKind,
  dto: TeamDrawFields,
  drawSeed: () => number,
): TeamDraw | null {
  if (kind !== 'team') {
    if (dto.teamSpread !== undefined) {
      throw refused('teamSpread', 'An individual Tournament does not take a team spread.');
    }
    return null;
  }
  if (dto.teamSpread === undefined) {
    throw refused(
      'teamSpread',
      'A team Tournament spreads its teams by seed, by rating or by random draw.',
    );
  }
  for (const field of ['enforceSchoolSeparation', 'enforceSkillBalance'] as const) {
    if (dto[field] !== undefined) {
      throw refused(
        field,
        'A team Tournament takes no club or skill switch: to spread by rating, use the rating spread.',
      );
    }
  }
  if (dto.teamSpread === 'random') {
    return { teamSpread: 'random', drawSeed: dto.seed ?? drawSeed() };
  }
  if (dto.seed !== undefined) {
    throw refused('seed', `A spread by ${dto.teamSpread} draws nothing, so it takes no draw seed.`);
  }
  return { teamSpread: dto.teamSpread };
}

/** By seed, a team with no seed last; then the first made; then by id, so the order is total. */
function bySeed(a: DrawTeam, b: DrawTeam): number {
  if (a.seed !== b.seed) {
    if (a.seed === null) return 1;
    if (b.seed === null) return -1;
    return a.seed - b.seed;
  }
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The one team order by rating (ruling 1109): the highest rating first, a team with no rating
 * last; teams of one rating, and the unrated, in seed order (`bySeed`, ruling 1119's seed order with
 * the team's own seed, ruling 982). The Pool draw by rating and the bracket by rating both use it.
 */
export function byRatingThenSeed(
  ratings: ReadonlyMap<string, number>,
): (a: DrawTeam, b: DrawTeam) => number {
  return (a, b) => {
    const ratingA = ratings.get(a.id);
    const ratingB = ratings.get(b.id);
    if (ratingA !== ratingB) {
      if (ratingA === undefined) return 1;
      if (ratingB === undefined) return -1;
      return ratingB - ratingA;
    }
    return bySeed(a, b);
  };
}

/** A copy of `items` in a Fisher-Yates order of `mulberry32(seed)`: one seed gives one order. */
export function shuffledWith<T>(items: readonly T[], seed: number): T[] {
  const order = [...items];
  const rng = mulberry32(seed);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j]!, order[i]!];
  }
  return order;
}

/**
 * The teams in draw order. A random draw shuffles the teams in the order they come, which is id
 * order (the read orders them by id), with `shuffledWith(drawSeed)`: one seed gives one draw,
 * whatever order the rows were written in.
 */
export function orderTeams(teams: readonly DrawTeam[], draw: TeamOrder): DrawTeam[] {
  if (draw.teamSpread === 'seed') return [...teams].sort(bySeed);
  if (draw.teamSpread === 'rating') return [...teams].sort(byRatingThenSeed(draw.ratings));
  return shuffledWith(teams, draw.drawSeed);
}

/**
 * Each Pool's teams, in seat order. Every spread numbers the draw order 1..N as each team's seed,
 * then snakes it over the Pools (`snakeSeed`, which keeps that order: it is handed no rating, so
 * the draw order is the only order). No local search: a team has no club to keep apart.
 */
export function teamPoolMap(
  teams: readonly DrawTeam[],
  poolCount: number,
  draw: TeamOrder,
): Map<number, string[]> {
  const entrants = orderTeams(teams, draw).map((team, index) => ({
    entrantId: team.id,
    clubId: null,
    skillRating: null,
    seed: index + 1,
  }));
  const pools = new Map<number, string[]>();
  for (const { poolIndex, entrantId } of snakeSeed(entrants, poolCount)) {
    pools.set(poolIndex, [...(pools.get(poolIndex) ?? []), entrantId]);
  }
  return pools;
}
