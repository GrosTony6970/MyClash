/**
 * archive-rankings.ts — the rankings report of an organizer archive (`rankings.csv`), split out of
 * archive-reports.ts: each entrant's wins and points over the Tournament's completed bouts.
 *
 * A pure function over the collected snapshot, as the other reports.
 */
import type { ColourPair } from '@myclash/types/screen-board';
import { boutPoints } from '@myclash/types/series-board';
import { liveForfeitPolicy } from '../teams/team-page';
import { boutSideKey, sideName, winnerSideKey, type SideNames } from './archive-report-sides';
import type { ReportRows } from './archive-reports';
import type { ArchiveRow } from './archive.types';

type Score = { wins: number; pointsFor: number; pointsAgainst: number };

const NO_SCORE: Score = Object.freeze({ wins: 0, pointsFor: 0, pointsAgainst: 0 });

/** The archive's forfeit records, by bout. */
function forfeitsByBout(forfeits: ArchiveRow[]): Map<unknown, ArchiveRow[]> {
  const byBout = new Map<unknown, ArchiveRow[]>();
  for (const forfeit of forfeits) {
    byBout.set(forfeit['match_id'], [...(byBout.get(forfeit['match_id']) ?? []), forfeit]);
  }
  return byBout;
}

/**
 * The points a bout adds to its sides (calls 19, 24, 25; `boutPoints`, the standings' owner): a
 * series of duels' sum of its duels, under its live forfeit's policy; any other bout's scores, as
 * before (the anti-goal).
 *
 * One sum, two sources of "is it a duel bout?": this report reads each bout's own copy (call 36),
 * the Pool standings read the Tournament's format of now (`pool-standings.service.ts`, call 26).
 * They differ only after an audited switch mid-Pools: a best-of bout 5–3, 2–4, 5–1 fought before
 * duels were turned on counts 5–1 here and 12–8 in the standings.
 */
function rankingPoints(
  match: ArchiveRow,
  duels: boolean,
  forfeits: Map<unknown, ArchiveRow[]>,
): ColourPair {
  const row = {
    red_score: Number(match['red_score'] ?? 0),
    blue_score: Number(match['blue_score'] ?? 0),
    current_round: (match['current_round'] as number | null | undefined) ?? null,
    rounds_json: match['rounds_json'],
    end_reason: (match['end_reason'] as string | null | undefined) ?? null,
  };
  const policy = liveForfeitPolicy({ match_forfeits: forfeits.get(match['id']) ?? [] });
  return boutPoints(row, duels, policy);
}

/** One completed bout into its sides' scores. A bout with a side that is not ranked adds nothing. */
function addBout(
  points: Map<string, Score>,
  match: ArchiveRow,
  duels: boolean,
  forfeits: Map<unknown, ArchiveRow[]>,
): void {
  const redId = boutSideKey(match, 'red');
  const blueId = boutSideKey(match, 'blue');
  if (!redId || !blueId) return;
  const red = points.get(redId);
  const blue = points.get(blueId);
  if (!red || !blue) return;
  const { red: redScore, blue: blueScore } = rankingPoints(match, duels, forfeits);
  red.pointsFor += redScore;
  red.pointsAgainst += blueScore;
  blue.pointsFor += blueScore;
  blue.pointsAgainst += redScore;
  const winnerId = winnerSideKey(match);
  if (winnerId === redId) red.wins += 1;
  if (winnerId === blueId) blue.wins += 1;
}

/** `duelBouts`: the ids of the bouts whose copy runs a series of duels. */
export function rankingsRows(
  matches: ArchiveRow[],
  names: SideNames,
  duelBouts: Set<string>,
  matchForfeits: ArchiveRow[],
): ReportRows {
  // The entrants are the sides the Tournament's bouts are fought by: its teams when it has any (a
  // team Tournament's bouts hold no Registration), its Registrations otherwise.
  const byTeam = names.teams.length > 0;
  const entrants = byTeam ? names.teams : names.registrations;
  const points = new Map<string, Score>();
  for (const entrant of entrants) {
    points.set(entrant['id'] as string, { wins: 0, pointsFor: 0, pointsAgainst: 0 });
  }
  const forfeits = forfeitsByBout(matchForfeits);
  for (const match of matches.filter((row) => row['status'] === 'completed')) {
    addBout(points, match, duelBouts.has(match['id'] as string), forfeits);
  }
  const ranked = [...entrants].sort((a, b) => {
    const left = points.get(a['id'] as string) ?? NO_SCORE;
    const right = points.get(b['id'] as string) ?? NO_SCORE;
    return (
      right.wins - left.wins ||
      right.pointsFor - left.pointsFor ||
      left.pointsAgainst - right.pointsAgainst
    );
  });
  return [
    ['rank', 'name', 'wins', 'points_for', 'points_against'],
    ...ranked.map((entrant, index) => {
      const score = points.get(entrant['id'] as string) ?? NO_SCORE;
      return [
        index + 1,
        byTeam ? sideName(null, entrant['id'], names) : sideName(entrant['id'], null, names),
        score.wins,
        score.pointsFor,
        score.pointsAgainst,
      ];
    }),
  ];
}
