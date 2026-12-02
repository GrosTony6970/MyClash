import { describe, expect, it, vi } from 'vitest';
import { MeEventsService } from './me-events.service';

/**
 * Thenable query chain: every builder method returns the same object, which
 * also resolves (await) — and via `.maybeSingle()` — to the given result. This
 * mirrors how listMyEvents' fetchers await `from(...).select(...).eq/in(...)`
 * directly (and resolveGlobalPersonId awaits `.maybeSingle()`). Mirrors
 * me-events.workshop-history.test. The explicit type breaks the self-ref cycle.
 */
type Chain = Promise<unknown> & Record<string, ReturnType<typeof vi.fn>>;
function q(result: unknown): Chain {
  const promise = Promise.resolve(result) as Chain;
  // `is`, `gt` and `limit`: the paged reads, her team rows among them (`boutsFoughtBy`).
  for (const m of [
    'select',
    'eq',
    'in',
    'neq',
    'is',
    'order',
    'or',
    'gt',
    'limit',
    'maybeSingle',
  ]) {
    promise[m] = vi.fn(() => promise);
  }
  return promise;
}

const EVENT = (over: Record<string, unknown> = {}) => ({
  id: 'e-1',
  slug: 'fosse-2027',
  name: 'Fosse aux Lions 2027',
  start_date: '2026-06-01',
  end_date: '2026-06-02',
  status: 'published',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  ...over,
});

/** A signed-in caller with no staff session. */
const READER = { userId: 'user-1', staff: null };

/** A claimed person tying the user to event e-1 (so the event is in the list). */
const CLAIMED_PERSON = { id: 'p-1', event_id: 'e-1', events: EVENT() };

function buildService(opts: {
  persons?: unknown[];
  globalPerson?: { id: string } | null;
  eventInstructors?: unknown[];
  workshopInstructors?: unknown[];
}) {
  const supabase = {
    service: {
      from: vi.fn((table: string) => {
        switch (table) {
          case 'persons':
            return q({ data: opts.persons ?? [CLAIMED_PERSON], error: null });
          case 'global_persons':
            return q({
              data: 'globalPerson' in opts ? opts.globalPerson : { id: 'gp-1' },
              error: null,
            });
          case 'event_instructors':
            return q({ data: opts.eventInstructors ?? [], error: null });
          case 'workshop_instructors':
            return q({ data: opts.workshopInstructors ?? [], error: null });
          case 'events':
            // The visibility read (ruling 164): published, so nobody is asked for membership.
            return q({
              data: [EVENT(), EVENT({ id: 'e-club', event_kind: 'club' })].map((event) => ({
                ...event,
                organization_id: 'org-1',
              })),
              error: null,
            });
          default:
            // referee_assignments, workshop_enrollments, registrations,
            // tournaments, matches, pool_members — all irrelevant here.
            return q({ data: [], error: null });
        }
      }),
    },
  };
  return new MeEventsService(supabase as never, {} as never, {} as never);
}

