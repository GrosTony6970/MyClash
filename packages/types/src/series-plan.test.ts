import { runsRounds as rulesRunsRounds, seriesPlan, type PhaseType } from '@myclash/rules/pad';
import { describe, expect, it } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from './scoring-config';
import { boutPlanOf, runsRounds } from './series-plan';

/** Pool 3 fought all, bracket 4 and finals 3 stopped when decided. */
const DUELS: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: 3, fightAll: true },
    bracket: { count: 4, fightAll: false },
    finals: { count: 3, fightAll: false },
  },
};

describe('boutPlanOf: one plan of a bout for the pad and the screens', () => {
  it('keeps the best-of the summary counts when the format holds no duels', () => {
    const format: MatchFormatConfig = {
      ...DEFAULT_MATCH_FORMAT_CONFIG,
      bestOf: { pool: 1, bracket: 1, finals: 1 },
    };
    const bout = { bestOf: 3, phaseType: 'pool' as const, matchNumberLabel: null };
    // A tablet holding the defaults keeps a best-of-3; the format alone would read one round.
    expect(seriesPlan({ phaseType: 'pool', matchNumberLabel: null }, format).rounds).toBe(1);
    expect(boutPlanOf(bout, format)).toEqual({
      rounds: 3,
      fightAll: false,
      extra: false,
      duels: false,
    });
  });

  it("reads a Pool bout's duels: all fought, a level series drawn", () => {
    const bout = { bestOf: 3, phaseType: 'pool' as const, matchNumberLabel: null };
    expect(boutPlanOf(bout, DUELS)).toEqual({
      rounds: 3,
      fightAll: true,
      extra: false,
      duels: true,
    });
  });

  it("reads a bracket bout's duels: stopped when decided, a level series earns the extra duel", () => {
    const bout = { bestOf: 4, phaseType: 'single_elim' as const, matchNumberLabel: 'SF1' };
    expect(boutPlanOf(bout, DUELS)).toEqual({
      rounds: 4,
      fightAll: false,
      extra: true,
      duels: true,
    });
  });

  it("reads a Final by its label: the finals' count, not the bracket's", () => {
    const final = { bestOf: 3, phaseType: 'single_elim' as const, matchNumberLabel: 'Final' };
    expect(boutPlanOf(final, DUELS)).toEqual({
      rounds: 3,
      fightAll: false,
      extra: true,
      duels: true,
    });
    // The same bout with its label lost reads the bracket's 4: the label must be passed.
    expect(boutPlanOf({ ...final, matchNumberLabel: null }, DUELS).rounds).toBe(4);
  });

  it("takes the summary's count when no format reached the screen", () => {
    expect(boutPlanOf({ bestOf: 2, phaseType: 'pool', matchNumberLabel: null }, null)).toEqual({
      rounds: 2,
      fightAll: false,
      extra: false,
      duels: false,
    });
    expect(
      boutPlanOf({ bestOf: null, phaseType: null, matchNumberLabel: null }, undefined),
    ).toEqual({ rounds: 1, fightAll: false, extra: false, duels: false });
  });

  it('fights every duel of the largest count and opens no extra duel when no phase is known', () => {
    const bout = { bestOf: null, phaseType: null, matchNumberLabel: null };
    // `seriesPlan` with no phase answers the bracket's plan: it would stop early and open an extra.
    expect(seriesPlan({ phaseType: undefined, matchNumberLabel: null }, DUELS)).toEqual({
      rounds: 4,
      fightAll: false,
      extra: true,
      duels: true,
    });
    expect(boutPlanOf(bout, DUELS)).toEqual({
      rounds: 4,
      fightAll: true,
      extra: false,
      duels: true,
    });
  });

  it("passes the rules' own runsRounds, no second copy", () => {
    expect(runsRounds).toBe(rulesRunsRounds);
  });

  it('refuses a bout that does not name its label', () => {
    const summary: { bestOf: number; phaseType: PhaseType; matchLabel: string } = {
      bestOf: 3,
      phaseType: 'single_elim',
      matchLabel: 'Final',
    };
    // @ts-expect-error: the bout's label is required, so a caller must map its own field.
    const unmapped: Parameters<typeof boutPlanOf>[0] = summary;
    expect(boutPlanOf(unmapped, DUELS).rounds).toBe(4);
    expect(
      boutPlanOf(
        {
          bestOf: summary.bestOf,
          phaseType: summary.phaseType,
          matchNumberLabel: summary.matchLabel,
        },
        DUELS,
      ).rounds,
    ).toBe(3);
  });
});
