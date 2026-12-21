/**
 * What the drafts page says when a referee draft of the in-app assistant is refused at Apply: the
 * referee doors' own words, in EN and FR, never the API's English. (`discard-refusal.test.ts` holds
 * the other refusals.)
 */
import { createTranslator, getMessages } from '@myclash/i18n';
import { describe, expect, it } from 'vitest';
import { applyFailureMessage } from './discard-refusal';

describe('a referee draft refused at Apply', () => {
  it.each([
    ['referee_board_locked', 'boardLocked'],
    ['referee_duty_started', 'dutyStarted'],
    ['referee_pool_changed', 'poolChanged'],
    ['referee_no_place', 'noPlace'],
  ] as const)('words %s as the referee screens do', (code, key) => {
    const failure = { ok: false, kind: 'http', status: 409, code, detail: 'API', details: null };
    for (const locale of ['en', 'fr'] as const) {
      const messages = getMessages(locale);
      expect(applyFailureMessage(failure as never, createTranslator(messages), 'x')).toBe(
        messages.organizer.refereeBoard[key],
      );
    }
  });

  // Claude's draft of the referee list (slice S8): the draft may name several people, so it has its own words.
  it.each([
    ['en', 'Somebody this draft takes off has refereed a bout, so they stay on the referee list.'],
    ['fr', 'Une personne que ce brouillon retire a arbitré un assaut : elle reste dans la liste'],
  ] as const)('words a referee list draft whose person has refereed (%s)', (locale, words) => {
    const code = 'referee_has_refereed';
    const failure = { ok: false, kind: 'http', status: 409, code, detail: 'API', details: null };
    const t = createTranslator(getMessages(locale));
    expect(applyFailureMessage(failure as never, t, 'x')).toContain(words);
  });
});
