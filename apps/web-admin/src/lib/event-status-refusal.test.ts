import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { applyFailureMessage } from './discard-refusal';
import { visibilityFailureMessage } from './event-status-refusal';

/**
 * Marie opened the Lyon Open's page while it was a draft. It started at midnight, and her Publish
 * in the morning is refused (`event_status_changed`): the page says why, in her language.
 */
const API_SENTENCE = 'This Event is running now: it cannot be published from here.';

const changed = (
  details: Record<string, unknown> | null,
  code = 'event_status_changed',
): ApiFailure => ({
  kind: 'http',
  status: 409,
  detail: API_SENTENCE,
  code,
  details,
  validationErrors: null,
});

const say = (lang: 'en' | 'fr', failure: ApiFailure) =>
  visibilityFailureMessage(failure, createTranslator(getMessages(lang)), 'fallback');

describe('a Publish or Unpublish refused because the status changed', () => {
  it('says the status now and the button, in English', () => {
    expect(say('en', changed({ status: 'running', to: 'published' }))).toBe(
      "The Event's status is now “Running”: it can no longer be published from here.",
    );
    expect(say('en', changed({ status: 'running', to: 'draft' }))).toBe(
      "The Event's status is now “Running”: it can no longer be set back to draft from here.",
    );
  });

  it('says them in French', () => {
    expect(say('fr', changed({ status: 'completed', to: 'published' }))).toBe(
      "Le statut de l'événement est maintenant « Terminé » : il ne peut plus être publié d'ici.",
    );
    expect(say('fr', changed({ status: 'running', to: 'draft' }))).toBe(
      "Le statut de l'événement est maintenant « En cours » : il ne peut plus être remis en brouillon d'ici.",
    );
  });

  it('a status or a button it does not know: the API’s own sentence', () => {
    expect(say('en', changed({ status: 'paused', to: 'published' }))).toBe(API_SENTENCE);
    expect(say('en', changed({ status: 'running', to: 'running' }))).toBe(API_SENTENCE);
    expect(say('en', changed(null))).toBe(API_SENTENCE);
  });

  it('any other refusal: the usual message', () => {
    const other = changed({ status: 'running', to: 'published' }, 'CONFLICT');
    expect(say('en', other)).toBe(API_SENTENCE);
    expect(say('en', { kind: 'network' })).toBe(
      createTranslator(getMessages('en'))('common.apiFailure.network'),
    );
  });

  it('a status draft applied as the Event started: the same words', () => {
    const t = createTranslator(getMessages('en'));
    expect(applyFailureMessage(changed({ status: 'running', to: 'published' }), t, 'x')).toBe(
      "The Event's status is now “Running”: it can no longer be published from here.",
    );
  });

  // Ruling 1059.7: a Tournament's Publish and Unpublish hold to the same rule, and say it alike.
  it("says a Tournament's, in English and French, and for a status draft applied late", () => {
    const tournament = (details: Record<string, unknown>) =>
      changed(details, 'tournament_status_changed');
    expect(say('en', tournament({ status: 'running', to: 'published' }))).toBe(
      "The Tournament's status is now “Running”: it can no longer be published from here.",
    );
    expect(say('en', tournament({ status: 'completed', to: 'draft' }))).toBe(
      "The Tournament's status is now “Completed”: it can no longer be set back to draft from here.",
    );
    expect(say('fr', tournament({ status: 'running', to: 'draft' }))).toBe(
      "Le statut du tournoi est maintenant « En cours » : il ne peut plus être remis en brouillon d'ici.",
    );
    expect(say('en', tournament({ status: 'paused', to: 'published' }))).toBe(API_SENTENCE);
    const t = createTranslator(getMessages('en'));
    expect(applyFailureMessage(tournament({ status: 'running', to: 'published' }), t, 'x')).toBe(
      "The Tournament's status is now “Running”: it can no longer be published from here.",
    );
  });

  /** The pages are too large to mount: each button's failed call is pinned as text. */
  it.each([
    ['the Event page', join('[eventId]', 'page.tsx')],
    ['the Events list', 'page.tsx'],
  ])('%s says it', (_page, file) => {
    const events = join(__dirname, '..', '..', 'app', 'org', '[slug]', 'events');
    expect(readFileSync(join(events, file), 'utf8')).toContain(
      "visibilityFailureMessage(r, t, t('organizer.events.visibilityError'))",
    );
  });
});
