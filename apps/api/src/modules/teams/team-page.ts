import { runsRounds, seriesPlan } from '@myclash/rules';
import { FORFEIT_REASONS } from '@myclash/rulesets';
import { boutPoints } from '@myclash/types/series-board';
import type {
  PublicTeam,
  PublicTeamBout,
  PublicTeamOnPage,
  PublicTeamScorerRow,
  PublicTeamScorers,
} from '@myclash/types/public-team';
import { BOUT_RULES } from '../matches/bout-rules';
import { TEAM_SIDE_EMBEDS } from '../matches/bout-side-labels';
import type { PricedSheet } from '../matches/priced-sheets';
import { ROUND_CODE_EMBEDS, roundCodeFromMatchRow } from '../matches/round-code.helper';
import type { TeamEmbed } from '../matches/side-label';
import {
  byNumber,
  scorerRowWire,
  teamScorers,
  topOf,
  type ScorerNames,
} from '../matches/team-scorers';
import { matchFormatContext } from '../matches/time-limit-result';
import { ownBoutSide } from '../persons/own-bout-side';
import type { FighterSlugs } from './team-member-links';
import type { TeamRoster } from './team-roster-read';

/**
 * A team's public page and its place in the teams list (slice 4 plan, A4; calls 8, 15, 18). Pure:
 * the reads are `PublicTeamsService`'s.
 */

/** The team as the public reads it: no Person id, no `checked`, no seed (call 18). */
export function publicTeamOf(roster: TeamRoster): PublicTeam {
  return {
    sideId: roster.teamId,
    name: roster.name,
    slug: roster.slug,
    colour: roster.color,
    logoUrl: roster.logoUrl,
    size: roster.size,
    captainName: roster.members.find((member) => member.captain)?.name ?? null,
    // The roster's order: the Slot holders by number, then the Reserves (`teamRostersOf`).
    members: roster.members.map(({ name, position, captain }) => ({ name, position, captain })),
    // An out team stays on the public lists, marked (ruling 1343).
    outStatus: roster.outStatus,
  };
}

/** The team on its own page: each member with her fighter page's slug, when it answers (A5). */
export function teamOnPageOf(roster: TeamRoster, slugs: FighterSlugs): PublicTeamOnPage {
  return {
    ...publicTeamOf(roster),
    members: roster.members.map(({ teamSlotId, name, position, captain }) => ({
      name,
      position,
      captain,
      fighterSlug: slugs.get(teamSlotId) ?? null,
    })),
  };
}

/**
 * A team's bouts in its Tournament. No Registration column: a team Tournament's sides are teams
 * (0282), so `ownBoutSide` reads its winner from `winner_team_id`. The phase's type and the bout's
 * copy of its rules (`BOUT_RULES`) say how many rounds it is fought over (`matchFormatContext`).
 * A duel bout's points read its duels and its forfeit records (`seriesPoints`, calls 19, 24).
 */
export const TEAM_BOUT_SELECT =
  'id, status, red_team_id, blue_team_id, winner_team_id, end_reason, red_score, blue_score, ' +
  'match_number_label, scheduled_at, red_round_wins, blue_round_wins, rounds_json, current_round, ' +
  `${TEAM_SIDE_EMBEDS}, ` +
  `phases!inner(type,tournament_id,config_json,tournaments(weapon,name)),${ROUND_CODE_EMBEDS}, ` +
  `${BOUT_RULES}, ` +
  'match_forfeits(score_policy, reason, voided_at, replaced_at)';

/**
 * The `score_policy` of the bout's live forfeit (call 24), null when it has none. A forfeit only:
 * the table holds result overrides too, and an override never enters the points (call 25, the
 * standings' own filter, `FORFEIT_REASONS`). The archive's rankings report reads it too, over the
 * bout's records in the archive.
 */
export function liveForfeitPolicy(row: Record<string, unknown>): string | null {
  const records = (row['match_forfeits'] ?? []) as Array<Record<string, unknown>>;
  const live = records.find(
    (record) =>
      record['voided_at'] == null &&
      record['replaced_at'] == null &&
      (FORFEIT_REASONS as readonly unknown[]).includes(record['reason']),
  );
  return (live?.['score_policy'] as string | undefined) ?? null;
}

