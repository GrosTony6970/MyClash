/**
 * The seats of a full Workshop (ruling 1864).
 *
 * "Promote" on a session of 12 of 12 added a thirteenth seat, and asked nothing. And when the organiser
 * raised the capacity to 16, the three who waited stayed waiting: the next person to book went before
 * them.
 */
import { describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { EnrollmentService } from './enrollment.service';
import { WorkshopsController } from './workshops.controller';

const booking = (
  person: string,
  status: 'confirmed' | 'waitlisted' | 'refused',
  position: number | null = null,
  session = 's-1',
): SupabaseRow => ({
  id: `e-${person}`,
  workshop_session_id: session,
  user_id: person,
  status,
  position,
});
const session = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  workshop_id: 'w-1',
  status: 'scheduled',
  ends_at: '2099-06-05T10:00:00Z',
  ...over,
});

function setup(capacity: number | null, bookings: SupabaseRow[], sessions = [session('s-1')]) {
  const db = mockSupabase({
    workshop_sessions: {
      rows: sessions.map((row) => ({ ...row, workshops: { capacity, event_id: 'ev-1' } })),
    },
    workshop_enrollments: { rows: bookings },
  });
  const told = vi.fn(async () => undefined);
  const alert = vi.fn(async () => undefined);
  const service = new EnrollmentService(
    db as never,
    { waitlistPromoted: told } as never,
    { scheduleWorkshopSessionStarting: alert } as never,
  );
  /** Who was given a seat, in the order it was written: the double keeps the rows as they were. */
  const seated = () =>
    writesTo(db, 'workshop_enrollments')
      .filter((write) => (write.row as SupabaseRow)['status'] === 'confirmed')
      .map((write) => String(write.filters[0]!.args[1]).replace('e-', ''));
  return { db, service, told, alert, seated };
}

describe('Promote on a full session', () => {
  const full = () =>
    setup(2, [
      booking('ana', 'confirmed'),
      booking('bo', 'confirmed'),
      booking('cy', 'waitlisted', 1),
    ]);

  it('is refused with the two numbers, and gives nothing', async () => {
    const { service, told, seated } = full();
    const refusal = await service.promote('s-1', 'cy').catch((err) => err.getResponse());
    expect(refusal).toMatchObject({ code: 'workshop_session_full', taken: 2, capacity: 2 });
    expect(seated()).toEqual([]);
    expect(told).not.toHaveBeenCalled();
  });

  it('adds a seat once the organiser said yes, and tells the person', async () => {
    const { service, told, seated } = full();
    await service.promote('s-1', 'cy', true);
    expect(seated()).toEqual(['cy']);
    expect(told.mock.calls).toEqual([['s-1', 'cy']]);
  });

  it('asks nothing when there is room, or no limit', async () => {
    for (const capacity of [3, null]) {
      const bookings = [
        booking('ana', 'confirmed'),
        booking('bo', 'confirmed'),
        booking('cy', 'waitlisted', 1),
      ];
      const { service, seated } = setup(capacity, bookings);
      await service.promote('s-1', 'cy');
      expect(seated()).toEqual(['cy']);
    }
  });

  it('tells nobody of a seat that could not be written', async () => {
    quietFailedCalls();
    const { db, service, told } = full();
    failCall(db.from, { table: 'workshop_enrollments', verb: 'update' });
    await expect(service.promote('s-1', 'cy', true)).rejects.toThrow(
      'the write of workshop_enrollments',
    );
    expect(told).not.toHaveBeenCalled();
  });
});

