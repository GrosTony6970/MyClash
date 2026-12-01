import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import {
  scopedTo,
  selectsFor,
  supabaseChain,
  writesTo,
  type RecordedWrite,
} from '../../common/testing/supabase-chain';
import {
  blip,
  blipOnWrite,
  door,
  FETCH_FAILED,
  noRow,
  reports,
  updates,
  type Db,
  type Row,
} from './match-forfeits.reserve.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The seat of a no-show's reserve, on the bout then on its slot: each write names one Fighter, a
 * failure is reported and put back, and the bout is then forfeited with no reserve.
 */

beforeEach(() => {
  vi.mocked(captureApiException).mockClear();
  // The failures are driven on purpose: their lines are the door's and the Database logger's.
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

const COMPLETED = expect.objectContaining({
  status: 'completed',
  winner_registration_id: 'reg-marc',
});
const ZOE_ON_BOUT = expect.objectContaining({ red_registration_id: 'reg-zoe' });
const PAUL_ON_BOUT = expect.objectContaining({ red_registration_id: 'reg-paul' });
const slotNames = (db: Db) => updates(db, 'bracket_slots').map((row) => row['registration_a_id']);
/** Whether a recorded write would match `row`, by every `.eq` that scoped it. */
const wouldWrite = (write: RecordedWrite, row: Row) =>
  write.filters.every(({ args: [column, value] }) => row[column as string] === value);
const writeNaming = (db: Db, table: string, column: string, id: string) =>
  writesTo(db, table).find((write) => (write.row as Row)[column] === id)!;

describe('a no-show’s reserve, when a write after the record fails', () => {
  it('the close of the record: the reserve keeps the place', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'match_forfeits', (row) => 'replaced_at' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of match_forfeits')]);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT]);
  });

  it('the bout’s write: it is put back, its slot is never touched, and it is forfeited', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of matches')]);
    expect(slotNames(db)).toEqual([]);
    expect(updates(db, 'matches')).toEqual([PAUL_ON_BOUT, COMPLETED]);
  });

  it('the slot’s write: both are put back, so both name Paul, and the bout is forfeited', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of bracket_slots')]);
    expect(slotNames(db)).toEqual(['reg-paul']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
  });

  it('a put-back of the slot that fails too still puts the bout back', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', () => true);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
    expect(reports()).toEqual([
      blip('the write of bracket_slots'),
      blip('the write of bracket_slots'),
    ]);
  });

  it('a put-back of the bout that fails too still put the slot back', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-paul');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual(['reg-paul']);
    expect(reports()).toEqual([blip('the write of bracket_slots'), blip('the write of matches')]);
  });

  it('a put-back of the bout undoes this reserve’s seat only', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-zoe');

    await forfeit();

    const putBack = writeNaming(db, 'matches', 'red_registration_id', 'reg-paul');
    const bout = { id: 'match-1', status: 'scheduled', red_registration_id: 'reg-zoe' };
    expect(wouldWrite(putBack, bout)).toBe(true);
    // Another reserve seated since, another bout, or a bout that started: it writes nothing.
    expect(wouldWrite(putBack, { ...bout, red_registration_id: 'reg-luc' })).toBe(false);
    expect(wouldWrite(putBack, { ...bout, id: 'match-2' })).toBe(false);
    expect(wouldWrite(putBack, { ...bout, status: 'running' })).toBe(false);
  });

  it('a put-back of the slot undoes this reserve’s seat only', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');

    await forfeit();

    const putBack = writeNaming(db, 'bracket_slots', 'registration_a_id', 'reg-paul');
    const slot = { id: 'slot-1', registration_a_id: 'reg-zoe' };
    expect(wouldWrite(putBack, slot)).toBe(true);
    expect(wouldWrite(putBack, { ...slot, registration_a_id: 'reg-luc' })).toBe(false);
    expect(wouldWrite(putBack, { ...slot, id: 'slot-2' })).toBe(false);
  });
});

