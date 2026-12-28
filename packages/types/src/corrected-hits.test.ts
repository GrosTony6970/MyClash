import { describe, expect, it } from 'vitest';
import { inTheirPlace, versionsOf } from './corrected-hits';

interface Row {
  id: string;
  corrected_exchange_id?: string | null;
  sequence: number;
  clock: number | null;
  points: number;
}

/** A hit, and the one it corrects: a correction has the last sequence and no clock. */
const row = (id: string, sequence: number, corrects?: string | null): Row => ({
  id,
  sequence,
  clock: corrects ? null : sequence * 1_000,
  points: sequence,
  corrected_exchange_id: corrects,
});
const placed = (rows: readonly Row[]) =>
  inTheirPlace(rows, ({ sequence, clock }) => ({ sequence, clock }));
const placesOf = (rows: readonly Row[]) =>
  placed(rows).map(({ id, sequence, clock }) => [id, sequence, clock]);

describe('inTheirPlace', () => {
  it('a hit that corrects none keeps its own place, with or without the column', () => {
    expect(placed([row('a', 1), row('b', 2, null)])).toEqual([row('a', 1), row('b', 2, null)]);
  });

  it('a corrected hit takes the place of the first one, and keeps the rest of its own', () => {
    const rows = [row('a', 1), row('b', 2), row('c', 3, 'a')];
    expect(placed(rows)[2]).toEqual({ ...rows[2], sequence: 1, clock: 1_000 });
  });

  it('a hit corrected twice goes back to the first, in any order of the rows', () => {
    const rows = [row('d', 4, 'c'), row('c', 3, 'a'), row('b', 2), row('a', 1)];
    expect(placesOf(rows)).toEqual([
      ['d', 1, 1_000],
      ['c', 1, 1_000],
      ['b', 2, 2_000],
      ['a', 1, 1_000],
    ]);
  });

  it('a missing link ends the chain at the furthest one found', () => {
    expect(placesOf([row('c', 3, 'gone'), row('d', 4, 'c')])).toEqual([
      ['c', 3, null],
      ['d', 3, null],
    ]);
  });

  it('a chain that turns in a circle ends', () => {
    expect(placed([row('a', 1, 'a')])).toHaveLength(1);
    const circle = [row('a', 1, 'c'), row('b', 2, 'a'), row('c', 3, 'b')];
    // The last one stands outside the circle, and leads into it.
    expect(placed([...circle, row('d', 4, 'a')])).toHaveLength(4);
  });

  it('changes no row it is given', () => {
    const rows = [row('a', 1), row('b', 2, 'a')].map((one) => Object.freeze(one));
    placed(Object.freeze(rows));
    expect(rows).toEqual([row('a', 1), row('b', 2, 'a')]);
  });
});

describe('versionsOf', () => {
  it('gives the first version first and the row itself last', () => {
    const rows = [row('a', 1), row('b', 2, 'a'), row('c', 3, 'b')];
    const byId = new Map(rows.map((one) => [one.id, one]));
    expect(versionsOf(rows[2]!, byId)).toEqual(rows);
    expect(versionsOf(rows[0]!, byId)).toEqual([rows[0]]);
  });
});
