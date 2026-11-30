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
import { HttpException, ServiceUnavailableException } from '@nestjs/common';
import { createTranslator, messages, type KnownTranslationKey, type Locale } from '@myclash/i18n';
import { AI_BUDGET_EXCEEDED_CODE, type AiBudgetLimit } from '@myclash/types/ai-budget-exceeded';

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
  if (!(failure instanceof HttpException)) return null;
  const body = failure.getResponse() as { code?: unknown; limit?: unknown } | string;
  if (typeof body === 'string' || body.code !== AI_BUDGET_EXCEEDED_CODE) return null;
  return BUDGET_NOTES.get(body.limit) ?? null;
}

/** What the chat writes when its paid call did not run or did not answer. */
export function failedTurnNote(failure: unknown, t: ChatWords): string {
  if (failure instanceof ServiceUnavailableException) return t('chatNotes.aiDisabled');
  const budget = budgetNote(failure);
  return budget ? t(budget) : t('chatNotes.couldNotComplete');
}
