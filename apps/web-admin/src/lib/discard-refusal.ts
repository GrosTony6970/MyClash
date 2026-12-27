import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';
import { failureCode, failureMessage, type ApiFailure } from '@myclash/api-client';
import { bracketSizeRefusal } from './bracket-size-refusal';
import { statusRefusal } from './event-status-refusal';
import { kindRefusal } from './named-refusal';
import { NOT_IN_FORMAT_KEYS, phaseNotInFormat } from './phase-not-in-format';
import { rulesChangeRefusal } from './rules-change-refusal';

/** The Pools page's own words: the format is repaired on the Tournament's Format tab. */
const FORMAT_DAMAGED = 'organizer.pools.rounds.refusal.format_damaged';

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
 * the reader's language too (`kindRefusal`). So is a bracket that does not fit the field
 * (`bracketSizeRefusal`, ruling 1373), one that met another write of the Tournament (ruling 1087), and a
 * stored format that cannot be read.
 */
export function discardFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  if (failureCode(failure) === 'discard_requires_owner') {
    return t('admin.common.discardRequiresOwner');
  }
  if (failureCode(failure) === 'bracket_changed_meanwhile') {
    return t('organizer.bracketPage.changedMeanwhile');
  }
  if (failureCode(failure) === 'format_damaged') return t(FORMAT_DAMAGED);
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
 * A bracket draft that does not fit the field is refused as on the bracket page
 * (`bracketSizeRefusal`, ruling 1373), and a bracket or Pools draft its form
 * refuses by `bracket_draft_invalid` or `pools_draft_invalid` with its field
 * (`draftFormRefusal`). An Event draft of Claude's whose Event is not as shown
 * is refused with `event_changed`, and nothing is changed. A status draft whose
 * Event or Tournament started as it was published is refused as the Publish
 * button is (`statusRefusal`). A piste draft of Claude's whose name a piste of the
 * Event took since it was shown is refused with `lice_name_taken`, and a piste
 * delete of Claude's whose piste has a fought bout with `lice_has_started_bouts`.
 * A refusal of the Tournament's kind or format is said as its settings screen
 * says it (`kindRefusal`), and so is a refusal of its rules (`rulesChangeRefusal`:
 * a rules save landing in between, duels on an individual Tournament). A settings
 * draft of Claude's that moves the ruleset of a Tournament that started is refused
 * with `tournament_started_ruleset` (slice S5), and a delete of a Tournament that started, ended
 * or was archived with `tournament_started`, one with a started bout with `tournament_has_results`.
 * A registrations draft of Claude's is refused with `tournament_over` when its Tournament is over, and
 * with `tournament_full` when it has fewer places left than the draft registers people (slice S6). A
 * draft that takes people out is refused with the code of what holds somebody there: a bout that started
 * (`registration_has_started_bouts`), a forfeit (`registration_in_forfeit`), or a locked referee board
 * (`referee_board_locked`, in the board's own words). A draft of a later pool round is refused with
 * `round_already_drawn` when the round was drawn since, and `round_changed_meanwhile` when it moved
 * under the write (slice S7); a draw also with `round_not_over` when the round before is open again, and
 * `later_round_drawn`. None says that nothing was changed: a draw may have prepared the round first. A
 * draft of the referee list that takes off somebody who has refereed is refused with
 * `referee_has_refereed` (slice S8). A draft of teams whose save was refused after the yes is refused with
 * `teams_changed_meanwhile`: none of its teams was saved (slice S9). One of a Tournament that is over is
 * refused with `teams_over`. A team whose way out or back stopped half-way is refused with
 * `team_out_stopped` or `team_back_stopped`: its status is written, and the words say the repair. A
 * draft that generates the Pools and met another write of the Tournament is refused with
 * `pools_changed_meanwhile`, and one whose Tournament has its Pools already with `pool_phase_exists`:
 * its Pools are as they were (ruling 1083). One that generates the bracket is refused the same way, with
 * `bracket_changed_meanwhile` and `bracket_exists` (ruling 1087). A draft of a phase that the format does
 * not run (`phase_not_in_format`) is refused in the words of that phase's own page.
 */
export function applyFailureMessage(
  failure: ApiFailure,
  t: Translate,
  fallback: string,
): string | null {
  const missing = phaseNotInFormat(failure, null);
  if (missing) return t(NOT_IN_FORMAT_KEYS[missing]);
  const formRefusal =
    bracketSizeRefusal(failure, t) ??
    draftFormRefusal(failure, t) ??
    statusRefusal(failure, t) ??
    kindRefusal(failure, t) ??
    rulesChangeRefusal(failure, t);
  if (formRefusal) return formRefusal;
  if (failureCode(failure) === 'tournament_started_ruleset') {
    return t('organizer.aiAssistant.tournamentStartedRuleset');
  }
  if (failureCode(failure) === 'tournament_started') {
    return t('organizer.aiAssistant.tournamentStarted');
  }
  if (failureCode(failure) === 'tournament_has_results') {
    return t('organizer.aiAssistant.tournamentHasResults');
  }
  if (failureCode(failure) === 'tournament_over') return t('organizer.aiAssistant.tournamentOver');
  if (failureCode(failure) === 'tournament_full') return t('organizer.aiAssistant.tournamentFull');
  const listRefusal = LIST_REFUSALS.get(failureCode(failure) ?? '');
  if (listRefusal) return t(listRefusal);
  if (failureCode(failure) === 'scored_bouts_would_be_discarded') {
    return t('organizer.aiAssistant.applyFoughtBouts');
  }
  if (failureCode(failure) === 'schedule_collision') {
    return t('organizer.aiAssistant.scheduleCollision');
  }
  if (failureCode(failure) === 'event_changed') {
    return t('organizer.aiAssistant.eventChanged');
  }
  if (failureCode(failure) === 'lice_name_taken') {
    return t('organizer.aiAssistant.liceNameTaken');
  }
  if (failureCode(failure) === 'lice_has_started_bouts') {
    return t('organizer.aiAssistant.liceHasStartedBouts');
  }
  return rejectFailureMessage(failure, t, fallback);
}

/**
 * What holds somebody in their Tournament or on the referee list, and why the Pools, the bracket, a later
 * pool round or a list of teams are not written, by code. Whole literal keys, for the i18n sweep.
 */
const LIST_REFUSALS: ReadonlyMap<string, string> = new Map([
  ['registration_has_started_bouts', 'organizer.aiAssistant.removalStartedBouts'],
  ['registration_in_forfeit', 'organizer.aiAssistant.removalForfeit'],
  ['referee_board_locked', 'organizer.refereeBoard.boardLocked'],
  ['referee_duty_started', 'organizer.refereeBoard.dutyStarted'],
  ['referee_pool_changed', 'organizer.refereeBoard.poolChanged'],
  // A draft has no page to reload: its own words (`refereeBoard.noPlace` is the referee screens').
  ['referee_no_place', 'organizer.aiAssistant.refereeNoPlace'],
  ['referee_has_refereed', 'organizer.aiAssistant.rosterHasRefereed'],
  ['pools_changed_meanwhile', 'organizer.aiAssistant.poolsChangedMeanwhile'],
  ['pool_phase_exists', 'organizer.aiAssistant.poolPhaseExists'],
  ['bracket_changed_meanwhile', 'organizer.aiAssistant.bracketChangedMeanwhile'],
  ['bracket_exists', 'organizer.aiAssistant.bracketExists'],
  ['format_damaged', FORMAT_DAMAGED],
  ['pool_size_below_two', 'organizer.pools.rounds.refusal.pool_size_below_two'],
  ['round_already_drawn', 'organizer.aiAssistant.roundAlreadyDrawn'],
  ['round_changed_meanwhile', 'organizer.aiAssistant.roundChangedMeanwhile'],
  ['round_not_over', 'organizer.aiAssistant.roundNotOver'],
  ['later_round_drawn', 'organizer.aiAssistant.laterRoundDrawn'],
  ['teams_changed_meanwhile', 'organizer.aiAssistant.teamsChangedMeanwhile'],
  ['teams_over', 'organizer.aiAssistant.teamsOver'],
  ['team_out_stopped', 'organizer.aiAssistant.teamOutStopped'],
  ['team_back_stopped', 'organizer.aiAssistant.teamBackStopped'],
]);

/** Per refusal code, the form's sentence and each field it refuses, by the name the API gives it. */
const DRAFT_FORMS: Readonly<
  Record<string, { sentence: string; fields: Readonly<Record<string, string>> }>
> = {
  bracket_draft_invalid: {
    sentence: 'organizer.aiAssistant.bracketDraftInvalid',
    fields: {
      phaseType: 'organizer.aiAssistant.bracketDraftField.phaseType',
      qualifyCount: 'organizer.aiAssistant.bracketDraftField.qualifyCount',
      bracketSize: 'organizer.aiAssistant.bracketDraftField.bracketSize',
      poolPhaseId: 'organizer.aiAssistant.bracketDraftField.poolPhaseId',
    },
  },
  pools_draft_invalid: {
    sentence: 'organizer.aiAssistant.poolsDraftInvalid',
    fields: {
      poolCount: 'organizer.aiAssistant.poolsDraftField.poolCount',
      targetSize: 'organizer.aiAssistant.poolsDraftField.targetSize',
      seed: 'organizer.aiAssistant.poolsDraftField.seed',
    },
  },
};

/**
 * A bracket or Pools draft whose field its form refuses (`bracket-draft-request.ts`,
 * `pools-draft-request.ts`): the form's sentence with the field in words. Null for any other
 * answer, and for a field the list does not name: the API's own sentence then stays.
 */
function draftFormRefusal(failure: ApiFailure, t: Translate): string | null {
  const code = failureCode(failure);
  if (failure.kind !== 'http' || !code || !Object.hasOwn(DRAFT_FORMS, code)) return null;
  const { sentence, fields } = DRAFT_FORMS[code]!;
  const field = failure.details?.['field'];
  const key = typeof field === 'string' && Object.hasOwn(fields, field) ? fields[field] : null;
  return key ? t(sentence, { field: t(key) }) : null;
}

/**
 * What the assistant says when a draft is not rejected, and the last word of an Apply too. A
 * draft already applied, partly applied or rejected is closed (rulings 994, 997): another tab
 * closed it, or a second Apply came after the first. The API refuses with the code
 * `draft_closed`; its own sentence is English. A people draft MyClash closed itself has its own code
 * (rulings 1053, 1060), and the words its page says once it is read again.
 */
export function rejectFailureMessage(
  failure: ApiFailure,
  t: (key: string) => string,
  fallback: string,
): string | null {
  const code = failureCode(failure);
  if (code === 'draft_closed') return t('organizer.aiAssistant.draftClosed');
  if (code === PEOPLE_DRAFT_CLOSED_CODE) return t('organizer.aiAssistant.closedByMyClash');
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
