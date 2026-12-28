import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The public Workshop grid shows every session (slice 2.1, ruling 515). "Longsword basics" runs
 * Saturday in the Main hall and Sunday in a room the grid does not show. The grid read only the
 * first session: Sunday was neither drawn nor listed, and a Sunday-only day had no tab.
 */
vi.mock('../../../_lib/event-or-not-found', () => ({
  eventOrNotFound: vi.fn(async () => ({
    timezone: 'Europe/Paris',
    startDate: '2027-06-05',
    endDate: '2027-06-05',
  })),
}));
const workshops = vi.fn();
vi.mock('../../../home/_lib/public-event-data', () => ({
  fetchWorkshops: () => workshops(),
  fetchVenues: async () => [
    { id: 'v-hall', name: 'Main hall', hosts_workshop: true, venue_areas: [] },
  ],
  fetchWorkshopBreaks: async () => [],
}));

const hoursSheet = vi.fn();
vi.mock('../../_lib/fetch-day-hours', () => ({ fetchDayHours: () => hoursSheet() }));

const { loadWorkshopSchedule } = await import('./workshop-grid-data');

const session = (
  id: string,
  startsAt: string | null,
  venueId: string | null,
  status = 'scheduled',
) => ({
  id,
  startsAt,
  endsAt: null,
  venueId,
  areaId: null,
  status,
  capacity: 12,
  confirmedCount: 0,
});
const workshop = (id: string, sessions: ReturnType<typeof session>[]) => ({
  id,
  slug: id,
  title: id,
  category: null,
  level: null,
  capacity: 12,
  color: null,
  coverImageUrl: null,
  durationMinutes: 60,
  instructors: [],
  sessions,
});

beforeEach(() => {
  workshops.mockReset();
  hoursSheet.mockReset().mockResolvedValue(null);
});

describe('the public Workshop grid, a Workshop with several sessions', () => {
  it('draws each placed session, gives its day a tab, and lists each it cannot place', async () => {
    workshops.mockResolvedValue([
      workshop('longsword', [
        session('s-saturday', '2027-06-05T08:00:00.000Z', 'v-hall'),
        // Sunday is outside the Event's dates: its day is added at the end.
        session('s-sunday', '2027-06-06T08:00:00.000Z', 'v-hall'),
        session('s-elsewhere', '2027-06-06T12:00:00.000Z', 'v-gone'),
        session('s-untimed', null, 'v-hall'),
      ]),
      workshop('dagger', []),
    ]);

    const data = await loadWorkshopSchedule('fal', 'https://api.test');

    expect(data.days.map((d) => d.dayKey)).toEqual(['2027-06-05', '2027-06-06']);
    expect(data.blocks.map((b) => [b.sessionId, b.dayIndex])).toEqual([
      ['s-saturday', 0],
      ['s-sunday', 1],
    ]);
    expect(data.unplaced.map((u) => u.key)).toEqual(['s-elsewhere']);
    expect(data.undated.map((u) => u.key)).toEqual(['dagger', 's-untimed']);
  });

  it('keeps a cancelled session on the grid and in its lists, marked (ruling 526)', async () => {
    workshops.mockResolvedValue([
      workshop('longsword', [
        session('s-saturday', '2027-06-05T08:00:00.000Z', 'v-hall', 'cancelled'),
        session('s-elsewhere', '2027-06-05T12:00:00.000Z', 'v-gone', 'cancelled'),
        session('s-sunday', '2027-06-05T14:00:00.000Z', 'v-hall'),
      ]),
    ]);

    const data = await loadWorkshopSchedule('fal', 'https://api.test');

    // Live first: Tab reaches the left card first (ruling 552).
    expect(data.blocks.map((b) => [b.sessionId, b.cancelled])).toEqual([
      ['s-sunday', false],
      ['s-saturday', true],
    ]);
    expect(data.unplaced.map((u) => [u.key, u.cancelled])).toEqual([['s-elsewhere', true]]);
  });

  it('puts a live and a cancelled card of one room and hour side by side, on their day only (552)', async () => {
    workshops.mockResolvedValue([
      // Saturday 10:00 in the hall: Longsword cancelled, Dagger took the room.
      workshop('longsword', [
        session('s-longsword', '2027-06-05T08:00:00.000Z', 'v-hall', 'cancelled'),
      ]),
      workshop('dagger', [session('s-dagger', '2027-06-05T08:00:00.000Z', 'v-hall')]),
      // Sunday 10:00 in the hall: Rapier, live, beside nothing cancelled that day.
      workshop('rapier', [session('s-rapier', '2027-06-06T08:00:00.000Z', 'v-hall')]),
    ]);

    const data = await loadWorkshopSchedule('fal', 'https://api.test');

    expect(data.blocks.map((b) => [b.sessionId, b.dayIndex, b.lane])).toEqual([
      ['s-dagger', 0, 'start'],
      ['s-longsword', 0, 'end'],
      ['s-rapier', 1, null],
    ]);
  });
});

describe('the hours of each day on the public Workshop grid (ruling 1878)', () => {
  it('open and close its axis, and a session outside them makes that day longer', async () => {
    workshops.mockResolvedValue([
      workshop('longsword', [
        // 10:00 on Saturday, then 09:00 on Sunday, in Paris.
        session('s-saturday', '2027-06-05T08:00:00.000Z', 'v-hall'),
        session('s-sunday', '2027-06-06T07:00:00.000Z', 'v-hall'),
      ]),
    ]);
    hoursSheet.mockResolvedValue({
      dayStartTime: '10:00',
      dayEndTime: '18:00',
      dayHours: [{ dayIndex: 1, end: '12:00' }],
    });

    const data = await loadWorkshopSchedule('fal', 'https://api.test');

    expect(data.days.map(({ startHour, endSlot }) => [startHour, endSlot])).toEqual([
      [10, 96],
      [9, 36],
    ]);
    expect(data.blocks.map((b) => [b.sessionId, b.startSlot])).toEqual([
      ['s-saturday', 0],
      ['s-sunday', 0],
    ]);
  });

  it('are not opened earlier by a session the grid does not draw', async () => {
    workshops.mockResolvedValue([
      workshop('longsword', [
        // 07:00 in Paris, in a room that is not on the grid.
        session('s-elsewhere', '2027-06-05T05:00:00.000Z', 'v-gone'),
        session('s-saturday', '2027-06-05T08:00:00.000Z', 'v-hall'),
      ]),
    ]);
    const { days, unplaced } = await loadWorkshopSchedule('fal', 'https://api.test');
    expect(days[0]!.startHour).toBe(8);
    expect(unplaced.map((u) => u.key)).toEqual(['s-elsewhere']);
  });

  it('are 08:00 to 20:00 until they can be read', async () => {
    workshops.mockResolvedValue([
      workshop('longsword', [session('s-saturday', '2027-06-05T08:00:00.000Z', 'v-hall')]),
    ]);
    const { days } = await loadWorkshopSchedule('fal', 'https://api.test');
    expect(days).toMatchObject([{ startHour: 8, endSlot: 144 }]);
  });
});
