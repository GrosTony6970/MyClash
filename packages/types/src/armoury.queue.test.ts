import { describe, expect, it } from 'vitest';
import {
  nextTieRollers,
  queueOf,
  rackIsEmpty,
  rackOf,
  seatKey,
  tiedSeats,
  type QueueSeat,
} from './armoury';

/**
 * The rack and the queue of an Armoury call (armoury plan, Task 3.1; rulings 1407, 1408, 1420):
 * pure, shown by the Armoury page and followed by "Roll for everyone".
 */
const seat = (key: string, order: number, initiative: number[]): QueueSeat => ({
  key,
  order,
  initiative,
});
const keys = (seats: readonly QueueSeat[]) => seats.map(({ key }) => key);

describe('rackOf', () => {
  it('takes the weapons held off the stock, by key, a type removed since ignored', () => {
    const stock = [
      { name: 'Longsword', count: 4 },
      { name: 'Rapier', count: 2 },
    ];
    expect(rackOf(stock, ['Rapier', ' rapier ', 'RAPIER', 'Sabre'])).toEqual([
      { name: 'Longsword', left: 4 },
      { name: 'Rapier', left: -1 },
    ]);
  });

  it('is empty when no type has a weapon left', () => {
    expect(
      rackIsEmpty([
        { name: 'Longsword', left: 4 },
        { name: 'Rapier', left: -1 },
      ]),
    ).toBe(false);
    expect(
      rackIsEmpty([
        { name: 'Rapier', left: 0 },
        { name: 'Sabre', left: -1 },
      ]),
    ).toBe(true);
    expect(rackIsEmpty([])).toBe(true);
  });
});

describe('the queue and its ties', () => {
  const A = seat('A', 1, [14, 11]);
  const B = seat('B', 2, [14, 6]);
  const C = seat('C', 3, [19]);
  const D = seat('D', 4, [14, 11]);
  const E = seat('E', 0, []);

  it('orders by the first roll, then the second; equal lists by order; no roll last', () => {
    expect(keys(queueOf([A, B, C, D, E]))).toEqual(['C', 'A', 'D', 'B', 'E']);
    expect(keys(tiedSeats([A, B, C, D, E]))).toEqual(['A', 'D']);
    expect(keys(nextTieRollers([A, B, C, D, E]))).toEqual(['A', 'D']);
  });

  it('Fighter by Fighter mid-tie: a list that is a prefix of another is still tied, and rolls next', () => {
    const a = seat('A', 1, [14, 9]);
    expect(keys(tiedSeats([a, seat('D', 2, [14])]))).toEqual(['A', 'D']);
    expect(keys(nextTieRollers([a, seat('D', 2, [14])]))).toEqual(['D']);
    const rolled = seat('D', 2, [14, 12]);
    expect(tiedSeats([a, rolled])).toEqual([]);
    expect(keys(queueOf([a, rolled]))).toEqual(['D', 'A']);
  });

  it('a group joined through one seat rolls its shortest lists only', () => {
    const x = seat('X', 1, [14]);
    const y = seat('Y', 2, [14, 9]);
    const z = seat('Z', 3, [14, 12]);
    expect(keys(tiedSeats([x, y, z]))).toEqual(['Z', 'Y', 'X']);
    expect(keys(nextTieRollers([x, y, z]))).toEqual(['X']);
  });

  it('keys a seat by its Match, team and number', () => {
    expect(seatKey('m1', 't1', 2)).toBe('m1:t1:2');
  });
});

describe('the queue, over random rolls', () => {
  /** mulberry32: a seeded stream, so a failure replays. */
  function stream(seed: number) {
    let s = seed;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const isPrefix = (a: readonly number[], b: readonly number[]) =>
    a.length <= b.length && a.every((v, i) => v === b[i]);

  it('is a permutation that agrees with every roll, and finds every tie', () => {
    const next = stream(1407);
    const face = () => 1 + Math.floor(next() * 4);
    for (let run = 0; run < 200; run += 1) {
      const seats = Array.from({ length: 1 + Math.floor(next() * 8) }, (_, i) =>
        seat(`s${i}`, i, Array.from({ length: Math.floor(next() * 4) }, face)),
      );
      const queue = queueOf(seats);
      expect([...keys(queue)].sort()).toEqual([...keys(seats)].sort());
      const place = new Map(queue.map((s, i) => [s, i]));
      const tied = new Set(tiedSeats(seats));
      for (const p of seats) {
        if (p.initiative.length === 0) expect(tied.has(p)).toBe(false);
        for (const q of seats) {
          if (p === q) continue;
          const at = p.initiative.findIndex(
            (v, i) => i < q.initiative.length && v !== q.initiative[i],
          );
          if (at >= 0) {
            const higher = p.initiative[at]! > q.initiative[at]! ? p : q;
            const lower = higher === p ? q : p;
            expect(place.get(higher)!).toBeLessThan(place.get(lower)!);
          }
          const both = p.initiative.length > 0 && q.initiative.length > 0;
          if (
            both &&
            (isPrefix(p.initiative, q.initiative) || isPrefix(q.initiative, p.initiative))
          ) {
            expect(tied.has(p) && tied.has(q)).toBe(true);
          }
        }
      }
    }
  });
});
