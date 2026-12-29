import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyRequest } from 'fastify';
import { CheckinService } from './checkin.service';
import {
  mockSupabase as mockTables,
  scopedTo,
  selectsFor,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';

/**
 * What the desk reads beside its own tables: the Event's clock (`arrivedToday`, ruling 547) and the
 * person's Workshop bookings (the auto ticks, 540). Empty here; `workshop-check-in.desk.test.ts`
 * holds the ticks. A test's own tables win.
 */
const mockSupabase: typeof mockTables = (tables) =>
  mockTables({
    events: { rows: [{ id: 'event-1', timezone: 'Europe/Paris' }] },
    workshop_enrollments: { rows: [] },
    ...tables,
  });

/**
 * The desk's authorization contract.
 *
 * The plan's security-relevant claim is that a `scoring` account cannot work
 * the desk and a `checkin` account cannot score. The second half lives in
 * staff.service.role.test.ts; this is the first half — and, more importantly,
 * proof that the desk asks for the role AT ALL. A route that simply forgot to
 * call `requireStaffWithRole` would still pass every happy-path test.
 */

const REQ = {} as FastifyRequest;

/**
 * A PassService double. Most tests never touch the QR lane, so the default
 * refuses every token — a test that reached it by accident would fail loudly
 * rather than resolve a person out of nowhere.
 */
function passDouble(personId?: string) {
  return {
    resolve: vi.fn(() => {
      if (!personId) return Promise.reject(new Error('pass_not_recognized'));
      return Promise.resolve({ personId });
    }),
  };
}

/** A StaffService double that records the roles it was asked to enforce. */
function staffDouble(role: 'checkin' | 'scoring' | 'gear' = 'checkin') {
  const asked: string[][] = [];
  return {
    asked,
    service: {
      requireStaffWithRole: vi.fn((_req: FastifyRequest, roles: readonly string[]) => {
        asked.push([...roles]);
        if (!roles.includes(role)) {
          throw new Error('Staff account role cannot use this surface');
        }
        return Promise.resolve({ id: 'staff-1', event_id: 'event-1', role });
      }),
    },
  };
}

describe('CheckinService authorization', () => {
  it('gates every desk read on the checkin role', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      persons: { data: [], error: null },
      event_arrivals: { data: [], error: null },
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await service.listRoster(REQ);

    expect(staff.service.requireStaffWithRole).toHaveBeenCalled();
    expect(staff.asked[0]).toEqual(['checkin']);
  });

  it('refuses a scoring account at the desk', async () => {
    const staff = staffDouble('scoring');
    const supabase = mockSupabase({ persons: { data: [], error: null } });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await expect(service.listRoster(REQ)).rejects.toThrow(/cannot use this surface/i);
  });

  it('refuses a gear account at the desk', async () => {
    const staff = staffDouble('gear');
    const supabase = mockSupabase({ persons: { data: [], error: null } });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await expect(service.listRoster(REQ)).rejects.toThrow(/cannot use this surface/i);
  });
});

