import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ANONYMOUS_USER_ID } from '../../../common/auth/request-user';
import { failCall } from '../../../common/testing/failing-call';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../../common/testing/supabase-chain';
import { BAR_COLUMNS, BOUT_COLUMNS } from './read-plan';
import { ScheduleChangesService, TURN_MS } from './schedule-changes.service';

beforeEach(quietFailedCalls);

const ALICE = 'alice';
const bout = (id: string, scheduled_at: string): SupabaseRow => ({
  id,
  lice_id: 'lice-1',
  scheduled_at,
  planned_duration_override_minutes: null,
  pinned: false,
  phases: { tournaments: { event_id: 'event-1' } },
  'phases.tournaments.event_id': 'event-1',
});
const placeOf = (scheduled_at: string) => ({
  lice_id: 'lice-1',
  scheduled_at,
  planned_duration_override_minutes: null,
  pinned: false,
});

/** The Event with one bout at 10:00, and what is on the lists already. */
function setup(changes: SupabaseRow[] = []) {
  const bouts = [bout('a', '10:00')];
  const db = mockSupabase({
    events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
    event_programme_blocks: { rows: [] },
    matches: { rows: bouts },
    schedule_changes: { rows: changes },
  });
  const orgs = { assertOrgRole: vi.fn(async () => undefined) };
  const service = new ScheduleChangesService(db as never, orgs as never);
  const move = (to: string) => async () => {
    // The literal key is how the double filters on an embedded column.
    bouts[0]!['scheduled_at'] = to;
    return `at ${to}`;
  };
  const record = (door: () => Promise<unknown>, gesture?: string) =>
    service.record({ eventId: 'event-1', userId: ALICE, kind: 'place', gesture }, door);
  const written = () => db.writes.filter((write) => write.table === 'schedule_changes');
  return { db, orgs, service, bouts, move, record, written };
}

describe('ScheduleChangesService.record', () => {
  it('answers what the door answers, and keeps where each row was and is', async () => {
    const { db, move, record, written } = setup();
    await expect(record(move('11:00'))).resolves.toBe('at 11:00');
    expect(written()[0]).toMatchObject({
      op: 'insert',
      row: {
        event_id: 'event-1',
        user_id: ALICE,
        kind: 'place',
        gesture: null,
        bars: [],
        bouts: [{ id: 'a', from: placeOf('10:00'), to: placeOf('11:00') }],
      },
    });
    // The double ignores the columns: these are the ones that `apply_schedule_change` writes back.
    expect(selectsFor(db.from, 'event_programme_blocks')).toEqual([BAR_COLUMNS, BAR_COLUMNS]);
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(new Set([BOUT_COLUMNS]));
  });

  it('keeps nothing when the door changed nothing', async () => {
    const { record, written } = setup();
    await record(async () => undefined);
    expect(written()).toEqual([]);
  });

  it('keeps what a door moved before it failed, and the failure stays the answer', async () => {
    const { move, record, written } = setup();
    const halfway = async () => {
      await move('11:00')();
      throw new Error('half of it landed');
    };
    await expect(record(halfway)).rejects.toThrow('half of it landed');
    expect(written()[0]).toMatchObject({ op: 'insert' });
  });

  it('fails nothing when the change cannot be kept: the plan has changed by then', async () => {
    const { db, move, record } = setup();
    const failed = failCall(db.from, { table: 'schedule_changes', verb: 'insert' });
    await expect(record(move('11:00'))).resolves.toBe('at 11:00');
    expect(failed()).toBe(true);
  });

  it('opens no door when the plan could not be read first', async () => {
    const { db, record } = setup();
    failCall(db.from, { table: 'matches', verb: 'select' });
    const door = vi.fn(async () => undefined);
    await expect(record(door)).rejects.toThrow('the read of matches');
    expect(door).not.toHaveBeenCalled();
  });

  it('lets in only who may manage the Event, before any read of the plan', async () => {
    const { db, orgs, service, record } = setup();
    const door = vi.fn(async () => undefined);
    orgs.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('not a member'));
    await expect(record(door)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.record({ eventId: 'event-1', userId: ANONYMOUS_USER_ID, kind: 'place' }, door),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(door).not.toHaveBeenCalled();
    expect(selectsFor(db.from, 'matches')).toEqual([]);
  });

  it("empties Redo, and only this person's in this Event", async () => {
    const { move, record, written } = setup();
    await record(move('11:00'));
    expect(written()[1]).toMatchObject({ op: 'delete' });
    expect(written()[1]!.filters.map(({ method, args }) => [method, ...args])).toEqual([
      ['eq', 'event_id', 'event-1'],
      ['eq', 'user_id', ALICE],
      ['not', 'undone_at', 'is', null],
    ]);
  });

  it('forgets the changes past the twentieth', async () => {
    const old = Array.from({ length: 22 }, (_, i) => ({
      id: `c${i}`,
      event_id: 'event-1',
      user_id: ALICE,
      undone_at: null,
      created_at: `2026-10-01T10:${String(i).padStart(2, '0')}:00Z`,
    }));
    const { move, record, written } = setup(old);
    await record(move('11:00'));
    const last = written().at(-1)!;
    expect(last.op).toBe('delete');
    expect(last.filters[0]!.args).toEqual(['id', ['c1', 'c0']]);
  });
});

