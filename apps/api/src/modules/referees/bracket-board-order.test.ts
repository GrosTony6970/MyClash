import { describe, expect, it } from 'vitest';
import { inBracketOrder, type BracketOrderUnit } from './bracket-board-order';

/** A bracket unit of one bout: its id, its start, and its bracket place if it holds one. */
const unit = (id: string, at: string | null, place?: [number, number]): BracketOrderUnit => ({
  matches: [{ id, scheduledAt: at }],
  ...(place ? { bracketRound: place[0], bracketPosition: place[1] } : {}),
});

const ids = (units: BracketOrderUnit[]) => units.map((u) => u.matches[0]?.id);

describe('inBracketOrder: the board hands auto-assign the bracket in the order it runs', () => {
  it('puts the earliest start first and a bout with no time last', () => {
    // Ids and places run the other way, so only the start can put them in this order.
    const order = inBracketOrder([
      unit('a', null, [1, 1]),
      unit('b', '2026-05-21T09:00:00.000Z', [1, 2]),
      unit('c', '2026-05-21T10:00:00+02:00', [1, 3]),
    ]);
    // 10:00 in Paris is 08:00 UTC: the instant counts, not the text.
    expect(ids(order)).toEqual(['c', 'b', 'a']);
  });

  it('at one start, orders by bracket round, then place, a bout made by hand last', () => {
    const at = '2026-05-21T10:00:00.000Z';
    // Ids run the other way, so only the round and place can put them in this order.
    const order = inBracketOrder([
      unit('a', at),
      unit('b', at, [2, 1]),
      unit('c', at, [1, 2]),
      unit('d', at, [1, 1]),
    ]);
    expect(ids(order)).toEqual(['d', 'c', 'b', 'a']);
  });

  it('breaks the last tie by id, so two equal bouts keep one order', () => {
    expect(ids(inBracketOrder([unit('b', null), unit('a', null)]))).toEqual(['a', 'b']);
  });

  it('leaves the units it was handed as they were', () => {
    const units = [unit('b', null), unit('a', null)];
    inBracketOrder(units);
    expect(ids(units)).toEqual(['b', 'a']);
  });
});
