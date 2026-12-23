import { afterEach, vi } from 'vitest';

// In the browser a page waits for its own words (`src/i18n/loaded-words.ts`). A test mounts one
// component and reads it at once, so here every word is loaded from the start. The tests of the
// loading itself take the real module back (`vi.unmock`).
vi.mock('./src/i18n/loaded-words', async () => {
  const { createTranslator, messages } = await import('@myclash/i18n');
  const words = {
    en: { t: createTranslator(messages.en), refused: null },
    fr: { t: createTranslator(messages.fr), refused: null },
  };
  return {
    wordsIn: (locale: 'en' | 'fr') => words[locale],
    onLateWords: () => () => undefined,
    pageWords: () => Promise.resolve(),
  };
});

// jsdom's storage lives as long as the test file, so a preference one test saves (the
// Tournament last picked, a zoom) would open the next test's page. Every test starts with
// an empty browser, as it does in a fresh tab.
afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});
