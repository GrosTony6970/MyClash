import { failureMessage, type ApiFailure } from '@myclash/api-client';
import { conflictReason, refusalKey, type RefusalKeys } from '@/lib/named-refusal';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * The refusals of a team write. The 409s, by `details.reason`: `apps/api/src/modules/teams/
 * team-refusals.ts`, and `entrantKindRefusal` for a Tournament of the other kind. The 400s, by the
 * top-level `code` (any status reads it): `teams.service.ts`, create.
 */
const TEAM_REFUSALS: RefusalKeys = {
  conflict: {
    tournament_full: 'organizer.teams.refusal.tournamentFull',
    team_name_taken: 'organizer.teams.refusal.nameTaken',
    team_size_locked: 'organizer.teams.refusal.sizeLocked',
    team_in_bouts: 'organizer.teams.refusal.inBouts',
    entrant_kind_mismatch: 'organizer.teams.refusal.kindMismatch',
    team_member_gone: 'organizer.teams.refusal.memberGone',
    team_member_of_event: 'organizer.teams.refusal.memberOfEvent',
    team_seat_above_size: 'organizer.teams.refusal.seatAboveSize',
    team_members_cap: 'organizer.teams.refusal.membersCap',
    team_member_elsewhere: 'organizer.teams.refusal.memberElsewhere',
    team_bout_running: 'organizer.teams.refusal.boutRunning',
    // "Refresh ratings" (slice 7a, Calls 7, 10, 42). `team_rule_no_rating` too, though the button
    // hides then: the weapon cleared in another tab still reaches it.
    ratings_frozen_by_draw: 'organizer.teams.composition.refusal.frozen',
    team_rule_no_rating: 'organizer.teams.composition.refusal.noRating',
    hema_ratings_not_synced: 'organizer.teams.composition.refusal.notSynced',
    team_rules_unreadable: 'organizer.teams.rules.unreadable',
  },
  code: {
    team_size_required: 'organizer.teams.refusal.sizeRequired',
  },
};

/**
 * The members write's refusals that name who and where (`details.params`, slice 1c-2a call 4):
 * said with those names when the API sent every one; else the sentence above, which names nobody
 * (a name the server could not read, a race whose other team changed since).
 */
const NAMED_REFUSALS: Readonly<Record<string, { key: string; params: readonly string[] }>> = {
  team_seat_above_size: {
    key: 'organizer.teams.refusal.seatAboveSizeNamed',
    params: ['seat', 'personName', 'size'],
  },
  team_member_elsewhere: {
    key: 'organizer.teams.refusal.memberElsewhereNamed',
    params: ['personName', 'teamName'],
  },
};

function namedRefusal(r: ApiFailure, t: Translate): string | null {
  const named = NAMED_REFUSALS[conflictReason(r) ?? ''];
  const sent = r.kind === 'http' ? r.details?.['params'] : undefined;
  if (!named || typeof sent !== 'object' || sent === null) return null;
  const values: Record<string, string | number> = {};
  for (const param of named.params) {
    const value = (sent as Record<string, unknown>)[param];
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    values[param] = value;
  }
  return t(named.key, values);
}

/**
 * The sentence for a refused team write: a named refusal in the reader's language, with its names
 * when it carries them, else the API's own reason or `fallback` (`failureMessage`). Null for an
 * aborted request.
 */
export function teamRefusal(r: ApiFailure, t: Translate, fallback: string): string | null {
  const named = namedRefusal(r, t);
  if (named) return named;
  const key = refusalKey(r, TEAM_REFUSALS);
  return key ? t(key) : failureMessage(r, t, fallback);
}

/**
 * The sentence for a refused write on one team (its members, its fields, its logo, its delete): a
 * 404 is the team deleted meanwhile, said in words, never the API's English line with the team's
 * id in it. Else `teamRefusal`. Not for the list read, whose 404 is not a team's.
 */
export function teamWriteRefusal(r: ApiFailure, t: Translate, fallback: string): string | null {
  if (r.kind === 'http' && r.status === 404) return t('organizer.teams.refusal.teamGone');
  return teamRefusal(r, t, fallback);
}
