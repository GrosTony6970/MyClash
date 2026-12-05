import { runsRounds, seriesPlan } from '@myclash/rules';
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
 */
export const TEAM_BOUT_SELECT =
  'id, status, red_team_id, blue_team_id, winner_team_id, end_reason, red_score, blue_score, ' +
  'match_number_label, scheduled_at, red_round_wins, blue_round_wins, ' +
  `${TEAM_SIDE_EMBEDS}, ` +
  `phases!inner(type,tournament_id,config_json,tournaments(weapon)),${ROUND_CODE_EMBEDS}, ` +
  BOUT_RULES;

/**
 * One bout from the team's side: its result from the stored winner, never from the scores. A bout
 * that runs rounds, as the scorer decides it (`runsRounds(seriesPlan(…))` over the bout's copy of
 * its rules), carries the rounds each side won: its board is only its last round's.
 */
export function teamBoutOf(row: Record<string, unknown>, teamId: string): PublicTeamBout {
  const side = ownBoutSide(row, new Set([teamId]));
  const [own, other] = side.isRed ? (['red', 'blue'] as const) : (['blue', 'red'] as const);
  const opponent = row[`${other}_team`] as TeamEmbed | null | undefined;
  const { matchFormat, phaseType, matchNumberLabel } = matchFormatContext(row);
  const series = runsRounds(seriesPlan({ phaseType, matchNumberLabel }, matchFormat));
  const roundsWon = (color: 'red' | 'blue') =>
    series ? Number(row[`${color}_round_wins`] ?? 0) : null;
  return {
    matchId: row['id'] as string,
    roundCode: roundCodeFromMatchRow(row),
    opponentName: side.opponentTeamName,
    opponentColour: opponent?.color ?? null,
    status: row['status'] as string,
    outcome: side.outcome,
    ownScore: Number(row[`${own}_score`] ?? 0),
    opponentScore: Number(row[`${other}_score`] ?? 0),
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
  let tables = 0;
  for (const sheet of sheets) {
    const table = teamScorers(sheet, sheet.redTeamId === teamId ? 'red' : 'blue', names);
    if (table === null) continue;
    tables += 1;
    fromCards += table.fromCards.reduce((sum, card) => sum + card.points, 0);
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
    top: topOf(ordered),
  };
}
