import type { TeamRuleAcceptance } from './evaluate';
import type { FrozenRating } from './facts';

/**
 * A team's stored rows as the judge reads them (slice 7a): one mapper per table, for the Teams
 * list (`composition-read.ts`) and the members check (`members-reads.ts`) alike.
 */

/** The columns of `team_member_ratings` a judge reads. */
export interface FrozenRatingRow {
  person_id: string;
  weapon: string;
  /** `numeric`: PostgREST may answer it as a string. */
  rating: number | string | null;
}

/** A frozen rating; null stays null (unrated). */
export const frozenRatingOf = (row: FrozenRatingRow): FrozenRating => ({
  personId: row.person_id,
  weapon: row.weapon,
  rating: row.rating === null ? null : Number(row.rating),
});

/** The columns of `team_rule_exceptions` a judge reads. */
export interface AcceptanceRow {
  kind: string;
  status: string;
  roster_key: string;
  rule_key: string;
}

/** An acceptance: its kind, the status accepted, its roster key and rule key. */
export const acceptanceOf = (row: AcceptanceRow): TeamRuleAcceptance => ({
  kind: row.kind,
  status: row.status,
  rosterKey: row.roster_key,
  ruleKey: row.rule_key,
});