/**
 * One bout from the team's side: its result from the stored winner, never from the scores. A bout
 * that runs rounds, as the scorer decides it (`runsRounds(seriesPlan(…))` over the bout's copy of
 * its rules), carries the rounds each side won. Its points: a duel bout's, the sum of its duels
 * (`boutPoints`); a best-of bout's, its last round's.
 */
export function teamBoutOf(row: Record<string, unknown>, teamId: string): PublicTeamBout {
  const side = ownBoutSide(row, new Set([teamId]));
  const [own, other] = side.isRed ? (['red', 'blue'] as const) : (['blue', 'red'] as const);
  const opponent = row[`${other}_team`] as TeamEmbed | null | undefined;
  const { matchFormat, phaseType, matchNumberLabel } = matchFormatContext(row);
  const plan = seriesPlan({ phaseType, matchNumberLabel }, matchFormat);
  const series = runsRounds(plan);
  const roundsWon = (color: 'red' | 'blue') =>
    series ? Number(row[`${color}_round_wins`] ?? 0) : null;
  const board = {
    red_score: Number(row['red_score'] ?? 0),
    blue_score: Number(row['blue_score'] ?? 0),
    current_round: (row['current_round'] as number | null | undefined) ?? null,
    rounds_json: row['rounds_json'],
    end_reason: (row['end_reason'] as string | null | undefined) ?? null,
  };
  const points = boutPoints(board, plan.duels, liveForfeitPolicy(row));
  return {
    matchId: row['id'] as string,
    roundCode: roundCodeFromMatchRow(row),
    opponentName: side.opponentTeamName,
    opponentColour: opponent?.color ?? null,
    status: row['status'] as string,
    outcome: side.outcome,
    ownScore: points[own],
    opponentScore: points[other],
    ownRoundsWon: roundsWon(own),
    opponentRoundsWon: roundsWon(other),
  };
}

/** A person's totals, still on the internal key and her first member row (call 15). */
interface KeyedTotal extends Omit<PublicTeamScorerRow, 'fighterSlug'> {
  key: string;
  slotId: string | null;
}

/**
 * "Who scored" over the team's bouts: each bout's table (`teamScorers`), its rows summed on their
 * internal key: a named row on its Person, never on the number or the member row (a Reserve on
 * number 2 and the member who held it elsewhere are two persons; one person renumbered between
 * bouts, on two member rows, is one). A number with no named member ("Fighter 2") is keyed by its
 * number, so it IS summed across bouts, though two people may have held it: the row names nobody
 * (call 15). A row's number is the one it took in the first of `sheets`. Totals only: rounds of
 * two bouts are not the same round. Null when no bout has a table (ruling 723). On the wire, the
 * key gives way to the row's link (`scorerRowWire`).
 */
export function teamPageScorers(
  sheets: readonly PricedSheet[],
  teamId: string,
  names: ScorerNames,
  slugs: FighterSlugs,
): PublicTeamScorers | null {
  const totals = new Map<string, KeyedTotal>();
  let fromCards = 0;
  let fromCorrections = 0;
  let tables = 0;
  for (const sheet of sheets) {
    const table = teamScorers(sheet, sheet.redTeamId === teamId ? 'red' : 'blue', names);
    if (table === null) continue;
    tables += 1;
    fromCards += table.fromCards.reduce((sum, card) => sum + card.points, 0);
    fromCorrections += table.fromCorrections.reduce((sum, row) => sum + row.points, 0);
    for (const { key, slotId, name, position, removed, scored, taken } of table.rows) {
      const total = totals.get(key) ?? {
        key,
        slotId,
        name,
        position,
        removed,
        scored: 0,
        taken: 0,
      };
      total.scored += scored;
      total.taken += taken;
      totals.set(key, total);
    }
  }
  if (tables === 0) return null;
  const ordered = [...totals.values()].sort(byNumber);
  return {
    rows: ordered.map((row) => scorerRowWire(row, slugs)),
    fromCards,
    fromCorrections,
    top: topOf(ordered),
  };
}
