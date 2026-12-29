import { describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import { createTranslator, en, fr } from '@myclash/i18n';
import { RULES_CHANGE_CODES } from '@myclash/types/rules-change';
import {
  duelsRefusalMessage,
  rulesChangeRefusal,
  swapRefusalKey,
  matchFormatRefusalMessage,
  swapRefusalMessage,
} from './rules-change-refusal';

const english = createTranslator(en);
const french = createTranslator(fr);

const refused = (status: number, code: string | null): ApiFailure =>
  status === 403
    ? { kind: 'unauthenticated', status, detail: 'An English sentence.', code, details: null }
    : {
        kind: 'http',
        status,
        detail: 'An English sentence.',
        code,
        details: null,
        validationErrors: null,
      };

/** The status each code is answered with (`RULES_CHANGE_CODES`' own comments). */
const STATUS: Record<string, number> = {
  rules_change_needs_audit: 403,
  rules_change_closed: 403,
  rules_changed_since_read: 409,
  rules_confirm_mismatch: 400,
  rules_unchanged: 400,
  rules_change_mixed: 400,
  rules_check_unavailable: 503,
  card_change_locked: 403,
};

it('words the comparison of Pools per bout, refused on a ruleset that does not offer it', () => {
  const failure = refused(400, 'per_bout_not_offered');
  expect(rulesChangeRefusal(failure, english)).toMatch(/^This ruleset already compares pools/);
  expect(rulesChangeRefusal(failure, french)).toMatch(/^Ce règlement compare déjà/);
});

it.each(['level_pool_draw', 'doubles_pool_draw'])(
  'words %s in English and in French, on the settings and on the ruleset screens',
  (code) => {
    const failure = refused(400, code);
    expect(rulesChangeRefusal(failure, english)).toMatch(/^This ruleset has no draws\. /);
    expect(matchFormatRefusalMessage(failure, french)).toMatch(
      /^Ce règlement n'a pas de match nul\. /,
    );
  },
);

describe('rulesChangeRefusal', () => {
  it.each(Object.values(RULES_CHANGE_CODES))('words %s in English and in French', (code) => {
    const failure = refused(STATUS[code]!, code);
    const inEnglish = rulesChangeRefusal(failure, english);
    const inFrench = rulesChangeRefusal(failure, french);
    // A key the catalogue lacks comes back as `[key]`: a worded code is a sentence.
    expect(inEnglish).toMatch(/^[^[].*\.$/);
    expect(inFrench).toMatch(/^[^[].*\.$/);
    expect(inFrench).not.toBe(inEnglish);
  });

  it('gives every code its own words', () => {
    const words = Object.values(RULES_CHANGE_CODES).map((code) =>
      rulesChangeRefusal(refused(STATUS[code]!, code), english),
    );
    expect(new Set(words).size).toBe(words.length);
  });

  it('says the reload words when the rules moved since the page read them', () => {
    expect(rulesChangeRefusal(refused(409, 'rules_changed_since_read'), english)).toBe(
      'The rules of this tournament changed since this page read them. Reload the page and check them again.',
    );
    expect(rulesChangeRefusal(refused(409, 'rules_changed_since_read'), french)).toBe(
      'Les règles de ce tournoi ont changé depuis que cette page les a lues. Rechargez la page et vérifiez-les à nouveau.',
    );
  });

  describe('says what closed the rules (ruling 148)', () => {
    const closedBy = (by: unknown): ApiFailure => ({
      kind: 'unauthenticated',
      status: 403,
      detail: 'An English sentence.',
      code: 'rules_change_closed',
      details: by === undefined ? null : { closedBy: by },
    });

    it('its Event, completed or archived', () => {
      expect(rulesChangeRefusal(closedBy('event'), english)).toBe(
        'The event of this tournament is completed or archived: its rules can no longer change.',
      );
      expect(rulesChangeRefusal(closedBy('event'), french)).toBe(
        'L’événement de ce tournoi est terminé ou archivé : ses règles ne peuvent plus changer.',
      );
    });

    it.each([['tournament'], [undefined]])('the Tournament itself (closedBy %s)', (by) => {
      expect(rulesChangeRefusal(closedBy(by), english)).toBe(
        'This tournament is completed or archived: its rules can no longer change.',
      );
      expect(rulesChangeRefusal(closedBy(by), french)).toBe(
        'Ce tournoi est terminé ou archivé : ses règles ne peuvent plus changer.',
      );
    });
  });

  it('knows no forfeit lock: a forfeit change goes through the audit (5b)', () => {
    expect(Object.values(RULES_CHANGE_CODES)).not.toContain('forfeit_rules_locked');
  });

  describe('says why rules that cannot be read refuse a save (the 409’s cause)', () => {
    const invalid = (cause: unknown): ApiFailure => ({
      kind: 'http',
      status: 409,
      detail: 'An English sentence.',
      code: 'forfeit_rules_invalid',
      details: { cause },
      validationErrors: null,
    });

    it('the Tournament’s own change: Reset it', () => {
      expect(rulesChangeRefusal(invalid('changes'), english)).toBe(
        'The forfeit rules of this tournament cannot be read. Reset each change below, then save.',
      );
      expect(rulesChangeRefusal(invalid('changes'), french)).toMatch(/^[^[].*\.$/);
    });

    it('its penalty ruleset: fix the ruleset', () => {
      expect(rulesChangeRefusal(invalid('ruleset'), english)).toBe(
        'The forfeit rules of this tournament’s penalty ruleset cannot be read. Fix the penalty ruleset.',
      );
      expect(rulesChangeRefusal(invalid('ruleset'), french)).not.toBe(
        rulesChangeRefusal(invalid('changes'), french),
      );
    });
  });

  it.each(['survivor_with_best_of', 'survivor_with_venues', 'survivor_counting_down'])(
    'words the 400 %s in English and in French, each its own sentence (S4)',
    (code) => {
      const inEnglish = swapRefusalMessage(refused(400, code), english);
      const inFrench = swapRefusalMessage(refused(400, code), french);
      expect(inEnglish).toMatch(/^Each team on its own .*\.$/);
      expect(inFrench).toMatch(/^« Chaque équipe pour soi » .*\.$/);
      expect(rulesChangeRefusal(refused(400, code), english)).toBe(inEnglish);
    },
  );

  it('words the 400 swap_with_duels (slice 6, call 20) in English and in French', () => {
    expect(swapRefusalKey('swap_with_duels')).toBe(
      'organizer.tournaments.settings.teamSwap.swapWithDuels',
    );
    expect(swapRefusalMessage(refused(400, 'swap_with_duels'), english)).toBe(
      'A swap rule cannot be used with a series of duels. Choose no swap rule, or pick Relay or Survivor as the team bout.',
    );
    expect(swapRefusalMessage(refused(400, 'swap_with_duels'), french)).toBe(
      "Une règle de changement ne peut pas servir avec une série de duels. Ne choisissez aucune règle de changement, ou choisissez Relais ou Survivant comme match d'équipe.",
    );
  });

  it('words it on the ruleset screens too, beside a swap rule', () => {
    expect(matchFormatRefusalMessage(refused(400, 'level_bracket_draw'), french)).toMatch(
      /^Un assaut de tableau doit avoir un vainqueur/,
    );
    expect(matchFormatRefusalMessage(refused(400, 'swap_with_duels'), english)).toMatch(
      /^A swap rule cannot be used/,
    );
    expect(matchFormatRefusalMessage(refused(400, 'other'), english)).toBeNull();
  });

  it('words the 400 of a level chain that cannot be played', () => {
    expect(rulesChangeRefusal(refused(400, 'level_bracket_draw'), english)).toMatch(
      /^A bracket bout needs a winner/,
    );
    expect(rulesChangeRefusal(refused(400, 'level_step_never_played'), french)).toMatch(
      /^Une étape placée après/,
    );
  });

  // The settings save's 400 and the Tournament tab's switch to individual (slice 6, B11b; call 20).
  it.each([
    [
      'duels_with_best_of',
      'A series of duels cannot be used with best-of rounds. Set best-of to 1 in every phase, or pick Relay as the team bout.',
      "Une série de duels ne peut pas servir avec des manches gagnantes. Mettez 1 manche dans chaque phase, ou choisissez Relais comme match d'équipe.",
    ],
    [
      'duels_on_individual',
      'An individual Tournament has no teams. First pick Relay as the team bout on Match rules.',
      "Un tournoi individuel n'a pas d'équipes. Choisissez d'abord Relais comme match d'équipe dans Règles des matchs.",
    ],
  ])('words the 400 %s in English and in French', (code, inEnglish, inFrench) => {
    expect(duelsRefusalMessage(refused(400, code), english)).toBe(inEnglish);
    expect(duelsRefusalMessage(refused(400, code), french)).toBe(inFrench);
    expect(rulesChangeRefusal(refused(400, code), english)).toBe(inEnglish);
    expect(rulesChangeRefusal(refused(400, code), french)).toBe(inFrench);
  });

  it('has nothing to say of a failure that carries no rules-change code', () => {
    expect(rulesChangeRefusal(refused(403, 'FORBIDDEN'), english)).toBeNull();
    expect(rulesChangeRefusal(refused(400, null), english)).toBeNull();
    expect(rulesChangeRefusal({ kind: 'network' }, english)).toBeNull();
  });
});
