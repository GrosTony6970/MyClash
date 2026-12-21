import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { breakingVerdictOf, teamRulesOf, type TeamRule } from '@myclash/types/team-rules';
import { isFailedRead, pagedReadOrFault } from '../../common/database-failed';
import { logReason } from '../../common/log-reason';
import { storedKind } from '../events/tournament-kind';
import { compositionFor, compositionsOf } from '../teams/composition/composition-read';
import { teamRostersOf } from '../teams/team-roster-read';
import { generatedTournamentIdsOf, type DraftTournament } from './readable-draft-reads';
import type { DraftTargets } from './unchecked-fighters';

/**
 * The drafts' team rules line (slice 7a T14, Call 25). A draft that generates the Pools or the
 * bracket of a team Tournament carries `teamsBreakingRules`: the names of its teams whose verdict
 * is `breaks` or `missing`, kept by `breakingVerdictOf` (the one owner of the verdict, with the
 * readiness row and the web), less the teams out (ruling 1347, as the row and the web's banner).
 * It blocks nothing.
 *
 * - A Tournament whose stored rules are `[]` gives no flag and reads no roster (Calls 17 and 44: it
 *   looks as today, and the screen shows no line). `[]` says "it holds rules and every team meets
 *   them": an absent flag is never read as that all-clear.
 * - Stored rules that cannot be read give `null` (Call 10), and so does a roster or judge read that
 *   failed: the screen then says "Team rules could not be checked", never a false all-clear.
 * - A draft of an individual Tournament, of another Event's Tournament, or of no Pools or bracket
 *   carries no flag.
 * - It makes no Tournament read of its own: the drafts' names already read each named Tournament,
 *   scoped to the Event, with its kind and stored rules (`readableDraftActions`). Another Event's
 *   Tournament is not in those rows and gives no flag. A Tournament with no rule, or an individual
 *   one, costs no read at all (Call 17).
 *
 * THE RACE, named: the names' Tournament read and the judge's own read of the rules are two reads.
 * Rules saved between them give one mixed answer (a Tournament read with a rule, judged with none,
 * names no team); the next read of the drafts is whole (the plan's race 6).
 */

const logger = new Logger('DraftsTeamRules');

/**
 * The team Tournaments a draft's Pools or bracket action names, among `tournaments`, with their
 * stored rules (null: they cannot be read). A row no draft names is not judged.
 */
function teamRulesByTournament(
  drafts: ReadonlyArray<DraftTargets>,
  tournaments: readonly DraftTournament[],
): Map<string, TeamRule[] | null> {
  const named = new Set(
    drafts.flatMap((draft) => generatedTournamentIdsOf(draft.proposed_actions_json)),
  );
  const rules = new Map<string, TeamRule[] | null>();
  for (const row of tournaments) {
    if (!named.has(row.id) || storedKind(row.entrant_kind) !== 'team') continue;
    rules.set(row.id, teamRulesOf(row.team_rules));
  }
  return rules;
}

/**
 * The names of the teams that break a rule or miss data, by Tournament id, for the Tournaments of
 * `ruled` (each holds a rule). Null for each of them when a read failed.
 */
async function breakingNamesOf(
  db: SupabaseClient,
  ruled: string[],
): Promise<Map<string, string[] | null>> {
  if (ruled.length === 0) return new Map();
  try {
    const rosters = await pagedReadOrFault('a paged read of the team rosters', () =>
      teamRostersOf(db, { tournamentIds: ruled }),
    );
    const compositions = await compositionsOf(db, rosters);
    // An out team is not named: it is not counted, as in the readiness row (ruling 1347).
    const breaking = rosters.filter(
      (roster) =>
        roster.outStatus === null &&
        breakingVerdictOf(compositionFor(compositions, roster.teamId)) !== null,
    );
    return new Map(
      ruled.map((id) => [
        id,
        breaking.filter((roster) => roster.tournamentId === id).map((roster) => roster.name),
      ]),
    );
  } catch (error) {
    if (!isFailedRead(error)) throw error;
    logger.warn(`The team rules of the drafts' Tournaments were not checked: ${logReason(error)}`);
    return new Map(ruled.map((id) => [id, null]));
  }
}

/**
 * By draft id, the `teamsBreakingRules` of each draft in `drafts` that generates the Pools or the
 * bracket of a team Tournament in `tournaments` (the drafts' Tournaments at the Event, as
 * `readableDraftActions` read them). A draft of several such Tournaments names the teams of each;
 * one of them not checked makes the draft's answer null. A draft not in the map has no flag: so a
 * draft whose team Tournaments hold no rule (Call 44).
 */
export async function draftsBreakingTeamRules(
  db: SupabaseClient,
  drafts: ReadonlyArray<DraftTargets>,
  tournaments: readonly DraftTournament[],
): Promise<Map<string, string[] | null>> {
  const flags = new Map<string, string[] | null>();
  const rules = teamRulesByTournament(drafts, tournaments);
  if (rules.size === 0) return flags;
  const ruled = [...rules].filter(([, list]) => (list?.length ?? 0) > 0).map(([id]) => id);
  const breaking = await breakingNamesOf(db, ruled);
  const answerOf = (id: string): string[] | null => {
    // Rules that cannot be read, or a failed read: not checked.
    if (rules.get(id) === null) return null;
    return breaking.get(id) ?? null;
  };
  for (const draft of drafts) {
    // Rules `[]`: no roster read, no flag (Call 44).
    const answers = generatedTournamentIdsOf(draft.proposed_actions_json)
      .filter((id) => rules.has(id) && rules.get(id)?.length !== 0)
      .map(answerOf);
    if (answers.length === 0) continue;
    flags.set(
      draft.id,
      answers.includes(null)
        ? null
        : [...new Set(answers.flatMap((names) => names ?? []))].sort((a, b) => a.localeCompare(b)),
    );
  }
  return flags;
}
