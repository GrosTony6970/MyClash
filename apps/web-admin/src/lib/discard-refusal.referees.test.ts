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
  ] as const)('words %s as the referee screens do', (code, key) => {
    const failure = { ok: false, kind: 'http', status: 409, code, detail: 'API', details: null };
    for (const locale of ['en', 'fr'] as const) {
      const messages = getMessages(locale);
      expect(applyFailureMessage(failure as never, createTranslator(messages), 'x')).toBe(
        messages.organizer.refereeBoard[key],
      );
    }
  });

  // A draft has no page to reload: a role no place takes is said in the draft's own words.
  it.each([
    [
      'en',
      'No place of that Pool, round or bout takes this role',
      'reload',
      'that one of its places takes',
    ],
    [
      'fr',
      'Aucun poste de cette poule, de cette ronde ou de ce match',
      'rechargez',
      'que prend l’un de ses postes',
    ],
  ] as const)(
    'words a referee draft whose role no place takes (%s)',
    (locale, words, page, role) => {
      const code = 'referee_no_place';
      const failure = { ok: false, kind: 'http', status: 409, code, detail: 'API', details: null };
      const said = applyFailureMessage(
        failure as never,
        createTranslator(getMessages(locale)),
        'x',
      );
      expect(said).toContain(words);
      // The role is one its places take, not one "it", the draft, takes (review n4).
      expect(said).toContain(role);
      expect(said).not.toContain(page);
    },
  );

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
