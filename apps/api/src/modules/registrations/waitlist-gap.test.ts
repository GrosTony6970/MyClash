/**
 * The waiting list once somebody has left it (`waitlist-gap.ts`). The story: the Longsword Open is
 * full, and three people wait. Marc takes the second one out. The third one is second now: with the
 * place left empty, the list read "3 waiting" with two people on it, and a list of 3 took nobody more.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { AssignmentsService } from './assignments.service';
import { RegistrationsService } from './registrations.service';
import { closeWaitlistGap } from './waitlist-gap';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const waiting = (id: string, place: number | null, tournament_id = 't-1'): SupabaseRow => ({
  id,
  person_id: `person-${id}`,
  tournament_id,
  status: place === null ? 'registered' : 'waitlist',
  waitlist_position: place,
  tournaments: { id: tournament_id, name: tournament_id, event_id: 'event-1' },
});
/** Out of order, as a table may answer, beside another Tournament's queue. */
const QUEUE = [
  waiting('r-4', 4),
  waiting('r-1', 1),
  waiting('r-2', 2),
  waiting('r-3', 3),
  waiting('r-in', null),
  waiting('r-other', 5, 't-2'),
];
const world = () =>
  mockSupabase({
    registrations: { rows: QUEUE },
    matches: { rows: [] },
    match_forfeits: { rows: [] },
    referee_assignments: { rows: [] },
  });

/** Each move, the person's id and their new place, in order. */
const moves = (db: ReturnType<typeof world>) =>
  writesTo(db, 'registrations')
    .filter((write) => write.op === 'update')
    .map((write) => [write.filters, write.row]);
const to = (id: string, place: number) => [
  [{ method: 'eq', args: ['id', id] }],
  { waitlist_position: place },
];
const BEHIND_THE_SECOND = [to('r-3', 2), to('r-4', 3)];

beforeEach(() => vi.mocked(captureApiException).mockClear());

describe('the gap somebody leaves', () => {
  // From the front: each takes the place just freed. The database refuses a place taken twice, and
  // one below 1, so a pass through negative places never wrote anything.
  it('is closed from the front, one write a person, in that Tournament alone', async () => {
    const db = world();
    await closeWaitlistGap(db.service as never, 't-1', 2);

    expect(moves(db)).toEqual(BEHIND_THE_SECOND);
    expect(selectsFor(db.from, 'registrations')).toEqual(['id, waitlist_position']);
    expect(filtersFor(db.from, 'registrations', 'eq').slice(0, 2)).toEqual([
      ['tournament_id', 't-1'],
      ['status', 'waitlist'],
    ]);
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([['waitlist_position', 2]]);
    expect(filtersFor(db.from, 'registrations', 'order')).toEqual([
      ['waitlist_position', { ascending: true }],
    ]);
  });

  it('is none for somebody who was not waiting', async () => {
    const db = world();
    await closeWaitlistGap(db.service as never, 't-1', null);
    expect(db.from).not.toHaveBeenCalled();
  });

  // Whoever left is out already: the delete is never answered as failed.
  it.each([
    ['read', 'select', 0],
    ['write', 'update', 0],
  ] as const)(
    'a %s that fails is reported, never thrown, and stops there',
    async (what, verb, n) => {
      quietFailedCalls();
      const db = world();
      failCall(db.from, { table: 'registrations', verb });
      await closeWaitlistGap(db.service as never, 't-1', 2);

      expect(moves(db)).toHaveLength(n);
      expect(captureApiException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: lostOf(`the ${what} of registrations`) }),
        { door: 'registrations/waitlist-gap' },
      );
    },
  );
});

const none = {} as never;

describe('both doors that take one person out of a Tournament close it', () => {
  function forceDoor(db: ReturnType<typeof world>) {
    const service = new AssignmentsService(db as never, { refreshPools: vi.fn() } as never);
    vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
      hasBlockingMatch: false,
      blockingMatches: [],
      matchesAsFighter: [],
      refereeAssignments: [],
    } as never);
    return service;
  }
  it.each([
    [
      'the delete',
      (db: ReturnType<typeof world>, id: string) =>
        new RegistrationsService(db as never, none, none, none).delete(id),
      'tournament_id, waitlist_position',
    ],
    [
      'the force delete',
      (db: ReturnType<typeof world>, id: string) => forceDoor(db).forceDeleteRegistration(id),
      'id, person_id, tournament_id, waitlist_position, tournaments(id, name, event_id)',
    ],
  ])('%s, once the entry is gone', async (_, takeOut, select) => {
    const db = world();
    await takeOut(db, 'r-2');

    expect(moves(db)).toEqual(BEHIND_THE_SECOND);
    expect(db.writes[0]).toMatchObject({
      op: 'delete',
      filters: [{ method: 'eq', args: ['id', 'r-2'] }],
    });
    expect(selectsFor(db.from, 'registrations')[0]).toBe(select);

    const registered = world();
    await takeOut(registered, 'r-in');
    expect(moves(registered)).toEqual([]);
  });

  // Unread, their place is unknown: they leave all the same, and the gap is not a secret.
  it('the delete, when their place cannot be read: they are out, and it is reported', async () => {
    quietFailedCalls();
    const db = world();
    const columns = 'tournament_id, waitlist_position';
    const asked = failCall(db.from, { table: 'registrations', verb: 'select', columns });
    await new RegistrationsService(db as never, none, none, none).delete('r-2');

    expect(asked()).toBe(true);
    expect(writesTo(db, 'registrations').map((write) => write.op)).toEqual(['delete']);
    expect(captureApiException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: lostOf('the read of registrations') }),
      { door: 'registrations/waitlist-gap' },
    );
  });
});