describe('MeEventsService.listMyEvents — isInstructor', () => {
  it('sets isInstructor when the user is on the event instructor roster', async () => {
    const service = buildService({ eventInstructors: [{ events: EVENT() }] });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    expect(events[0]!.roles.isInstructor).toBe(true);
  });

  it('sets isInstructor when the user leads a workshop at the event', async () => {
    const service = buildService({
      persons: [], // no claimed person — the event comes solely from the workshop lead
      workshopInstructors: [{ workshops: { event_id: 'e-1', events: EVENT() } }],
    });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    expect(events[0]!.roles).toMatchObject({
      isInstructor: true,
      isCompetitor: false,
      isReferee: false,
      isWorkshopParticipant: false,
    });
  });

  it('gives one teaching row per session taught, in start order', async () => {
    const service = buildService({
      persons: [],
      workshopInstructors: [
        {
          workshops: {
            id: 'w-1',
            slug: 'intro-longsword',
            title: 'Intro to Longsword',
            event_id: 'e-1',
            events: EVENT(),
            // One-to-many since 0257: an array, in no order PostgREST promises.
            workshop_sessions: [
              {
                id: 's-sun',
                starts_at: '2026-06-02T09:00:00Z',
                ends_at: '2026-06-02T10:30:00Z',
                location_label: 'Lice 1',
                // Struck through on the overview, not dropped (526).
                status: 'cancelled',
              },
              {
                id: 's-sat',
                starts_at: '2026-06-01T09:00:00Z',
                ends_at: '2026-06-01T10:30:00Z',
                location_label: 'Lice 3',
              },
            ],
          },
        },
      ],
    });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    const workshop = {
      workshopId: 'w-1',
      workshopSlug: 'intro-longsword',
      workshopName: 'Intro to Longsword',
    };
    expect(events[0]!.workshopsTeaching).toEqual([
      {
        ...workshop,
        sessionId: 's-sat',
        sessionStart: '2026-06-01T09:00:00Z',
        sessionEnd: '2026-06-01T10:30:00Z',
        location: 'Lice 3',
        sessionCancelled: false,
      },
      {
        ...workshop,
        sessionId: 's-sun',
        sessionStart: '2026-06-02T09:00:00Z',
        sessionEnd: '2026-06-02T10:30:00Z',
        location: 'Lice 1',
        sessionCancelled: true,
      },
    ]);
  });

  it('reads every session of a taught Workshop with its time and place', async () => {
    const service = buildService({ persons: [] });
    await service.listMyEvents(READER);
    const from = (
      service as unknown as { supabase: { service: { from: ReturnType<typeof vi.fn> } } }
    ).supabase.service.from;
    const chain = from.mock.results[
      from.mock.calls.findIndex(([table]) => table === 'workshop_instructors')
    ]!.value as Chain;
    const select = String(chain['select']!.mock.calls[0]![0]).replace(/\s+/g, ' ');
    expect(select).toContain(
      'workshop_sessions ( id, starts_at, ends_at, location_label, status )',
    );
  });

  it('keeps a taught Workshop with no session yet as one row with no time', async () => {
    const service = buildService({
      persons: [],
      workshopInstructors: [
        {
          workshops: {
            id: 'w-2',
            slug: 'tbd',
            title: 'To be placed',
            event_id: 'e-1',
            events: EVENT(),
            workshop_sessions: [],
          },
        },
      ],
    });
    const events = await service.listMyEvents(READER);
    expect(events[0]!.workshopsTeaching).toEqual([
      {
        workshopId: 'w-2',
        sessionId: null,
        workshopSlug: 'tbd',
        workshopName: 'To be placed',
        sessionStart: null,
        sessionEnd: null,
        location: null,
        sessionCancelled: false,
      },
    ]);
  });

  it('leaves workshopsTeaching empty for a roster-only instructor (no workshop)', async () => {
    const service = buildService({
      persons: [],
      eventInstructors: [{ events: EVENT() }],
    });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    expect(events[0]!.roles.isInstructor).toBe(true);
    expect(events[0]!.workshopsTeaching).toEqual([]);
  });

  it('leaves isInstructor false when the user has no instructor role at the event', async () => {
    const service = buildService({}); // claimed person only, no instructor rows
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    expect(events[0]!.roles.isInstructor).toBe(false);
  });

  it('does not crash (isInstructor false) when the user has no global person', async () => {
    const service = buildService({ globalPerson: null, eventInstructors: [{ events: EVENT() }] });
    const events = await service.listMyEvents(READER);
    // event still present via the claimed person; instructor sources are skipped
    expect(events).toHaveLength(1);
    expect(events[0]!.roles.isInstructor).toBe(false);
  });

  it('drops instructor rows belonging to test events', async () => {
    const service = buildService({
      persons: [],
      eventInstructors: [{ events: EVENT({ id: 'e-test', event_kind: 'test' }) }],
    });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(0);
  });

  // The inverse of the test above, and the assertion that proves the
  // visibility/statistics split actually split: a club event is unrated
  // everywhere (career, league, group cards) yet must still appear in the
  // personal space of someone who took part in it.
  it('KEEPS club events — they are unrated, not hidden', async () => {
    const service = buildService({
      persons: [
        { id: 'p-club', event_id: 'e-club', events: EVENT({ id: 'e-club', event_kind: 'club' }) },
      ],
    });
    const events = await service.listMyEvents(READER);
    expect(events).toHaveLength(1);
    expect(events[0]!.event.id).toBe('e-club');
    // …and the kind rides along so the UI can tag it.
    expect(events[0]!.event.kind).toBe('club');
  });

  it('tags standard events with their kind too', async () => {
    const service = buildService({ persons: [CLAIMED_PERSON] });
    const events = await service.listMyEvents(READER);
    expect(events[0]!.event.kind).toBe('standard');
  });
});

describe('MeEventsService.getInstructorWorkshops — sessions', () => {
  it('lists every session of a taught Workshop in start order', async () => {
    const session = (id: string, startsAt: string | null) => ({
      id,
      starts_at: startsAt,
      ends_at: null,
      status: 'scheduled',
      location_label: null,
    });
    const service = buildService({
      workshopInstructors: [
        {
          workshops: {
            id: 'w-1',
            slug: 'intro',
            title: 'Intro',
            events: EVENT(),
            workshop_sessions: [
              session('s-none', null),
              session('s-sun', '2026-06-02T09:00:00Z'),
              session('s-sat', '2026-06-01T09:00:00Z'),
            ],
          },
        },
      ],
    });
    const groups = await service.getInstructorWorkshops('user-1');
    expect(groups[0]!.workshops[0]!.sessions.map((s) => s.id)).toEqual([
      's-sat',
      's-sun',
      's-none',
    ]);
    // The caller's own line on each Workshop: where they write their details (2.6b, 558).
    expect(groups[0]!.myGlobalPersonId).toBe('gp-1');
  });

  it('carries the two short texts the instructor edits, read from their columns (557)', async () => {
    const service = buildService({
      workshopInstructors: [
        {
          workshops: {
            id: 'w-1',
            slug: 'intro',
            title: 'Intro',
            short_description: 'First steps',
            prerequisites: 'Bring a mask',
            waitlist_enabled: true,
            events: EVENT(),
            workshop_sessions: [],
          },
        },
      ],
    });
    const groups = await service.getInstructorWorkshops('user-1');

    // …and the waiting-list switch, which the instructor flips beside them (0280).
    expect(groups[0]!.workshops[0]).toMatchObject({
      shortDescription: 'First steps',
      prerequisites: 'Bring a mask',
      waitlistEnabled: true,
    });
    // The double ignores projections: the SELECT itself names the column.
    const from = (
      service as unknown as { supabase: { service: { from: ReturnType<typeof vi.fn> } } }
    ).supabase.service.from;
    const selects = from.mock.calls.flatMap(([table], index) =>
      table === 'workshop_instructors'
        ? (from.mock.results[index]!.value as Chain).select!.mock.calls.map((args) =>
            String(args[0]),
          )
        : [],
    );
    expect(selects.join('\n')).toMatch(/short_description, prerequisites, description_md/);
    expect(selects.join('\n')).toMatch(/capacity, waitlist_enabled,/);
  });
});
