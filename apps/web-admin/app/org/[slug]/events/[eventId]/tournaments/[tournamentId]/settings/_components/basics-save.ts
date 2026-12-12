import {
  applyForfeitPatch,
  type ForfeitChanges,
  type ForfeitPatch,
} from '@myclash/types/forfeit-rules';
import { bodyForKind, type EntrantKind } from '../../../_shared/entrant-kind';
import type { TournamentFieldsValue } from '../../../_shared/TournamentFields';
import { patchOf } from '../../../_shared/patch-of';
import type { StoredForfeit } from '../../../_shared/useForfeitRules';

/** The Tournament tab's form: the shared Tournament fields, then its rules' pins. */
export interface TournamentBasics extends TournamentFieldsValue {
  rulesetCode: string;
  rulesetVersion: string;
  penaltyRulesetId: string | null;
  /** The changes of the forfeit rules in the form: a leaf at null is a Reset (ruling 65). */
  forfeitRules: ForfeitPatch | null;
}

/**
 * The Save's body, and what the Tournament stores once it is taken. The forfeit changes are sent
 * only when the form changed them (`patchOf`), so a name-only Save keeps the stored ones. A team
 * Tournament sends neither them nor a waitlist cap (`bodyForKind`); the kind is sent only when it
 * differs from `storedKind`, the kind as last read or saved.
 */
export function saveBody(
  data: TournamentBasics,
  stored: StoredForfeit | null,
  storedKind: EntrantKind,
): { body: Record<string, unknown>; stored: StoredForfeit } {
  const forfeitRules =
    data.entrantKind === 'team' ? null : patchOf(stored?.forfeit ?? {}, data.forfeitRules ?? {});
  const fields = {
    // Send null (not undefined) so selecting "None" actually clears the
    // weapon — the DTO is nullish and the service maps null to a clear.
    name: data.name,
    weapon: data.weapon,
    color: data.color,
    // Ruleset is deliberately NOT saved here — a ruleset change is applied
    // through `changeRuleset` so it can fall back to the audited re-pin
    // ceremony, and so an unrelated Save never 403s (and loses these
    // edits) when the tournament already has results.
    penaltyRulesetId: data.penaltyRulesetId,
    maxParticipants: data.maxParticipants,
    maxWaitlist: data.maxWaitlist,
    ...(forfeitRules ? { forfeitRules } : {}),
  };
  const team = { teamDefaultSize: data.teamDefaultSize, blindLineUp: data.blindLineUp };
  return {
    body: bodyForKind(fields, data.entrantKind, team, storedKind),
    stored: {
      pin: data.penaltyRulesetId,
      forfeit: forfeitRules
        ? applyForfeitPatch(stored?.forfeit ?? null, forfeitRules)
        : (stored?.forfeit ?? null),
    },
  };
}

/**
 * The form as saved, after an AUDITED save that left `forfeit` stored: it sent the forfeit rules
 * alone, so only they are marked saved; a name or a cap changed beside stays unsaved, and the next
 * Save sends it (ruling 151). Never `savedAfter`, which marks the whole form.
 */
export const forfeitSavedAfter = (
  saved: TournamentBasics | null,
  forfeit: ForfeitChanges | null,
) => (saved ? { ...saved, forfeitRules: forfeit } : saved);

/**
 * The form as saved, after a Save that sent `sent` and left `forfeit` stored: the ruleset pair is
 * not part of it, and the forfeit changes are the stored ones, a Reset sent no longer a null.
 */
export const savedAfter = (
  saved: TournamentBasics | null,
  sent: TournamentBasics,
  forfeit: ForfeitChanges | null,
) =>
  saved
    ? {
        ...sent,
        forfeitRules: forfeit,
        rulesetCode: saved.rulesetCode,
        rulesetVersion: saved.rulesetVersion,
      }
    : saved;
