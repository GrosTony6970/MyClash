import type { SupabaseClient } from '@supabase/supabase-js';
import { holdsRatingRule, teamRulesOf, type TeamRuleFinding } from '@myclash/types/team-rules';
import { databaseFailed } from '../../../common/database-failed';
import { entrantKindMismatch } from '../../../common/entrant-kind-refusal';
import { storedKind } from '../../events/tournament-kind';
import {
  ratingsFrozenByDraw,
  teamRuleNoRating,
  teamRulesUnreadable,
  tournamentGone,
} from '../team-refusals';
import type { TeamRoster } from '../team-roster-read';
import { compositionFor, type TeamJudgement } from './composition-read';
import type { TeamFacts } from './facts';

/**
 * "Refresh ratings" (slice 7a T8, Calls 7, 30, 34, 37; ruling 1223): its refusals, the rows it
 * sends, and the accepted teams whose numbers moved. The service reads the rosters and the
 * snapshot and calls the database.
 */

const TOURNAMENT_SELECT = 'entrant_kind, weapon, team_rules';
const POOL_SELECT = 'team_id, pools!inner(phases!inner(tournament_id))';
const SLOT_SELECT = 'id, phases!inner(tournament_id)';

/**
 * The weapon the ratings are read for. A Tournament deleted meanwhile is the worded 404
 * `tournament_not_found` (`tournamentGone`). Refused: a Tournament of individuals (409
 * `entrant_kind_mismatch`, as the create says it), one whose stored list cannot be read (409
 * `team_rules_unreadable`, never "no rule", Call 10), and one with no rating rule or no weapon
 * (409 `team_rule_no_rating`).
 */
export async function ratedWeaponOf(db: SupabaseClient, tournamentId: string): Promise<string> {
  const { data, error } = await db
    .from('tournaments')
    .select(TOURNAMENT_SELECT)
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  if (!data) throw tournamentGone();
  const row = data as { entrant_kind: unknown; weapon: string | null; team_rules: unknown };
  if (storedKind(row.entrant_kind) !== 'team') throw entrantKindMismatch();
  const rules = teamRulesOf(row.team_rules);
  // An empty weapon is none, as `teamFactsOf` reads it.
  const weapon = row.weapon || null;
  if (rules === null) throw teamRulesUnreadable();
  if (!holdsRatingRule(rules) || weapon === null) throw teamRuleNoRating();
  return weapon;
}

/** Whether a Pool or a bracket slot of the Tournament holds a team. One row of each answers it. */
export async function isDrawn(db: SupabaseClient, tournamentId: string): Promise<boolean> {
  const pooled = await db
    .from('pool_members')
    .select(POOL_SELECT)
    .eq('pools.phases.tournament_id', tournamentId)
    .not('team_id', 'is', null)
    .limit(1);
  if (pooled.error) throw databaseFailed('the read of pool_members', pooled.error);
  return (pooled.data ?? []).length > 0 || bracketHoldsTeams(db, tournamentId);
}

/** Whether a slot of the Tournament's bracket holds a team; with `teamId`, that one. */
export async function bracketHoldsTeams(
  db: SupabaseClient,
  tournamentId: string,
  teamId?: string,
): Promise<boolean> {
  const held = teamId === undefined ? 'not.is.null' : `eq.${teamId}`;
  const slotted = await db
    .from('bracket_slots')
    .select(SLOT_SELECT)
    .eq('phases.tournament_id', tournamentId)
    .or(`team_a_id.${held},team_b_id.${held}`)
    .limit(1);
  if (slotted.error) throw databaseFailed('the read of bracket_slots', slotted.error);
  return (slotted.data ?? []).length > 0;
}

/**
 * Refused once drawn (ruling 1223: the ratings stay those of the draw).
 *
 * THE RACE, named (the plan's race 7): a draw that lands between these reads and the write leaves
 * ratings taken after it. The refresh wins; both are the organiser's own acts.
 */
export async function assertNotDrawn(db: SupabaseClient, tournamentId: string): Promise<void> {
  if (await isDrawn(db, tournamentId)) throw ratingsFrozenByDraw();
}

/** One row of `p_ratings`: the rating read today for a member (null: unrated). */
export interface RatingRefreshed {
  team_id: string;
  person_id: string;
  weapon: string;
  rating: number | null;
}

/**
 * One row per member of each team, by team and Person: 0304 writes them `on conflict do update`,
 * and a second row of one key fails the whole call (21000).
 */
export function ratingsToSend(
  rosters: readonly TeamRoster[],
  weapon: string,
  byHemaId: ReadonlyMap<string, number>,
): RatingRefreshed[] {
  const rows = new Map<string, RatingRefreshed>();
  for (const roster of rosters) {
    for (const member of roster.members) {
      const rating = member.hemaRatingsId ? byHemaId.get(member.hemaRatingsId) : undefined;
      rows.set(`${roster.teamId}:${member.personId}`, {
        team_id: roster.teamId,
        person_id: member.personId,
        weapon,
        rating: rating ?? null,
      });
    }
  }
  return [...rows.values()];
}

/**
 * A finding's numbers, the members it names, and their ratings taken (Call 7: "cap or member
 * numbers"). A `member_rating` finding holds only the bound: Anna at 5100 then 5400 over a max of
 * 5000 is the same finding, and only her rating says it moved.
 */
const numbersOf = (found: TeamRuleFinding, facts: TeamFacts) =>
  JSON.stringify([
    found.numbers,
    found.personIds,
    found.personIds.map(
      (personId) => facts.members.find((member) => member.personId === personId)?.rating ?? null,
    ),
  ]);

/**
 * The teams with a finding accepted before and after the refresh whose numbers moved (C5: the
 * acceptance holds, the organiser may look again). One whose acceptance the refresh cancelled
 * (Call 34: an accepted `missing` that now `breaks`) is not accepted after, so not here.
 */
export function acceptedMovedOf(
  rosters: readonly TeamRoster[],
  before: ReadonlyMap<string, TeamJudgement>,
  after: ReadonlyMap<string, TeamJudgement>,
): string[] {
  const moved = (roster: TeamRoster) => {
    const was = compositionFor(before, roster.teamId);
    const now = compositionFor(after, roster.teamId);
    return (was.composition?.findings ?? []).some((held) => {
      const found = now.composition?.findings.find((finding) => finding.kind === held.kind);
      return (
        held.accepted &&
        found?.accepted === true &&
        numbersOf(found, now.facts) !== numbersOf(held, was.facts)
      );
    });
  };
  return rosters
    .filter(moved)
    .map((roster) => roster.name)
    .sort((a, b) => a.localeCompare(b));
}
