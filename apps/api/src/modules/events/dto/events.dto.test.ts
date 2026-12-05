import { describe, expect, it } from 'vitest';
import { CreateTournamentDto, UpdateTournamentDto } from './events.dto';

/**
 * Regression guard for the tournament creation wizard. Step 2 PATCHes
 * /api/v1/tournaments/:id with rulesetConfig.matchFormat populated; nested
 * `.strict()` keeps the forbidNonWhitelisted hygiene (unknown nested fields
 * rejected), and the numeric bounds are enforced.
 */
const schema = UpdateTournamentDto.schema;

describe('UpdateTournamentDto — rulesetConfig.matchFormat', () => {
  const wizardPayload = {
    rulesetConfig: {
      matchFormat: {
        pointCap: 5,
        scoringDirection: 'normal',
        timerMode: 'countdown',
        timeLimitsSeconds: { pool: 180, bracket: 240, finals: 300 },
        softClockLimitSeconds: 60,
        maxDoubleHits: 3,
      },
    },
    scoringConfig: { afterblowMode: 'full' },
  };

  it('accepts the exact payload the step-2 wizard sends', () => {
    expect(schema.safeParse(wizardPayload).success).toBe(true);
  });

  it('accepts a partially-populated matchFormat', () => {
    expect(schema.safeParse({ rulesetConfig: { matchFormat: { pointCap: 7 } } }).success).toBe(
      true,
    );
  });

  it('rejects an unknown field nested inside rulesetConfig (strict)', () => {
    expect(
      schema.safeParse({ rulesetConfig: { matchFormat: { pointCap: 5 }, bogus: 'x' } }).success,
    ).toBe(false);
  });

  it('rejects an out-of-range pointCap', () => {
    expect(schema.safeParse({ rulesetConfig: { matchFormat: { pointCap: 999 } } }).success).toBe(
      false,
    );
  });

  it('takes a point cap up to 100 and refuses 101 (ruling 1237: a relay of 6 at 10 points needs 60)', () => {
    const cap = (pointCap: number) =>
      schema.safeParse({ rulesetConfig: { matchFormat: { pointCap } } }).success;
    expect(cap(100)).toBe(true);
    expect(cap(101)).toBe(false);
  });

  it('accepts a per-phase best-of (odd values)', () => {
    expect(
      schema.safeParse({
        rulesetConfig: { matchFormat: { bestOf: { pool: 1, bracket: 3, finals: 5 } } },
      }).success,
    ).toBe(true);
  });

  it('rejects an even best-of value', () => {
    expect(
      schema.safeParse({ rulesetConfig: { matchFormat: { bestOf: { bracket: 2 } } } }).success,
    ).toBe(false);
  });

  it('accepts the venues keys of a match format', () => {
    expect(
      schema.safeParse({
        rulesetConfig: {
          matchFormat: {
            scoringUnit: 'venues',
            venuesPerRound: { pool: 5, bracket: 5, finals: 5 },
            stopWhenDecided: false,
          },
        },
      }).success,
    ).toBe(true);
  });

  it('refuses a scoring unit that is not one', () => {
    expect(
      schema.safeParse({ rulesetConfig: { matchFormat: { scoringUnit: 'goals' } } }).success,
    ).toBe(false);
  });

  it('refuses the duels key: no ordinary door stores it before the switch ships (slice 6, D4)', () => {
    const teamDuels = { pool: { count: 3 }, bracket: { count: 3 }, finals: { count: 3 } };
    const parsed = schema.safeParse({ rulesetConfig: { matchFormat: { teamDuels } } });
    // The reason, not only the refusal: the one issue names the key, so a body refused for
    // another reason cannot keep this test green.
    expect(parsed.error?.issues).toEqual([
      expect.objectContaining({
        code: 'unrecognized_keys',
        keys: ['teamDuels'],
        path: ['rulesetConfig', 'matchFormat'],
      }),
    ]);
  });

  it('rejects an unknown key inside bestOf (strict)', () => {
    expect(
      schema.safeParse({ rulesetConfig: { matchFormat: { bestOf: { semis: 3 } } } }).success,
    ).toBe(false);
  });

  /**
   * "0 = no limit" is what both organiser surfaces promise, and until this
   * transform it was a promise nothing could keep: the PATCH was accepted here
   * and then rejected by the engine's `.positive()` with "Too small: expected
   * number to be >0", so the organiser did what the help text said and got
   * engine-speak in a toast.
   */
  describe('a time limit of zero means NO limit', () => {
    const parsedLimits = (
      timeLimitsSeconds: Record<string, number | null>,
    ): Record<string, unknown> => {
      const parsed = schema.parse({ rulesetConfig: { matchFormat: { timeLimitsSeconds } } });
      return (
        parsed.rulesetConfig as { matchFormat: { timeLimitsSeconds: Record<string, unknown> } }
      ).matchFormat.timeLimitsSeconds;
    };

    it('turns a zero into the null the engine understands', () => {
      expect(parsedLimits({ pool: 0, bracket: 240, finals: 300 })).toEqual({
        pool: null,
        bracket: 240,
        finals: 300,
      });
    });

    it('leaves every real limit alone, on every phase', () => {
      // The mirror, so the case above cannot pass on a schema that nulls
      // everything — which would silently un-time a whole tournament.
      expect(parsedLimits({ pool: 180, bracket: 0, finals: 0 })).toEqual({
        pool: 180,
        bracket: null,
        finals: null,
      });
    });

    it('keeps an explicit null a null', () => {
      expect(parsedLimits({ pool: null, bracket: 90, finals: 90 })['pool']).toBeNull();
    });
  });
});

