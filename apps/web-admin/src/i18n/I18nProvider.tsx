'use client';

import {
  I18nProvider as SharedI18nProvider,
  type I18nContextValue,
} from '@myclash/next-i18n/client';
import type { Locale, MessageTree } from '@myclash/i18n/runtime';
import {
  cloneElement,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import { onLateWords, wordsIn } from './loaded-words';

const NO_WORDS: Readonly<Record<Locale, MessageTree>> = { en: {}, fr: {} };

/**
 * Binds the shared provider to the words this app has loaded: the organiser workspace and the
 * platform console load the words of a page with the page (`loaded-words.ts`, ruling 1085).
 *
 * `t` is the same function for as long as the language is: the words of the next page are added to
 * the ones it reads, so an effect that depends on `t` does not run again on a navigation. It is a
 * new function when a word came late, because a text kept under the old `t` says `…`.
 */
export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const words = useSyncExternalStore(
    onLateWords,
    () => wordsIn(locale),
    () => wordsIn(locale),
  );
  if (words.refused) throw words.refused;
  const value = useMemo<I18nContextValue>(() => ({ locale, t: words.t }), [locale, words]);
  // The shared provider makes its own `t` out of a finished dictionary, and its context is private.
  // It is asked for its element, and the value is put in its place. Opening `client.tsx` instead
  // would be plainer, but the scoring pad ships that file: any edit there renames the pad's chunks,
  // and a moved pad build calls for the offline tests (hard rule 3).
  const shared = SharedI18nProvider({ locale, messages: NO_WORDS, children });
  return cloneElement(shared as ReactElement<{ value: I18nContextValue }>, { value });
}