describe('CheckinService.listRoster', () => {
  const person = (id: string, familyName: string) => ({
    id,
    // The seeded double applies filters, and the roster query is scoped by
    // event — a row without this is correctly invisible to it.
    event_id: 'event-1',
    given_name: 'Marie',
    family_name: familyName,
    club_id: null,
    global_person_id: null,
    clubs: null,
    global_persons: null,
  });

  /** No registrations, so the two-hop next-bout query stops at the first one. */
  const NO_SCHEDULE = {
    event_arrivals: { data: [], error: null },
    registrations: { data: [], error: null },
    team_slots: { rows: [] },
  };

  it('still lists the roster when the Event clock cannot be read, and says so in the log (547)', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      persons: { rows: [person('p1', 'A')] },
      ...NO_SCHEDULE,
      event_arrivals: {
        data: [
          { person_id: 'p1', state: 'present', via: 'search', marked_at: '2026-08-08T07:00:00Z' },
        ],
        error: null,
      },
      events: { data: null, error: { message: 'connection reset' } },
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );
    const logged = vi.spyOn(
      (service as unknown as { logger: { error: (m: string) => void } }).logger,
      'error',
    );

    const page = await service.listRoster(REQ);

    // Every arrival counts as today's: no "Arrived today" offered to everyone.
    expect(page.entries.map((entry) => [entry.arrived, entry.arrivedToday])).toEqual([
      [true, true],
    ]);
    expect(logged).toHaveBeenCalledWith(
      'Event event-1: the clock was not read, no "Arrived today": connection reset',
    );
  });

  it('says so when the event outgrew the ceiling, instead of truncating in silence', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      persons: {
        rows: [person('p1', 'A'), person('p2', 'B'), person('p3', 'C'), person('p4', 'D')],
      },
      ...NO_SCHEDULE,
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    // A ceiling of three against a roster of four. The desk counts what it was
    // sent — "Not arrived (63)" over a silently clipped list is a number the
    // screen cannot honour, which is the whole reason this flag exists.
    const page = await service.listRoster(REQ, 3);

    expect(page.entries).toHaveLength(3);
    expect(page.truncated).toBe(true);
  });

  it('reports a complete roster as complete', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      persons: { rows: [person('p1', 'A'), person('p2', 'B')] },
      ...NO_SCHEDULE,
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    const page = await service.listRoster(REQ, 3);

    expect(page.entries).toHaveLength(2);
    expect(page.truncated).toBe(false);
  });

  it('carries each fighter soonest bout, so the desk can order by urgency', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      persons: { rows: [person('p1', 'A')] },
      event_arrivals: { data: [], error: null },
      registrations: { rows: [{ id: 'r1', person_id: 'p1' }] },
      team_slots: { rows: [] },
      matches: {
        rows: [
          {
            id: 'm1',
            status: 'scheduled',
            scheduled_at: '2026-08-21T09:30:00Z',
            red_registration_id: 'r1',
            blue_registration_id: null,
            lices: { name: 'Lice 3' },
            pools: { name: 'Pool A' },
            phases: { tournaments: { name: 'Longsword Open' } },
          },
        ],
      },
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    const page = await service.listRoster(REQ);

    // The Not-arrived tab replaced a separate missing-at-risk screen. Without
    // this on the row the browser has nothing to sort by, and the organiser
    // chasing someone is told a time but not where to walk.
    expect(page.entries[0]?.next).toEqual({
      scheduledAt: '2026-08-21T09:30:00Z',
      liceName: 'Lice 3',
      poolName: 'Pool A',
      tournamentName: 'Longsword Open',
      teamName: null,
    });
  });

  it('asks persons for the columns the desk row is built from', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({ persons: { rows: [person('p1', 'A')] }, ...NO_SCHEDULE });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await service.listRoster(REQ);

    // The double ignores the projection, so a value assertion stays green with
    // a column deleted from the read. Photo and club are what let a volunteer
    // tell two similar names apart — assert the SELECT itself.
    expect(selectsFor(supabase.from, 'persons')[0]).toContain('global_persons(photo_url)');
    expect(selectsFor(supabase.from, 'persons')[0]).toContain('clubs(name,logo_url)');
  });
});