describe('a capacity that went up', () => {
  const three = () => [
    booking('ana', 'confirmed'),
    booking('third', 'waitlisted', 3),
    booking('first', 'waitlisted', 1),
    booking('second', 'waitlisted', 2),
    booking('out', 'refused'),
  ];

  it('gives its new seats to those who wait, in their order, and tells each', async () => {
    const { service, told, alert, seated } = setup(3, three());
    await service.giveNewSeats('w-1');
    expect(seated()).toEqual(['first', 'second']);
    expect(told.mock.calls).toEqual([
      ['s-1', 'first'],
      ['s-1', 'second'],
    ]);
    expect(alert).toHaveBeenCalledTimes(2);
  });

  it('gives a seat to everybody when there is no limit any more', async () => {
    const { service, told } = setup(null, three());
    await service.giveNewSeats('w-1');
    expect(told).toHaveBeenCalledTimes(3);
  });

  it('gives none when it went down, or the session is cancelled or over', async () => {
    const past = session('s-1', { ends_at: '2020-01-01T10:00:00Z' });
    for (const [capacity, row] of [
      [1, session('s-1')],
      [9, session('s-1', { status: 'cancelled' })],
      [9, past],
    ] as const) {
      const { service, told, seated } = setup(capacity, three(), [row]);
      await service.giveNewSeats('w-1');
      expect(told).not.toHaveBeenCalled();
      expect(seated()).toEqual([]);
    }
  });

  it('counts each session on its own', async () => {
    const bookings = [
      booking('ana', 'confirmed'),
      booking('bo', 'waitlisted', 1),
      booking('cy', 'confirmed', null, 's-2'),
      booking('di', 'confirmed', null, 's-2'),
      booking('ed', 'waitlisted', 1, 's-2'),
    ];
    const { service, seated } = setup(2, bookings, [session('s-1'), session('s-2')]);
    await service.giveNewSeats('w-1');
    expect(seated()).toEqual(['bo']);
  });

  it('stops at a seat that could not be written, and tells nobody of it', async () => {
    quietFailedCalls();
    const { db, service, told } = setup(null, three());
    failCall(db.from, { table: 'workshop_enrollments', verb: 'update' });
    await expect(service.giveNewSeats('w-1')).rejects.toThrow('the write of workshop_enrollments');
    expect(told).not.toHaveBeenCalled();
  });
});

// The instructor refuses "first" in the instant between the read of the list and the write.
describe('a person who left the waiting list meanwhile', () => {
  const waiting = () => [booking('first', 'waitlisted', 1), booking('second', 'waitlisted', 2)];
  const noRow = { data: [], error: null };

  it('takes no seat and is told nothing: the seat goes to the next', async () => {
    const { db, service, told, alert } = setup(1, waiting());
    failCall(db.from, { table: 'workshop_enrollments', verb: 'update', answer: noRow });
    await service.giveNewSeats('w-1');
    expect(told.mock.calls).toEqual([['s-1', 'second']]);
    expect(alert.mock.calls).toEqual([['s-1', 'second']]);
  });

  it('is asked for in the write itself', async () => {
    const { db, service } = setup(1, waiting());
    await service.giveNewSeats('w-1');
    const [seat] = writesTo(db, 'workshop_enrollments');
    expect(seat!.filters.map(({ method, args }) => [method, ...args])).toEqual([
      ['eq', 'id', 'e-first'],
      ['eq', 'status', 'waitlisted'],
    ]);
  });

  it('is not promoted by the organiser either', async () => {
    const { db, service, told } = setup(5, waiting());
    failCall(db.from, { table: 'workshop_enrollments', verb: 'update', answer: noRow });
    await expect(service.promote('s-1', 'first')).rejects.toThrow('not on the waitlist');
    expect(told).not.toHaveBeenCalled();
  });
});

describe('the two routes', () => {
  function door() {
    const calls: string[] = [];
    const workshops = {
      updateWorkshop: vi.fn(async () => void calls.push('save')),
      authorizeSession: vi.fn(async () => undefined),
    };
    const enrollment = {
      giveNewSeats: vi.fn(async (id: string) => void calls.push(`seats of ${id}`)),
      promote: vi.fn(async () => undefined),
    };
    const session = { getAuthUser: async () => ({ id: 'u-lead' }) };
    const none = {} as never;
    const controller = new WorkshopsController(
      workshops as never,
      enrollment as never,
      session as never,
      none,
      none,
      none,
    );
    const req = { headers: { authorization: 'Bearer u-lead' }, cookies: {} } as never;
    return { calls, controller, enrollment, req };
  }

  it('saves the capacity, then gives the seats; another save gives none', async () => {
    const { calls, controller, req } = door();
    await controller.update('w-1', { capacity: 16 }, req);
    await controller.update('w-1', { title: 'Dagger' }, req);
    expect(calls).toEqual(['save', 'seats of w-1', 'save']);
  });

  it("hands the organiser's yes to Promote, and only that", async () => {
    const { controller, enrollment, req } = door();
    await controller.promote('s-1', 'cy', req);
    await controller.promote('s-1', 'cy', req, true);
    expect(enrollment.promote.mock.calls).toEqual([
      ['s-1', 'cy', undefined],
      ['s-1', 'cy', true],
    ]);
  });
});
