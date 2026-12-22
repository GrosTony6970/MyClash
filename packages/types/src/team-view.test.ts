import { describe, expect, it } from 'vitest';
import { isSameRoster } from './team-view';

// Lyon of 3: Anna on Slot 1, Captain, Ben on Slot 2, Chloé in reserve.
const ANNA = { personId: 'p-anna', position: 1, captain: true };
const BEN = { personId: 'p-ben', position: 2, captain: false };
const CHLOE = { personId: 'p-chloe', position: null, captain: false };
const LYON = { size: 3, members: [ANNA, BEN, CHLOE] };

describe('isSameRoster, one roster read twice (ruling 1080)', () => {
  it('is true in any order', () => {
    expect(isSameRoster(LYON, { size: 3, members: [CHLOE, ANNA, BEN] })).toBe(true);
  });

  // As `team_roster_is` (0344), which compares sets.
  it('counts a member sent twice once', () => {
    expect(isSameRoster(LYON, { size: 3, members: [...LYON.members, ANNA] })).toBe(true);
  });

  it.each([
    ['the size', { ...LYON, size: 4 }],
    ['a member more', { ...LYON, members: [...LYON.members, { ...CHLOE, personId: 'p-dan' }] }],
    ['a member less', { ...LYON, members: [ANNA, BEN] }],
    [
      'another person in her place',
      { ...LYON, members: [ANNA, BEN, { ...CHLOE, personId: 'p-dan' }] },
    ],
    ['a Slot number', { ...LYON, members: [ANNA, { ...BEN, position: 3 }, CHLOE] }],
    ['a Reserve given a Slot', { ...LYON, members: [ANNA, BEN, { ...CHLOE, position: 3 }] }],
    ['the Captain', { ...LYON, members: [{ ...ANNA, captain: false }, BEN, CHLOE] }],
  ])('is false when %s differs', (_, other) => {
    expect(isSameRoster(LYON, other)).toBe(false);
    expect(isSameRoster(other, LYON)).toBe(false);
  });
});
