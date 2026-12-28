import { vi } from 'vitest';

// In the browser a page waits for its file of words (`src/i18n/pad-words.ts`). A test mounts one
// component and reads it at once, so here the words are there from the start: a promise React reads as
// already answered. The tests of the loading itself take the real module back (`vi.unmock`).
vi.mock('./src/i18n/pad-words', async () => {
  const { messages } = await import('@myclash/i18n/staff');
  const words = Object.assign(Promise.resolve(messages), { status: 'fulfilled', value: messages });
  return {
    PAD_WORD_FILES: { en: '/en.json', fr: '/fr.json' },
    padWords: () => words,
    keepBothFiles: () => () => undefined,
  };
});
