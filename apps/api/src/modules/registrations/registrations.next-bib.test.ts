/**
 * The bib of a new entry: one above the Tournament's highest. An entry of the waiting list has none,
 * and Postgres puts NULLs first on a descending order, as the seeded double does: with one person
 * waiting, every new entry got bib 1. The bib is the fallback seed of a Pool draw. An entry seated
 * from the waiting list takes the next bib then.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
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

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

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

function deskOn(rows: SupabaseRow[]) {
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
  return { db, service };
}

function entering(rows: SupabaseRow[]) {
  const { db, service } = deskOn(rows);
  return { db, enter: () => service.create(T, { personId: 'anna' }) };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(captureApiException).mockClear();
});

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

describe('the bib of an entry seated from the waiting list', () => {
  const seated = entry('r-1', { entry_status: 'registered', bib_number: 20 });
  const waiting = (id: string, place: number) =>
    entry(id, {
      bib_number: null,
      status: 'waitlist',
      entry_status: 'waitlist',
      waitlist_position: place,
    });
  const QUEUE = [seated, waiting('r-w1', 1), waiting('r-w2', 2)];
  const BIB = { op: 'update', row: { bib_number: 21 } };
  /** The place behind, closed up. */
  const CLOSED = [-1, 1].map((place) => ({ op: 'update', row: { waitlist_position: place } }));

  type Press = (service: RegistrationsService) => Promise<unknown>;
  const DOORS: [string, Press][] = [
    ['promoted by hand', (service) => service.promoteFromWaitlist('r-w1', false, 'org-1')],
    ['a withdrawal freed the seat', (service) => service.updateStatus('r-1', 'withdrawn', 'org-1')],
  ];

  it.each(DOORS)('%s: the next one, only when it has none', async (_, press) => {
    const { db, service } = deskOn(QUEUE);
    await press(service);

    const writes = writesTo(db, 'registrations');
    expect(writes).toMatchObject([BIB, ...CLOSED]);
    expect(writes[0]?.filters).toEqual([
      { method: 'eq', args: ['id', 'r-w1'] },
      { method: 'is', args: ['bib_number', null] },
    ]);
    expect(filtersFor(db.from, 'registrations', 'order')).toContainEqual([
      'bib_number',
      { ascending: false, nullsFirst: false },
    ]);
    expect(captureApiException).not.toHaveBeenCalled();
  });

  // The first send seated the entry and stopped before its bib.
  it.each([
    ['registered', [BIB]],
    ['checked_in', [BIB]],
    ['withdrawn', []],
    ['disqualified', []],
  ])(
    'a promote pressed again gives the missing bib, but to nobody who is out: %s',
    async (status, writes) => {
      const missed = entry('r-w1', { entry_status: status, bib_number: null });
      const { db, service } = deskOn([seated, missed]);
      const again = service.promoteFromWaitlist('r-w1', false, 'org-1');

      await expect(again).rejects.toThrow('Registration is not on the waitlist');
      const written = writesTo(db, 'registrations');
      expect(written).toMatchObject(writes);
      // Only when it has none: an entry that has its bib keeps it.
      for (const write of written) {
        expect(write.filters).toEqual([
          { method: 'eq', args: ['id', 'r-w1'] },
          { method: 'is', args: ['bib_number', null] },
        ]);
      }
    },
  );

  // The seat is taken: a failure here is reported, and the queue behind still closes.
  it.each(
    DOORS.flatMap(([door, press]) => [
      [door, 'read', { verb: 'select', columns: 'bib_number' }, press] as const,
      [door, 'write', { verb: 'update' }, press] as const,
    ]),
  )('%s, and the %s of the bib fails: the seat stands', async (_, what, call, press) => {
    quietFailedCalls();
    const { db, service } = deskOn(QUEUE);
    const asked = failCall(db.from, { table: 'registrations', ...call });
    await press(service);

    expect(asked()).toBe(true);
    expect(writesTo(db, 'registrations')).toMatchObject(CLOSED);
    expect(captureApiException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: lostOf(`the ${what} of registrations`) }),
      { door: 'registrations/promote' },
    );
  });
});