describe('a no-show’s reserve takes the place only of a bout that waits to be fought', () => {
  const NONE = { data: [], error: null };

  /** The write of the reserve on `table` matches no row; a read of the bout then answers `read`. */
  function unmatched(db: Db, table: string, column: string, read?: unknown) {
    const seeded = db.from.getMockImplementation()!;
    db.from.mockImplementation((name: string) => {
      const chain = seeded(name);
      const { update, select } = chain;
      if (name === table) {
        chain.update = vi.fn((row: Row) => {
          const write = update(row as never);
          return row[column] === 'reg-zoe' ? supabaseChain(NONE) : write;
        }) as never;
      }
      if (name === 'matches') {
        chain.select = vi.fn((columns: string) =>
          columns === 'status' ? supabaseChain(read as never) : select(columns),
        ) as never;
      }
      return chain;
    });
  }

  it('a bout still waiting: the reserve is on the bout then on its slot, and it is not completed', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    const seats = db.writes.filter(({ table }) => ['matches', 'bracket_slots'].includes(table));
    expect(seats.map(({ table }) => table)).toEqual(['matches', 'bracket_slots']);
    expect(slotNames(db)).toEqual(['reg-zoe']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT]);
    const onBout = writeNaming(db, 'matches', 'red_registration_id', 'reg-zoe');
    const bout = { id: 'match-1', status: 'scheduled', red_registration_id: 'reg-paul' };
    expect(wouldWrite(onBout, bout)).toBe(true);
    expect(wouldWrite(onBout, { ...bout, status: 'completed' })).toBe(false);
    expect(wouldWrite(onBout, { ...bout, red_registration_id: 'reg-luc' })).toBe(false);
    const onSlot = writeNaming(db, 'bracket_slots', 'registration_a_id', 'reg-zoe');
    expect(wouldWrite(onSlot, { id: 'slot-1', registration_a_id: 'reg-paul' })).toBe(true);
    expect(wouldWrite(onSlot, { id: 'slot-1', registration_a_id: 'reg-luc' })).toBe(false);
    expect(selectsFor(db.from, 'matches')).toContain('id');
    expect(selectsFor(db.from, 'bracket_slots')).toContain('id');
    // Zoé closes the record of the Fighter she replaces (ruling 1215): not voided.
    const [close] = writesTo(db, 'match_forfeits').filter((write) => write.op === 'update');
    expect(close!.row).toEqual({
      replaced_at: expect.any(String),
      updated_at: expect.any(String),
      replacement_registration_id: 'reg-zoe',
    });
    expect(scopedTo(close, 'id')).toBe('forfeit-1');
    expect(reports()).toEqual([]);
  });

  // An organiser swapped the colours (0294): Marc is red on the bout, and still side B of its slot.
  it.each([
    ['as drawn', { red: 'reg-paul', blue: 'reg-marc' }, 'red_registration_id'],
    ['swapped', { red: 'reg-marc', blue: 'reg-paul' }, 'blue_registration_id'],
  ])(
    'its colours %s: the reserve takes Paul’s own side of each',
    async (_, { red, blue }, side) => {
      const sides = { red_registration_id: red, blue_registration_id: blue };
      const { db, forfeit } = door('single_elim', 'scheduled', sides);

      await forfeit();

      const [onBout] = writesTo(db, 'matches');
      expect(onBout!.row).toEqual({ [side]: 'reg-zoe', updated_at: expect.anything() });
      expect(onBout!.filters).toContainEqual({ method: 'eq', args: [side, 'reg-paul'] });
      const [onSlot] = writesTo(db, 'bracket_slots');
      expect(onSlot!.row).toEqual({ registration_a_id: 'reg-zoe' });
      expect(onSlot!.filters).toContainEqual({
        method: 'eq',
        args: ['registration_a_id', 'reg-paul'],
      });
      expect(reports()).toEqual([]);
    },
  );

  it('a second send completed it: nobody is seated, its slot is never touched', async () => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'matches', 'red_registration_id', { data: { status: 'completed' }, error: null });

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual([]);
    // Asked on the bout once, and not put back on it: its names are as they were.
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, COMPLETED]);
    expect(updates(db, 'match_forfeits')).not.toContainEqual(
      expect.objectContaining({ replaced_at: expect.anything() }),
    );
    expect(warned).toHaveBeenCalledWith(
      'No reserve was seated on bout match-1: it no longer waits to be fought',
    );
    expect(reports()).toEqual([]);
    warned.mockRestore();
  });

  it.each([
    ['still waits (its side was renamed)', { data: { status: 'scheduled' }, error: null }, []],
    ['is gone', { data: null, error: null }, []],
    ['cannot be read', { data: null, error: FETCH_FAILED }, [blip('the read of matches')]],
  ])('no row matched and the bout %s: reported', async (_, read, reads) => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'matches', 'red_registration_id', read);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([...reads, noRow('the write of matches')]);
    expect(slotNames(db)).toEqual([]);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  it('its slot names another Fighter: the slot is left alone, the bout put back, and it is reported', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'bracket_slots', 'registration_a_id');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual(['reg-zoe']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
    expect(reports()).toEqual([noRow('the write of bracket_slots')]);
  });
});
