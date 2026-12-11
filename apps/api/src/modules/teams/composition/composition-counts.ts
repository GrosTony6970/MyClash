import type { SupabaseClient } from '@supabase/supabase-js';
import { breakingVerdictOf, teamRulesOf } from '@myclash/types/team-rules';
import { pagedReadOrFault } from '../../../common/database-failed';
import { teamRostersOf } from '../team-roster-read';
import { compositionFor, compositionsOf } from './composition-read';

/** How many teams of one Tournament break a team rule, and how many miss data. Counts only (C12). */
export interface TeamRuleCounts {
  broken: number;
  missing: number;
}

/** An Event's Tournament as the readiness read has it: its kind and its stored rules. */
export interface RuledTournament {
  id: string;
  entrant_kind: string;
  team_rules: unknown;
}

/**
 * The readiness row "Team rules" (slice 7a T12, Call 24): for each team Tournament of `tournaments`
 * that holds a rule, its teams counted by `breakingVerdictOf` (the one owner of "breaks or misses
 * data"): `breaks` → broken, `missing` → missing, an accepted, open or met team → neither; an out
 * team is not counted (ruling 1347), as the readiness "teams" count leaves it out. The
 * rules come with the Tournament rows the caller already read: a Tournament with no rule (`[]`),
 * or an individual one, is not in the answer and costs no read at all (Call 17). Stored rules that
 * cannot be read hold a rule here: each team says "missing data" (Call 10), so the row never reads
 * as an all-clear.
 *
 * The reads are not one transaction: rules saved between the caller's read and the judge's own
 * read of them give one mixed answer; the next read is whole (the plan's race 6).
 */
export async function compositionCountsOf(
  db: SupabaseClient,
  tournaments: readonly RuledTournament[],
): Promise<Map<string, TeamRuleCounts>> {
  const counts = new Map<string, TeamRuleCounts>();
  for (const tournament of tournaments) {
    if (tournament.entrant_kind !== 'team') continue;
    const rules = teamRulesOf(tournament.team_rules);
    if (rules === null || rules.length > 0) counts.set(tournament.id, { broken: 0, missing: 0 });
  }
  if (counts.size === 0) return counts;
  const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
    teamRostersOf(db, { tournamentIds: [...counts.keys()] }),
  );
  const compositions = await compositionsOf(db, rosters);
  for (const roster of rosters) {
    const tally = counts.get(roster.tournamentId);
    // The rosters are read by these Tournaments' ids: one of another Tournament is a fault, said
    // aloud (as `compositionFor` does), never a team left out of the count.
    if (tally === undefined)
      throw new Error(`The team rules' counts hold no Tournament ${roster.tournamentId}`);
    // An out team is not counted (ruling 1347). It stays in the read: the Teams tab shows it (1343).
    if (roster.outStatus !== null) continue;
    const verdict = breakingVerdictOf(compositionFor(compositions, roster.teamId));
    if (verdict !== null) tally[verdict === 'breaks' ? 'broken' : 'missing'] += 1;
  }
  return counts;
}
