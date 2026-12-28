/**
 * `recapReady` on each Event of `GET me/events` (ruling 1907): the Recap tab and the banner. The sidebar and
 * each page of the personal space read that list, so what this costs is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, queriedTables } from '../../common/testing/supabase-chain';
import { RecapPartsService } from '../recap/recap-parts.service';
import type { EventRow } from '../recap/recap-parts';
import {
  dutyRow,
  entry,
  eventRow,
  onlySelected,
  OPEN,
  openTables,
  session,
  teaches,
  tournament,
  workshop,
} from '../recap/recap.fixtures';
import { withRecapReady } from './me-event-recap';
import type { MyEvent } from './me-events.service';

const reported = vi.hoisted(() => vi.fn());
vi.mock('../../common/observability/sentry', () => ({ captureApiException: reported }));

const EVENING = new Date('2026-12-26T19:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: EVENING });
  reported.mockClear();
  quietFailedCalls();
});
afterEach(() => vi.useRealTimers());

const listed = (event: EventRow): MyEvent =>
  ({
    event: {
      id: event.id,
      status: event.status,
      startDate: event.start_date,
      endDate: event.end_date,
      timezone: event.timezone,
    },
  }) as unknown as MyEvent;

function world(events: EventRow[] = [eventRow()]) {
  const tables = openTables();
  tables.events.rows = events;
  tables.persons.rows = events.map(({ id }) => ({
    id: id === OPEN ? 'p-lea' : `p-${id}`,
    event_id: id,
    claimed_by_user_id: 'u-lea',
  }));
  const db = mockSupabase(tables);
  onlySelected(db.from);
  const service = new RecapPartsService(db as never);
  /** How many requests one more look at the list makes. */
  const costOf = async (look: () => Promise<unknown>) => {
    const before = db.from.mock.calls.length;
    await look();
    return db.from.mock.calls.length - before;
  };
  const ask = async (now = new Date()) => {
    const list = await withRecapReady(service, events.map(listed), 'u-lea', now);
    return Object.fromEntries(list.map((one) => [one.event.id, one.recapReady]));
  };
  const askedEvents = () => filtersFor(db.from, 'events', 'in').map(([, ids]) => ids);
  return { db, tables, ask, askedEvents, costOf };
}

