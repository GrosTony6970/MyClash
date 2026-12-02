/**
 * Who "Change fighter" proposes next (slice 2b, call 8): the next number, back to 1 after the last
 * Slot; the Fighter who last held it in this Match; live members only.
 */
import { describe, expect, it } from 'vitest';
import { proposedNext, type BoutTeam, type LineupRow } from './lineups';

const LYON = 'team-lyon';

/** Lyon: Anna in Slot 1, Ben in Slot 2, Slot 3 empty, Chloé a Reserve. */
const TEAM: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: null, name: 'Chloé' },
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
  occurredAt: `2026-12-02T10:0${turn}:00.000Z`,
  recordedAt: `2026-12-02T10:0${turn}:00.000Z`,
  voided: false,
});

describe('proposedNext', () => {
  it('proposes the next number, its Slot holder, and goes back to 1 after the last Slot', () => {
    expect(proposedNext(TEAM, [on(1, 1, 'slot-anna')], LYON)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
    expect(proposedNext(TEAM, [on(1, 2, 'slot-ben')], LYON)).toEqual({
      position: 3,
      teamSlotId: null,
    });
    expect(proposedNext(TEAM, [on(1, 3, null)], LYON)).toEqual({
      position: 1,
      teamSlotId: 'slot-anna',
    });
  });

  it('proposes the Reserve who took a number: she keeps it for the rest of the Match', () => {
    const rows = [on(1, 1, 'slot-anna'), on(2, 2, 'slot-chloe'), on(3, 3, null), on(4, 1, null)];

    expect(proposedNext(TEAM, rows, LYON)).toEqual({ position: 2, teamSlotId: 'slot-chloe' });
  });

  it('a last holder who is no longer a member gives the Slot holder of that number', () => {
    const rows = [on(1, 1, 'slot-anna'), on(2, 2, 'slot-chloe'), on(3, 1, 'slot-anna')];
    const withoutChloe = { ...TEAM, members: TEAM.members.slice(0, 2) };

    expect(proposedNext(withoutChloe, rows, LYON)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
  });

  it('a voided row held nothing; another team’s rows are not read', () => {
    const rows = [
      on(1, 1, 'slot-anna'),
      { ...on(2, 2, 'slot-chloe'), voided: true },
      { ...on(3, 2, 'slot-chloe'), teamId: 'team-paris' },
    ];

    expect(proposedNext(TEAM, rows, LYON)).toEqual({ position: 2, teamSlotId: 'slot-ben' });
  });

  it('nobody on: nothing is proposed (ruling 1204)', () => {
    expect(proposedNext(TEAM, [], LYON)).toBeNull();
    expect(proposedNext(TEAM, [{ ...on(1, 1, 'slot-anna'), voided: true }], LYON)).toBeNull();
  });
});