describe('one gesture that sends several requests', () => {
  const first = {
    id: 'change-1',
    event_id: 'event-1',
    user_id: ALICE,
    gesture: 'g-1',
    undone_at: null,
    bars: [],
    bouts: [{ id: 'a', from: placeOf('09:00'), to: placeOf('10:00') }],
  };

  it('is one change, from before the first to after the last', async () => {
    const { move, record, written } = setup([{ ...first }]);
    await record(move('11:00'), 'g-1');
    expect(written()).toHaveLength(1);
    expect(written()[0]).toMatchObject({
      op: 'update',
      row: { bouts: [{ id: 'a', from: placeOf('09:00'), to: placeOf('11:00') }] },
    });
  });

  it('is no change at all when it ends where it began', async () => {
    const { move, record, written } = setup([{ ...first }]);
    await record(move('09:00'), 'g-1');
    expect(written().map((write) => write.op)).toEqual(['delete']);
  });

  it.each([
    ['another gesture', { ...first, gesture: 'g-0' }],
    ["another person's", { ...first, user_id: 'bob' }],
    ['one undone already', { ...first, undone_at: '2026-10-01T10:00:00Z' }],
  ])('never joins %s', async (_, other) => {
    const { move, record, written } = setup([other]);
    await record(move('11:00'), 'g-1');
    expect(written()[0]).toMatchObject({ op: 'insert', row: { gesture: 'g-1' } });
  });
});

describe('two doors of one Event at once', () => {
  it('run one after the other, so no change holds a row of the other', async () => {
    const { service, bouts, written } = setup();
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const alice = service.record({ eventId: 'event-1', userId: ALICE, kind: 'place' }, async () => {
      await held;
      bouts[0]!['scheduled_at'] = '11:00';
    });
    const bobDoor = vi.fn(async () => {
      bouts[0]!['scheduled_at'] = '12:00';
    });
    const bob = service.record({ eventId: 'event-1', userId: 'bob', kind: 'place' }, bobDoor);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(bobDoor).not.toHaveBeenCalled();
    release();
    await Promise.all([alice, bob]);
    const kept = written().filter((write) => write.op === 'insert');
    expect(kept.map((write) => write.row)).toMatchObject([
      { user_id: ALICE, bouts: [{ from: placeOf('10:00'), to: placeOf('11:00') }] },
      { user_id: 'bob', bouts: [{ from: placeOf('11:00'), to: placeOf('12:00') }] },
    ]);
  });

  it('a door that never ends does not close the plan: the next one waits a minute, then runs', async () => {
    vi.useFakeTimers();
    try {
      const { move, record } = setup();
      void record(() => new Promise(() => {}));
      const next = record(move('11:00'));
      const ran = vi.fn();
      void next.then(ran);
      await vi.advanceTimersByTimeAsync(TURN_MS - 1);
      expect(ran).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(next).resolves.toBe('at 11:00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('the minute is counted from the start of each door, not from its place in the queue', async () => {
    vi.useFakeTimers();
    try {
      const { record } = setup();
      const wait = (ms: number) => () => new Promise((resolve) => setTimeout(resolve, ms));
      void record(() => new Promise(() => {}));
      void record(wait(30_000));
      const third = vi.fn(async () => undefined);
      void record(third);
      // The second starts after a minute and takes half of one: the third never runs beside it.
      await vi.advanceTimersByTimeAsync(TURN_MS + 29_000);
      expect(third).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(third).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('a door that fails does not stop the next one', async () => {
    const { move, record } = setup();
    const failing = record(async () => {
      throw new Error('refused');
    });
    const next = record(move('11:00'));
    await expect(failing).rejects.toThrow('refused');
    await expect(next).resolves.toBe('at 11:00');
  });
});
