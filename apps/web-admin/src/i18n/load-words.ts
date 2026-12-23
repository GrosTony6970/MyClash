import type { Locale, MessageTree } from '@myclash/i18n/runtime';

/**
 * One file of words: `core`, or one group in one language (`packages/i18n/scripts/write-words.mjs`).
 * The one `import()` of the dictionary in this app: the bundler makes a file per group out of it.
 */
export async function loadWords(locale: Locale, file: string): Promise<MessageTree> {
  const loaded: { words: MessageTree } = await import(`@myclash/i18n/words/${locale}/${file}`);
  return loaded.words;
}
