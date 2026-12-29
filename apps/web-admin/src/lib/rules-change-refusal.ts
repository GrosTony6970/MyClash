import { failureCode, type ApiFailure } from '@myclash/api-client';
import {
  RULES_CHANGE_CODES,
  type RulesChange,
  type RulesChangeCode,
} from '@myclash/types/rules-change';
import type { LevelChainFault } from '@myclash/types/level-chains';
import type { DuelsRefusal } from '@myclash/types/team-duels';
import type { SwapRuleRefusal } from '@myclash/types/team-swap';

/**
 * What the API answers a change to a Tournament's scoring rules, in the reader's language.
 *
 * The API refuses a rules change with one of the codes of `RULES_CHANGE_CODES`
 * (`@myclash/types/rules-change`), and its own sentence is English. Each code is worded here once,
 * as a whole key literal (the i18n reverse sweep must find every key). The record is keyed by the
 * code type, so a code added to `RULES_CHANGE_CODES` without words here does not compile.
 */
const REFUSAL_KEY: Record<RulesChangeCode, string> = {
  [RULES_CHANGE_CODES.needsAudit]: 'admin.rulesChange.refusal.needsAudit',
  [RULES_CHANGE_CODES.closed]: 'admin.rulesChange.refusal.closed',
  [RULES_CHANGE_CODES.changedSinceRead]: 'admin.rulesChange.refusal.changedSinceRead',
  [RULES_CHANGE_CODES.confirmMismatch]: 'admin.rulesChange.refusal.confirmMismatch',
  [RULES_CHANGE_CODES.unchanged]: 'admin.rulesChange.refusal.unchanged',
  [RULES_CHANGE_CODES.mixed]: 'admin.rulesChange.refusal.mixed',
  [RULES_CHANGE_CODES.checkUnavailable]: 'admin.rulesChange.refusal.checkUnavailable',
  [RULES_CHANGE_CODES.cardLocked]: 'admin.rulesChange.refusal.cardLocked',
};

/**
 * `rules_change_closed` says what closed the rules (`details.closedBy`, ruling 148): the
 * Tournament itself, or its Event. Static words: the refusal is worded with no values.
 */
const CLOSED_BY_EVENT_KEY = 'admin.rulesChange.refusal.closedByEvent';

/**
 * `forfeit_rules_invalid` (409) says what cannot be read (`details.cause`): the Tournament's own
 * change, which a Reset repairs, or its penalty ruleset's rules. The forfeit block's own two
 * sentences: one owner of those words.
 */
const FORFEIT_INVALID = 'forfeit_rules_invalid';
const FORFEIT_INVALID_KEY = {
  changes: 'admin.orgTournaments.forfeitRulesInvalid',
  ruleset: 'admin.orgTournaments.forfeitRulesetInvalid',
} as const;

/**
 * A swap rule the scoring refuses (`swapRuleRefusal`; rulings 1288, and 1231, 1286 for survivor):
 * one sentence per code, for the reason beside the swap fields and for the settings save's 400
 * alike. Keyed by the code type: a code added there without words here does not compile.
 */
const SWAP_REFUSAL_KEY: Record<SwapRuleRefusal['code'], string> = {
  swap_points_with_venues: 'organizer.tournaments.settings.teamSwap.pointsWithVenues',
  swap_with_duels: 'organizer.tournaments.settings.teamSwap.swapWithDuels',
  survivor_with_best_of: 'organizer.tournaments.settings.teamSwap.survivorWithBestOf',
  survivor_with_venues: 'organizer.tournaments.settings.teamSwap.survivorWithVenues',
  survivor_counting_down: 'organizer.tournaments.settings.teamSwap.survivorCountingDown',
};

/** The words of a swap rule's refusal. */
export const swapRefusalKey = (code: SwapRuleRefusal['code']): string => SWAP_REFUSAL_KEY[code];

/**
 * The words of the API's swap rule refusal (a 400 whose code `SWAP_REFUSAL_KEY` holds), or null
 * for any other failure. Asked ahead of `failureMessage` wherever a save or an Import can send a
 * swap rule, so the server's English never shows (hard rule 6).
 */
export function swapRefusalMessage(failure: ApiFailure, t: (key: string) => string): string | null {
  const code = failureCode(failure);
  if (code === null || !Object.hasOwn(SWAP_REFUSAL_KEY, code)) return null;
  return t(swapRefusalKey(code as SwapRuleRefusal['code']));
}

/**
 * A series of duels the format or the kind refuses (`duelsRefusal`, slice 6 call 20): the settings
 * save's 400 and the Tournament tab's switch to individual while duels are set. Keyed by the code type:
 * a code added there without words here does not compile.
 */
const DUELS_REFUSAL_KEY: Record<DuelsRefusal['code'], string> = {
  duels_with_best_of: 'organizer.tournaments.settings.duels.withBestOf',
  duels_on_individual: 'organizer.tournaments.settings.duels.onIndividual',
};

