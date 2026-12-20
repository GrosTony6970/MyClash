/**
 * The bib of a new entry: one above the Tournament's highest. An entry of the waiting list has none,
 * and Postgres puts NULLs first on a descending order, as the seeded double does: with one person
 * waiting, every new entry got bib 1. The bib is the fallback seed of a Pool draw.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { RegistrationsService } from './registrations.service';

const T = 't-1';
const entry = (id: string, over: SupabaseRow): SupabaseRow => ({
  id,
  tournament_id: T,
  status: 'registered',
  ...over,
});
/** Bibs 1 to 20, and another Tournament's 99. */
const TWENTY = [
  ...Array.from({ length: 20 }, (_, i) => entry(`r-${i + 1}`, { bib_number: i + 1 })),
  entry('r-other', { tournament_id: 't-2', bib_number: 99 }),
];
const WAITING = entry('r-w', { bib_number: null, status: 'waitlist', waitlist_position: 1 });

function entering(rows: SupabaseRow[]) {
  const db = mockSupabase({
    persons: { rows: [{ id: 'anna', global_person_id: 'g-anna' }] },
    tournaments: { rows: [{ id: T, max_participants: null }] },
    registrations: { rows, returning: { id: 'r-new' } },
  });
  const service = new RegistrationsService(
    db as never,
    { resolveOrCreateGlobalPerson: vi.fn() } as never,
    fighterStatusDouble(),
    { assertTournamentResultsOpen: vi.fn() } as never,
  );
  return { db, enter: () => service.create(T, { personId: 'anna' }) };
}

afterEach(() => vi.restoreAllMocks());

describe('the bib of a new entry', () => {
  it.each([
    ['nobody waits', TWENTY, 21],
    ['one person is on the waiting list', [...TWENTY, WAITING], 21],
    ['nobody has a bib yet', [WAITING], 1],
  ])('when %s', async (_, rows, bib) => {
    const { db, enter } = entering(rows);
    await enter();

    expect(writesTo(db, 'registrations')).toMatchObject([
      { op: 'insert', row: { person_id: 'anna', bib_number: bib } },
    ]);
    expect(filtersFor(db.from, 'registrations', 'eq')).toEqual([['tournament_id', T]]);
    expect(filtersFor(db.from, 'registrations', 'order')).toEqual([
      ['bib_number', { ascending: false, nullsFirst: false }],
    ]);
  });

  it('cannot be read: a fault, and nobody is entered', async () => {
    quietFailedCalls();
    const { db, enter } = entering(TWENTY);
    const asked = failCall(db.from, {
      table: 'registrations',
      verb: 'select',
      columns: 'bib_number',
    });
    await expect(enter()).rejects.toThrow(lostOf('the read of registrations'));
    expect(asked()).toBe(true);
    expect(db.writes).toEqual([]);
  });
});
