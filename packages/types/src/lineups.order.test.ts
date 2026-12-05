/**
 * "Next" with a declared Order (slice 5, call 11; rulings 1256, 1282): the number at the place after
 * the place of who is on, back to place 1 after the last. The Fighter who last held that number in
 * this Match holds it again; else the Order's member, when she is a live member who took no other
 * number this Match; else the Slot holder. Without an Order nothing changes (`lineups.next.test.ts`,
 * `lineups.fresh.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import {
  holderOf,
  orderOf,
  placeOneOf,
  proposedFresh,
  proposedNext,
  type BoutTeam,
  type DeclaredOrders,
  type LineupRow,
  type TeamOrder,
} from './lineups';

const LYON = 'team-lyon';

/** Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. */
const TEAM: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
    { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
    { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
    { teamSlotId: 'slot-dan', position: null, name: 'Dan' },
  ],
};

const order = (...places: [number, string | null][]): TeamOrder => ({
  teamId: LYON,
  places: places.map(([position, teamSlotId]) => ({ position, teamSlotId })),
});

/** Lyon declares 3, 1, 2. */
const ORDER = order([3, 'slot-chloe'], [1, 'slot-anna'], [2, 'slot-ben']);
/** Lyon declares 3, 1, 2, with Dan at 2. */
const DAN_AT_2 = order([3, 'slot-chloe'], [1, 'slot-anna'], [2, 'slot-dan']);

const on = (turn: number, position: number, teamSlotId: string | null): LineupRow => ({
  id: `row-${turn}`,
  teamId: LYON,
  turn,
  position,
  teamSlotId,
  name: null,
  removed: false,
  occurredAt: `2026-12-05T10:0${turn}:00.000Z`,
  recordedAt: `2026-12-05T10:0${turn}:00.000Z`,
  voided: false,
});