describe('withRecapReady', () => {
  it('is true once what she did is over, and keeps each Event as it was', async () => {
    const { db } = world();
    const events = [listed(eventRow())];
    const service = new RecapPartsService(db as never);
    expect(await withRecapReady(service, events, 'u-lea', EVENING)).toEqual([
      { ...events[0], recapReady: true },
    ]);
  });

  it('is false while a Tournament she fights in still runs', async () => {
    const { tables, ask } = world();
    tables.registrations.rows = [entry('checked_in', tournament('t-longsword', 'running')).entry];
    expect(await ask()).toEqual({ [OPEN]: false });
  });

  it('a read that fails is reported and gives false: the list itself never fails', async () => {
    const { db, ask } = world();
    const made = failCall(db.from, { table: 'registrations', verb: 'select' });
    expect(await ask()).toEqual({ [OPEN]: false });
    expect(made()).toBe(true);
    expect(reported).toHaveBeenCalledTimes(1);
    const [error, context] = reported.mock.calls[0] as [Error, unknown];
    expect(error.message).toContain('whether a recap is ready');
    expect(error.message).toContain('the read of registrations');
    expect(context).toEqual({ door: 'me/events' });
    // Not kept: the next page asks again.
    expect(await ask()).toEqual({ [OPEN]: true });
  });

  describe('a read that hangs', () => {
    /** The database answers the seeded rows when `answer` is called, and not before. */
    function hanging() {
      const { db, ask, costOf } = world();
      const from = db.from.getMockImplementation()!;
      let answer = (): void => undefined;
      const held = new Promise<void>((resolve) => (answer = resolve));
      db.from.mockImplementation((table) => {
        const chain = from(table);
        const { then } = chain;
        chain.then = ((resolve, reject) =>
          held.then(() => then.call(chain, resolve, reject))) as typeof chain.then;
        return chain;
      });
      return { ask, costOf, answer: () => answer() };
    }

    it('is waited for ten seconds: then the list answers false, and it is reported once', async () => {
      const { ask } = hanging();
      const settled = vi.fn();
      const list = ask().then(settled);
      await vi.advanceTimersByTimeAsync(9_999);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await list;
      expect(settled).toHaveBeenCalledWith({ [OPEN]: false });
      expect(reported).toHaveBeenCalledTimes(1);
      const [error, context] = reported.mock.calls[0] as [Error, unknown];
      expect(error.message).toContain('whether a recap is ready (BoundedCallTimeout)');
      expect(context).toEqual({ door: 'me/events' });
    });

    it('its late answer is kept: the next page has the tab, and asks nothing', async () => {
      const { ask, costOf, answer } = hanging();
      const list = ask();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await list).toEqual({ [OPEN]: false });
      answer();
      await vi.advanceTimersByTimeAsync(0);
      expect(await costOf(async () => expect(await ask()).toEqual({ [OPEN]: true }))).toBe(0);
    });

    it('its late failure reaches nobody', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      let fail = (_: Error): void => undefined;
      const parts = { partsOfUser: () => new Promise((_, reject) => (fail = reject)) };
      const list = withRecapReady(parts as never, [listed(eventRow())], 'u-lea', EVENING);
      await vi.advanceTimersByTimeAsync(10_000);
      expect((await list)[0]?.recapReady).toBe(false);
      fail(new Error('lost, long after'));
      vi.useRealTimers();
      // Node tells of an unhandled rejection after the turn it was made in.
      await new Promise((done) => setTimeout(done, 5));
      process.off('unhandledRejection', unhandled);
      expect(unhandled).not.toHaveBeenCalled();
      expect(reported).toHaveBeenCalledTimes(1);
    });

    it('an answer in time leaves no timer behind', async () => {
      const { ask } = world();
      expect(await ask()).toEqual({ [OPEN]: true });
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  it('an Event is asked from 00:00 of its first day, on its own clock', async () => {
    const { db, ask, askedEvents } = world([eventRow({ timezone: 'America/New_York' })]);
    expect(await ask(new Date('2026-12-26T04:59:00Z'))).toEqual({ [OPEN]: false });
    expect(db.from).not.toHaveBeenCalled();
    await ask(new Date('2026-12-26T05:00:00Z'));
    expect(new Set(askedEvents().flat())).toEqual(new Set([OPEN]));
  });

  it.each(['completed', 'archived'])(
    'the part of a %s Event is read again after ten minutes',
    async (status) => {
      const { db, ask } = world([eventRow({ status })]);
      expect(await ask()).toEqual({ [OPEN]: true });
      const once = db.from.mock.calls.length;
      vi.advanceTimersByTime(10 * 60_000 - 1);
      expect(await ask()).toEqual({ [OPEN]: true });
      expect(db.from.mock.calls).toHaveLength(once);
      vi.advanceTimersByTime(1);
      await ask();
      expect(db.from.mock.calls).toHaveLength(2 * once);
    },
  );

  it('somebody who claims a profile after the Event has the tab one minute later', async () => {
    const { tables, ask } = world([eventRow({ status: 'completed' })]);
    const claimed = [tables.persons.rows, tables.global_persons.rows];
    [tables.persons.rows, tables.global_persons.rows] = [[], []];
    expect(await ask()).toEqual({ [OPEN]: false });
    [tables.persons.rows, tables.global_persons.rows] = claimed as [never, never];
    vi.advanceTimersByTime(60_000 - 1);
    expect(await ask()).toEqual({ [OPEN]: false });
    vi.advanceTimersByTime(1);
    expect(await ask()).toEqual({ [OPEN]: true });
  });

  it('what is kept is of one account', async () => {
    const { db, ask } = world([eventRow({ status: 'completed' })]);
    await ask();
    const service = new RecapPartsService(db as never);
    const events = [listed(eventRow({ status: 'completed' }))];
    const readyFor = async (userId: string) =>
      (await withRecapReady(service, events, userId, new Date()))[0]?.recapReady;
    expect([await readyFor('u-lea'), await readyFor('u-paul')]).toEqual([true, false]);
  });

  it('the part of a running Event is read again after one minute', async () => {
    const { ask, costOf } = world();
    const once = await costOf(ask);
    vi.advanceTimersByTime(60_000 - 1);
    expect(await costOf(ask)).toBe(0);
    vi.advanceTimersByTime(1);
    expect(await costOf(ask)).toBe(once);
  });

  it('an Event that ends is read at once: its minute is not waited for', async () => {
    const events = [eventRow()];
    const { tables, ask } = world(events);
    tables.registrations.rows = [
      entry('checked_in', tournament('t-longsword', 'running'), []).entry,
    ];
    expect(await ask()).toEqual({ [OPEN]: false });
    events[0] = eventRow({ status: 'completed' });
    expect(await ask()).toEqual({ [OPEN]: true });
  });
});

describe('what it costs GET me/events', () => {
  const THREE = [
    eventRow(),
    eventRow({ id: 'e-spring', status: 'completed' }),
    eventRow({ id: 'e-summer', status: 'archived' }),
  ];

  /** What the reads by profile and of the Workshops are made for, and what they are not made for. */
  const OTHERS = ['referee_assignments', 'workshop_enrollments', 'workshop_instructors'];

  it('one round of reads for three Events, whatever she did there; then none for a minute, then the running one alone', async () => {
    const { db, tables, ask, askedEvents, costOf } = world(THREE);
    tables.referee_assignments.rows.push(dutyRow('d-spring', 'gp-lea', { event_id: 'e-spring' }));
    // A recap is ready at each Event that has ended: only such a part is kept ten minutes.
    for (const event of THREE.slice(1))
      tables.workshop_instructors.rows.push(
        teaches([session(`s-${event.id}`)], workshop(`w-${event.id}`, {}, event)),
      );
    expect(await ask()).toEqual({ [OPEN]: true, 'e-spring': true, 'e-summer': true });
    const perTable: Record<string, number> = {};
    for (const table of queriedTables(db.from)) perTable[table] = (perTable[table] ?? 0) + 1;
    // Each read that finds rows asks twice: a paged read ends on an empty page.
    expect(perTable).toEqual({
      persons: 2,
      global_persons: 2,
      events: 2,
      registrations: 2,
      team_slots: 2,
      teams: 2,
      // Her entry's bouts, her team's (twice: who fought them, then how they ended), her crew's.
      matches: 8,
      match_lineups: 1,
      exchanges: 1,
      // Her duties, then every duty on that bout, and on its piste.
      referee_assignments: 5,
      // Her seats, then the ticks of their sessions.
      workshop_enrollments: 3,
      workshop_instructors: 2,
    });
    expect(db.from).toHaveBeenCalledTimes(32);
    expect(new Set(askedEvents().flat())).toEqual(new Set([OPEN, 'e-spring', 'e-summer']));

    expect(await costOf(ask)).toBe(0);
    vi.advanceTimersByTime(60_000);
    db.from.mockClear();
    await ask();
    expect(new Set(askedEvents().flat())).toEqual(new Set([OPEN]));
  });

  it('while her own Tournament runs: her duties and her Workshops are not read, they change nothing', async () => {
    const { db, tables, ask, costOf } = world();
    const running = tournament('t-longsword', 'running');
    tables.registrations.rows = [{ ...entry('checked_in', running).entry, id: 'r-lea' }];
    expect(await costOf(ask)).toBe(20);
    expect(queriedTables(db.from).filter((table) => OTHERS.includes(table))).toEqual([]);
    expect(await costOf(ask)).toBe(0);
  });

  it('of two Events, only the one whose Tournament runs is spared', async () => {
    const night = eventRow({ id: 'e-spring', status: 'completed' });
    const { db, tables, ask } = world([eventRow(), night]);
    const running = tournament('t-longsword', 'running');
    tables.registrations.rows = [entry('checked_in', running).entry];
    tables.workshop_instructors.rows = [
      teaches([session('s-spring')], workshop('w-spring', {}, night)),
    ];
    expect(await ask()).toEqual({ [OPEN]: false, 'e-spring': true });
    // The duties of the spared Event are not asked for.
    const events = filtersFor(db.from, 'referee_assignments', 'in').filter(
      ([column]) => column === 'event_id',
    );
    expect(events).toEqual([['event_id', ['e-spring']]]);
  });

  it('for somebody with nothing at these Events, eleven requests', async () => {
    const { db, tables, ask } = world(THREE);
    for (const table of [
      'registrations',
      'team_slots',
      'referee_assignments',
      'workshop_enrollments',
      'workshop_instructors',
    ] as const)
      tables[table].rows = [];
    expect(await ask()).toEqual({ [OPEN]: false, 'e-spring': false, 'e-summer': false });
    expect(db.from).toHaveBeenCalledTimes(11);
  });
});
