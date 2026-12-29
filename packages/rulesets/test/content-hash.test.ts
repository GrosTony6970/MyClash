import { describe, it, expect } from 'vitest';
import { FFAMHE_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import {
  canonicalizeScoringBehaviour,
  canonicalizePenaltyDefinition,
  stableStringify,
  type CodedScoringBehaviour,
  type FormulaScoringBehaviour,
  type PenaltyBehaviourInput,
} from '../src/content-hash';

const codedBase: CodedScoringBehaviour = {
  kind: 'coded',
  engineCode: 'TF_v1',
  engineVersion: '1.0.0',
  grammar: {
    targets: [
      { name: 'deep', value: 2 },
      { name: 'shallow', value: 1 },
    ],
    hasAfterblow: true,
    afterblowValuation: 'fixed',
    afterblowFixedValue: 1,
  },
  matchFormat: { pointCap: 10 },
  afterblowMode: 'deductive',
  winBonus: 3,
  doublePenaltyFormula: 'n_times_n_minus_1_over_3',
};

const formulaBase: FormulaScoringBehaviour = {
  kind: 'formula',
  grammar: {
    targets: null,
    hasAfterblow: false,
    afterblowValuation: null,
    afterblowFixedValue: null,
  },
  matchFormat: { pointCap: 5 },
  afterblowMode: null,
  scoreFormula: {
    type: 'binop',
    op: '+',
    left: { type: 'var', name: 'victories' },
    right: { type: 'literal', value: 1 },
  },
  constants: { pointsPerVictory: 3, pointsPerTie: 1, pointsPerLoss: 0, doublePenalty: 0 },
  tiebreakers: [
    { variable: 'victories', direction: 'desc' },
    { variable: 'hitsReceived', direction: 'asc' },
  ],
  doublePenaltyFormula: null,
  decisionEdition: '2026-10',
};

const hashOf = (input: CodedScoringBehaviour | FormulaScoringBehaviour) =>
  stableStringify(canonicalizeScoringBehaviour(input));

describe('stableStringify', () => {
  it('is independent of object key insertion order', () => {
    expect(stableStringify({ b: 1, a: 2, c: { y: 1, x: 2 } })).toBe(
      stableStringify({ c: { x: 2, y: 1 }, a: 2, b: 1 }),
    );
  });

  it('preserves array order (order is significant)', () => {
    expect(stableStringify([1, 2, 3])).not.toBe(stableStringify([3, 2, 1]));
  });

  it('serialises undefined and null identically to null', () => {
    expect(stableStringify(undefined)).toBe('null');
    expect(stableStringify({ a: undefined })).toBe(stableStringify({ a: null }));
  });
});

describe('canonicalizeScoringBehaviour — coded', () => {
  it('is stable under target reordering (targets are behaviour, order is not)', () => {
    const reordered: CodedScoringBehaviour = {
      ...codedBase,
      grammar: {
        ...codedBase.grammar,
        targets: [
          { name: 'shallow', value: 1 },
          { name: 'deep', value: 2 },
        ],
      },
    };
    expect(hashOf(reordered)).toBe(hashOf(codedBase));
  });

  it('changes when winBonus changes', () => {
    expect(hashOf({ ...codedBase, winBonus: 2 })).not.toBe(hashOf(codedBase));
  });

  it('changes when afterblowMode changes (a tournament-level score determinant)', () => {
    expect(hashOf({ ...codedBase, afterblowMode: 'full' })).not.toBe(hashOf(codedBase));
  });

  it('changes when a matchFormat end-condition changes', () => {
    expect(hashOf({ ...codedBase, matchFormat: { pointCap: 15 } })).not.toBe(hashOf(codedBase));
  });

  it('is stable under matchFormat key-order + absent-key normalisation', () => {
    const a = hashOf({ ...codedBase, matchFormat: { pointCap: 10, maxDoubleHits: 4 } });
    const b = hashOf({ ...codedBase, matchFormat: { maxDoubleHits: 4, pointCap: 10 } });
    expect(a).toBe(b);
  });

  it('folds the engine code+version into the fingerprint', () => {
    expect(hashOf({ ...codedBase, engineVersion: '2.0.0' })).not.toBe(hashOf(codedBase));
  });
});

describe('the swap rule and the fingerprint', () => {
  const builtIn: CodedScoringBehaviour = {
    ...codedBase,
    matchFormat: null,
    winBonus: null,
    doublePenaltyFormula: null,
  };
  const copyFormat = { pointCap: 7, bestOf: { bracket: 3 }, timeLimitsSeconds: { pool: 120 } };
  const copy: CodedScoringBehaviour = { ...builtIn, matchFormat: copyFormat, winBonus: 3 };
  const withRule = (teamSwap: Record<string, unknown>) =>
    hashOf({ ...copy, matchFormat: { ...copyFormat, teamSwap } });

  it('a ruleset with no swap rule keeps the fingerprint it had before the key existed', () => {
    // Captured at dcf549fc1, before the match format knew `teamSwap`: the sha256 the API stores
    // is taken over exactly these strings.
    expect(hashOf(builtIn)).toBe(
      '{"afterblowMode":"deductive","doublePenaltyFormula":null,"engine":"TF_v1@1.0.0","grammar":{"afterblowFixedValue":1,"afterblowValuation":"fixed","hasAfterblow":true,"targets":[{"name":"deep","value":2},{"name":"shallow","value":1}]},"kind":"coded","matchFormat":{"bestOf":{"bracket":1,"finals":1,"pool":1},"levelAtTime":{"bracket":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"finals":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"pool":[{"kind":"draw"}]},"maxDoubleHitOutcome":"double_loss_zero_scores","maxDoubleHits":4,"pointCap":10,"scoringDirection":"normal","scoringUnit":"points","softClockLimitSeconds":5,"stopWhenDecided":true,"timeLimitsSeconds":{"bracket":90,"finals":90,"pool":90},"timerMode":"countdown","venuesPerRound":{"bracket":5,"finals":5,"pool":5}},"winBonus":null}',
    );
    expect(hashOf(copy)).toBe(
      '{"afterblowMode":"deductive","doublePenaltyFormula":null,"engine":"TF_v1@1.0.0","grammar":{"afterblowFixedValue":1,"afterblowValuation":"fixed","hasAfterblow":true,"targets":[{"name":"deep","value":2},{"name":"shallow","value":1}]},"kind":"coded","matchFormat":{"bestOf":{"bracket":3,"finals":1,"pool":1},"levelAtTime":{"bracket":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"finals":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"pool":[{"kind":"draw"}]},"maxDoubleHitOutcome":"double_loss_zero_scores","maxDoubleHits":4,"pointCap":7,"scoringDirection":"normal","scoringUnit":"points","softClockLimitSeconds":5,"stopWhenDecided":true,"timeLimitsSeconds":{"bracket":90,"finals":90,"pool":120},"timerMode":"countdown","venuesPerRound":{"bracket":5,"finals":5,"pool":5}},"winBonus":3}',
    );
  });

  it('two different rules give two fingerprints; one rule in another key order gives one', () => {
    const together = withRule({ count: 'seconds', every: 30, who: 'together' });
    expect(together).not.toBe(hashOf(copy));
    expect(together).not.toBe(withRule({ count: 'seconds', every: 30, who: 'alternating' }));
    expect(together).toBe(withRule({ who: 'together', every: 30, count: 'seconds' }));
  });
});

describe('the duels key and the fingerprint (slice 6)', () => {
  it('a format with no duels hashes as it did before the key existed', () => {
    // Captured at 2448dc42c, before the match format knew `teamDuels`: a TF_v1 Tournament's
    // canonical scoring, the string the API's stored sha256 is taken over.
    expect(hashOf(codedBase)).toBe(
      '{"afterblowMode":"deductive","doublePenaltyFormula":"n_times_n_minus_1_over_3","engine":"TF_v1@1.0.0","grammar":{"afterblowFixedValue":1,"afterblowValuation":"fixed","hasAfterblow":true,"targets":[{"name":"deep","value":2},{"name":"shallow","value":1}]},"kind":"coded","matchFormat":{"bestOf":{"bracket":1,"finals":1,"pool":1},"levelAtTime":{"bracket":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"finals":[{"kind":"extra_time","seconds":60},{"kind":"sudden_death"}],"pool":[{"kind":"draw"}]},"maxDoubleHitOutcome":"double_loss_zero_scores","maxDoubleHits":4,"pointCap":10,"scoringDirection":"normal","scoringUnit":"points","softClockLimitSeconds":5,"stopWhenDecided":true,"timeLimitsSeconds":{"bracket":90,"finals":90,"pool":90},"timerMode":"countdown","venuesPerRound":{"bracket":5,"finals":5,"pool":5}},"winBonus":3}',
    );
  });

  it('a format with duels hashes differently', () => {
    const teamDuels = { pool: { count: 3 }, bracket: { count: 3 }, finals: { count: 3 } };
    const withDuels = { ...codedBase, matchFormat: { pointCap: 10, teamDuels } };
    expect(hashOf(withDuels)).not.toBe(hashOf(codedBase));
  });
});

describe('Pools of different sizes and the fingerprint', () => {
  it.each([
    ['coded', codedBase],
    ['formula', formulaBase],
  ])('a %s ruleset has no key for the switch while it is off', (_kind, base) => {
    // The strings above and the stored hashes are taken over a canonical with no such key.
    const today = canonicalizeScoringBehaviour(base);
    expect(today).not.toHaveProperty('comparePerBout');
    expect(canonicalizeScoringBehaviour({ ...base, comparePerBout: false })).toEqual(today);
    expect(canonicalizeScoringBehaviour({ ...base, comparePerBout: true })).toEqual({
      ...today,
      comparePerBout: true,
    });
  });
});

describe('canonicalizeScoringBehaviour — formula', () => {
  it('changes when the score formula AST changes', () => {
    const changed: FormulaScoringBehaviour = {
      ...formulaBase,
      scoreFormula: { type: 'var', name: 'victories' },
    };
    expect(hashOf(changed)).not.toBe(hashOf(formulaBase));
  });

  it('changes when a constant changes', () => {
    expect(
      hashOf({ ...formulaBase, constants: { ...formulaBase.constants, pointsPerVictory: 5 } }),
    ).not.toBe(hashOf(formulaBase));
  });

  it('changes when tiebreaker ORDER changes (precedence is significant)', () => {
    const swapped: FormulaScoringBehaviour = {
      ...formulaBase,
      tiebreakers: [
        { variable: 'hitsReceived', direction: 'asc' },
        { variable: 'victories', direction: 'desc' },
      ],
    };
    expect(hashOf(swapped)).not.toBe(hashOf(formulaBase));
  });

  it('changes when the end decision it was published with changes', () => {
    expect(hashOf({ ...formulaBase, decisionEdition: '2026-04' })).not.toBe(hashOf(formulaBase));
  });
});

const penaltyBase: PenaltyBehaviourInput = {
  accumulationScope: 'match',
  yellowCardPoints: 0,
  redCardPoints: -1,
  blackCardPoints: 0,
  firstBlackCardForfeit: 'match',
  secondBlackCardForfeit: 'tournament',
  forfeitRules: FFAMHE_FORFEIT_RULES,
  entries: [
    { groupNumber: 1, refNumber: 'R1', sanctions: ['yellow', 'red'] },
    { groupNumber: 2, refNumber: 'R2', sanctions: ['red', 'black'] },
  ],
};

const penaltyHash = (input: PenaltyBehaviourInput) =>
  stableStringify(canonicalizePenaltyDefinition(input));

describe('canonicalizePenaltyDefinition', () => {
  it('is stable under entry reordering (entries keyed by group/ref, not sort_order)', () => {
    const reordered: PenaltyBehaviourInput = {
      ...penaltyBase,
      entries: [penaltyBase.entries[1]!, penaltyBase.entries[0]!],
    };
    expect(penaltyHash(reordered)).toBe(penaltyHash(penaltyBase));
  });

  it('changes when a card cost changes', () => {
    expect(penaltyHash({ ...penaltyBase, redCardPoints: -2 })).not.toBe(penaltyHash(penaltyBase));
  });

  it('changes when the sanction LADDER order within an entry changes', () => {
    const swapped: PenaltyBehaviourInput = {
      ...penaltyBase,
      entries: [
        { groupNumber: 1, refNumber: 'R1', sanctions: ['red', 'yellow'] },
        penaltyBase.entries[1]!,
      ],
    };
    expect(penaltyHash(swapped)).not.toBe(penaltyHash(penaltyBase));
  });

  it('changes when accumulation scope or a forfeit scope changes', () => {
    expect(penaltyHash({ ...penaltyBase, accumulationScope: 'tournament' })).not.toBe(
      penaltyHash(penaltyBase),
    );
    expect(penaltyHash({ ...penaltyBase, secondBlackCardForfeit: 'none' })).not.toBe(
      penaltyHash(penaltyBase),
    );
  });

  it('changes when a forfeit rule changes (rulings 63-76)', () => {
    const forfeitRules = { ...FFAMHE_FORFEIT_RULES, blackCardOpponentScore: 5 };
    expect(penaltyHash({ ...penaltyBase, forfeitRules })).not.toBe(penaltyHash(penaltyBase));
  });

  it('ignores display churn (identity is behaviour-only)', () => {
    // Same behaviour fields, entries supplied in a different order → identical hash.
    const same: PenaltyBehaviourInput = {
      accumulationScope: 'match',
      yellowCardPoints: 0,
      redCardPoints: -1,
      blackCardPoints: 0,
      firstBlackCardForfeit: 'match',
      secondBlackCardForfeit: 'tournament',
      forfeitRules: FFAMHE_FORFEIT_RULES,
      entries: [
        { groupNumber: 2, refNumber: 'R2', sanctions: ['red', 'black'] },
        { groupNumber: 1, refNumber: 'R1', sanctions: ['yellow', 'red'] },
      ],
    };
    expect(penaltyHash(same)).toBe(penaltyHash(penaltyBase));
  });
});

describe('coded vs formula never collide', () => {
  it('distinguishes kinds even with otherwise-empty content', () => {
    const coded = hashOf({
      kind: 'coded',
      engineCode: 'X',
      engineVersion: '1',
      grammar: {
        targets: null,
        hasAfterblow: false,
        afterblowValuation: null,
        afterblowFixedValue: null,
      },
      matchFormat: null,
      afterblowMode: null,
      winBonus: null,
      doublePenaltyFormula: null,
    });
    const formula = hashOf({
      kind: 'formula',
      grammar: {
        targets: null,
        hasAfterblow: false,
        afterblowValuation: null,
        afterblowFixedValue: null,
      },
      matchFormat: null,
      afterblowMode: null,
      scoreFormula: null,
      constants: { pointsPerVictory: 0, pointsPerTie: 0, pointsPerLoss: 0, doublePenalty: 0 },
      tiebreakers: [],
      doublePenaltyFormula: null,
      decisionEdition: null,
    });
    expect(coded).not.toBe(formula);
  });
});