describe('UpdateTournamentDto — logoUrl', () => {
  it('accepts a string logoUrl', () => {
    expect(schema.safeParse({ logoUrl: 'https://cdn.test/x/logo.png' }).success).toBe(true);
  });

  it('accepts null logoUrl', () => {
    expect(schema.safeParse({ logoUrl: null }).success).toBe(true);
  });

  it('rejects a non-string logoUrl', () => {
    expect(schema.safeParse({ logoUrl: 12345 }).success).toBe(false);
  });
});

// Every forfeit rule moved to the penalty ruleset (rulings 63-76). A Tournament that still sends
// one sends a key its settings no longer have: the strict schema refuses it, never drops it quietly.
describe('the forfeit rules are no Tournament setting any more (rulings 63-76)', () => {
  const policy = (p: unknown) => ({ rulesetConfig: { tournamentPolicy: p } });

  it('a save refuses a tournamentPolicy, its old Off among them', () => {
    expect(schema.safeParse(policy({ disqualifyAfter: null })).success).toBe(false);
    expect(schema.safeParse(policy({ disqualifyAfter: 2 })).success).toBe(false);
    expect(schema.safeParse(policy({ forfeitDrawsCount: true })).success).toBe(false);
  });

  it('a create refuses a tournamentPolicy too', () => {
    const create = { name: 'Sabre', slug: 'sabre' };
    // The mirror: the same create without the key passes, so the refusal is the key's.
    expect(CreateTournamentDto.schema.safeParse(create).success).toBe(true);
    const withPolicy = { ...create, ...policy({ disqualifyAfter: 2 }) };
    expect(CreateTournamentDto.schema.safeParse(withPolicy).success).toBe(false);
  });
});

// A team Tournament's blind line-up (0301): a create and a save take it, as a boolean only.
describe('the blind line-up switch', () => {
  it.each([
    ['a create', CreateTournamentDto.schema, { name: 'Team Sabre', slug: 'team-sabre' }],
    ['a save', schema, {}],
  ])('%s takes it on or off, and refuses anything else', (_door, door, body) => {
    expect(door.safeParse({ ...body, blindLineUp: true }).success).toBe(true);
    expect(door.safeParse({ ...body, blindLineUp: false }).success).toBe(true);
    expect(door.safeParse({ ...body, blindLineUp: null }).success).toBe(false);
    expect(door.safeParse({ ...body, blindLineUp: 'on' }).success).toBe(false);
  });
});
