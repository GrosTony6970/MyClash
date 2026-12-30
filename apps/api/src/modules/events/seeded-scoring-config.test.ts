/** What a ruleset seeds a Tournament's scoring config with: its buttons, and their names. */
import { describe, expect, it } from 'vitest';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { buildSeededScoringConfig } from './ruleset-defaults';

describe('buildSeededScoringConfig (pure)', () => {
  const tfGrammar = {
    targets: [
      { name: 'Deep', value: 2 },
      { name: 'Shallow', value: 1 },
    ],
    hasAfterblow: true,
    afterblowValuation: 'fixed' as const,
    afterblowFixedValue: 1,
    defaultAfterblowMode: 'deductive' as const,
    ...{ hasMaxDoubles: true, hasVenues: true, hasPoolDraws: true, hasPerBout: false },
  };
  const RETARGETED = {
    targets: [
      { name: 'Deep', value: 4 },
      { name: 'Shallow', value: 2 },
    ],
  };

  it('produces the federal pad from the grammar alone', () => {
    const seed = buildSeededScoringConfig(tfGrammar, {}, { kind: 'coded', builtIn: true }) as {
      buttons: unknown;
      afterblowMode: string;
    };
    expect(seed.buttons).toEqual(DEFAULT_SCORING_CONFIG.buttons);
    expect(seed.afterblowMode).toBe('deductive');
  });

  it("prefers the resolved config's targets (super-admin tf_config override) over grammar metadata", () => {
    // For TF_v1 the static grammar is the federal 2/1, but a super-admin may
    // have retargeted it; the merged rulesetConfig carries the override.
    const seed = buildSeededScoringConfig(tfGrammar, RETARGETED, {
      kind: 'coded',
      builtIn: true,
    }) as {
      buttons: { clean: Array<{ value: number }> };
    };
    expect(seed.buttons.clean.map((b) => b.value)).toEqual([4, 2]);
  });

  it('seeds a formula\'s own targets, whatever targets its settings carry (ruling "Formula targets")', () => {
    // A formula scores its OWN targets; every validated Tournament config carries a target list.
    const seed = buildSeededScoringConfig(tfGrammar, RETARGETED, {
      kind: 'formula',
      builtIn: false,
    }) as {
      buttons: { clean: Array<{ value: number }> };
    };
    expect(seed.buttons.clean.map((b) => b.value)).toEqual([2, 1]);
  });

  it('ignores an empty config targets array and falls back to the grammar', () => {
    const seed = buildSeededScoringConfig(
      tfGrammar,
      { targets: [] },
      {
        kind: 'coded',
        builtIn: true,
      },
    ) as {
      buttons: { clean: Array<{ value: number }> };
    };
    expect(seed.buttons.clean.map((b) => b.value)).toEqual([2, 1]);
  });

  /** The names the buttons of a ruleset get: a club's own, never a built-in's (operator, 2026-12-30). */
  const namesOf = (names: string[], from: { kind: 'coded' | 'formula'; builtIn: boolean }) => {
    const targets = names.map((name, at) => ({ name, value: names.length - at }));
    const seed = buildSeededScoringConfig({ ...tfGrammar, targets }, {}, from) as {
      buttons: { clean: Array<{ label: string }> };
    };
    return seed.buttons.clean.map((b) => b.label);
  };

  it("names no button of a built-in, coded (TF_v1) or not (Points cap's one target)", () => {
    expect(namesOf(['Deep', 'Shallow'], { kind: 'coded', builtIn: true })).toEqual(['', '']);
    expect(namesOf(['Hit'], { kind: 'formula', builtIn: true })).toEqual(['']);
  });

  it('names every button of a club formula, even one called as TF_v1 calls it', () => {
    expect(namesOf(['Head', 'Deep'], { kind: 'formula', builtIn: false })).toEqual([
      'Head',
      'Deep',
    ]);
  });

  it('names, on a fork of TF_v1, the targets the club renamed and no other', () => {
    expect(namesOf(['Head', 'Shallow'], { kind: 'coded', builtIn: false })).toEqual(['Head', '']);
  });
});
