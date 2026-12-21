/**
 * The body of "Assign" on the referee board. The board names its units itself: a Pool by its own id,
 * a bracket bout `match-<id>`, a Swiss round on one piste `swiss-<round>-<piste>`. The body took a
 * Pool's id only, so nobody could be put on a bracket bout or a Swiss round by hand: "Validation
 * failed". It also took the three system roles only, while the club makes skills of its own and the
 * service checks the role against the unit's own places (a 400 that says why).
 */
import { describe, expect, it } from 'vitest';
import {
  LegacyManualAssignmentRequestDto,
  ManualAssignmentRequestDto,
} from './assignment-board.controller';

const ID = '27355098-9d73-4f7b-a0af-1f4c4d16dc15';
const body = { poolId: ID, role: 'arbitre_table', personId: ID };
const takes = (over: Record<string, unknown>) =>
  ManualAssignmentRequestDto.schema.safeParse({ ...body, ...over }).success;

describe('the body of a manual referee assignment', () => {
  it.each([ID, `match-${ID}`, `swiss-${ID}-${ID}`, `swiss-${ID}-none`])(
    'takes the board unit %s',
    (poolId) => {
      expect(takes({ poolId })).toBe(true);
      expect(
        LegacyManualAssignmentRequestDto.schema.safeParse({ ...body, poolId, eventId: ID }).success,
      ).toBe(true);
    },
  );

  it("takes a club's own skill as the role", () => {
    expect(takes({ role: 'camera-operator' })).toBe(true);
  });

  it('takes the place of the unit, a whole number', () => {
    expect(takes({ slotIndex: 2 })).toBe(true);
    expect(takes({ slotIndex: 'two' })).toBe(false);
  });

  it('takes "only the empty bouts" as a choice, and never a list of bouts', () => {
    expect(takes({ slotIndex: 1, onlyEmptyBouts: true })).toBe(true);
    expect(takes({ slotIndex: 1, onlyEmptyBouts: [ID] })).toBe(false);
    expect(takes({ matchIds: [ID] })).toBe(false);
  });

  it('refuses an empty unit or role, a person that is no id, and a field it does not know', () => {
    expect(takes({ poolId: '' })).toBe(false);
    expect(takes({ role: '' })).toBe(false);
    expect(takes({ personId: 'paul' })).toBe(false);
    expect(takes({ override: true })).toBe(false);
  });
});