describe('both doors that seat somebody from it close it', () => {
  const hand = (row: SupabaseRow): SupabaseRow => ({ ...row, entry_status: row['status'] });
  const READ = 'id, tournament_id, entry_status, waitlist_position';
  function doors() {
    const db = mockSupabase({ registrations: { rows: QUEUE.map(hand) } });
    const guard = { assertTournamentResultsOpen: vi.fn() };
    const status = fighterStatusDouble(undefined, () => db.writes);
    const service = new RegistrationsService(db as never, {} as never, status, guard as never);
    return { db, service, status };
  }
  /** The bib of whoever is seated is no move (registrations.next-bib.test.ts). */
  const places = (db: ReturnType<typeof world>) =>
    moves(db).filter(([, row]) => 'waitlist_position' in (row as object));

  it('a promote of the second: those behind it move up, the first stays', async () => {
    const { db, service } = doors();
    await service.promoteFromWaitlist('r-2', true, 'org-1');
    expect(places(db)).toEqual(BEHIND_THE_SECOND);
  });

  it('a withdrawal: the first is seated, and everybody else moves up', async () => {
    const { db, service, status } = doors();
    await service.updateStatus('r-in', 'withdrawn', 'org-1');
    expect(status.calls.map(({ input }) => input.registrationId)).toEqual(['r-in', 'r-1']);
    expect(places(db)).toEqual([to('r-2', 1), to('r-3', 2), to('r-4', 3)]);
  });

  it('a withdrawal whose queue cannot be read: it stands, nobody is seated, and it is reported', async () => {
    quietFailedCalls();
    const { db, service, status } = doors();
    // The first read of these columns is the withdrawn entry itself.
    const asked = failCall(db.from, {
      table: 'registrations',
      verb: 'select',
      columns: READ,
      nth: 2,
    });
    await service.updateStatus('r-in', 'withdrawn', 'org-1');

    expect(asked()).toBe(true);
    expect(status.calls.map(({ input }) => input.registrationId)).toEqual(['r-in']);
    expect(db.writes).toEqual([]);
    expect(captureApiException).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: lostOf('the read of registrations') }),
      { door: 'registrations/waitlist-gap' },
    );
  });
});

describe('the delete of a person from the whole Event', () => {
  it('closes the gap in each Tournament they waited in', async () => {
    // Canned: the read of the entries filters on its embed, which a seeded table does not model.
    const db = mockSupabase(
      {
        registrations: [
          { data: [waiting('r-2', 2), waiting('r-in', null, 't-2')], error: null },
          { data: null, error: null },
          { data: [{ id: 'r-3', waitlist_position: 3 }], error: null },
          { data: null, error: null },
        ],
        match_forfeits: { rows: [] },
        referee_assignments: { rows: [] },
        persons: { data: null, error: null },
        team_slots: { rows: [] },
      },
      { release_person_team_rows: () => ({ data: null, error: null }) },
    );
    const service = new AssignmentsService(db as never, { refreshPools: vi.fn() } as never);
    vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
      hasBlockingMatch: false,
      blockingMatches: [],
      matchesAsFighter: [],
      refereeAssignments: [],
    } as never);
    await service.forceDeletePersonInEvent('person-1', 'event-1');

    expect(selectsFor(db.from, 'registrations')).toEqual([
      'id, tournament_id, waitlist_position, tournaments!inner(id, name, event_id)',
      'id, waitlist_position',
    ]);
    expect(filtersFor(db.from, 'registrations', 'eq')).toContainEqual(['tournament_id', 't-1']);
    expect(filtersFor(db.from, 'registrations', 'gt')).toEqual([['waitlist_position', 2]]);
    expect(moves(db as never)).toEqual([to('r-3', 2)]);
  });
});
