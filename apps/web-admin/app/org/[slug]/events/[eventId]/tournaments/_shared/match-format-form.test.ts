import { describe, expect, it } from 'vitest';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { matchFormatBody, matchFormatForm } from './match-format-form';

/** The rules in force of a Tournament that stores a cap of 7 and a Swiss time limit. */
const RULES = {
  matchFormat: normalizeMatchFormatConfig({
    pointCap: 7,
    timeLimitsSeconds: { pool: 90, swiss: 60, bracket: 120, finals: 150 },
  }),
  tf: null,
  scoring: { ...DEFAULT_SCORING_CONFIG, afterblowMode: 'deductive' as const },
  comparePerBout: false,
};

describe('matchFormatForm', () => {
  it("shows the engine's values in force, and the afterblow mode of the scoring config", () => {
    const form = matchFormatForm(RULES);
    expect(form).toMatchObject({
      pointCap: 7,
      timeLimitsSeconds: { pool: 90, bracket: 120, finals: 150 },
      softClockLimitSeconds: 5,
      maxDoubleHits: 4,
      afterblowMode: 'deductive',
    });
  });

  it('holds only the phases the screens show, so a Swiss value is never sent back', () => {
    const form = matchFormatForm(RULES);
    expect(Object.keys(form.timeLimitsSeconds)).toEqual(['pool', 'bracket', 'finals']);
    expect(Object.keys(form.bestOf)).toEqual(['pool', 'bracket', 'finals']);
    expect(Object.keys(form.levelAtTime)).toEqual(['pool', 'bracket', 'finals']);
  });
});

describe('a venues form', () => {
  const VENUES = {
    ...RULES,
    matchFormat: normalizeMatchFormatConfig({
      scoringUnit: 'venues',
      venuesPerRound: { pool: 7, bracket: 9, finals: 11 },
      stopWhenDecided: false,
    }),
  };

  it('holds the unit, the three phases and the stop flag', () => {
    const form = matchFormatForm(VENUES);
    expect(form).toMatchObject({
      scoringUnit: 'venues',
      venuesPerRound: { pool: 7, bracket: 9, finals: 11 },
      stopWhenDecided: false,
    });
    expect(Object.keys(form.venuesPerRound)).toEqual(['pool', 'bracket', 'finals']);
  });

  it('sends the unit, the phases and the stop flag', () => {
    const matchFormat = (
      matchFormatBody(matchFormatForm(VENUES))['rulesetConfig'] as {
        matchFormat: Record<string, unknown>;
      }
    ).matchFormat;
    expect(matchFormat).toMatchObject({
      scoringUnit: 'venues',
      venuesPerRound: { pool: 7, bracket: 9, finals: 11 },
      stopWhenDecided: false,
    });
  });

  it('sends scoringUnit points when the form is switched back', () => {
    const back = { ...matchFormatForm(VENUES), scoringUnit: 'points' as const };
    expect(matchFormatBody(back)['rulesetConfig']).toMatchObject({
      matchFormat: { scoringUnit: 'points' },
    });
  });
});

describe('the swap rule (slice 3a, call 6)', () => {
  const RULE = { who: 'together', count: 'seconds', every: 30 } as const;

  it('reads an absent rule as null, and a stored one as itself', () => {
    expect(matchFormatForm(RULES).teamSwap).toBeNull();
    const stored = { ...RULES, matchFormat: normalizeMatchFormatConfig({ teamSwap: RULE }) };
    expect(matchFormatForm(stored).teamSwap).toEqual(RULE);
  });

  it('sends "No swap rule" as null, which a JSON body keeps', () => {
    const body = matchFormatBody({ ...matchFormatForm(RULES), teamSwap: null });
    expect(JSON.parse(JSON.stringify(body))).toMatchObject({
      rulesetConfig: { matchFormat: { teamSwap: null } },
    });
  });
});

describe('the series of duels (slice 6, B11b)', () => {
  const DUELS = {
    pool: { count: 4, fightAll: true },
    bracket: { count: 3, fightAll: false },
    finals: { count: 3, fightAll: false },
  };
  const WITH_DUELS = { ...RULES, matchFormat: normalizeMatchFormatConfig({ teamDuels: DUELS }) };

  it('reads none as null, and a stored series as itself', () => {
    expect(matchFormatForm(RULES).teamDuels).toBeNull();
    expect(matchFormatForm(WITH_DUELS).teamDuels).toEqual(DUELS);
  });

  it('sends the series in the body, and "off" as null, which a JSON body keeps', () => {
    const on = matchFormatBody(matchFormatForm(WITH_DUELS));
    expect(on['rulesetConfig']).toMatchObject({ matchFormat: { teamDuels: DUELS } });
    const off = matchFormatBody({ ...matchFormatForm(WITH_DUELS), teamDuels: null });
    expect(JSON.parse(JSON.stringify(off))).toMatchObject({
      rulesetConfig: { matchFormat: { teamDuels: null } },
    });
  });
});

describe('matchFormatBody', () => {
  it('sends the match format under the settings and the afterblow mode under the scoring', () => {
    const body = matchFormatBody(matchFormatForm(RULES));
    expect(body['scoringConfig']).toEqual({ afterblowMode: 'deductive' });
    expect(body['rulesetConfig']).toMatchObject({ matchFormat: { pointCap: 7 } });
    expect(body['rulesetConfig']).not.toHaveProperty('matchFormat.afterblowMode');
  });
});
