/**
 * The waiting list in the organiser's own order. The story: three people wait for the Longsword Open,
 * and Marie moves the last one to the front. The page loaded again with the old order and no error: the
 * writes went through places below 1, the database refused each one, and nobody read the refusal.
 *
 * The table here refuses what the database refuses (0078): a place below 1, a place taken twice in one
 * Tournament, and a place for somebody who is not waiting. Its rows change, so the order is read back.
 */
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { LOST, lostOf } from '../../common/testing/failing-call';
import { RegistrationsService } from './registrations.service';

type Entry = {
  id: string;
  tournament_id: string;
  status: string;
  waitlist_position: number | null;
};
const waiting = (id: string, place: number, tournament_id = 't-1'): Entry => ({
  id,
  tournament_id,
  status: 'waitlist',
  waitlist_position: place,
});
const SEATED: Entry = { ...waiting('r-in', 1), status: 'registered', waitlist_position: null };
const refused = (code: string) => ({ data: null, error: { message: 'refused', code } });

type Faults = { failAt?: number; lostRead?: boolean };

/** The table. `failAt`: the write that meets a lost connection, from 1; `lostRead`: the read does. */
function tableOf(rows: Entry[], { failAt, lostRead }: Faults) {
  const places: number[] = [];
  const asked: { select?: string; filters: [string, unknown][] } = { filters: [] };
  const held = () =>
    rows.filter((row) => asked.filters.every(([column, is]) => row[column as keyof Entry] === is));
  function write(place: number, id: unknown) {
    places.push(place);
    if (places.length === failAt) return LOST;
    const row = rows.find((one) => one.id === id)!;
    if (row.status !== 'waitlist' || place < 1) return refused('23514');
    const others = rows.filter((one) => one !== row && one.tournament_id === row.tournament_id);
    if (others.some((one) => one.waitlist_position === place)) return refused('23505');
    row.waitlist_position = place;
    return { data: null, error: null };
  }
  const read = {
    eq: (column: string, value: unknown) => {
      asked.filters.push([column, value]);
      return read;
    },
    then: (done: (answer: unknown) => unknown) =>
      done(lostRead ? LOST : { data: held(), error: null }),
  };
  const from = () => ({
    select: (columns: string) => {
      asked.select = columns;
      return read;
    },
    update: (row: { waitlist_position: number }) => ({
      eq: async (column: string, id: unknown) => {
        expect(column).toBe('id');
        return write(row.waitlist_position, id);
      },
    }),
  });
  return { asked, places, from };
}

function desk(entries: Entry[], faults: Faults = {}) {
  const rows = entries.map((entry) => ({ ...entry }));
  const { asked, places, from } = tableOf(rows, faults);
  const none = {} as never;
  const service = new RegistrationsService({ service: { from } } as never, none, none, none);
  return {
    asked,
    places,
    reorder: (ids: string[]) => service.reorderWaitlist('t-1', ids),
    /** The list of the Tournament as a screen reads it, "person:place". */
    list: () =>
      rows
        .filter((row) => row.tournament_id === 't-1' && row.status === 'waitlist')
        .sort((a, b) => a.waitlist_position! - b.waitlist_position!)
        .map((row) => `${row.id}:${row.waitlist_position}`),
  };
}
const QUEUE = [waiting('r-1', 1), waiting('r-2', 2), waiting('r-3', 3)];

describe('the waiting list in the order asked', () => {
  it('is written, 1 to N, through places the database takes', async () => {
    const { asked, places, reorder, list } = desk([...QUEUE, SEATED, waiting('r-other', 9, 't-2')]);
    await reorder(['r-3', 'r-1', 'r-2']);

    expect(list()).toEqual(['r-3:1', 'r-1:2', 'r-2:3']);
    expect(places).toEqual([4, 5, 6, 1, 2, 3]);
    expect(asked).toEqual({
      select: 'id, waitlist_position',
      filters: [
        ['tournament_id', 't-1'],
        ['status', 'waitlist'],
      ],
    });
  });

  it('closes a gap an older fault left', async () => {
    const { reorder, list } = desk([waiting('r-1', 2), waiting('r-2', 7)]);
    await reorder(['r-2', 'r-1']);
    expect(list()).toEqual(['r-2:1', 'r-1:2']);
  });

  it.each([
    ['the first pass', 2, ['r-1:1', 'r-2:2', 'r-3:4']],
    ['the second pass', 5, ['r-3:1', 'r-1:5', 'r-2:6']],
  ])(
    'a write lost in %s stops there, and says so: everybody still waits',
    async (_, failAt, left) => {
      quietFailedCalls();
      const { places, reorder, list } = desk(QUEUE, { failAt });
      await expect(reorder(['r-3', 'r-1', 'r-2'])).rejects.toThrow(
        lostOf('the write of registrations'),
      );
      expect(places).toHaveLength(failAt);
      expect(list()).toEqual(left);

      // Sent again, it repairs the list.
      await reorder(['r-3', 'r-1', 'r-2']);
      expect(list()).toEqual(['r-3:1', 'r-1:2', 'r-2:3']);
    },
  );

  it('a list that cannot be read is a fault, never "not on the waiting list"', async () => {
    quietFailedCalls();
    const { places, reorder } = desk(QUEUE, { lostRead: true });
    await expect(reorder(['r-3', 'r-1', 'r-2'])).rejects.toThrow(
      lostOf('the read of registrations'),
    );
    expect(places).toEqual([]);
  });

  it.each([
    ['somebody twice', ['r-1', 'r-1', 'r-2']],
    ['somebody missing', ['r-1', 'r-2']],
    ['somebody who is seated', ['r-1', 'r-2', 'r-3', 'r-in']],
  ])('refuses %s, and writes nothing', async (_, ids) => {
    const { places, reorder } = desk([...QUEUE, SEATED]);
    await expect(reorder(ids)).rejects.toBeInstanceOf(BadRequestException);
    expect(places).toEqual([]);
  });
});
