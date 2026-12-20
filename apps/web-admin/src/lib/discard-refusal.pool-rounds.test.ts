import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';

/**
 * A draft of Claude's of a later pool round, refused at Apply (slice S7, ruling 1062.9): in the
 * organiser's language, by its code. A draw may have prepared the round before it refused, so no words
 * say that nothing was changed.
 */
const refused = (code: string): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code,
  details: null,
  validationErrors: null,
});
const said = (locale: 'en' | 'fr', code: string) =>
  applyFailureMessage(refused(code), createTranslator(getMessages(locale)), 'fallback');

const REFUSALS = [
  [
    'round_already_drawn',
    'This pool round was drawn since this draft was shown. Look at the round on the Pools page, then ask for a new draft.',
    "Ce tour de poules a été tiré depuis l'affichage de ce brouillon. Regardez le tour sur la page des poules, puis demandez un nouveau brouillon.",
  ],
  [
    'round_changed_meanwhile',
    'This pool round, or what it is made from, changed while this draft was applied. Look at the round on the Pools page, then ask for a new draft.',
    "Ce tour de poules, ou ce dont il est fait, a changé pendant l'application de ce brouillon. Regardez le tour sur la page des poules, puis demandez un nouveau brouillon.",
  ],
  [
    'round_not_over',
    'The pool round before is not over any more, and every bout of it is finished before a draw. Look at the round on the Pools page, then ask for a new draft.',
    "Le tour de poules précédent n'est plus terminé, et tous ses combats doivent l'être avant un tirage. Regardez le tour sur la page des poules, puis demandez un nouveau brouillon.",
  ],
  [
    'later_round_drawn',
    'A later pool round is drawn, so this one can no longer change.',
    'Un tour de poules suivant est tiré : celui-ci ne peut plus changer.',
  ],
] as const;

describe('a draft of a pool round refused at Apply', () => {
  it.each(REFUSALS)('%s is said in EN and in FR', (code, english, french) => {
    expect(said('en', code)).toBe(english);
    expect(said('fr', code)).toBe(french);
    expect(english).not.toContain('othing was changed');
    expect(french).not.toContain("Rien n'a été modifié");
  });
});
