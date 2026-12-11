import { describe, expect, it } from 'vitest';
import { computeRankingsFromContributions } from './league-scoring';
import type { LeagueScoringConfig, LeagueTournamentContribution } from './league-types';

/**
 * The ranker numbers every row of a table in its own order (ruling 1376).
 *
 * Two Fighters level on every tie-breaker share a rank, so the rank alone cannot say which of
 * them comes first. The ranker still lists them in one order (`compareRankings` ends on the name,
 * then the id). `position` keeps that order: it is stored with the row (migration 0309), and the
 * standings read sorts by it. Without it, a re-read of the table showed the tied Fighters in
 * whatever order the database returned them.
 */

const config: Pick<LeagueScoringConfig, 'tieBreakers'> = {
  tieBreakers: ['total_points', 'participation_count', 'medal_count', 'double_hit_average'],
};

function contribution(
  fighterId: string,
  fighterName: string,
  leaguePoints: number,
  rankingGroupKey = 'longsword',
): LeagueTournamentContribution {
  return {
    leagueId: 'league-1',
    tournamentId: 'tournament-1',
    eventId: 'event-1',
    fighterId,
    fighterName,
    clubName: null,
    clubCity: null,
    rankingGroupKey,
    weapon: 'Longsword',
    groupName: 'Open',
    finalRank: 1,
    leaguePoints,
    medal: null,
    doubleHits: 0,
  };
}

describe('the position of a row in its League table', () => {
  it('numbers the rows 1, 2, 3 in the ranker order, tied Fighters by name', () => {
    // Zoé comes first in the input: the name, not the input, decides the order.
    const rows = computeRankingsFromContributions(config, [
      contribution('gp-zoe', 'Zoé', 10),
      contribution('gp-marc', 'Marc', 16),
      contribution('gp-adele', 'Adèle', 10),
    ]);

    expect(rows.map((row) => [row.fighterName, row.rank, row.position])).toEqual([
      ['Marc', 1, 1],
      ['Adèle', 2, 2],
      ['Zoé', 2, 3],
    ]);
  });

  it('starts again at 1 in each table', () => {
    const rows = computeRankingsFromContributions(config, [
      contribution('gp-zoe', 'Zoé', 10, 'sabre'),
      contribution('gp-marc', 'Marc', 16),
      contribution('gp-adele', 'Adèle', 10),
      contribution('gp-ana', 'Ana', 10, 'sabre'),
    ]);

    expect(rows.map((row) => [row.rankingGroupKey, row.fighterName, row.position])).toEqual([
      ['longsword', 'Marc', 1],
      ['longsword', 'Adèle', 2],
      ['sabre', 'Ana', 1],
      ['sabre', 'Zoé', 2],
    ]);
  });
});
