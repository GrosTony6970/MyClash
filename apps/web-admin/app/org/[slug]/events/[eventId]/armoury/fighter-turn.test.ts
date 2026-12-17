import { describe, expect, it } from 'vitest';
import type { ArmouryCallView, CallSeat } from '@myclash/types/armoury';
import { turnOf, type Turn } from './fighter-turn';

/**
 * Whose turn it is in "Fighter by Fighter" (armoury plan, Task 4.1). Bout m1: Lyon A (A, B, C)
 * against Dijon B (D, E, F), `order` 1 to 6. The stock holds 4 weapons.
 */
const seat = (name: string, order: number, more: Partial<CallSeat> = {}): CallSeat => ({
  key: `m1:${order <= 3 ? 'lyon' : 'dijon'}:${((order - 1) % 3) + 1}`,
  matchId: 'm1',
  teamId: order <= 3 ? 'lyon' : 'dijon',
  teamName: order <= 3 ? 'Lyon A' : 'Dijon B',
  number: ((order - 1) % 3) + 1,
  memberName: name,
  order,
  initiative: [],
  weapon: null,
  ...more,
});

const callOf = (seats: CallSeat[], stock = [{ name: 'Rapier', count: 4 }]): ArmouryCallView => ({
  id: 'c1',
  startedAt: '2026-12-17T10:00:00.000Z',
  closedAt: null,
  seen: 0,
  bouts: [{ matchId: 'm1', redTeamId: 'lyon', blueTeamId: 'dijon', replaced: false }],
  seats,
  rolls: [],
  stock,
});

const whose = (turn: Turn) =>
  turn.step === 'done' ? 'done' : `${turn.step} ${turn.seat.memberName}`;

/** Every seat rolled once, all different: A 20, B 19 ... F 15. */
const rolled = () =>
  ['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => seat(n, i + 1, { initiative: [20 - i] }));

describe('turnOf', () => {
  it('no initiative yet: the first seat by order, whatever the order of the list', () => {
    const seats = ['A', 'B', 'C', 'D', 'E', 'F'].map((n, i) => seat(n, i + 1));
    expect(whose(turnOf(callOf([...seats].reverse())))).toBe('initiative A');
  });

  it('a seat with no roll goes before a tie that stands', () => {
    const seats = rolled().map((s) =>
      s.memberName === 'A' || s.memberName === 'D' ? { ...s, initiative: [14] } : s,
    );
    seats[4] = { ...seats[4]!, initiative: [] };
    expect(whose(turnOf(callOf(seats)))).toBe('initiative E');
  });

  it('A and D tied on 14: A rolls again first', () => {
    const seats = rolled().map((s) =>
      s.memberName === 'A' || s.memberName === 'D' ? { ...s, initiative: [14] } : s,
    );
    expect(whose(turnOf(callOf(seats)))).toBe('initiative A');
  });

  it('A [14, 9] and D [14]: still tied, D rolls (plan point 4)', () => {
    const seats = rolled().map((s) =>
      s.memberName === 'A'
        ? { ...s, initiative: [14, 9] }
        : s.memberName === 'D'
          ? { ...s, initiative: [14] }
          : s,
    );
    expect(whose(turnOf(callOf(seats)))).toBe('initiative D');
  });

  it('no tie, the first of the queue holds a weapon: the second of the queue', () => {
    const seats = rolled().map((s) => (s.memberName === 'A' ? { ...s, weapon: 'Rapier' } : s));
    expect(whose(turnOf(callOf(seats)))).toBe('weapon B');
  });

  it('the queue, not the order: F rolled highest, so F takes the first weapon', () => {
    const seats = rolled().map((s) => (s.memberName === 'F' ? { ...s, initiative: [20, 1] } : s));
    seats[0] = { ...seats[0]!, initiative: [20, 2] };
    expect(whose(turnOf(callOf(seats)))).toBe('weapon A');
    const flipped = seats.map((s) =>
      s.memberName === 'A'
        ? { ...s, initiative: [20, 1] }
        : s.memberName === 'F'
          ? { ...s, initiative: [20, 2] }
          : s,
    );
    expect(whose(turnOf(callOf(flipped)))).toBe('weapon F');
  });

  it('the rack is empty: done, though two Fighters hold no weapon', () => {
    const seats = rolled().map((s, i) => (i < 4 ? { ...s, weapon: 'Rapier' } : s));
    expect(turnOf(callOf(seats))).toEqual({ step: 'done' });
  });

  it('the Armoury was switched off (no stock): done', () => {
    expect(turnOf(callOf(rolled(), []))).toEqual({ step: 'done' });
  });

  it('a view read again after a reload, in the middle of the call: the same turn (Review Focus 5)', () => {
    const before = rolled().map((s, i) => (i < 2 ? { ...s, weapon: 'Rapier' } : s));
    // The read after the reload: the same call, its seats listed in another order.
    const after = JSON.parse(JSON.stringify([...before].reverse())) as CallSeat[];
    expect(whose(turnOf(callOf(before)))).toBe('weapon C');
    expect(whose(turnOf(callOf(after)))).toBe('weapon C');
  });
});
