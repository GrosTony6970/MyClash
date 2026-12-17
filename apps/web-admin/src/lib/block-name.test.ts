import { describe, expect, it } from 'vitest';
import { createTranslator, messages } from '@myclash/i18n';
import { displayName, namedRows } from './block-name';

/**
 * S4, ruling 85: Marie's French Event, read by Léa in English. Suggest stored no name; each reader
 * names a block in their own language. A name Marie typed is shown as typed. The board keeps the
 * stored name beside the shown one, so Undo puts a deleted bar back exactly as it was.
 */
const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

const LUNCH = { blockType: 'break' as const, label: null, nameKind: 'lunch' as const };
const POOLS = {
  blockType: 'competition' as const,
  label: null,
  competitionPhase: 'pool' as const,
  competitionRound: 2,
  competitionName: 'Longsword',
};

describe('displayName', () => {
  it("names a block with no typed name in the reader's language", () => {
    expect(displayName(LUNCH, en)).toBe('Lunch break');
    expect(displayName(LUNCH, fr)).toBe('Pause déjeuner');
    expect(displayName(POOLS, en)).toBe('Longsword — Pools, round 2');
    expect(displayName(POOLS, fr)).toBe('Longsword — Poules, tour 2');
  });

  // S4 review MINOR 7: round 1 of a two-round Longsword read "Longsword — Pools" beside round 2.
  it('names round 1 of two by its round, in both languages; one round says none', () => {
    const first = { ...POOLS, competitionRound: 1, competitionRounds: 2 };
    expect(displayName(first, en)).toBe('Longsword — Pools, round 1');
    expect(displayName(first, fr)).toBe('Longsword — Poules, tour 1');
    expect(displayName({ ...first, competitionRounds: 1 }, en)).toBe('Longsword — Pools');
  });

  it('shows a typed name as typed', () => {
    expect(displayName({ ...LUNCH, label: 'Déjeuner des arbitres' }, en)).toBe(
      'Déjeuner des arbitres',
    );
  });
});

describe('namedRows', () => {
  it('the shown name in `label`, the stored one beside it', () => {
    const [row] = namedRows([{ id: 'b1', ...LUNCH }], en);
    expect(row).toMatchObject({ label: 'Lunch break', storedLabel: null, nameKind: 'lunch' });
  });
});
