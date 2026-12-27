import { describe, expect, it } from 'vitest';
import { CreateTournamentDto, UpdateTournamentDto } from './events.dto';

/**
 * Regression guard for the tournament creation wizard. Its last step PATCHes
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

  it("accepts the exact payload the wizard's last step sends", () => {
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

  // D4's door opens here (slice 6, B11b): the organiser turns a series of duels on. A change of
  // one phase is sent alone (`patchOf`, correction 21); the merge completes it.
  describe('the series of duels (slice 6, B11b)', () => {
    const duels = (teamDuels: unknown) =>
      schema.safeParse({ rulesetConfig: { matchFormat: { teamDuels } } });
    const WHOLE = {
      pool: { count: 3, fightAll: true },
      bracket: { count: 3, fightAll: false },
      finals: { count: 3, fightAll: false },
    };

    it.each([
      ['a whole series', WHOLE],
      ['one phase alone', { bracket: { count: 4 } }],
      ['one phase’s choice alone', { finals: { fightAll: true } }],
      ['null, which removes it', null],
    ])('takes %s', (_, teamDuels) => {
      expect(duels(teamDuels).success).toBe(true);
    });

    it.each([
      ['a count of 0', { pool: { count: 0 } }],
      ['a count of 11', { pool: { count: 11 } }],
      ['a count that is not whole', { pool: { count: 2.5 } }],
      ['an unknown key in a phase', { pool: { count: 3, extra: true } }],
      ['a Swiss phase (no team bout is Swiss)', { swiss: { count: 3 } }],
    ])('refuses %s', (_, teamDuels) => {
      expect(duels(teamDuels).success).toBe(false);
    });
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

    it('and so does a doubles limit of zero: its hint says "0 = no limit" too', () => {
      const doublesOf = (maxDoubleHits: number | null) =>
        schema.parse({ rulesetConfig: { matchFormat: { maxDoubleHits } } }).rulesetConfig;
      expect(doublesOf(0)).toEqual({ matchFormat: { maxDoubleHits: null } });
      expect(doublesOf(3)).toEqual({ matchFormat: { maxDoubleHits: 3 } });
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

// The creation wizard's step: the create is its first, a save any of its three (0310).
describe('the wizard step', () => {
  const create = { name: 'Sabre', slug: 'sabre' };
  it.each([
    ['a create', CreateTournamentDto.schema, create, [1], [0, 2, 3]],
    ['a save', schema, {}, [1, 2, 3], [0, 4, 1.5]],
  ])('%s takes its own steps, and refuses the others', (_door, door, body, taken, refused) => {
    for (const wizardStep of taken) {
      expect(door.safeParse({ ...body, wizardStep }).success, `${wizardStep}`).toBe(true);
    }
    for (const wizardStep of refused) {
      expect(door.safeParse({ ...body, wizardStep }).success, `${wizardStep}`).toBe(false);
    }
  });
});

describe('a Tournament cap', () => {
  // Suggest sizes its estimate from the cap: a fraction or a billion is refused at the door.
  it('is a whole number from 1 to 1000, on create and on update', () => {
    for (const dto of [CreateTournamentDto, UpdateTournamentDto]) {
      const cap = (maxParticipants: number) =>
        dto.schema.shape.maxParticipants.safeParse(maxParticipants).success;
      expect(cap(1000)).toBe(true);
      expect(cap(1001)).toBe(false);
      expect(cap(12.5)).toBe(false);
      expect(cap(0)).toBe(false);
    }
  });
});
