/**
 * A team Tournament's series of duels, as the match format stores it (slice 6, rulings 1239, 1240):
 * a count of 1 to 10 per phase, and whether every duel is fought. Pools fight all duels; a bracket
 * stops when the bout is decided, unless the organiser says otherwise.
 */
import { describe, expect, it } from 'vitest';
import { TeamDuelsSchema } from './series-schema';

describe('the duels key', () => {
  it('takes a count per phase and fights all duels in the Pools only, by default', () => {
    const parsed = TeamDuelsSchema.parse({
      pool: { count: 4 },
      bracket: { count: 4 },
      finals: { count: 3 },
    });
    expect(parsed).toEqual({
      pool: { count: 4, fightAll: true },
      bracket: { count: 4, fightAll: false },
      finals: { count: 3, fightAll: false },
    });
  });

  it('keeps the organiser’s own choice of fighting all duels', () => {
    const parsed = TeamDuelsSchema.parse({
      pool: { count: 3, fightAll: false },
      bracket: { count: 3, fightAll: true },
      finals: { count: 3, fightAll: true },
    });
    expect(parsed.pool.fightAll).toBe(false);
    expect(parsed.bracket.fightAll).toBe(true);
  });

  it('takes 1 and 10 duels, and refuses 0, 11 and a part of a duel', () => {
    const phases = (count: number) => ({
      pool: { count },
      bracket: { count: 3 },
      finals: { count: 3 },
    });
    expect(TeamDuelsSchema.safeParse(phases(1)).success).toBe(true);
    expect(TeamDuelsSchema.safeParse(phases(10)).success).toBe(true);
    expect(TeamDuelsSchema.safeParse(phases(0)).success).toBe(false);
    expect(TeamDuelsSchema.safeParse(phases(11)).success).toBe(false);
    expect(TeamDuelsSchema.safeParse(phases(2.5)).success).toBe(false);
  });

  it('refuses an unknown key inside a phase, and a missing phase', () => {
    const three = { count: 3 };
    expect(
      TeamDuelsSchema.safeParse({ pool: { count: 3, x: 1 }, bracket: three, finals: three })
        .success,
    ).toBe(false);
    expect(TeamDuelsSchema.safeParse({ pool: three, bracket: three }).success).toBe(false);
  });

  it('refuses a Swiss phase: no team bout is Swiss', () => {
    const three = { count: 3 };
    expect(
      TeamDuelsSchema.safeParse({ pool: three, swiss: three, bracket: three, finals: three })
        .success,
    ).toBe(false);
  });
});
