/**
 * A workshop session's venue and area must be the Event's club's own
 * (operator ruling 80).
 *
 * Until 2026-09-23 an edit wrote `venue_id` and `area_id` unchecked, although
 * creating a session checked the venue. A workshop lead of Club A could point a
 * session at Club B's venue, and the Event's public venue list then showed Club
 * B's address, areas and pistes. An area sent without a venue was only checked
 * to exist, on create as on edit.
 *
 * Driven through the real service over seeded tables.
 */
import { BadRequestException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { WorkshopsService } from './workshops.service';

const EVENT_A = '11111111-1111-4111-8111-111111111111';
const WORKSHOP_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION = '33333333-3333-4333-8333-333333333333';
const BARE_SESSION = '44444444-4444-4444-8444-444444444444';
const NEW_SESSION = '55555555-5555-4555-8555-555555555555';
const LEAD = 'u-lead-a';

let db: ReturnType<typeof mockSupabase>;
let service: WorkshopsService;
let scheduler: {
  scheduleWorkshopSessionStarting: ReturnType<typeof vi.fn>;
  scheduleWorkshopMoved: ReturnType<typeof vi.fn>;
};

const SESSIONS = [
  { id: SESSION, workshop_id: WORKSHOP_A, venue_id: 'venue-a1', area_id: 'area-a1' },
  { id: BARE_SESSION, workshop_id: WORKSHOP_A, venue_id: null, area_id: null },
];

const EVENT = {
  id: EVENT_A,
  organization_id: 'org-a',
  status: 'published',
  start_date: '2026-07-04',
  timezone: 'UTC',
};

/** `sessions` are the seeded rows; an insert reads back its own row, stamped with a new id. */
function build(
  sessions: Record<string, unknown>[] = SESSIONS,
  config_json: Record<string, unknown> = {},
) {
  db = mockSupabase({
    events: { rows: [EVENT] },
    event_programme_configs: { rows: [{ event_id: EVENT_A, config_json }] },
    workshops: { rows: [{ id: WORKSHOP_A, event_id: EVENT_A }] },
    workshop_sessions: { rows: sessions, returning: { id: NEW_SESSION } },
    venues: {
      rows: [
        { id: 'venue-a1', organization_id: 'org-a' },
        { id: 'venue-a2', organization_id: 'org-a' },
        { id: 'venue-b', organization_id: 'org-b' },
      ],
    },
    venue_areas: {
      rows: [
        { id: 'area-a1', venue_id: 'venue-a1' },
        { id: 'area-a2', venue_id: 'venue-a2' },
        { id: 'area-b', venue_id: 'venue-b' },
      ],
    },
    organization_members: {
      rows: [{ organization_id: 'org-a', user_id: LEAD, role: 'workshop_lead' }],
    },
  });
  const supabase = { service: db.service };
  scheduler = {
    scheduleWorkshopSessionStarting: vi.fn(async () => undefined),
    scheduleWorkshopMoved: vi.fn(async () => undefined),
  };
  const follows = { scheduleWorkshopStarting: vi.fn(async () => undefined) };
  service = new WorkshopsService(
    supabase as never,
    scheduler as never,
    {} as never,
    new OrganizationsService(supabase as never),
    {} as never,
    follows as never,
  );
}

beforeEach(() => build());

const sessionWrites = () => writesTo(db, 'workshop_sessions');

async function refused(write: Promise<unknown>) {
  await expect(write).rejects.toBeInstanceOf(BadRequestException);
  expect(sessionWrites()).toEqual([]);
}

describe('a session that would end before it starts', () => {
  const at = (time: string) => `2027-06-05T${time}:00.000Z`;

  it('is refused when it is made and when it is moved, before any write', async () => {
    for (const endTime of [at('13:00'), at('14:00')]) {
      const times = { startTime: at('14:00'), endTime };
      await refused(service.createSession(WORKSHOP_A, times, LEAD));
      await refused(service.updateSession(SESSION, times, LEAD));
    }
  });

  it('is judged with the stored time when a move names one of the two', async () => {
    build([{ ...SESSIONS[0], starts_at: at('10:00'), ends_at: at('11:00') }]);
    await refused(service.updateSession(SESSION, { startTime: at('12:00') }, LEAD));
    await refused(service.updateSession(SESSION, { endTime: at('09:00') }, LEAD));
    await service.updateSession(SESSION, { endTime: at('12:00') }, LEAD);
    expect(sessionWrites()).toHaveLength(1);
  });

  it('does not stop a write that names no time: an old one can still be cancelled', async () => {
    build([{ ...SESSIONS[0], starts_at: at('14:00'), ends_at: at('13:00') }]);
    await service.updateSession(SESSION, { venueId: 'venue-a2', areaId: null }, LEAD);
    expect(sessionWrites()).toHaveLength(1);
  });
});

describe('editing a session (ruling 80)', () => {
  it("refuses another club's venue, before writing", async () => {
    await refused(service.updateSession(SESSION, { venueId: 'venue-b' }, LEAD));
  });

  it('refuses a venue that does not exist', async () => {
    await refused(service.updateSession(SESSION, { venueId: 'venue-none' }, LEAD));
  });

  it("refuses an area sent alone that is not in the session's venue", async () => {
    await refused(service.updateSession(SESSION, { areaId: 'area-b' }, LEAD));
    await refused(service.updateSession(SESSION, { areaId: 'area-a2' }, LEAD));
  });

  it('refuses an area of another club on a session with no venue', async () => {
    await refused(service.updateSession(BARE_SESSION, { areaId: 'area-b' }, LEAD));
  });

  it("refuses an area of another club while clearing the session's venue", async () => {
    await refused(service.updateSession(SESSION, { venueId: null, areaId: 'area-b' }, LEAD));
  });

  it("refuses a club's own venue with an area of another venue", async () => {
    await refused(service.updateSession(SESSION, { venueId: 'venue-a2', areaId: 'area-b' }, LEAD));
  });

  it("moves the session to another of the club's venues and areas", async () => {
    await service.updateSession(SESSION, { venueId: 'venue-a2', areaId: 'area-a2' }, LEAD);
    expect(sessionWrites().map((write) => write.row)).toEqual([
      { venue_id: 'venue-a2', area_id: 'area-a2' },
    ]);
  });

  it("takes one of the club's areas on a session with no venue, and clears a venue", async () => {
    await service.updateSession(BARE_SESSION, { areaId: 'area-a1' }, LEAD);
    await service.updateSession(SESSION, { venueId: null, areaId: null }, LEAD);
    // A cleared venue is not the stored one: the area answers to the club alone.
    await service.updateSession(SESSION, { venueId: null, areaId: 'area-a2' }, LEAD);
    expect(sessionWrites().map((write) => write.row)).toEqual([
      { area_id: 'area-a1' },
      { venue_id: null, area_id: null },
      { venue_id: null, area_id: 'area-a2' },
    ]);
  });

  it('reads no venue for an edit that does not move the session', async () => {
    await service.updateSession(SESSION, { location: 'Hall 2' }, LEAD);
    expect(selectsFor(db.from, 'venues')).toEqual([]);
    expect(selectsFor(db.from, 'venue_areas')).toEqual([]);
  });

  it('reads each deciding column', async () => {
    await service.updateSession(SESSION, { areaId: 'area-a1' }, LEAD);
    expect(selectsFor(db.from, 'venue_areas')).toEqual(['venue_id']);
    expect(selectsFor(db.from, 'workshop_sessions')).toContain('venue_id');
    await service.updateSession(SESSION, { venueId: 'venue-a1' }, LEAD);
    expect(selectsFor(db.from, 'venues')).toEqual(['organization_id']);
  });
});

describe('a session outside the hours of its day (ruling 1878)', () => {
  const evening = { startTime: '2026-07-04T18:30:00Z', endTime: '2026-07-04T19:30:00Z' };
  const refused = {
    response: { code: 'outside_day_hours', thing: { kind: 'session' }, hold: { end: '20:00' } },
  };

  it('is neither made nor moved there', async () => {
    build([{ ...SESSIONS[0], starts_at: '2026-07-04T10:00:00Z', ends_at: '2026-07-04T11:00:00Z' }]);
    await expect(service.createSession(WORKSHOP_A, evening, LEAD)).rejects.toMatchObject(refused);
    // One of the two alone, judged with the stored other.
    const longer = { endTime: evening.endTime };
    db.writes.length = 0;
    await expect(service.updateSession(SESSION, longer, LEAD)).rejects.toMatchObject(refused);
    expect(db.writes).toEqual([]);
  });
});

describe('a session of the evening, or taken back', () => {
  it('ends after midnight on a day open to midnight', async () => {
    build(SESSIONS, { dayEndTime: '23:59' });
    const night = { startTime: '2026-07-04T23:00:00Z', endTime: '2026-07-05T00:30:00Z' };
    await service.createSession(WORKSHOP_A, night, LEAD);
    expect(sessionWrites()).toHaveLength(1);
  });

  it('is judged again when it comes back from "cancelled"', async () => {
    build([
      {
        ...SESSIONS[0],
        status: 'cancelled',
        starts_at: '2026-07-04T18:30:00Z',
        ends_at: '2026-07-04T19:30:00Z',
      },
    ]);
    await expect(
      service.updateSession(SESSION, { status: 'scheduled' }, LEAD),
    ).rejects.toMatchObject({ response: { code: 'outside_day_hours' } });
  });
});

describe('a session left outside by hours cut since', () => {
  it('still changes its place: its times are sent with it, unchanged', async () => {
    build([
      {
        ...SESSIONS[0],
        starts_at: '2026-07-04T18:30:00+00:00',
        ends_at: '2026-07-04T19:30:00+00:00',
      },
    ]);
    const sent = {
      startTime: '2026-07-04T18:30:00.000Z',
      endTime: '2026-07-04T19:30:00.000Z',
      venueId: 'venue-a2',
      areaId: null,
    };
    await service.updateSession(SESSION, sent, LEAD);
    expect(sessionWrites()).toHaveLength(1);
  });
});

describe('creating a session (ruling 80)', () => {
  beforeEach(() => build([SESSIONS[0]!]));

  it('refuses an area of another club sent without a venue, before writing', async () => {
    await refused(
      service.createSession(
        WORKSHOP_A,
        { startTime: '2026-10-01T10:00:00Z', endTime: '2026-10-01T11:00:00Z', areaId: 'area-b' },
        LEAD,
      ),
    );
  });

  it("takes one of the club's areas sent without a venue", async () => {
    await service.createSession(
      WORKSHOP_A,
      { startTime: '2026-10-01T10:00:00Z', endTime: '2026-10-01T11:00:00Z', areaId: 'area-a1' },
      LEAD,
    );
    expect(sessionWrites()).toHaveLength(1);
  });
});

/**
 * A Workshop runs several sessions (0257, ruling 515). The create used to upsert on the
 * Workshop, so a second session replaced the first.
 */
describe('creating a session adds one (ruling 515)', () => {
  const PLACE = { startTime: '2026-10-02T14:00:00Z', endTime: '2026-10-02T15:00:00Z' };

  it('inserts a new session beside the one the Workshop has, and reads back its id', async () => {
    const created = await service.createSession(
      WORKSHOP_A,
      { ...PLACE, venueId: 'venue-a1' },
      LEAD,
    );
    expect(sessionWrites().map((write) => write.op)).toEqual(['insert']);
    expect(sessionWrites()[0]!.row).toMatchObject({
      workshop_id: WORKSHOP_A,
      starts_at: PLACE.startTime,
    });
    expect((created as { id: string }).id).toBe(NEW_SESSION);
    expect(scheduler.scheduleWorkshopSessionStarting).toHaveBeenCalledWith(NEW_SESSION);
  });

  it('reads no place of a session before it adds one: only the insert reads back', async () => {
    await service.createSession(WORKSHOP_A, { ...PLACE, venueId: 'venue-a1' }, LEAD);
    expect(selectsFor(db.from, 'workshop_sessions')).toEqual(['*']);
  });
});

/**
 * A move tells the people booked, once the moves stop (operator ruling, 2026-11-09): the service
 * hands the scheduler where the session was; `workshop-move-notice.test.ts` holds the rest.
 */
describe('a moved session queues its notice', () => {
  const WHERE_IT_WAS = { startsAt: null, endsAt: null, venueId: 'venue-a1', areaId: 'area-a1' };
  const PLACE = { startTime: '2026-10-01T10:00:00Z', endTime: '2026-10-01T11:00:00Z' };

  it('an edit hands over where the session was', async () => {
    await service.updateSession(SESSION, { venueId: 'venue-a2', areaId: 'area-a2' }, LEAD);
    expect(scheduler.scheduleWorkshopMoved.mock.calls).toEqual([[SESSION, WHERE_IT_WAS]]);
    // The double ignores the projection: only this holds the columns `before` is read from.
    expect(selectsFor(db.from, 'workshop_sessions')).toContain(
      'starts_at, ends_at, venue_id, area_id',
    );
  });

  it('a new session is no move', async () => {
    await service.createSession(WORKSHOP_A, { ...PLACE, venueId: 'venue-a1' }, LEAD);
    expect(scheduler.scheduleWorkshopMoved).not.toHaveBeenCalled();
  });

  it('a cancel sends the cancel notice, not a move', async () => {
    const cancelled = vi.fn(async () => undefined);
    service = new WorkshopsService(
      { service: db.service } as never,
      scheduler as never,
      { workshopCancelled: cancelled } as never,
      new OrganizationsService({ service: db.service } as never),
      {} as never,
      { scheduleWorkshopStarting: vi.fn(async () => undefined) } as never,
    );
    await service.updateSession(SESSION, { status: 'cancelled' }, LEAD);
    expect(cancelled).toHaveBeenCalledWith(SESSION);
    expect(scheduler.scheduleWorkshopMoved).not.toHaveBeenCalled();
  });

  it('keeps the move when the notice cannot be queued, and says so in the log', async () => {
    scheduler.scheduleWorkshopMoved.mockRejectedValueOnce(new Error('queue down'));
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await expect(
      service.updateSession(SESSION, { venueId: 'venue-a2', areaId: 'area-a2' }, LEAD),
    ).resolves.toBeDefined();
    expect(warn).toHaveBeenCalledWith(`Moved notice of session ${SESSION} not queued: queue down`);
  });
});