describe('CheckinService.markArrived', () => {
  // Sunday 09:00 in Paris.
  const NOW = '2026-08-09T07:00:00.000Z';
  beforeEach(() => void vi.useFakeTimers({ now: Date.parse(NOW), toFake: ['Date'] }));
  afterEach(() => void vi.useRealTimers());

  /** One arrival row of p1 on file, and the desk of staff-1 that marks p1. */
  function marking(row: Record<string, unknown> | null) {
    const stored = row && { event_id: 'event-1', person_id: 'p1', ...row };
    const supabase = mockSupabase({
      persons: { data: { id: 'p1' }, error: null },
      events: { data: { timezone: 'Europe/Paris' }, error: null },
      workshop_enrollments: { data: [], error: null },
      event_arrivals: [
        // The insert that ignores a row already there answers no row for it.
        { data: stored ? null : { person_id: 'p1', state: 'present', via: 'search' }, error: null },
        { data: row?.['state'] === 'absent' ? { ...stored, state: 'present' } : null, error: null },
        { data: stored, error: null },
        // The write over the arrival of an earlier day.
        { data: { ...stored, state: 'present', marked_at: NOW }, error: null },
      ],
    });
    const service = new CheckinService(
      supabase as never,
      staffDouble('checkin').service as never,
      passDouble() as never,
    );
    const mark = () => service.markArrived(REQ, 'p1', { via: 'search' } as never);
    return { mark, written: () => writesTo(supabase, 'event_arrivals') };
  }

  it('writes over the arrival of the day before: she came back on Sunday (546, 547)', async () => {
    // 23:30 on Saturday in Paris.
    const saturday = { state: 'present', via: 'qr', marked_at: '2026-08-08T21:30:00.000Z' };
    const { mark, written } = marking(saturday);
    await expect(mark()).resolves.toMatchObject({ state: 'present', marked_at: NOW });
    const over = written()[2];
    expect(over).toMatchObject({ op: 'update', row: { marked_at: NOW, reversed_at: null } });
    // Of two desks that do it at once, the second no longer finds Saturday's time.
    expect(scopedTo(over, 'marked_at')).toBe(saturday.marked_at);
  });

  it('lets the first check-in of the day stand: a second desk is answered with it', async () => {
    // 00:30 on Sunday in Paris, still Saturday in UTC.
    const first = { state: 'present', via: 'qr', marked_at: '2026-08-08T22:30:00.000Z' };
    const { mark, written } = marking(first);
    await expect(mark()).resolves.toMatchObject(first);
    // The one write that could change the row names the state it replaces.
    const [insert, again] = written();
    expect(insert).toMatchObject({ op: 'upsert' });
    expect(again).toMatchObject({ op: 'update' });
    expect(scopedTo(again, 'state')).toBe('absent');
    expect(written()).toHaveLength(2);
  });

  it('marks again an arrival that was undone', async () => {
    const { mark, written } = marking({ state: 'absent', via: 'qr', marked_at: 'before' });
    await expect(mark()).resolves.toMatchObject({ state: 'present' });
    expect(written()[1]).toMatchObject({ op: 'update', row: { state: 'present', via: 'search' } });
  });

  it('upserts on (event_id, person_id) so a double tap cannot make two rows', async () => {
    const staff = staffDouble('checkin');
    const arrivals = supabaseChain({ data: { person_id: 'p1', state: 'present' }, error: null });
    const supabase = mockSupabase({ persons: { data: { id: 'p1' }, error: null } });
    // The person's Workshop bookings, for the desk's auto ticks (540): none here.
    supabase.from.mockImplementation((table: string) =>
      table === 'event_arrivals'
        ? arrivals
        : table === 'workshop_enrollments'
          ? supabaseChain({ data: [], error: null })
          : supabaseChain({ data: { id: 'p1' }, error: null }),
    );
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await service.markArrived(REQ, 'p1', { via: 'qr' } as never);

    // Two volunteers tapping the same name at the same moment must converge on
    // one row. Without the conflict target this is an INSERT that races.
    expect(arrivals.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ person_id: 'p1', state: 'present', via: 'qr' }),
      { onConflict: 'event_id,person_id', ignoreDuplicates: true },
    );
  });

  it('refuses a person who is not on this event roster', async () => {
    // A stale tab or a scanned pass from another event. Refusing here is what
    // keeps a desk account's reach equal to its own event.
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({ persons: { data: null, error: null } });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await expect(service.markArrived(REQ, 'stranger', { via: 'search' } as never)).rejects.toThrow(
      /not on this event roster/i,
    );
  });
});

describe('CheckinService.undoArrival', () => {
  it('updates state to absent with a reversal actor, and never deletes', async () => {
    const staff = staffDouble('checkin');
    const arrivals = supabaseChain({ data: { person_id: 'p1', state: 'absent' }, error: null });
    const supabase = mockSupabase({ event_arrivals: { data: null, error: null } });
    supabase.from.mockImplementation((table: string) =>
      table === 'workshop_enrollments' ? supabaseChain({ data: [], error: null }) : arrivals,
    );
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await service.undoArrival(REQ, 'p1');

    // Deleting would erase that a mis-tap happened at all, and "who marked
    // Marie present and then unmarked her" is exactly the question asked when
    // a fighter insists they checked in.
    expect(arrivals.delete).not.toHaveBeenCalled();
    expect(arrivals.update).toHaveBeenCalledWith(
      expect.objectContaining({ state: 'absent', reversed_by_staff_account_id: 'staff-1' }),
    );
  });

  it('treats undoing a never-marked person as already absent, not as an error', async () => {
    // A double-tap on Undo must not read as a failure to the volunteer.
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({ event_arrivals: { data: null, error: null } });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await expect(service.undoArrival(REQ, 'never-marked')).resolves.toEqual(
      expect.objectContaining({ state: 'absent' }),
    );
  });
});

