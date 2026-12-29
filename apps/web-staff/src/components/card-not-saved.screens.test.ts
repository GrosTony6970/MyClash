/**
 * A card the tablet's own store could not write is said in the reader's language.
 *
 * The column showed the store's own words (Dexie's, in English), or "Network error": no network is
 * asked there. `useScoringSubmit.test.ts` pins the same of a hit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { describe, expect, it } from 'vitest';

const column = readFileSync(join(__dirname, 'ScoringColumn.tsx'), 'utf8');

describe('a card of the list the tablet could not write', () => {
  it('says so by its key, and keeps the store’s words for the console', () => {
    expect(column).toMatch(
      /\} catch \(err\) \{\s+\/\/[^\n]*\n\s+console\.error\('\[pad\] a card could not be written on the tablet', err\);\s+setPenaltyError\(t\('scoring\.lice\.hitNotSaved'\)\);\s+lastCard\.forget\(\);/,
    );
  });

  it('shows no words of the store, and no hardcoded ones', () => {
    expect(column).not.toContain('err.message');
    expect(column).not.toContain('Network error');
  });

  it('is these words', () => {
    expect(createTranslator(messages.en)('scoring.lice.hitNotSaved')).toBe(
      'Not saved on this tablet. Tap it again.',
    );
    expect(createTranslator(messages.fr)('scoring.lice.hitNotSaved')).toBe(
      'Non enregistré sur cette tablette. Appuyez de nouveau.',
    );
  });
});
