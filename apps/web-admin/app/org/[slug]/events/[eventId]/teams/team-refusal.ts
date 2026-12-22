import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import {
  TEAM_RULE_KINDS,
  type TeamRuleFinding,
  type TeamRuleKind,
} from '@myclash/types/team-rules';
import { correctionRefusal } from '@/lib/correction-refusal';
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
    // The team is not the one the dialog loaded: it then shows the team of now. "Accept as it is"
    // has its own words for it (`teamAcceptRefusal`).
    team_changed: 'organizer.teams.refusal.changed',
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
    // "Accept as it is" (slice 7a T11; Call 36). `team_rules_unreadable` above answers it too.
    team_rule_holds: 'organizer.teams.composition.refusal.ruleHolds',
    team_rule_not_acceptable: 'organizer.teams.composition.refusal.notAcceptable',
    team_finding_changed: 'organizer.teams.composition.refusal.findingChanged',
    // A roster that breaks a team rule: the dialog words its findings after its own lead-in
    // (`compositionRefusal`); this full sentence when none can be read.
    team_composition: 'organizer.teams.composition.refusedNoDetail',
    // Take out and Bring back (slice 8, Calls 84, 85; ruling 1344).
    team_withdraw_bout_running: 'organizer.teams.refusal.withdrawBoutRunning',
    team_status_changed: 'organizer.teams.refusal.statusChanged',
    team_out_switch: 'organizer.teams.refusal.outSwitch',
    // Bring back while the teams still in fill the cap (ruling 1366).
    team_back_full: 'organizer.teams.refusal.backFull',
    // "Draw teams" (multi-weapon slice 5): the Pools or bracket drawn, the cap.
    team_draw_drawn: 'organizer.teams.refusal.drawDrawn',
    team_draw_full: 'organizer.teams.refusal.drawFull',
  },
  code: {
    team_size_required: 'organizer.teams.refusal.sizeRequired',
    // "Draw teams": the people ticked make no whole team.
    team_draw_too_few: 'organizer.teams.refusal.drawTooFew',
    // A Pool seat for an out team (`addPoolTeam`, ruling 1338).
    team_is_out: 'organizer.teams.refusal.teamIsOut',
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

const objectOf = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;

/** One finding of a `team_composition` body; null for an entry of no known kind. */
function findingOf(value: unknown): TeamRuleFinding | null {
  const sent = objectOf(value);
  const kind = sent?.['kind'];
  if (!sent || !(TEAM_RULE_KINDS as readonly unknown[]).includes(kind)) return null;
  const numbers = Object.entries(objectOf(sent['numbers']) ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number',
  );
  const personIds = sent['personIds'];
  const reason = sent['reason'];
  return {
    kind: kind as TeamRuleKind,
    // The refusal lists the rules the roster breaks (the API's members and create checks).
    status: 'breaks',
    numbers: Object.fromEntries(numbers),
    personIds: Array.isArray(personIds)
      ? personIds.filter((id): id is string => typeof id === 'string')
      : [],
    reason: reason === 'no_weapon' || reason === 'rating_not_taken' ? reason : null,
    acceptable: sent['acceptable'] === true,
    accepted: false,
  };
}

/**
 * The findings of a `team_composition` refusal (slice 7a, Calls 15 and 36), as the API sent them;
 * null for any other answer. Read leniently, never a crash: a body with no list gives none (the
 * screen then says `TEAM_REFUSALS`' sentence alone), an entry of no known kind is left out, and a
 * finding is acceptable only when the API says `true`: the web never decides it.
 */
export function compositionRefusal(r: ApiFailure): TeamRuleFinding[] | null {
  if (conflictReason(r) !== 'team_composition') return null;
  const sent = r.kind === 'http' ? r.details?.['findings'] : undefined;
  return Array.isArray(sent) ? sent.flatMap((value) => findingOf(value) ?? []) : [];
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

/**
 * The sentence for a refused "Accept as it is": a team that is not the one its row showed
 * (`team_changed`) lost no pick, as a save does, and is named, as the sentence stands above every
 * row; else `teamWriteRefusal`.
 */
export function teamAcceptRefusal(
  r: ApiFailure,
  team: string,
  t: Translate,
  fallback: string,
): string | null {
  if (conflictReason(r) === 'team_changed') {
    return t('organizer.teams.composition.refusal.teamChanged', { team });
  }
  return teamWriteRefusal(r, t, fallback);
}

/**
 * The sentence for a refused Team draw: no team is open there, and its list is read again after a refusal,
 * so a Person deleted meanwhile (`team_member_gone`) has a sentence of its own; else `teamRefusal`.
 */
export function teamDrawRefusal(r: ApiFailure, t: Translate, fallback: string): string | null {
  if (conflictReason(r) === 'team_member_gone') return t('organizer.teams.refusal.drawMemberGone');
  return teamRefusal(r, t, fallback);
}

/**
 * The sentence for a refused Take out or Bring back (Call 84): forfeit rules that cannot be read
 * (`forfeit_rules_invalid`) in the team's own words, as no forfeit was recorded here; an Event over
 * (`event_results_frozen`) as a correction words it, as the Fighter's Withdraw does; else
 * `teamWriteRefusal`.
 */
export function teamOutRefusal(r: ApiFailure, t: Translate, fallback: string): string | null {
  if (failureCode(r) === 'forfeit_rules_invalid') {
    return t('organizer.teams.refusal.forfeitRulesInvalid');
  }
  return correctionRefusal(r, t) ?? teamWriteRefusal(r, t, fallback);
}

/**
 * The sentence for a refused "Refresh ratings" (slice 7a, Call 7): any 404 is the Tournament
 * deleted meanwhile, said by its status, never the API's English. The editor check before the
 * route answers a 404 with the Tournament's id in its line; the route's own `tournament_not_found`
 * comes only in a race. Else `teamRefusal`.
 */
export function ratingsRefreshRefusal(
  r: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  if (r.kind === 'http' && r.status === 404) {
    return t('organizer.teams.composition.refusal.tournamentGone');
  }
  return teamRefusal(r, t, fallback);
}