describe('CheckinService.redeemPass — the QR fast lane', () => {
  const PERSON = {
    id: 'p1',
    given_name: 'Marie',
    family_name: 'Dubois',
    club_id: 'c1',
    global_person_id: 'g1',
    clubs: { name: 'Club de Lyon', logo_url: null },
    global_persons: { photo_url: 'https://example.test/marie.jpg' },
  };

  it('gates on the checkin role like every other desk route', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({
      event_arrivals: { data: { person_id: 'p1', state: 'present', via: 'qr' }, error: null },
      persons: { data: [PERSON], error: null },
    });
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble('p1') as never,
    );

    await service.redeemPass(REQ, 'a'.repeat(43));

    expect(staff.asked[0]).toEqual(['checkin']);
  });

  it('refuses a scoring account — the UI not linking there is not a gate', async () => {
    const staff = staffDouble('scoring');
    const supabase = mockSupabase({});
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble('p1') as never,
    );

    await expect(service.redeemPass(REQ, 'a'.repeat(43))).rejects.toThrow(
      /cannot use this surface/i,
    );
  });

  it('resolves the token INSIDE this session event, never globally', async () => {
    const staff = staffDouble('checkin');
    const pass = passDouble('p1');
    const supabase = mockSupabase({
      event_arrivals: { data: { person_id: 'p1', state: 'present', via: 'qr' }, error: null },
      persons: { data: [PERSON], error: null },
    });
    const service = new CheckinService(supabase as never, staff.service as never, pass as never);

    await service.redeemPass(REQ, 'tok');

    // Without the event argument a pass from last month's event would resolve
    // to a person this desk then fails to mark.
    expect(pass.resolve).toHaveBeenCalledWith('tok', 'event-1');
  });

  it('records via=qr, so the two capture paths stay comparable after the event', async () => {
    const staff = staffDouble('checkin');
    const arrivals = supabaseChain({
      data: { person_id: 'p1', state: 'present', via: 'qr', marked_at: '2026-08-08T09:12:00Z' },
      error: null,
    });
    const people = supabaseChain({ data: [PERSON], error: null });
    const supabase = mockSupabase({ event_arrivals: { data: null, error: null } });
    // Between the arrival and the row: the person's Workshop bookings, for the auto ticks (540).
    const bookings = supabaseChain({ data: [], error: null });
    supabase.from
      .mockReturnValueOnce(arrivals)
      .mockReturnValueOnce(bookings)
      .mockReturnValueOnce(people);
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble('p1') as never,
    );

    await service.redeemPass(REQ, 'tok');

    expect(arrivals.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ via: 'qr', state: 'present', person_id: 'p1' }),
      { onConflict: 'event_id,person_id', ignoreDuplicates: true },
    );
  });

  it('admits the scanned person when the Event clock cannot be read: the arrival was written (547)', async () => {
    const staff = staffDouble('checkin');
    const arrivals = supabaseChain({
      data: { person_id: 'p1', state: 'present', via: 'qr', marked_at: '2026-08-08T09:12:00Z' },
      error: null,
    });
    const people = supabaseChain({ data: [PERSON], error: null });
    const supabase = mockSupabase({
      event_arrivals: { data: null, error: null },
      events: { data: null, error: { message: 'connection reset' } },
    });
    const bookings = supabaseChain({ data: [], error: null });
    supabase.from
      .mockReturnValueOnce(arrivals)
      .mockReturnValueOnce(bookings)
      .mockReturnValueOnce(people);
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble('p1') as never,
    );

    // It used to answer 400 here: the overlay said the pass bounced for someone marked present.
    await expect(service.redeemPass(REQ, 'tok')).resolves.toMatchObject({
      personId: 'p1',
      arrived: true,
      arrivedToday: true,
    });
  });

  it('returns the full desk row so the overlay shows the face it just admitted', async () => {
    const staff = staffDouble('checkin');
    const arrivals = supabaseChain({
      data: { person_id: 'p1', state: 'present', via: 'qr', marked_at: '2026-08-08T09:12:00Z' },
      error: null,
    });
    const people = supabaseChain({ data: [PERSON], error: null });
    const supabase = mockSupabase({ event_arrivals: { data: null, error: null } });
    const bookings = supabaseChain({ data: [], error: null });
    supabase.from
      .mockReturnValueOnce(arrivals)
      .mockReturnValueOnce(bookings)
      .mockReturnValueOnce(people);
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble('p1') as never,
    );

    await expect(service.redeemPass(REQ, 'tok')).resolves.toEqual({
      personId: 'p1',
      givenName: 'Marie',
      familyName: 'Dubois',
      clubName: 'Club de Lyon',
      clubLogoUrl: null,
      photoUrl: 'https://example.test/marie.jpg',
      arrived: true,
      arrivedAt: '2026-08-08T09:12:00Z',
      // The canned arrival is from 8 August, not today on the Event's clock (547).
      arrivedToday: false,
      via: 'qr',
      // The QR overlay shows a face and a club, never a schedule — so the fast
      // lane does not pay for the two-hop next-bout query the desk list runs.
      next: null,
    });
  });

  it('propagates an unrecognised token rather than marking someone', async () => {
    const staff = staffDouble('checkin');
    const supabase = mockSupabase({});
    const service = new CheckinService(
      supabase as never,
      staff.service as never,
      passDouble() as never,
    );

    await expect(service.redeemPass(REQ, 'garbage')).rejects.toThrow(/pass_not_recognized/);
  });
});
