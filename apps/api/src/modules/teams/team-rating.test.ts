/**
 * A team's rating (ruling 1109). The story: Lyon Blades (3 seats) has Anna (1500) on seat 1, Ben
 * (1300) on seat 2, nobody on seat 3, and Chloé (1700) as a Reserve. Marseille has Dan on seat 1,
 * whose HEMA Ratings id has no rating, and Eve (1600) on seat 2. Paris Sabres has Fanny on seat 1
 * with no HEMA Ratings id, and Gil (1800) as a Reserve: nobody rated on a seat.
 */
import { describe, expect, it } from 'vitest';
import { slotHolderHemaIds, teamRatings } from './team-rating';
import type { RosterMember } from './team-roster-read';

const member = (
  name: string,
  position: number | null,
  hemaRatingsId: string | null,
): RosterMember => ({
  teamSlotId: `slot-${name}`,
  personId: `p-${name}`,
  position,
  captain: false,
  name,
  globalPersonId: `g-${name}`,
  hemaRatingsId,
});

const LYON = {
  teamId: 'team-lyon',
  members: [
    member('Anna', 1, 'h-anna'),
    member('Ben', 2, 'h-ben'),
    member('Chloe', null, 'h-chloe'),
  ],
};
const MARSEILLE = {
  teamId: 'team-marseille',
  members: [member('Dan', 1, 'h-dan'), member('Eve', 2, 'h-eve')],
};
const PARIS = {
  teamId: 'team-paris',
  members: [member('Fanny', 1, null), member('Gil', null, 'h-gil')],
};
const RATINGS = new Map([
  ['h-anna', 1500],
  ['h-ben', 1300],
  ['h-chloe', 1700],
  ['h-eve', 1600],
  ['h-gil', 1800],
]);

describe('teamRatings', () => {
  it('averages the rated Slot holders: Lyon 1400, the Reserve and the empty seat left out', () => {
    expect(teamRatings([LYON], RATINGS)).toEqual(new Map([['team-lyon', 1400]]));
  });

  it('leaves out a Slot holder whose id has no rating', () => {
    expect(teamRatings([MARSEILLE], RATINGS)).toEqual(new Map([['team-marseille', 1600]]));
  });

  it('gives no rating to a team with nobody rated on a seat, even with a rated Reserve', () => {
    expect(teamRatings([PARIS], RATINGS).has('team-paris')).toBe(false);
    expect(teamRatings([{ teamId: 'team-empty', members: [] }], RATINGS).size).toBe(0);
  });
});

describe('slotHolderHemaIds', () => {
  it('names the Slot holders’ ids once each, never a Reserve’s, never a missing one', () => {
    expect(slotHolderHemaIds([LYON, MARSEILLE, PARIS, LYON])).toEqual([
      'h-anna',
      'h-ben',
      'h-dan',
      'h-eve',
    ]);
  });
});
