/**
 * Who comes next past the numbers survivor used up (slice 3b, call 22), moved from the pad's picker
 * (slice 4, call 26): `proposedNext`, then each number after it in turn. The pad's "Change fighter"
 * and the TV's "next" ask it.
 */
import { describe, expect, it } from 'vitest';
import { proposedFresh, type BoutTeam, type LineupRow } from './lineups';

const LYON = 'team-lyon';

/** Lyon: Anna 1, Ben 2, Chloé 3, Dan 4. */
const TEAM: BoutTeam = {
  size: 4,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
    { teamSlotId: 'slot-dan', position: 4, name: 'Dan' },
  ],
};

const on = (turn: number, position: number, teamSlotId: string | null): LineupRow => ({
  id: `row-${turn}`,
  teamId: LYON,
  turn,
  position,
  teamSlotId,
  name: null,
  removed: false,
  occurredAt: `2026-12-04T10:0${turn}:00.000Z`,
  recordedAt: `2026-12-04T10:0${turn}:00.000Z`,
  voided: false,
});

const ANNA_ON = [on(1, 1, 'slot-anna')];

describe('proposedFresh', () => {
  it('nothing used up: the next number, as proposedNext', () => {
    expect(proposedFresh(TEAM, ANNA_ON, LYON, [], null)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
  });

  it('skips two used-up numbers in turn', () => {
    expect(proposedFresh(TEAM, ANNA_ON, LYON, [2, 3], null)).toEqual({
      position: 4,
      teamSlotId: 'slot-dan',
    });
  });

  it('every other number used up: null, nothing is proposed', () => {
    expect(proposedFresh(TEAM, ANNA_ON, LYON, [2, 3, 4], null)).toBeNull();
  });

  it('nobody on: null (ruling 1204)', () => {
    expect(proposedFresh(TEAM, [], LYON, [2], null)).toBeNull();
  });
});
