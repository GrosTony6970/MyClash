import { boutOutcomes } from '@myclash/rulesets';
import { sideKey } from '@myclash/types/side-key';
import type { RankMetric } from './tournament-query.types';
import { percent, type QueryWords } from './tournament-query.words';

/**
 * The query tools' counts of an entrant's bouts, one rule for both kinds of Tournament (ruling
 * 1110): a side is a Registration or a team, and every side is keyed by `sideKey`, so a Fighter
 * and a team are counted alike. A bout's result is its stored winner and its end reason, never a
 * comparison of the scores.
 */

/** What the counts read of a bout (`vw_tournament_query_matches`, 0284). */
export interface StatsBout {
  match_id: string;
  status: string;
  red_registration_id?: string | null;
  blue_registration_id?: string | null;
  winner_registration_id?: string | null;
  /** A team side: the bout's Registration columns are null on that side. */
  red_team_id?: string | null;
  blue_team_id?: string | null;
  winner_team_id?: string | null;
  /** `matches.end_reason` — 'max_doubles' means BOTH sides LOST (0193). */
  end_reason?: string | null;
  red_score?: number | null;
  blue_score?: number | null;
}

/** One bout's doubles and afterblows (`vw_tournament_query_exchange_summary`). */
export interface StatsExchanges {
  match_id: string;
  doubles: number;
  afterblows: number;
}

export type StatLine = ReturnType<typeof zeroStats>;

/** The two sides of a bout, each null while it is not known yet (a bracket placeholder). */
export function sidesOf(match: StatsBout): { red: string | null; blue: string | null } {
  return {
    red: sideKey(match.red_registration_id, match.red_team_id),
    blue: sideKey(match.blue_registration_id, match.blue_team_id),
  };
}

/** Whether the side fights the bout, on either colour. */
export function onSide(match: StatsBout, side: string): boolean {
  const { red, blue } = sidesOf(match);
  return red === side || blue === side;
}

/**
 * The counts of each side in `sideIds`, over the completed bouts. Every id given is seeded, so a
 * side with no bout reads zeros; a bout of a side not given counts for no one.
 */
export function computeStats(
  sideIds: string[],
  matches: StatsBout[],
  exchanges: StatsExchanges[],
): Record<string, StatLine> {
  const byMatch = new Map(exchanges.map((row) => [row.match_id, row]));
  const stats = Object.fromEntries(sideIds.map((id) => [id, zeroStats()]));
  for (const match of matches.filter((row) => row.status === 'completed')) {
    const exchange = byMatch.get(match.match_id);
    const sides = sidesOf(match);
    // The one owner of a bout's result: a ceiling double loss is a loss for both, no winner a
    // draw, and a stored winner that is neither side a draw too.
    const outcome = boutOutcomes({
      winnerSideId: sideKey(match.winner_registration_id, match.winner_team_id),
      redSideId: sideKey(match.red_registration_id, match.red_team_id),
      blueSideId: sideKey(match.blue_registration_id, match.blue_team_id),
      endReason: match.end_reason ?? null,
    });
    for (const color of ['red', 'blue'] as const) {
      const id = sides[color];
      if (id === null || !stats[id]) continue;
      const ownScore =
        color === 'red' ? Number(match.red_score ?? 0) : Number(match.blue_score ?? 0);
      const otherScore =
        color === 'red' ? Number(match.blue_score ?? 0) : Number(match.red_score ?? 0);
      stats[id].matches += 1;
      stats[id].wins += outcome[color] === 'win' ? 1 : 0;
      stats[id].losses += outcome[color] === 'loss' ? 1 : 0;
      stats[id].pointsFor += ownScore;
      stats[id].pointsAgainst += otherScore;
      stats[id].doubles += Number(exchange?.doubles ?? 0);
      stats[id].afterblows += Number(exchange?.afterblows ?? 0);
    }
  }
  for (const value of Object.values(stats)) {
    value.winRate = value.matches > 0 ? value.wins / value.matches : 0;
    value.doublesRate = value.matches > 0 ? value.doubles / value.matches : 0;
    value.afterblowRate = value.matches > 0 ? value.afterblows / value.matches : 0;
  }
  return stats;
}

export function zeroStats() {
  return {
    matches: 0,
    wins: 0,
    losses: 0,
    pointsFor: 0,
    pointsAgainst: 0,
    doubles: 0,
    afterblows: 0,
    winRate: 0,
    doublesRate: 0,
    afterblowRate: 0,
  };
}

export function addStats(target: StatLine, source?: StatLine) {
  if (!source) return target;
  target.matches += source.matches;
  target.wins += source.wins;
  target.losses += source.losses;
  target.pointsFor += source.pointsFor;
  target.pointsAgainst += source.pointsAgainst;
  target.doubles += source.doubles;
  target.afterblows += source.afterblows;
  target.winRate = target.matches > 0 ? target.wins / target.matches : 0;
  return target;
}

function metricValue(stats: StatLine, metric: RankMetric) {
  if (metric === 'wins') return stats.wins;
  if (metric === 'win_rate') return stats.winRate;
  if (metric === 'doubles_rate') return stats.doublesRate;
  if (metric === 'afterblow_rate') return stats.afterblowRate;
  return stats.matches;
}

export function formatMetric(t: QueryWords, stats: StatLine, metric: RankMetric) {
  if (metric.endsWith('_rate')) return percent(t, metricValue(stats, metric));
  return metricValue(stats, metric);
}

/** How `rank_fighters` ranks, from its arguments; `max` is the cut of the list. */
export interface RankOptions {
  metric: RankMetric;
  minMatches: number;
  order: 'asc' | 'desc';
  max: number;
}

export function rankOptions(args: Record<string, unknown>, max: number): RankOptions {
  return {
    metric: (args['metric'] as RankMetric) ?? 'wins',
    minMatches: typeof args['min_matches'] === 'number' ? args['min_matches'] : 3,
    order: args['order'] === 'asc' ? 'asc' : 'desc',
    max,
  };
}

/**
 * The entrants with at least `minMatches` bouts, by the metric (best first, or worst first when
 * the order is `asc`), cut at `max`. The one ranking rule, for Fighters and teams.
 */
export function ranked<T>(
  entrants: T[],
  sideOf: (entrant: T) => string,
  stats: Record<string, StatLine>,
  options: RankOptions,
): Array<{ entrant: T; stats: StatLine }> {
  return entrants
    .map((entrant) => ({ entrant, stats: stats[sideOf(entrant)] }))
    .filter((row): row is { entrant: T; stats: StatLine } =>
      Boolean(row.stats && row.stats.matches >= options.minMatches),
    )
    .sort((a, b) => {
      const delta = metricValue(a.stats, options.metric) - metricValue(b.stats, options.metric);
      return options.order === 'asc' ? delta : -delta;
    })
    .slice(0, options.max);
}