/** The words of the API's duels refusal, or null for any other failure. */
export function duelsRefusalMessage(
  failure: ApiFailure,
  t: (key: string) => string,
): string | null {
  const code = failureCode(failure);
  if (code === null || !Object.hasOwn(DUELS_REFUSAL_KEY, code)) return null;
  return t(DUELS_REFUSAL_KEY[code as DuelsRefusal['code']]);
}

/**
 * A level-at-time chain that cannot be played (`levelChainFault`): the editor says it in place, and
 * the settings save's 400 says it again.
 */
const LEVEL_FAULT_KEY: Record<LevelChainFault, string> = {
  ends_in_extra_time: 'organizer.tournaments.settings.levelLastStepMustBeTerminal',
  level_step_never_played: 'organizer.tournaments.settings.levelStepNeverPlayed',
  level_bracket_draw: 'organizer.tournaments.settings.levelNoDrawInBracket',
  level_pool_draw: 'organizer.tournaments.settings.levelNoDrawInPool',
};
export const levelFaultKey = (fault: LevelChainFault): string => LEVEL_FAULT_KEY[fault];

function levelRefusalMessage(failure: ApiFailure, t: (key: string) => string): string | null {
  const code = failureCode(failure);
  if (code === null || !Object.hasOwn(LEVEL_FAULT_KEY, code)) return null;
  return t(levelFaultKey(code as LevelChainFault));
}

/**
 * What a ruleset does not offer (the API's `assertRulesetOffers`), beside the level fault above:
 * the editor says it in place, and the save's 400 says it again.
 */
export const DOUBLES_NO_DRAW_KEY = 'organizer.tournaments.settings.doublesNoDraw';
const NOT_OFFERED_KEY: Readonly<Record<string, string>> = {
  doubles_pool_draw: DOUBLES_NO_DRAW_KEY,
  per_bout_not_offered: 'organizer.tournaments.settings.perBoutNotOffered',
};

function notOfferedMessage(failure: ApiFailure, t: (key: string) => string): string | null {
  const code = failureCode(failure);
  return code !== null && Object.hasOwn(NOT_OFFERED_KEY, code) ? t(NOT_OFFERED_KEY[code]!) : null;
}

/**
 * The words of the refusals a ruleset's own match format can meet (`validateMatchFormatDefaults`): a
 * swap rule or a level chain that cannot be played, or what the ruleset does not offer. For the
 * ruleset screens and their Import.
 */
export function matchFormatRefusalMessage(
  failure: ApiFailure,
  t: (key: string) => string,
): string | null {
  return (
    swapRefusalMessage(failure, t) ??
    levelRefusalMessage(failure, t) ??
    notOfferedMessage(failure, t)
  );
}

const detailsOf = (failure: ApiFailure) =>
  'details' in failure ? (failure.details ?? undefined) : undefined;

/** The words of a rules-change refusal, or null when the failure carries no such code. */
export function rulesChangeRefusal(failure: ApiFailure, t: (key: string) => string): string | null {
  const code = failureCode(failure);
  const details = detailsOf(failure);
  if (code === FORFEIT_INVALID) {
    return t(
      details?.['cause'] === 'ruleset' ? FORFEIT_INVALID_KEY.ruleset : FORFEIT_INVALID_KEY.changes,
    );
  }
  const matchRule = matchFormatRefusalMessage(failure, t) ?? duelsRefusalMessage(failure, t);
  if (matchRule !== null) return matchRule;
  if (code === null || !Object.hasOwn(REFUSAL_KEY, code)) return null;
  if (code === RULES_CHANGE_CODES.closed && details?.['closedBy'] === 'event') {
    return t(CLOSED_BY_EVENT_KEY);
  }
  return t(REFUSAL_KEY[code as RulesChangeCode]);
}

/** A Fighter whose status the refused change moves (the lock's 403, ruling 143). */
export interface MovedFighter {
  registrationId: string;
  name: string;
  before: string;
  after: string;
}

/** What the lock's 403 lists: every change of the save, and the Fighters a forfeit change moves. */
export interface NeedsAudit {
  changes: RulesChange[];
  fighters: MovedFighter[];
}

/**
 * The lock's refusal (`rules_change_needs_audit`): the change goes through the dialog, so its
 * lists are what the dialog shows. Null for any other failure.
 */
export function needsAuditOf(failure: ApiFailure): NeedsAudit | null {
  if (failureCode(failure) !== RULES_CHANGE_CODES.needsAudit) return null;
  const details = detailsOf(failure);
  return {
    changes: (details?.['changes'] as RulesChange[] | undefined) ?? [],
    fighters: (details?.['fighters'] as MovedFighter[] | undefined) ?? [],
  };
}