describe('proposedNext with an Order', () => {
  it('Lyon declares 3, 1, 2: Chloé on → Anna, Anna on → Ben, Ben on → Chloé (place 1 again)', () => {
    expect(proposedNext(TEAM, [on(1, 3, 'slot-chloe')], LYON, ORDER)).toEqual({
      position: 1,
      teamSlotId: 'slot-anna',
    });
    expect(proposedNext(TEAM, [on(1, 1, 'slot-anna')], LYON, ORDER)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
    expect(proposedNext(TEAM, [on(1, 2, 'slot-ben')], LYON, ORDER)).toEqual({
      position: 3,
      teamSlotId: 'slot-chloe',
    });
  });

  it('Dan declared at 2, nobody has held 2 yet: Dan', () => {
    const rows = [on(1, 3, 'slot-chloe'), on(2, 1, 'slot-anna')];
    expect(proposedNext(TEAM, rows, LYON, DAN_AT_2)).toEqual({
      position: 2,
      teamSlotId: 'slot-dan',
    });
  });

  it('Ben picked out of order as 2: the next is from Ben’s place, Chloé', () => {
    const rows = [on(1, 3, 'slot-chloe'), on(2, 2, 'slot-ben')];
    expect(proposedNext(TEAM, rows, LYON, ORDER)).toEqual({
      position: 3,
      teamSlotId: 'slot-chloe',
    });
  });

  it('Dan held 2 this Match, the Order says Ben at 2: Dan (ruling 1282 first)', () => {
    const rows = [on(1, 3, 'slot-chloe'), on(2, 1, 'slot-anna'), on(3, 2, 'slot-dan')];
    rows.push(on(4, 3, 'slot-chloe'), on(5, 1, 'slot-anna'));
    expect(proposedNext(TEAM, rows, LYON, ORDER)).toEqual({ position: 2, teamSlotId: 'slot-dan' });
  });

  it('Dan took 1 for Anna, then a pair declared him at 2: number 2 is Ben, number 1 is Dan', () => {
    // Started without orders; the pair landed after the Start (review pass 1).
    const rows = [on(1, 1, 'slot-anna'), on(2, 1, 'slot-dan')];
    expect(proposedNext(TEAM, rows, LYON, DAN_AT_2)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
    expect(holderOf(TEAM, rows, LYON, 1, DAN_AT_2)).toEqual({
      position: 1,
      teamSlotId: 'slot-dan',
    });
  });

  it('the Order’s member removed from the team since: the Slot holder', () => {
    const withoutDan = { ...TEAM, members: TEAM.members.slice(0, 3) };
    const rows = [on(1, 1, 'slot-anna')];
    expect(proposedNext(withoutDan, rows, LYON, DAN_AT_2)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
  });

  it('a number the Order does not hold: the Slot order', () => {
    const two = order([2, 'slot-ben'], [1, 'slot-anna']);
    expect(proposedNext(TEAM, [on(1, 3, 'slot-chloe')], LYON, two)).toEqual({
      position: 1,
      teamSlotId: 'slot-anna',
    });
  });
});

/** Four Slots, an Order that is no turn of the Slot order: 2, 4, 1, 3. */
const FOUR: BoutTeam = {
  size: 4,
  members: [...TEAM.members.slice(0, 3), { teamSlotId: 'slot-eve', position: 4, name: 'Eve' }],
};
const ORDER_4 = order([2, 'slot-ben'], [4, 'slot-eve'], [1, 'slot-anna'], [3, 'slot-chloe']);

describe('an Order that is no turn of the Slot order', () => {
  it('Ben on → Eve, Anna picked out of order → Chloé (the Slot order says 3 and 2)', () => {
    expect(proposedNext(FOUR, [on(1, 2, 'slot-ben')], LYON, ORDER_4)).toEqual({
      position: 4,
      teamSlotId: 'slot-eve',
    });
    const rows = [on(1, 2, 'slot-ben'), on(2, 1, 'slot-anna')];
    expect(proposedNext(FOUR, rows, LYON, ORDER_4)).toEqual({
      position: 3,
      teamSlotId: 'slot-chloe',
    });
  });
});

describe('proposedFresh with an Order: survivor skips in the Order’s sequence', () => {
  it('Chloé on, 1 used up: Ben; 1 and 2 used up: nothing', () => {
    const rows = [on(1, 3, 'slot-chloe')];
    expect(proposedFresh(TEAM, rows, LYON, [1], ORDER)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
    expect(proposedFresh(TEAM, rows, LYON, [1, 2], ORDER)).toBeNull();
  });

  it('four Slots, Ben on: 4 used up → Anna, 4 and 1 → Chloé, all → nothing', () => {
    const rows = [on(1, 2, 'slot-ben')];
    expect(proposedFresh(FOUR, rows, LYON, [4], ORDER_4)).toEqual({
      position: 1,
      teamSlotId: 'slot-anna',
    });
    expect(proposedFresh(FOUR, rows, LYON, [4, 1], ORDER_4)).toEqual({
      position: 3,
      teamSlotId: 'slot-chloe',
    });
    expect(proposedFresh(FOUR, rows, LYON, [4, 1, 3], ORDER_4)).toBeNull();
  });
});

describe('placeOneOf: who comes on at place 1 (rulings 1256, 1282)', () => {
  const DAN_FIRST = order([2, 'slot-dan'], [1, 'slot-anna'], [3, 'slot-chloe']);

  it('the Order’s member, also after a reset (the rows are voided)', () => {
    expect(placeOneOf(TEAM, [], LYON, DAN_FIRST)).toEqual({ position: 2, teamSlotId: 'slot-dan' });
    const reset = [
      { ...on(1, 2, 'slot-ben'), voided: true },
      { ...on(2, 1, 'slot-dan'), voided: true },
    ];
    expect(placeOneOf(TEAM, reset, LYON, DAN_FIRST)).toEqual({
      position: 2,
      teamSlotId: 'slot-dan',
    });
  });

  it('a Reserve who held that number this Match comes on again (round 2)', () => {
    const rows = [on(1, 3, 'slot-chloe'), on(2, 3, 'slot-dan')];
    expect(placeOneOf(TEAM, rows, LYON, ORDER)).toEqual({ position: 3, teamSlotId: 'slot-dan' });
  });
});

describe('orderOf: a team’s Order in the pair', () => {
  const place = (position: number) => ({ position, teamSlotId: null, name: null, removed: false });
  const PAIR: DeclaredOrders = {
    clientUuid: 'pair-1',
    recordedAt: '2026-12-05T09:58:00.000Z',
    teams: [
      { teamId: LYON, places: [place(3), place(1), place(2)] },
      { teamId: 'team-paris', places: [place(2), place(3), place(1)] },
    ],
  };

  it('finds the team by its id', () => {
    expect(orderOf(PAIR, LYON)?.places.map((one) => one.position)).toEqual([3, 1, 2]);
    expect(orderOf(PAIR, 'team-paris')?.places.map((one) => one.position)).toEqual([2, 3, 1]);
  });

  it('null for no pair, a pair not read, an old API, another team', () => {
    expect(orderOf(null, LYON)).toBeNull();
    expect(orderOf('unknown', LYON)).toBeNull();
    expect(orderOf(undefined, LYON)).toBeNull();
    expect(orderOf(PAIR, 'team-nice')).toBeNull();
  });
});
