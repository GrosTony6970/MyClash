import { describe, expect, it } from 'vitest';
import { LAST_ROUND_POOL_SELECT, lastRoundSeats } from './last-round-pool';

const seat = (registration: string, name: string, round?: number, tier?: 'upper' | 'lower') => ({
  registration_id: registration,
  pools: { name, tier: tier ?? null, phases: round === undefined ? null : { round } },
});

describe("a Registration's Pool on her card", () => {
  it('the Pool of the last round she sits in, whatever the order of the seats', () => {
    const seats = lastRoundSeats([
      seat('ann', 'Pool 5', 2),
      seat('ann', 'Pool 1', 1),
      seat('ben', 'Pool 1', 1),
      seat('cleo', 'Pool 2'),
    ]);
    expect(Object.fromEntries([...seats].map(([id, s]) => [id, s.name]))).toEqual({
      ann: 'Pool 5',
      ben: 'Pool 1',
      // A seat of before the rounds reads as round 1.
      cleo: 'Pool 2',
    });
  });

  it('seats read in the other order: still her last round', () => {
    const seats = lastRoundSeats([seat('ann', 'Pool 1', 1), seat('ann', 'Pool 5', 2)]);
    expect(seats.get('ann')?.name).toBe('Pool 5');
  });

  // S2 part 3, Task 14: her Pool of round 2 is the Lower Pool 7.
  it('names the level of her last Pool, none for a Pool with no level', () => {
    const seats = lastRoundSeats([seat('ann', 'Pool 1', 1), seat('ann', 'Pool 7', 2, 'lower')]);
    expect(seats.get('ann')).toEqual({ name: 'Pool 7', tier: 'lower' });
    expect(lastRoundSeats([seat('ben', 'Pool 1', 1)]).get('ben')).toEqual({
      name: 'Pool 1',
      tier: null,
    });
    expect(LAST_ROUND_POOL_SELECT).toBe('registration_id, pools ( name, tier, phases ( round ) )');
  });
});
