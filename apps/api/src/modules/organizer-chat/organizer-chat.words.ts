/**
 * The words of the organiser chat's notes (hard rule 6, rulings 1172, 1173): written into the
 * conversation in the language of the screen that sent the message or the decision. The texts live
 * in the chatNotes namespace of the i18n package, which no browser loads; a refusal by an AI
 * spending limit is said with the words every other screen uses (`common.apiFailure.*`).
 *
 * Every key is written whole, as one literal: the i18n sweep reads this directory as text, and a
 * key built from parts would hide it from the orphan check. For the same reason the key type below
 * names a namespace through a type parameter, never in a template of its own.
 */
import { ServiceUnavailableException } from '@nestjs/common';
import { createTranslator, messages, type KnownTranslationKey, type Locale } from '@myclash/i18n';
import type { AiBudgetLimit } from '@myclash/types/ai-budget-exceeded';
import { aiBudgetRefusalOf } from '../ai-usage/budget-exceeded.exception';

type KeysOf<Namespace extends string> = Extract<KnownTranslationKey, `${Namespace}.${string}`>;
type ChatNoteKey = KeysOf<'chatNotes'> | KeysOf<'common.apiFailure.aiBudgetExceeded'>;

export type ChatWords = (key: ChatNoteKey) => string;

export function chatWords(locale: Locale): ChatWords {
  const translate = createTranslator(messages[locale]);
  return (key) => translate(key);
}

const BUDGET_NOTES = new Map<unknown, ChatNoteKey>([
  ['key', 'common.apiFailure.aiBudgetExceeded.key'],
  ['organization', 'common.apiFailure.aiBudgetExceeded.organization'],
  ['platform', 'common.apiFailure.aiBudgetExceeded.platform'],
  ['event', 'common.apiFailure.aiBudgetExceeded.event'],
] satisfies [AiBudgetLimit, ChatNoteKey][]);

/** The limit's note when `failure` is a refusal by an AI spending limit, found by its code. */
function budgetNote(failure: unknown): ChatNoteKey | null {
  const refusal = aiBudgetRefusalOf(failure);
  return (refusal && BUDGET_NOTES.get(refusal.limit)) ?? null;
}

/** What the chat writes when its paid call did not run or did not answer. */
export function failedTurnNote(failure: unknown, t: ChatWords): string {
  if (failure instanceof ServiceUnavailableException) return t('chatNotes.aiDisabled');
  const budget = budgetNote(failure);
  return budget ? t(budget) : t('chatNotes.couldNotComplete');
}
