import { describe, expect, it } from 'vitest';
import { lastRoundPoolNames } from './last-round-pool';

const seat = (registration: string, name: string, round?: number) => ({
  registration_id: registration,
  pools: { name, phases: round === undefined ? null : { round } },
});

describe("a Registration's Pool on her card", () => {
  it('the Pool of the last round she sits in, whatever the order of the seats', () => {
    const names = lastRoundPoolNames([
      seat('ann', 'Pool 5', 2),
      seat('ann', 'Pool 1', 1),
      seat('ben', 'Pool 1', 1),
      seat('cleo', 'Pool 2'),
    ]);
    expect(Object.fromEntries(names)).toEqual({
      ann: 'Pool 5',
      ben: 'Pool 1',
      // A seat of before the rounds reads as round 1.
      cleo: 'Pool 2',
    });
  });

  it('seats read in the other order: still her last round', () => {
    const names = lastRoundPoolNames([seat('ann', 'Pool 1', 1), seat('ann', 'Pool 5', 2)]);
    expect(names.get('ann')).toBe('Pool 5');
  });
});
