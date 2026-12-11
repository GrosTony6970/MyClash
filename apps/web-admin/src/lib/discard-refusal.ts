import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { bracketSizeRefusal } from './bracket-size-refusal';
import { kindRefusal } from './named-refusal';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/**
 * What the API answers a door that would delete fought bouts.
 *
 * Three doors delete a whole phase and its bouts: the forced "generate Pools
 * again", "Regenerate bracket" and "Delete bracket". With a fought bout among
 * them, only the organisation's owner passes (ruling 279), and the API refuses
 * an admin with the code `discard_requires_owner`. Its own sentence is English,
 * so these screens ask here first and fall back to `failureMessage`.
 *
 * A generation is also refused for the Tournament's kind of entrant (a team
 * Tournament takes no double elimination; a field or a seat of the other kind): said in
 * the reader's language too (`kindRefusal`). So is a bracket bigger than the field
 * (`bracketSizeRefusal`, ruling 1373).
 */
export function discardFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  if (failureCode(failure) === 'discard_requires_owner') {
    return t('admin.common.discardRequiresOwner');
  }
  return (
    bracketSizeRefusal(failure, t) ??
    kindRefusal(failure, t) ??
    failureMessage(failure, t, fallback)
  );
}

/**
 * What the assistant says when a draft is not applied. A draft never deletes
 * fought bouts, whoever applies it (ruling 284): the API refuses it with the
 * count, and the assistant sends the reader to the page that shows it. A
 * schedule draft whose bout overlaps another on its piste is refused with
 * `schedule_collision`: the placement owner's own sentence names a bout by id.
 * A bracket draft bigger than the field is refused as on the bracket page
 * (`bracketSizeRefusal`, ruling 1373), and one the bracket form refuses by
 * `bracket_draft_invalid` with its field (`bracketDraftRefusal`).
 */
export function applyFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  const bracketRefusal = bracketSizeRefusal(failure, t) ?? bracketDraftRefusal(failure, t);
  if (bracketRefusal) return bracketRefusal;
  if (failureCode(failure) === 'scored_bouts_would_be_discarded') {
    return t('organizer.aiAssistant.applyFoughtBouts');
  }
  if (failureCode(failure) === 'schedule_collision') {
    return t('organizer.aiAssistant.scheduleCollision');
  }
  return rejectFailureMessage(failure, t, fallback);
}

/** Each field the bracket form refuses in a draft, by the name the API gives it. */
const DRAFT_FIELDS: Readonly<Record<string, string>> = {
  phaseType: 'organizer.aiAssistant.bracketDraftField.phaseType',
  qualifyCount: 'organizer.aiAssistant.bracketDraftField.qualifyCount',
  bracketSize: 'organizer.aiAssistant.bracketDraftField.bracketSize',
  poolPhaseId: 'organizer.aiAssistant.bracketDraftField.poolPhaseId',
};

/**
 * A bracket draft whose field the bracket form refuses (`bracket-draft-request.ts`): the
 * sentence with the field in words. Null for any other answer, and for a field this list does
 * not name: the API's own sentence then stays.
 */
function bracketDraftRefusal(failure: ApiFailure, t: Translate): string | null {
  if (failure.kind !== 'http' || failureCode(failure) !== 'bracket_draft_invalid') return null;
  const field = failure.details?.['field'];
  const key =
    typeof field === 'string' && Object.hasOwn(DRAFT_FIELDS, field) ? DRAFT_FIELDS[field] : null;
  return key ? t('organizer.aiAssistant.bracketDraftInvalid', { field: t(key) }) : null;
}

/**
 * What the assistant says when a draft is not rejected, and the last word of an Apply too. A
 * draft already applied, partly applied or rejected is closed (rulings 994, 997): another tab
 * closed it, or a second Apply came after the first. The API refuses with the code
 * `draft_closed`; its own sentence is English.
 */
export function rejectFailureMessage(
  failure: ApiFailure,
  t: (key: string) => string,
  fallback: string,
): string | null {
  if (failureCode(failure) === 'draft_closed') return t('organizer.aiAssistant.draftClosed');
  return failureMessage(failure, t, fallback);
}

/**
 * How many fought bouts one of the three doors would delete, when the API
 * refused it for that reason (rulings 280, 285); `null` for every other answer.
 * The page shows the count in a confirm, and its yes sends that count (288).
 */
export function foughtBoutsAtStake(failure: ApiFailure): number | null {
  if (failureCode(failure) !== 'scored_bouts_would_be_discarded') return null;
  const count = failure.kind === 'http' ? failure.details?.['scoredMatches'] : null;
  return typeof count === 'number' ? count : null;
}
