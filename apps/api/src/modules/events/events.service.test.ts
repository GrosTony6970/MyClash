import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EventsService } from './events.service';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import { photoToken } from '../photos/photo-token';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { readWorkshopTotals } from './workshop-totals';
import { selectsFor, supabaseFrom, type SupabaseRow } from '../../common/testing/supabase-chain';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// The length helper has reads of its own and its own test. Mocked so the
// routed `from()` doubles below serve only this service's reads; an empty
// batch resolves to an empty map, as the helper does without reading.
vi.mock('../schedule/match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));
const resolveMatchLengthsMock = vi.mocked(resolveMatchLengths);

// The Workshop totals have reads of their own and their own test (`workshop-totals.test.ts`).
// Mocked so the ordered `from()` doubles below serve only the Tournament reads.
const { WORKSHOP_TOTALS } = vi.hoisted(() => ({
  WORKSHOP_TOTALS: { workshops: 3, sessions: 4, seatsTaken: 34, seats: 60, waitlisted: 2 },
}));
vi.mock('./workshop-totals', () => ({
  readWorkshopTotals: vi.fn(() => Promise.resolve(WORKSHOP_TOTALS)),
}));

const fromMock = vi.fn();

/**
 * Stands in for the caller these public resolvers now take. Every fixture below
 * is a published event, so the gate returns on status and never invokes this —
 * the gate's own behaviour lives in common/auth/event-authz.test.ts.
 */
const CALLER = () => Promise.resolve('user-1');
/** The same caller as a public read's reader, as the guard resolves it. */
const MEMBER = { userId: 'user-1', staff: null };
/** No token at all — what an anonymous public read resolves to. */
const ANON = () => Promise.resolve(ANONYMOUS_USER_ID);

/**
 * The row the visibility gate reads before any event-scoped list. Published, so
 * the gate returns on status without touching the caller.
 */
function publishedEventChain(make: (r: unknown) => { maybeSingle: ReturnType<typeof vi.fn> }) {
  const chain = make({ data: { status: 'published', organization_id: 'org-1' }, error: null });
  chain.maybeSingle = vi
    .fn()
    .mockResolvedValue({ data: { status: 'published', organization_id: 'org-1' }, error: null });
  return chain;
}
const assertOrgRole = vi.fn();

function makeChain(result: unknown) {
  const chain = {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    neq: vi.fn(),
    order: vi.fn(),
    delete: vi.fn(),
    insert: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  chain.select.mockReturnValue(chain);
  chain.eq.mockReturnValue(chain);
  chain.in.mockReturnValue(chain);
  chain.neq.mockReturnValue(chain);
  chain.order.mockReturnValue(chain);
  chain.delete.mockReturnValue(chain);
  chain.insert.mockReturnValue(chain);
  return chain;
}

function makeAwaitableChain(result: unknown) {
  const promise = Promise.resolve(result);
  const chain = Object.assign(promise, {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    neq: vi.fn(),
    order: vi.fn(),
    is: vi.fn(),
    or: vi.fn(),
    limit: vi.fn(),
    lt: vi.fn(),
    lte: vi.fn(),
    gt: vi.fn(),
    gte: vi.fn(),
    ilike: vi.fn(),
    maybeSingle: vi.fn().mockResolvedValue(result),
  });
  for (const key of [
    'select',
    'eq',
    'in',
    'neq',
    'order',
    'is',
    'or',
    'limit',
    'lt',
    'lte',
    'gt',
    'gte',
    'ilike',
  ]) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }
  return chain;
}

// Awaitable AND chainable AND terminable (maybeSingle/single/delete) — resolves
// to `result` however the query ends. Handy for multi-query flows like the
// ordered event teardown.
function makeFullChain(result: unknown) {
  const chain = Object.assign(Promise.resolve(result), {}) as Record<
    string,
    ReturnType<typeof vi.fn>
  > &
    Promise<unknown>;
  for (const key of [
    'select',
    'eq',
    'in',
    'neq',
    'order',
    'is',
    'or',
    'limit',
    'lt',
    'delete',
    'insert',
  ]) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }
  (chain as unknown as Record<string, unknown>)['maybeSingle'] = vi.fn().mockResolvedValue(result);
  (chain as unknown as Record<string, unknown>)['single'] = vi.fn().mockResolvedValue(result);
  return chain as unknown as Record<string, ReturnType<typeof vi.fn>>;
}

// The public read-paths now resolve a ruleset label (resolveRulesetLabel →
// custom_rulesets) and disclose any mid-event re-pin (loadRulesetRepins →
// tournament_ruleset_repins) as order-independent SIDE lookups. Threading them
// through each test's carefully-sequenced mockReturnValueOnce queue is brittle:
// a single misaligned/overflowing query throws mid-test, and vi.clearAllMocks()
// clears call history but NOT the pending once-queue, so the leftover chains
// corrupt every downstream test. These tables carry no fixture in the read-path
// tests, so we intercept them by NAME and answer "nothing custom" (→ built-in
// label, no re-pin) while the real business queries drain from an ordered queue.
const RULESET_RESOLUTION_TABLES = new Set([
  'custom_rulesets',
  'custom_ruleset_versions',
  'penalty_rulesets',
  'tournament_ruleset_repins',
]);

// A supabase.from() dispatcher: business queries come off `queue` in order
// (preserving each test's sequenced returns), ruleset-resolution lookups are
// answered by name so adding/removing a side-query never shifts the queue.
function dispatchWithRulesetResolution(queue: unknown[]) {
  return (table: string): unknown => {
    if (RULESET_RESOLUTION_TABLES.has(table)) return makeFullChain({ data: null, error: null });
    return queue.shift() ?? makeAwaitableChain({ data: [], error: null });
  };
}

describe('EventsService', () => {
  let service: EventsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );
  });

  describe('publishEvent — announce exactly once', () => {
    const EVENT = { id: 'event-1', organization_id: 'org-1', status: 'draft' };

    /**
     * Name-dispatched, because publishEvent's shape depends on whether the
     * compare-and-set matched: a first publish issues ONE events update, a
     * republish issues two. An ordered queue would desync between the cases.
     */
    function mockPublish(casReturnsRow: boolean) {
      const organizerPublishedEvent = vi.fn().mockResolvedValue(undefined);
      const eventsChain = makeFullChain({ data: EVENT, error: null });
      // makeFullChain has no `update` — publishEvent is the first test here to
      // need one.
      eventsChain['update'] = vi.fn().mockReturnValue(eventsChain);
      // getEventById → the CAS update → (republish only) the plain update.
      eventsChain['maybeSingle']!.mockResolvedValueOnce({
        data: EVENT,
        error: null,
      }).mockResolvedValueOnce({ data: casReturnsRow ? EVENT : null, error: null });
      eventsChain['single']!.mockResolvedValue({ data: EVENT, error: null });
      fromMock.mockImplementation(() => eventsChain);

      const svc = new EventsService(
        { service: { from: fromMock } } as never,
        { assertOrgRole } as never,
        { organizerPublishedEvent } as never,
        createRulesetRegistry(),
      );
      return { svc, organizerPublishedEvent, eventsChain };
    }

    it('announces to followers on the first publish', async () => {
      const { svc, organizerPublishedEvent, eventsChain } = mockPublish(true);

      await svc.publishEvent('event-1', 'user-1');

      // The guard is the `.is('first_published_at', null)` predicate — only a
      // row that has never been published matches, so this fires once ever.
      expect(eventsChain['is']!).toHaveBeenCalledWith('first_published_at', null);
      expect(organizerPublishedEvent).toHaveBeenCalledWith('event-1');
    });

    it('does NOT announce on a republish', async () => {
      // The CAS matched nothing, meaning first_published_at was already set.
      // Re-spamming every follower because an operator unpublished and
      // republished is the whole failure this guard exists to prevent.
      const { svc, organizerPublishedEvent } = mockPublish(false);

      await svc.publishEvent('event-1', 'user-1');

      expect(organizerPublishedEvent).not.toHaveBeenCalled();
    });

    it('still publishes when the announcement throws', async () => {
      // The operator pressed publish and the event IS published. Losing the
      // announcement is a far smaller harm than a 500 that reads as failure.
      const { svc, organizerPublishedEvent } = mockPublish(true);
      organizerPublishedEvent.mockRejectedValue(new Error('redis down'));

      await expect(svc.publishEvent('event-1', 'user-1')).resolves.toMatchObject({
        id: 'event-1',
      });
    });
  });

  it('hard deletes an event after org admin authorization', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    // No tournaments → no recorded result to look for.
    const tournamentsChain = makeChain({ data: [], error: null });
    // No Workshop → no instructor photo to delete first.
    const workshopsChain = makeAwaitableChain({ data: [], error: null });
    const deleteChain = makeChain({ data: null, error: null });
    fromMock
      .mockReturnValueOnce(eventChain)
      .mockReturnValueOnce(tournamentsChain)
      .mockReturnValueOnce(workshopsChain)
      .mockReturnValueOnce(deleteChain);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).resolves.toEqual({
      deleted: true,
      id: 'event-1',
    });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(deleteChain.delete).toHaveBeenCalled();
    expect(deleteChain.eq).toHaveBeenCalledWith('id', 'event-1');
  });

  it('hard delete refuses when the event has recorded match results', async () => {
    const byTable: Record<string, unknown> = {
      events: makeFullChain({
        data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
        error: null,
      }),
      tournaments: makeFullChain({ data: [{ id: 't1' }], error: null }),
      phases: makeFullChain({ data: [{ id: 'p1' }], error: null }),
      matches: makeFullChain({ count: 1, error: null }), // one match past 'scheduled'
    };
    fromMock.mockImplementation((table: string) => byTable[table]);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('hard delete counts every bout out of the schedule, a voided one included: it still holds its exchanges', async () => {
    const byTable: Record<string, ReturnType<typeof makeFullChain>> = {
      events: makeFullChain({
        data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
        error: null,
      }),
      tournaments: makeFullChain({ data: [{ id: 't1' }], error: null }),
      phases: makeFullChain({ data: [{ id: 'p1' }], error: null }),
      matches: makeFullChain({ count: 1, error: null }), // a bout fought, then voided
    };
    fromMock.mockImplementation((table: string) => byTable[table]);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
    // Any bout out of the schedule, as the rules lock asks it (`tournamentClockOf`).
    expect(byTable['matches']!['neq']).toHaveBeenCalledWith('status', 'scheduled');
    expect(byTable['matches']!['in']).not.toHaveBeenCalledWith('status', expect.anything());
  });

  it.each([
    [
      'its Tournaments',
      { tournaments: { data: null, error: { message: 'connection reset' } } },
      'The Tournaments of Event event-1 were not read',
    ],
    [
      'their phases',
      { phases: { data: null, error: { message: 'connection reset' } } },
      'The phases were not read before a delete',
    ],
    [
      'their bouts',
      { matches: { count: null, error: { message: 'connection reset' } } },
      'The bouts were not counted before a delete',
    ],
  ])(
    'hard delete refuses when %s cannot be read: read as none, the results went with it',
    async (_what, failing, words) => {
      const results: Record<string, unknown> = {
        events: { data: { id: 'event-1', organization_id: 'org-1', status: 'draft' }, error: null },
        tournaments: { data: [{ id: 't1' }], error: null },
        phases: { data: [{ id: 'p1' }], error: null },
        matches: { count: 0, error: null },
        ...failing,
      };
      const byTable = Object.fromEntries(
        Object.entries(results).map(([table, result]) => [table, makeFullChain(result)]),
      );
      fromMock.mockImplementation(
        (table: string) => byTable[table] ?? makeFullChain({ data: null, error: null }),
      );
      assertOrgRole.mockResolvedValue(undefined);

      await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(words);
    },
  );

  // The cascade deletes the bouts, forfeits, registrations and referees whatever order its triggers
  // fire in (0237): the API deletes only the Event, and deletes nothing below it by hand.
  const DEPENDANTS = ['referee_assignments', 'match_forfeits', 'matches', 'registrations'] as const;
  const dependantChains = () =>
    Object.fromEntries(
      DEPENDANTS.map((table) => [table, makeFullChain({ count: 0, data: [], error: null })]),
    );
  // The read before the delete filters on the same id: only an `eq` made AFTER `delete` is its.
  const deleteFilteredOn = (chain: ReturnType<typeof makeFullChain>, id: string) => {
    const deletedAt = chain['delete']!.mock.invocationCallOrder[0] ?? Infinity;
    const eq = chain['eq']!.mock;
    return eq.calls.some(
      (args, i) => args[0] === 'id' && args[1] === id && eq.invocationCallOrder[i]! > deletedAt,
    );
  };

  it('hard delete leaves the dependants to the database: it deletes only the Event', async () => {
    const eventsChain = makeFullChain({
      data: { id: 'event-marker-7', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    const dependants = dependantChains();
    const byTable: Record<string, unknown> = {
      events: eventsChain,
      tournaments: makeFullChain({ data: [{ id: 't1' }], error: null }),
      phases: makeFullChain({ data: [{ id: 'p1' }], error: null }),
      pools: makeFullChain({ data: [{ id: 'pool1' }], error: null }),
      workshops: makeFullChain({ data: [], error: null }),
      ...dependants,
    };
    fromMock.mockImplementation((table: string) => byTable[table]);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.deleteEvent('event-marker-7', 'hard', 'user-1')).resolves.toEqual({
      deleted: true,
      id: 'event-marker-7',
    });
    expect(eventsChain['delete']).toHaveBeenCalledTimes(1);
    expect(deleteFilteredOn(eventsChain, 'event-marker-7')).toBe(true);
    for (const table of DEPENDANTS) expect(dependants[table]!['delete']).not.toHaveBeenCalled();
  });

  it("hard delete deletes its Workshops' instructor photos first, or nothing would name them (3.6)", async () => {
    const eventsChain = makeFullChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    const workshopsChain = makeFullChain({ data: [{ id: 'w-1' }], error: null });
    const linesChain = makeFullChain({ data: [{ id: 'wi-1' }], error: null });
    const byTable: Record<string, unknown> = {
      events: eventsChain,
      tournaments: makeFullChain({ data: [], error: null }),
      workshops: workshopsChain,
      workshop_instructors: linesChain,
    };
    fromMock.mockImplementation((table: string) => byTable[table]);
    assertOrgRole.mockResolvedValue(undefined);
    const bucket = {
      list: vi.fn().mockResolvedValue({ data: [{ name: 'photo-1.jpg' }], error: null }),
      remove: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    service = new EventsService(
      { service: { from: fromMock, storage: { from: vi.fn(() => bucket) } } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );

    await service.deleteEvent('event-1', 'hard', 'user-1');

    expect(workshopsChain['eq']).toHaveBeenCalledWith('event_id', 'event-1');
    expect(linesChain['eq']).toHaveBeenCalledWith('workshop_id', 'w-1');
    expect(bucket.remove).toHaveBeenCalledWith(['workshop_instructors/wi-1/photo-1.jpg']);
    expect(bucket.remove.mock.invocationCallOrder[0]).toBeLessThan(
      eventsChain['delete']!.mock.invocationCallOrder[0]!,
    );
  });

  it('deleteTournament leaves the dependants to the database: it deletes only the Tournament', async () => {
    const tournamentsChain = makeFullChain({
      data: { event_id: 'event-1', status: 'draft' },
      error: null,
    });
    const dependants = dependantChains();
    const byTable: Record<string, unknown> = {
      tournaments: tournamentsChain,
      phases: makeFullChain({ data: [{ id: 'p1' }], error: null }),
      pools: makeFullChain({ data: [{ id: 'pool1' }], error: null }),
      events: makeFullChain({ data: { id: 'event-1', organization_id: 'org-1' }, error: null }),
      ...dependants,
    };
    fromMock.mockImplementation((table: string) => byTable[table]);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.deleteTournament('tourn-marker-3', 'user-1')).resolves.toEqual({
      id: 'tourn-marker-3',
    });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(tournamentsChain['delete']).toHaveBeenCalledTimes(1);
    expect(deleteFilteredOn(tournamentsChain, 'tourn-marker-3')).toBe(true);
    for (const table of DEPENDANTS) expect(dependants[table]!['delete']).not.toHaveBeenCalled();
  });

  it('refuses event delete without explicit hard mode', async () => {
    await expect(service.deleteEvent('event-1', undefined, 'user-1')).rejects.toThrow(
      BadRequestException,
    );
  });

  it('keeps org authorization failures fatal during hard delete', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);
    assertOrgRole.mockRejectedValue(new ForbiddenException('Requires admin role or higher'));

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('returns event dashboard stats with tournament, fighter, referee, and club counts', async () => {
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
      undefined,
      {} as never,
    );
    fromMock
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'event-1',
            organization_id: 'org-1',
            status: 'published',
            name: 'FAL',
            slug: 'fal',
            start_date: '2026-06-01',
            end_date: '2026-06-02',
            city: 'Lyon',
            country: 'FR',
            event_kind: 'test',
          },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            {
              id: 'tournament-1',
              slug: 'longsword',
              name: 'Longsword',
              status: 'draft',
              color: 'amber',
              ruleset_code: 'TF_v1',
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            { tournament_id: 'tournament-1', person_id: 'person-1', status: 'registered' },
            { tournament_id: 'tournament-1', person_id: 'person-2', status: 'withdrawn' },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            {
              id: 'person-1',
              given_name: 'Ada',
              family_name: 'Blade',
              email: 'ada@example.test',
              club_id: 'club-1',
              claim_status: 'claimed',
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [{ person_id: 'ref-1' }, { person_id: 'ref-1' }, { person_id: 'ref-2' }],
          error: null,
        }),
      )
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      // NEW: getPhasesForTournaments — empty in this fixture so no pools
      // count query follows. Per-tournament poolCount=0, bracketSize=null.
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);

    await expect(service.getEventDashboardStats('event-1', 'user-1')).resolves.toMatchObject({
      // The overview card says a TEST Event is hidden from the public (old-code review E1).
      event: { status: 'published', eventKind: 'test' },
      totals: {
        tournaments: 1,
        registeredFighters: 1,
        uniqueFighters: 1,
        uniqueReferees: 2,
        clubsRepresented: 1,
      },
      tournaments: [
        {
          id: 'tournament-1',
          entrantCount: 1,
          assignedRefereeCount: 0,
          color: 'amber',
          rulesetCode: 'TF_v1',
          poolCount: 0,
          bracketSize: null,
          eliminationType: null,
        },
      ],
      workshops: WORKSHOP_TOTALS,
    });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'scorekeeper');
    expect(vi.mocked(readWorkshopTotals)).toHaveBeenCalledWith({ from: fromMock }, 'event-1');
    // The mock answers whatever it holds: the read itself must ask for the kind.
    const eventRead = fromMock.mock.results[0]!.value as { select: ReturnType<typeof vi.fn> };
    expect(eventRead.select).toHaveBeenCalledWith(expect.stringContaining('event_kind'));
  });

  it('getEventUniqueParticipantCounts dedupes fighters by global identity + distinct qualified referees', async () => {
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
      undefined,
      {} as never,
    );
    fromMock
      // getEventTournaments
      .mockReturnValueOnce(
        makeAwaitableChain({ data: [{ id: 'tournament-1' }, { id: 'tournament-2' }], error: null }),
      )
      // getRegistrationsForTournaments — one human (global g-1) registered in
      // both tournaments via two person rows, person-2 once, person-3 withdrawn.
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            { tournament_id: 'tournament-1', person_id: 'person-1', status: 'registered' },
            { tournament_id: 'tournament-2', person_id: 'person-1b', status: 'registered' },
            { tournament_id: 'tournament-1', person_id: 'person-2', status: 'registered' },
            { tournament_id: 'tournament-1', person_id: 'person-3', status: 'withdrawn' },
          ],
          error: null,
        }),
      )
      // getEventPersons — person-1 and person-1b share global_person_id g-1.
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            { id: 'person-1', global_person_id: 'g-1' },
            { id: 'person-1b', global_person_id: 'g-1' },
            { id: 'person-2', global_person_id: null },
            { id: 'person-3', global_person_id: 'g-3' },
          ],
          error: null,
        }),
      )
      // getRefereeQualificationPersons — ref-1 qualified for two roles, ref-2 one.
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [{ person_id: 'ref-1' }, { person_id: 'ref-1' }, { person_id: 'ref-2' }],
          error: null,
        }),
      );

    await expect(service.getEventUniqueParticipantCounts('event-1')).resolves.toEqual({
      uniqueFighters: 2, // {g-1, person-2}; person-3 withdrawn is excluded
      uniqueReferees: 2, // {ref-1, ref-2}
    });
  });

  it('exposes per-tournament max_participants / max_waitlist + waitlistedCount + event totals', async () => {
    // New dashboard cards (Participants, Waitlist) need cap fields on
    // every tournament row plus null-aware sums on the totals object.
    // Tournament A has caps; Tournament B does not — total caps
    // therefore equal A's caps. The waitlisted count is filtered out
    // of the registered total.
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
      undefined,
      {} as never,
    );
    fromMock
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'event-1',
            organization_id: 'org-1',
            status: 'published',
            name: 'FAL',
            slug: 'fal',
            start_date: '2026-06-01',
            end_date: '2026-06-02',
            city: 'Lyon',
            country: 'FR',
          },
          error: null,
        }),
      )
      // getEventTournaments — two tournaments, only A has caps
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            {
              id: 'tournament-a',
              slug: 'longsword',
              name: 'Longsword',
              status: 'published',
              color: 'amber',
              ruleset_code: 'TF_v1',
              max_participants: 32,
              max_waitlist: 10,
            },
            {
              id: 'tournament-b',
              slug: 'rapier',
              name: 'Rapier',
              status: 'draft',
              color: 'rose',
              ruleset_code: 'TF_v1',
              max_participants: null,
              max_waitlist: null,
            },
          ],
          error: null,
        }),
      )
      // getRegistrationsForTournaments — A: 12 active + 2 waitlist;
      // B: 4 active, 0 waitlist. Total registered (active) = 16.
      // Total waitlisted = 2.
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            ...Array.from({ length: 12 }, (_, i) => ({
              tournament_id: 'tournament-a',
              person_id: `person-a-${i}`,
              status: 'registered',
            })),
            { tournament_id: 'tournament-a', person_id: 'person-wl-1', status: 'waitlist' },
            { tournament_id: 'tournament-a', person_id: 'person-wl-2', status: 'waitlist' },
            ...Array.from({ length: 4 }, (_, i) => ({
              tournament_id: 'tournament-b',
              person_id: `person-b-${i}`,
              status: 'registered',
            })),
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);

    const result = await service.getEventDashboardStats('event-1', 'user-1');

    expect(result.totals).toMatchObject({
      registeredFighters: 16,
      waitlistedFighters: 2,
      maxParticipants: 32, // sum of capped tournaments only (A's 32)
      maxWaitlist: 10,
    });
    expect(result.tournaments).toMatchObject([
      {
        id: 'tournament-a',
        entrantCount: 12,
        waitlistedCount: 2,
        maxParticipants: 32,
        maxWaitlist: 10,
      },
      {
        id: 'tournament-b',
        entrantCount: 4,
        waitlistedCount: 0,
        maxParticipants: null,
        maxWaitlist: null,
      },
    ]);
  });

  it('returns null for totals.maxParticipants/maxWaitlist when every tournament is uncapped', async () => {
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
      undefined,
      {} as never,
    );
    fromMock
      .mockReturnValueOnce(
        makeChain({
          data: { id: 'event-1', organization_id: 'org-1', status: 'published' },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            {
              id: 'tournament-a',
              slug: 'a',
              name: 'A',
              status: 'draft',
              color: null,
              ruleset_code: null,
              max_participants: null,
              max_waitlist: null,
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);

    const result = await service.getEventDashboardStats('event-1', 'user-1');

    expect(result.totals.maxParticipants).toBeNull();
    expect(result.totals.maxWaitlist).toBeNull();
    expect(result.totals.waitlistedFighters).toBe(0);
  });

  it('lists all clubs with selected-event fighter context', async () => {
    fromMock
      .mockReturnValueOnce(
        makeChain({
          data: { id: 'event-1', organization_id: 'org-1', status: 'published' },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            {
              id: 'person-1',
              given_name: 'Ada',
              family_name: 'Blade',
              email: 'ada@example.test',
              club_id: 'club-1',
              claim_status: 'claimed',
              global_person_id: null,
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeAwaitableChain({
          data: [
            { id: 'club-1', name: 'Lyon AMHE', abbreviation: 'LAMHE' },
            { id: 'club-2', name: 'Dijon Fencing', abbreviation: 'DFDA' },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        // global_persons.select('...').in('club_id', clubIds) — no globals
        // in this fixture, just an event-only fighter.
        makeAwaitableChain({ data: [], error: null }),
      );
    assertOrgRole.mockResolvedValue('editor');

    await expect(service.listEventClubs('event-1', { scope: 'all' }, 'user-1')).resolves.toEqual([
      expect.objectContaining({ id: 'club-1', eventFighterCount: 1 }),
      expect.objectContaining({ id: 'club-2', eventFighterCount: 0 }),
    ]);
  });

  it('listEventClubs merges global club members with event roster and flags inEvent', async () => {
    fromMock
      .mockReturnValueOnce(
        // getEventById
        makeChain({
          data: { id: 'event-1', organization_id: 'org-1', status: 'published' },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        // getEventPersons — Alice is linked to global G1; Bob is event-only.
        makeAwaitableChain({
          data: [
            {
              id: 'person-alice',
              given_name: 'Alice',
              family_name: 'A',
              email: 'alice@example.test',
              club_id: 'club-1',
              claim_status: 'claimed',
              global_person_id: 'G1',
            },
            {
              id: 'person-bob',
              given_name: 'Bob',
              family_name: 'B',
              email: 'bob@example.test',
              club_id: 'club-1',
              claim_status: 'guest_active',
              global_person_id: null,
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        // getClubsForEventScope — single club with both global + event members.
        makeAwaitableChain({
          data: [{ id: 'club-1', name: 'Lyon AMHE', abbreviation: 'LAMHE' }],
          error: null,
        }),
      )
      .mockReturnValueOnce(
        // global_persons for club-1: Alice (G1) is in the event; Carol (G2) is not.
        makeAwaitableChain({
          data: [
            {
              id: 'G1',
              club_id: 'club-1',
              given_name: 'Alice',
              family_name: 'A',
              email: 'alice@example.test',
            },
            {
              id: 'G2',
              club_id: 'club-1',
              given_name: 'Carol',
              family_name: 'C',
              email: 'carol@example.test',
            },
          ],
          error: null,
        }),
      );
    assertOrgRole.mockResolvedValue('editor');

    const result = await service.listEventClubs('event-1', { scope: 'all' }, 'user-1');

    const club = result[0] as {
      id: string;
      eventFighterCount: number;
      fighters: Array<{ id: string; inEvent: boolean; givenName: string }>;
    };
    expect(club.id).toBe('club-1');
    // eventFighterCount counts ONLY event-roster persons (preserved).
    expect(club.eventFighterCount).toBe(2);
    // Fighters list: G1 (Alice in event), G2 (Carol not in event), Bob (event-only,
    // no global link). Note: dedup means G1 appears once, not twice.
    expect(club.fighters).toEqual([
      expect.objectContaining({ id: 'G1', givenName: 'Alice', inEvent: true }),
      expect.objectContaining({ id: 'G2', givenName: 'Carol', inEvent: false }),
      expect.objectContaining({ id: 'person-bob', givenName: 'Bob', inEvent: true }),
    ]);
  });

  // ── deleteEvent lifecycle protection ─────────────────────────────────────

  it('deleteEvent throws ForbiddenException when event.status === "archived"', async () => {
    // getEventById returns an archived event
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'archived' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
    // assertOrgRole should NOT have been called — we block before auth check
    expect(assertOrgRole).not.toHaveBeenCalled();
  });

  // ── event kind: delete, resolver and league recompute ────────────────────

  /**
   * Test and club events are both disposable — a dry run and internal club
   * activity respectively. Neither ever fed rankings, so both skip the
   * recorded-results guard AND the archived → deletion-request detour that
   * protect a standard event.
   */
  describe.each(['test', 'club'] as const)('%s events hard-delete directly', (kind) => {
    it('deletes even with recorded match results', async () => {
      const eventsChain = makeFullChain({
        data: { id: 'event-1', organization_id: 'org-1', status: 'draft', event_kind: kind },
        error: null,
      });
      const byTable: Record<string, unknown> = {
        events: eventsChain,
        tournaments: makeFullChain({ data: [{ id: 't1' }], error: null }),
        phases: makeFullChain({ data: [{ id: 'p1' }], error: null }),
        pools: makeFullChain({ data: [], error: null }),
        // count: 1 = a match past 'scheduled'. This is exactly what blocks a
        // standard event ('hard delete refuses when the event has recorded
        // match results' above); an unrated kind sails through.
        matches: makeFullChain({ count: 1, data: [], error: null }),
      };
      // Fallback for unknown tables: vi.clearAllMocks() does NOT reset
      // implementations, so a map with holes would leak `undefined` into a
      // later test that out-runs its mockReturnValueOnce queue.
      fromMock.mockImplementation(
        (table: string) => byTable[table] ?? makeFullChain({ count: 0, data: [], error: null }),
      );
      assertOrgRole.mockResolvedValue(undefined);

      await expect(service.deleteEvent('event-1', 'hard', 'user-1')).resolves.toEqual({
        deleted: true,
        id: 'event-1',
      });
      expect(eventsChain['delete']).toHaveBeenCalled();
    });

    it('deletes even when archived, with no deletion request', async () => {
      const eventsChain = makeFullChain({
        data: { id: 'event-1', organization_id: 'org-1', status: 'archived', event_kind: kind },
        error: null,
      });
      const byTable: Record<string, unknown> = {
        events: eventsChain,
        tournaments: makeFullChain({ data: [], error: null }),
      };
      fromMock.mockImplementation(
        (table: string) => byTable[table] ?? makeFullChain({ count: 0, data: [], error: null }),
      );
      assertOrgRole.mockResolvedValue(undefined);

      await expect(service.deleteEvent('event-1', 'hard', 'user-1')).resolves.toEqual({
        deleted: true,
        id: 'event-1',
      });
    });
  });

  /**
   * The public resolver. A test Event does not exist as far as the public is
   * concerned, and is shown to a member of its club, as a draft is (operator
   * ruling, 2026-10-13: one rule for a hidden Event). Club events resolve
   * normally — they are fully public, they are simply never rated.
   */
  describe('getEventBySlug — public visibility by kind', () => {
    const resolve = (kind: string, caller = CALLER) => {
      fromMock.mockReturnValueOnce(
        makeChain({
          data: {
            id: 'e1',
            slug: 'club-night',
            event_kind: kind,
            status: 'published',
            organization_id: 'org-1',
          },
          error: null,
        }),
      );
      return service.getEventBySlug('club-night', caller);
    };

    it('hands the public the photo token version but never the token', async () => {
      const secret = 'test-photo-token-secret-at-least-32-characters';
      fromMock.mockReturnValueOnce(
        makeChain({
          data: {
            id: 'e1',
            slug: 'club-night',
            event_kind: 'club',
            status: 'published',
            organization_id: 'org-1',
            photo_token_version: 3,
          },
          error: null,
        }),
      );
      const body = JSON.stringify(await service.getEventBySlug('club-night', ANON));
      expect(body).toContain('"photo_token_version":3');
      expect(body).not.toContain(photoToken(secret, 'e1', 3));
    });

    it('404s a test event for an anonymous caller, and asks nobody who she is', async () => {
      const err = await resolve('test', ANON).catch((e: unknown) => e as Error);

      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('Event "club-night" not found');
      expect(assertOrgRole).not.toHaveBeenCalled();
    });

    it('404s a test event for a signed-in caller outside its club, in the same words', async () => {
      assertOrgRole.mockRejectedValueOnce(new ForbiddenException('Requires read_only role'));
      const err = await resolve('test').catch((e: unknown) => e as Error);

      expect(err).toBeInstanceOf(NotFoundException);
      expect(err.message).toBe('Event "club-night" not found');
    });

    it('resolves a test event for a member of its club', async () => {
      assertOrgRole.mockResolvedValueOnce(undefined);

      await expect(resolve('test')).resolves.toMatchObject({ id: 'e1', event_kind: 'test' });
      expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'read_only');
    });

    it('a failed read of the membership is a fault, never "not found"', async () => {
      assertOrgRole.mockRejectedValueOnce(new Error('connection lost'));

      await expect(resolve('test')).rejects.toThrow('connection lost');
    });

    it('resolves a club event', async () => {
      await expect(resolve('club')).resolves.toMatchObject({ id: 'e1', event_kind: 'club' });
    });

    it('resolves a standard event', async () => {
      await expect(resolve('standard')).resolves.toMatchObject({ id: 'e1' });
    });

    it('resolves a row with no kind at all (legacy rows stay visible)', async () => {
      fromMock.mockReturnValueOnce(makeChain({ data: { id: 'e1', slug: 'x' }, error: null }));
      await expect(service.getEventBySlug('x', CALLER)).resolves.toMatchObject({ id: 'e1' });
    });
  });

  /**
   * The second axis on the same resolver. Kind was checked; STATUS was not, so
   * an event still being built resolved for anyone — and this row is
   * `select('*')`, which is where the id that unlocks every eventId-addressed
   * read came from. Four public routes go through here, so this is the one
   * place that covers all of them.
   */
  describe('getEventBySlug — public visibility by status', () => {
    const resolve = (status: string, caller = ANON) => {
      fromMock.mockReturnValueOnce(
        makeChain({
          data: {
            id: 'e1',
            slug: 'club-night',
            event_kind: 'standard',
            status,
            organization_id: 'org-1',
          },
          error: null,
        }),
      );
      return service.getEventBySlug('club-night', caller);
    };

    it.each(['published', 'running', 'completed'])('resolves a %s event anonymously', async (s) => {
      await expect(resolve(s)).resolves.toMatchObject({ id: 'e1' });
    });

    /**
     * Archived stays public ON PURPOSE, unlike matches_select and listEvents:
     * a past event's public page is the reason to keep the event, and archiving
     * is a write lock (EventReadOnlyGuard), not a curtain.
     */
    it('resolves an archived event anonymously', async () => {
      await expect(resolve('archived')).resolves.toMatchObject({ id: 'e1' });
    });

    it('404s a draft event for an anonymous caller', async () => {
      await expect(resolve('draft')).rejects.toThrow(NotFoundException);
    });

    it('resolves a draft event for a member of the owning org', async () => {
      assertOrgRole.mockResolvedValueOnce(undefined);
      await expect(resolve('draft', CALLER)).resolves.toMatchObject({ id: 'e1' });
      expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'read_only');
    });

    /**
     * The caller parameter must stay REQUIRED. An optional one defaulting to
     * anonymous is fail-open by omission — the exact shape of the defect this
     * gate closes — and no behavioural spec can see it: every spec passes a
     * caller explicitly, so making it optional leaves this whole file green.
     * What catches it is arity. `Function.length` counts parameters before the
     * first defaulted one, so a default silently drops this to 1.
     *
     * This is not theoretical: requiring it is what turned two server-side
     * callers (event-stats, the AI tournament recap) into compiler errors. With
     * a default they would have compiled and read as anonymous, 404ing an
     * organiser on their own unpublished event.
     */
    it('keeps the caller a required parameter, not a defaulted one', () => {
      expect(EventsService.prototype.getEventBySlug.length).toBe(2);
      expect(EventsService.prototype.listTournaments.length).toBe(2);
      expect(EventsService.prototype.getPublicTournamentStandings.length).toBe(3);
      expect(EventsService.prototype.getPublicTournamentPoolsWithMatches.length).toBe(3);
    });

    /**
     * The refusal must be indistinguishable from an unknown slug, and must not
     * echo the id — that id is exactly what the gate exists to withhold.
     */
    it('refuses with the slug, never the id', async () => {
      const err = await resolve('draft').catch((e: unknown) => e as Error);

      expect(err.message).toBe('Event "club-night" not found');
      expect(err.message).not.toContain('e1');
    });
  });

  /**
   * League contributions gate on countsTowardStats, so a recompute is only
   * needed when an event crosses the rated/unrated line. computeTournament-
   * Contributions returns [] for an unrated kind, which makes
   * replaceTournamentResults delete the stored rows — self-healing both ways.
   */
  describe('updateEvent — league recompute on kind transitions', () => {
    // Ordered mocks, matching the two from() calls updateEvent makes when the
    // slug is untouched: getEventById, then the update itself. Deliberately NOT
    // mockImplementation — it survives vi.clearAllMocks() and leaks into
    // whichever later test out-runs its own queue.
    function build(previousKind: string) {
      const recomputeForEvent = vi.fn().mockResolvedValue(undefined);
      const svc = new EventsService(
        { service: { from: fromMock } } as never,
        { assertOrgRole } as never,
        {} as never,
        createRulesetRegistry(),
        { recomputeForEvent } as never,
      );
      const eventChain = makeChain({
        data: {
          id: 'event-1',
          organization_id: 'org-1',
          status: 'draft',
          event_kind: previousKind,
        },
        error: null,
      });
      const updateChain = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'event-1' }, error: null }),
      };
      fromMock.mockReturnValueOnce(eventChain).mockReturnValueOnce(updateChain);
      assertOrgRole.mockResolvedValue(undefined);
      return { svc, recomputeForEvent, updateChain };
    }

    it.each([
      ['standard', 'club'],
      ['standard', 'test'],
      ['club', 'standard'],
      ['test', 'standard'],
    ])('recomputes on %s → %s (stats eligibility changes)', async (from, to) => {
      const { svc, recomputeForEvent, updateChain } = build(from);
      await svc.updateEvent('event-1', { eventKind: to as never }, 'user-1');
      expect(updateChain.update).toHaveBeenCalledWith(expect.objectContaining({ event_kind: to }));
      expect(recomputeForEvent).toHaveBeenCalledWith('event-1');
    });

    it.each([
      ['test', 'club'],
      ['club', 'test'],
    ])('does NOT recompute on %s → %s (both unrated)', async (from, to) => {
      const { svc, recomputeForEvent } = build(from);
      await svc.updateEvent('event-1', { eventKind: to as never }, 'user-1');
      expect(recomputeForEvent).not.toHaveBeenCalled();
    });

    it('does not recompute when the kind is untouched', async () => {
      const { svc, recomputeForEvent } = build('standard');
      await svc.updateEvent('event-1', { name: 'Renamed' }, 'user-1');
      expect(recomputeForEvent).not.toHaveBeenCalled();
    });
  });

  it('a standard event is still protected when archived', async () => {
    // The counterpart to the two cases above: the guard is kind-driven, not
    // removed.
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'archived', event_kind: 'standard' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);

    await expect(service.deleteEvent('event-1', 'hard', 'user-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(assertOrgRole).not.toHaveBeenCalled();
  });

  // ── deleteTournament lifecycle protection ─────────────────────────────────
  // Each 403 names its rule by `code` (S5c): Claude's delete draft says it as a 409 of its own,
  // never as the admin bar's "only admins" (`tournament-delete-action.ts`).
  // The admin bar is asked first (`events.delete-tournament.test.ts`): the Event is read before
  // the rule.
  const PAST_PLANNING = { status: 403, response: { code: 'tournament_started' } };
  const lyonOpen = () =>
    makeChain({ data: { id: 'event-1', organization_id: 'org-1' }, error: null });

  it('deleteTournament throws ForbiddenException when status is "running"', async () => {
    const tournamentChain = makeChain({
      data: { event_id: 'event-1', status: 'running' },
      error: null,
    });
    fromMock.mockReturnValueOnce(tournamentChain).mockReturnValueOnce(lyonOpen());

    await expect(service.deleteTournament('tourn-1', 'user-1')).rejects.toMatchObject(
      PAST_PLANNING,
    );
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  it('deleteTournament throws ForbiddenException when status is "completed"', async () => {
    const tournamentChain = makeChain({
      data: { event_id: 'event-1', status: 'completed' },
      error: null,
    });
    fromMock.mockReturnValueOnce(tournamentChain).mockReturnValueOnce(lyonOpen());

    await expect(service.deleteTournament('tourn-1', 'user-1')).rejects.toMatchObject(
      PAST_PLANNING,
    );
  });

  it('deleteTournament throws ForbiddenException when status is "archived"', async () => {
    const tournamentChain = makeChain({
      data: { event_id: 'event-1', status: 'archived' },
      error: null,
    });
    fromMock.mockReturnValueOnce(tournamentChain).mockReturnValueOnce(lyonOpen());

    await expect(service.deleteTournament('tourn-1', 'user-1')).rejects.toMatchObject(
      PAST_PLANNING,
    );
  });

  it('deleteTournament throws ForbiddenException when a draft tournament has scored matches', async () => {
    // 1. Fetch tournament row (draft) — uses .maybeSingle() → makeChain
    const tournamentChain = makeChain({
      data: { event_id: 'event-1', status: 'draft' },
      error: null,
    });
    // 2. Fetch phases — service awaits the chain directly (no .maybeSingle)
    const phasesChain = makeAwaitableChain({ data: [{ id: 'phase-1' }], error: null });
    // 3. Count scored matches — service awaits the chain directly (head:true, no terminal method)
    const matchesChain = makeAwaitableChain({ count: 2, error: null });

    fromMock
      .mockReturnValueOnce(tournamentChain)
      .mockReturnValueOnce(lyonOpen())
      .mockReturnValueOnce(phasesChain)
      .mockReturnValueOnce(matchesChain);

    await expect(service.deleteTournament('tourn-1', 'user-1')).rejects.toMatchObject({
      status: 403,
      response: { code: 'tournament_has_results' },
    });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  it('submits an unverified club review request for organizer-created clubs', async () => {
    const clubs = {
      createUnverified: vi.fn().mockResolvedValue({ id: 'club-1', name: 'New Club' }),
    };
    service = new EventsService(
      { service: { from: fromMock } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
      undefined,
      clubs as never,
    );
    fromMock
      .mockReturnValueOnce(
        makeChain({
          data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
          error: null,
        }),
      )
      .mockReturnValueOnce(
        makeChain({
          data: { id: 'request-1', proposed_club_id: 'club-1', status: 'pending' },
          error: null,
        }),
      );
    assertOrgRole.mockResolvedValue(undefined);

    await expect(
      service.submitClubReviewRequest('event-1', { name: 'New Club' }, 'user-1'),
    ).resolves.toMatchObject({
      club: { id: 'club-1' },
      request: { id: 'request-1', status: 'pending' },
    });
    expect(clubs.createUnverified).toHaveBeenCalledWith({ name: 'New Club' });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  // ── R1: events-list overhaul ─────────────────────────────────────────────

  it('createEvent stamps created_by_user_id with the actor on insert', async () => {
    // 1) slug probe across clubs — no Event holds that slug
    const slugProbe = makeFullChain({ data: [], error: null });
    // 2) insert — capture payload via assertion in the .single() mock
    const insertChain = makeChain({
      data: { id: 'event-1', slug: 'fal-2026', created_by_user_id: 'user-7' },
      error: null,
    });
    fromMock.mockReturnValueOnce(slugProbe).mockReturnValueOnce(insertChain);
    assertOrgRole.mockResolvedValue(undefined);

    await service.createEvent(
      'org-1',
      {
        name: 'FAL 2026',
        slug: 'fal-2026',
        startDate: '2026-03-14',
        endDate: '2026-03-15',
      },
      'user-7',
    );

    expect(insertChain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        organization_id: 'org-1',
        slug: 'fal-2026',
        created_by_user_id: 'user-7',
      }),
    );
  });

  it('createEvent refuses an end before the start, with the sentence, and inserts nothing', async () => {
    fromMock.mockReturnValueOnce(makeFullChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);
    const dto = {
      name: 'FAL 2027',
      slug: 'fal-2027',
      startDate: '2027-03-14',
      endDate: '2027-03-13',
    };

    await expect(service.createEvent('org-1', dto, 'user-7')).rejects.toThrow(
      'The Event cannot end before it starts',
    );
    // The slug probe only: no insert reached the table.
    expect(fromMock).toHaveBeenCalledTimes(1);
  });

  it('updateEvent writes a new slug after a uniqueness probe across clubs (excluding self)', async () => {
    // 1) getEventById → current draft event
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    // 2) slug probe across clubs — no OTHER Event holds it
    const slugProbe = makeFullChain({ data: [], error: null });
    // 3) update(...).eq(...).select(...).single() → returns the updated row
    const updateChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      select: vi.fn().mockReturnThis(),
      single: vi
        .fn()
        .mockResolvedValue({ data: { id: 'event-1', slug: 'fosse-aux-lions-2027' }, error: null }),
    };
    fromMock
      .mockReturnValueOnce(eventChain)
      .mockReturnValueOnce(slugProbe)
      .mockReturnValueOnce(updateChain);
    assertOrgRole.mockResolvedValue(undefined);

    await service.updateEvent('event-1', { slug: 'fosse-aux-lions-2027' }, 'user-7');

    // Probe asks for the requested slug in every club (ruling 1052) and excludes the event itself.
    expect(slugProbe.select).toHaveBeenCalledWith('id');
    expect(slugProbe.eq).toHaveBeenCalledTimes(1);
    expect(slugProbe.eq).toHaveBeenCalledWith('slug', 'fosse-aux-lions-2027');
    expect(slugProbe.neq).toHaveBeenCalledWith('id', 'event-1');
    expect(slugProbe.limit).toHaveBeenCalledWith(1);
    // Slug is written on the update.
    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ slug: 'fosse-aux-lions-2027' }),
    );
  });

  describe('updateEvent: one end of the dates alone (O6)', () => {
    const stored = {
      id: 'event-1',
      organization_id: 'org-1',
      status: 'draft',
      start_date: '2027-03-13',
      end_date: '2027-03-14',
    };

    it('refuses an end before the stored start, a start after the stored end, and a reversed pair, before any write', async () => {
      const reversed = [
        { endDate: '2027-03-12' },
        { startDate: '2027-03-15' },
        { startDate: '2027-03-20', endDate: '2027-03-19' },
      ];
      for (const dto of reversed) {
        fromMock.mockReturnValueOnce(makeChain({ data: stored, error: null }));
        assertOrgRole.mockResolvedValue(undefined);

        await expect(service.updateEvent('event-1', dto, 'user-7')).rejects.toThrow(
          'The Event cannot end before it starts',
        );
      }
      // Only the reads of the Event: no update reached the table.
      expect(fromMock).toHaveBeenCalledTimes(3);
    });

    it('writes only the end it was sent, so a second organiser moving the other end is not undone', async () => {
      const updateChain = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'event-1' }, error: null }),
      };
      fromMock
        .mockReturnValueOnce(makeChain({ data: stored, error: null }))
        .mockReturnValueOnce(updateChain);
      assertOrgRole.mockResolvedValue(undefined);

      await service.updateEvent('event-1', { endDate: '2027-03-15' }, 'user-7');

      const written = updateChain.update.mock.calls[0]![0] as Record<string, unknown>;
      expect(written['end_date']).toBe('2027-03-15');
      expect(written).not.toHaveProperty('start_date');
    });

    it('writes the photo mode it was sent as photo_mode', async () => {
      const updateChain = {
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: { id: 'event-1' }, error: null }),
      };
      fromMock
        .mockReturnValueOnce(makeChain({ data: stored, error: null }))
        .mockReturnValueOnce(updateChain);
      assertOrgRole.mockResolvedValue(undefined);

      await service.updateEvent('event-1', { photoMode: 'approve' }, 'user-7');

      const written = updateChain.update.mock.calls[0]![0] as Record<string, unknown>;
      expect(written['photo_mode']).toBe('approve');
    });

    it('writes the join switch it was sent as workshop_self_join, off as well as on', async () => {
      for (const workshopSelfJoin of [true, false]) {
        const updateChain = {
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: { id: 'event-1' }, error: null }),
        };
        fromMock
          .mockReturnValueOnce(makeChain({ data: stored, error: null }))
          .mockReturnValueOnce(updateChain);
        assertOrgRole.mockResolvedValue(undefined);

        await service.updateEvent('event-1', { workshopSelfJoin }, 'user-7');

        const written = updateChain.update.mock.calls[0]![0] as Record<string, unknown>;
        expect(written['workshop_self_join']).toBe(workshopSelfJoin);
      }
    });
  });

  it('updateEvent rejects a slug already used by another event', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
      error: null,
    });
    // Probe finds a DIFFERENT event already holding the slug → conflict, then the suggestion's
    // two reads (the club's address, the candidates taken).
    const slugProbe = makeFullChain({ data: [{ id: 'event-2' }], error: null });
    fromMock
      .mockReturnValueOnce(eventChain)
      .mockReturnValueOnce(slugProbe)
      .mockReturnValueOnce(makeFullChain({ data: { slug: 'club' }, error: null }))
      .mockReturnValueOnce(makeFullChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);

    await expect(
      service.updateEvent('event-1', { slug: 'fosse-aux-lions-2027' }, 'user-7'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('listOrgEvents enriches rows with distinct participant_count per event', async () => {
    // event-1 has 2 tournaments (t-1, t-2). Person p-1 registered to BOTH;
    // p-2 only to t-1; p-3 to t-2. Distinct people = 3. Status filter
    // matches the assertCapacity semantics — withdrawn rows ignored.
    // event-2 has 1 tournament (t-3) with one registered person.
    const eventsChain = makeAwaitableChain({
      data: [
        { id: 'event-1', name: 'FAL 2026' },
        { id: 'event-2', name: 'Other event' },
      ],
      error: null,
    });
    // No creator ids on the events → resolveUserNames short-circuits
    // without touching the global_persons table, so we only mock the
    // events + tournaments + registrations chains.
    const tournamentsChain = makeAwaitableChain({
      data: [
        { id: 't-1', event_id: 'event-1' },
        { id: 't-2', event_id: 'event-1' },
        { id: 't-3', event_id: 'event-2' },
      ],
      error: null,
    });
    const registrationsChain = makeAwaitableChain({
      data: [
        { tournament_id: 't-1', person_id: 'p-1' },
        { tournament_id: 't-1', person_id: 'p-2' },
        { tournament_id: 't-2', person_id: 'p-1' }, // dedup target
        { tournament_id: 't-2', person_id: 'p-3' },
        { tournament_id: 't-3', person_id: 'p-4' },
      ],
      error: null,
    });
    fromMock
      .mockReturnValueOnce(eventsChain)
      .mockReturnValueOnce(tournamentsChain)
      // The Tournaments are read page by page, until an empty one (S3: every row counts).
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }))
      .mockReturnValueOnce(registrationsChain);
    assertOrgRole.mockResolvedValue(undefined);

    const result = (await service.listOrgEvents('org-1', 'user-1')) as Array<{
      id: string;
      participant_count: number;
    }>;

    expect(result.find((r) => r.id === 'event-1')?.participant_count).toBe(3);
    expect(result.find((r) => r.id === 'event-2')?.participant_count).toBe(1);
    // The dedup case is the critical one — same person in two tournaments
    // counts once, not twice.
    expect(result.find((r) => r.id === 'event-1')?.participant_count).not.toBe(4);
    // Registrations filtered to registered/checked_in only.
    expect(registrationsChain.in).toHaveBeenCalledWith('status', ['registered', 'checked_in']);
  });

  it('listOrgEvents enriches rows with creator name + tournament_count', async () => {
    // 1) events query — two events, one with a creator, one without.
    const eventsChain = makeAwaitableChain({
      data: [
        {
          id: 'event-1',
          name: 'FAL 2026',
          created_by_user_id: 'user-7',
        },
        {
          id: 'event-2',
          name: 'Legacy event (pre-creator)',
          created_by_user_id: null,
        },
      ],
      error: null,
    });
    // 2) global_persons query — resolves user-7 to "Tony Stark".
    const globalPersonsChain = makeAwaitableChain({
      data: [{ claimed_by_user_id: 'user-7', given_name: 'Tony', family_name: 'Stark' }],
      error: null,
    });
    // 3) tournaments query — event-1 has 2 tournaments, event-2 has 0.
    const tournamentsChain = makeAwaitableChain({
      data: [
        { id: 't-1', event_id: 'event-1' },
        { id: 't-2', event_id: 'event-1' },
      ],
      error: null,
    });
    fromMock
      .mockReturnValueOnce(eventsChain)
      .mockReturnValueOnce(globalPersonsChain)
      .mockReturnValueOnce(tournamentsChain)
      // The Tournaments are read page by page, until an empty one (S3: every row counts).
      .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null }));
    assertOrgRole.mockResolvedValue(undefined);

    const result = (await service.listOrgEvents('org-1', 'user-1')) as Array<{
      id: string;
      created_by_user_name: string | null;
      tournament_count: number;
    }>;

    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'scorekeeper');
    expect(result).toEqual([
      expect.objectContaining({
        id: 'event-1',
        created_by_user_name: 'Tony Stark',
        tournament_count: 2,
      }),
      expect.objectContaining({
        id: 'event-2',
        created_by_user_name: null,
        tournament_count: 0,
      }),
    ]);
  });

  it('listOrgEvents falls back to auth admin display_name when global_persons is empty', async () => {
    const eventsChain = makeAwaitableChain({
      data: [{ id: 'event-1', created_by_user_id: 'user-ops' }],
      error: null,
    });
    // global_persons returns nothing — user-ops is an org admin with no
    // fighter record.
    const globalPersonsChain = makeAwaitableChain({ data: [], error: null });
    const tournamentsChain = makeAwaitableChain({ data: [], error: null });
    fromMock
      .mockReturnValueOnce(eventsChain)
      .mockReturnValueOnce(globalPersonsChain)
      .mockReturnValueOnce(tournamentsChain);
    const getUserById = vi.fn().mockResolvedValue({
      data: {
        user: {
          id: 'user-ops',
          email: 'ops@example.com',
          user_metadata: { display_name: 'Operations' },
        },
      },
      error: null,
    });
    service = new EventsService(
      { service: { from: fromMock, auth: { admin: { getUserById } } } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );
    assertOrgRole.mockResolvedValue(undefined);

    const result = (await service.listOrgEvents('org-1', 'user-1')) as Array<{
      created_by_user_name: string | null;
    }>;

    expect(getUserById).toHaveBeenCalledWith('user-ops');
    expect(result[0]?.created_by_user_name).toBe('Operations');
  });

  it('listOrgEvents falls back to auth admin email when display_name is missing', async () => {
    const eventsChain = makeAwaitableChain({
      data: [{ id: 'event-1', created_by_user_id: 'user-bare' }],
      error: null,
    });
    const globalPersonsChain = makeAwaitableChain({ data: [], error: null });
    const tournamentsChain = makeAwaitableChain({ data: [], error: null });
    fromMock
      .mockReturnValueOnce(eventsChain)
      .mockReturnValueOnce(globalPersonsChain)
      .mockReturnValueOnce(tournamentsChain);
    const getUserById = vi.fn().mockResolvedValue({
      data: {
        user: { id: 'user-bare', email: 'bare@example.com', user_metadata: {} },
      },
      error: null,
    });
    service = new EventsService(
      { service: { from: fromMock, auth: { admin: { getUserById } } } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );
    assertOrgRole.mockResolvedValue(undefined);

    const result = (await service.listOrgEvents('org-1', 'user-1')) as Array<{
      created_by_user_name: string | null;
    }>;

    expect(result[0]?.created_by_user_name).toBe('bare@example.com');
  });

  it('uploadLogo writes logo_url and returns the public URL', async () => {
    // 1) getEventById
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1' },
      error: null,
    });
    // 2) update events.logo_url — .update(...).eq(...) returns an awaitable
    //    result. Mock both update + eq returning a thenable.
    const updateResult = Promise.resolve({ data: null, error: null });
    const updateChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnValue(updateResult),
    };
    fromMock.mockReturnValueOnce(eventChain).mockReturnValueOnce(updateChain);
    assertOrgRole.mockResolvedValue(undefined);

    const storage = {
      getBucket: vi.fn().mockResolvedValue({ data: { name: 'event-assets' }, error: null }),
      createBucket: vi.fn(),
      from: vi.fn().mockReturnValue({
        upload: vi.fn().mockResolvedValue({ error: null }),
        getPublicUrl: vi
          .fn()
          .mockReturnValue({ data: { publicUrl: 'https://cdn.test/events/event-1/logo.png' } }),
      }),
    };
    service = new EventsService(
      { service: { from: fromMock, storage } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );

    const result = await service.uploadLogo('event-1', 'user-1', {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      filename: 'logo.png',
      mimetype: 'image/png',
    });

    expect(result).toEqual({ url: 'https://cdn.test/events/event-1/logo.png' });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(storage.from).toHaveBeenCalledWith('event-assets');
    expect(updateChain.update).toHaveBeenCalledWith(
      expect.objectContaining({ logo_url: 'https://cdn.test/events/event-1/logo.png' }),
    );
  });

  it('uploadLogo rejects non-image mimetypes', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(
      service.uploadLogo('event-1', 'user-1', {
        buffer: Buffer.from('hello'),
        filename: 'logo.svg',
        mimetype: 'image/svg+xml',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  // ── uploadHero ──────────────────────────────────────────────────────
  // The hero image is stored on `themes.hero_image_url` (NOT
  // `events.hero_image_url`) — so unlike uploadLogo the post-write
  // path is an upsert into the themes table, not a direct events
  // update. Locking these tracer bullets keeps the contract clear:
  // bucket path uses the `hero-` prefix, themes upsert carries
  // `hero_image_url`, MIME + size guards reject the same payloads
  // uploadLogo does, and the org-admin role gate fires before the
  // buffer is read.

  it('uploadHero writes themes.hero_image_url and returns the public URL', async () => {
    // 1) getEventById
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1' },
      error: null,
    });
    // 2) the Event's one theme, made or changed (0363)
    const themes = { upsert: vi.fn().mockResolvedValue({ data: null, error: null }) };
    fromMock.mockReturnValueOnce(eventChain).mockReturnValueOnce(themes);
    assertOrgRole.mockResolvedValue(undefined);

    const storage = {
      getBucket: vi.fn().mockResolvedValue({ data: { name: 'event-assets' }, error: null }),
      createBucket: vi.fn(),
      from: vi.fn().mockReturnValue({
        upload: vi.fn().mockResolvedValue({ error: null }),
        getPublicUrl: vi
          .fn()
          .mockReturnValue({ data: { publicUrl: 'https://cdn.test/events/event-1/hero.png' } }),
      }),
    };
    service = new EventsService(
      { service: { from: fromMock, storage } } as never,
      { assertOrgRole } as never,
      {} as never,
      createRulesetRegistry(),
    );

    const result = await service.uploadHero('event-1', 'user-1', {
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
      filename: 'hero.png',
      mimetype: 'image/png',
    });

    expect(result).toEqual({ url: 'https://cdn.test/events/event-1/hero.png' });
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(storage.from).toHaveBeenCalledWith('event-assets');
    // Storage path uses the hero- prefix so it sits next to logos
    // under events/<id>/ without clobbering them.
    const storageUploadMock = storage.from.mock.results[0]?.value.upload as ReturnType<
      typeof vi.fn
    >;
    const uploadedPath = storageUploadMock.mock.calls[0]?.[0] as string;
    expect(uploadedPath).toMatch(/^events\/event-1\/hero-\d+-hero\.png$/);
    // The themes upsert carries hero_image_url — NOT logo_url
    // (which migration 0084 moved to events.logo_url).
    expect(themes.upsert).toHaveBeenCalledWith(
      { event_id: 'event-1', hero_image_url: 'https://cdn.test/events/event-1/hero.png' },
      { onConflict: 'event_id' },
    );
  });

  it('uploadHero rejects non-image mimetypes', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);
    assertOrgRole.mockResolvedValue(undefined);

    await expect(
      service.uploadHero('event-1', 'user-1', {
        buffer: Buffer.from('hello'),
        filename: 'hero.pdf',
        mimetype: 'application/pdf',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('uploadHero requires org admin role', async () => {
    const eventChain = makeChain({
      data: { id: 'event-1', organization_id: 'org-1' },
      error: null,
    });
    fromMock.mockReturnValueOnce(eventChain);
    assertOrgRole.mockRejectedValue(new ForbiddenException('Requires admin role or higher'));

    await expect(
      service.uploadHero('event-1', 'user-1', {
        buffer: Buffer.from([0x89]),
        filename: 'hero.png',
        mimetype: 'image/png',
      }),
    ).rejects.toThrow(ForbiddenException);
    // Role check fires BEFORE the bucket / size / MIME guards so a
    // non-admin caller never has their file inspected.
    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
  });

  // ── Public listEvents — drives /api/v1/events used by the public site root.
  // Locks the SELECT shape + status filter that the public landing page
  // depends on. The "unavailable" banner at app.myclash.fr/ only renders
  // when this endpoint fails — keeping the contract here pinned guards
  // against silent regressions.
  describe('listPublicParticipants', () => {
    function eventSlugChain() {
      const chain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      chain.maybeSingle.mockResolvedValue({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      return chain;
    }

    it('groups a person into one row with both tournaments they are registered in', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword Open', color: 'red', status: 'published' },
        { id: 't2', slug: 'rapier', name: 'Rapier Cup', color: 'blue', status: 'published' },
      ];
      const registrations = [
        { tournament_id: 't1', person_id: 'p1', status: 'registered' },
        { tournament_id: 't2', person_id: 'p1', status: 'checked_in' },
      ];
      const persons = [{ id: 'p1', given_name: 'Alice', family_name: 'Dupont', club_id: 'c1' }];
      const clubs = [{ id: 'c1', name: 'Lyon AMHE', abbreviation: 'LAMHE' }];

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: registrations, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: clubs, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })); // event_instructors

      const result = await service.listPublicParticipants('fal-2027', MEMBER);

      expect(result).toHaveLength(1);
      expect(result[0]?.displayName).toBe('Alice Dupont');
      expect(result[0]?.clubName).toBe('Lyon AMHE');
      expect(result[0]?.clubAbbrev).toBe('LAMHE');
      expect(result[0]?.tournaments.map((t) => t.slug).sort()).toEqual(['longsword', 'rapier']);
    });

    it('excludes withdrawn and disqualified registrations', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword', color: 'red', status: 'published' },
      ];
      // Two registrations: one withdrawn, one checked_in. Only the checked_in row
      // should make it through.
      const registrations = [
        { tournament_id: 't1', person_id: 'p1', status: 'withdrawn' },
        { tournament_id: 't1', person_id: 'p2', status: 'checked_in' },
      ];
      const persons = [{ id: 'p2', given_name: 'Bob', family_name: 'Martin', club_id: null }];

      // The status filter is applied at the DB layer (`.in('status', [...])`).
      // The mock just returns whatever rows we provide — so we provide only
      // the checked_in row, simulating the DB filter. The test asserts the
      // service uses the active-only set in the .in() call.
      const regChain = makeAwaitableChain({
        data: [{ tournament_id: 't1', person_id: 'p2', status: 'checked_in' }],
        error: null,
      });

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(regChain)
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })); // event_instructors

      const result = await service.listPublicParticipants('fal-2027', MEMBER);

      expect(result.map((r) => r.personId)).toEqual(['p2']);
      // Withdrawn / disqualified must never be in the status filter list.
      // Active + waitlist are both surfaced; the projection separates
      // them via registrationState.
      expect(regChain.in).toHaveBeenCalledWith('status', ['registered', 'checked_in', 'waitlist']);
      // Defensive: registrations contained a withdrawn row from the start —
      // the test's `registrations` variable is unused so the .in filter is
      // the only barrier. Reference it to keep eslint happy.
      expect(registrations.length).toBeGreaterThan(0);
    });

    it('returns the row with null club fields when the person has no club_id', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword', color: 'red', status: 'published' },
      ];
      const registrations = [{ tournament_id: 't1', person_id: 'p1', status: 'registered' }];
      const persons = [{ id: 'p1', given_name: 'Carol', family_name: 'Lemaire', club_id: null }];

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: registrations, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })); // event_instructors

      const result = await service.listPublicParticipants('fal-2027', MEMBER);

      expect(result).toHaveLength(1);
      expect(result[0]?.clubName).toBeNull();
      expect(result[0]?.clubAbbrev).toBeNull();
    });

    it('marks every projected tournament with registrationState=active', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword', color: 'red', status: 'published' },
      ];
      const registrations = [{ tournament_id: 't1', person_id: 'p1', status: 'registered' }];
      const persons = [{ id: 'p1', given_name: 'Dora', family_name: 'Costa', club_id: null }];

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: registrations, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })); // event_instructors

      const result = await service.listPublicParticipants('fal-2027', MEMBER);
      expect(result[0]?.tournaments[0]?.registrationState).toBe('active');
    });

    it('with includeStaff appends non-competing referees/instructors', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword', color: 'red', status: 'published' },
      ];
      const registrations = [{ tournament_id: 't1', person_id: 'p1', status: 'registered' }];
      // Alice competes AND referees (global g1). Bob (g2) referees but does not
      // compete yet has an event persons row (p2). Carol (g3) instructs with no
      // persons row → resolved from global_persons, personId stays null.
      const persons = [
        { id: 'p1', given_name: 'Alice', family_name: 'A', club_id: null, global_person_id: 'g1' },
      ];

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: registrations, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(
          makeAwaitableChain({ data: [{ person_id: 'g1' }, { person_id: 'g2' }], error: null }),
        ) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [{ person_id: 'g3' }], error: null })) // event_instructors
        .mockReturnValueOnce(
          makeAwaitableChain({
            data: [
              {
                id: 'p2',
                given_name: 'Bob',
                family_name: 'B',
                club_id: 'c1',
                global_person_id: 'g2',
              },
            ],
            error: null,
          }),
        ) // staff persons (pass 1)
        .mockReturnValueOnce(
          makeAwaitableChain({
            data: [
              {
                id: 'g3',
                given_name: 'Carol',
                family_name: 'C',
                display_name: 'Carol C',
                club_id: null,
              },
            ],
            error: null,
          }),
        ) // global_persons fallback (pass 2)
        .mockReturnValueOnce(
          makeAwaitableChain({
            data: [{ id: 'c1', name: 'Paris HEMA', abbreviation: 'PAR' }],
            error: null,
          }),
        ); // staff clubs

      const result = await service.listPublicParticipants('fal-2027', MEMBER, {
        includeStaff: true,
      });

      const alice = result.find((r) => r.globalPersonId === 'g1');
      expect(alice?.isReferee).toBe(true);
      expect(alice?.tournaments).toHaveLength(1);

      const bob = result.find((r) => r.globalPersonId === 'g2');
      expect(bob).toBeDefined();
      expect(bob?.personId).toBe('p2');
      expect(bob?.displayName).toBe('Bob B');
      expect(bob?.clubName).toBe('Paris HEMA');
      expect(bob?.clubAbbrev).toBe('PAR');
      expect(bob?.isReferee).toBe(true);
      expect(bob?.isInstructor).toBe(false);
      expect(bob?.tournaments).toEqual([]);

      const carol = result.find((r) => r.globalPersonId === 'g3');
      expect(carol).toBeDefined();
      expect(carol?.personId).toBeNull();
      expect(carol?.displayName).toBe('Carol C');
      expect(carol?.isInstructor).toBe(true);
      expect(carol?.isReferee).toBe(false);
      expect(carol?.tournaments).toEqual([]);
    });

    it('sends a blank name for a person nobody named, never their id (X2)', async () => {
      const tournaments = [
        { id: 't1', slug: 'longsword', name: 'Longsword', color: 'red', status: 'published' },
      ];
      const registrations = [{ tournament_id: 't1', person_id: 'p1', status: 'registered' }];
      const persons = [
        { id: 'p1', given_name: '', family_name: ' ', club_id: null, global_person_id: 'g1' },
      ];

      fromMock
        .mockReturnValueOnce(eventSlugChain())
        .mockReturnValueOnce(makeAwaitableChain({ data: tournaments, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: registrations, error: null }))
        .mockReturnValueOnce(makeAwaitableChain({ data: persons, error: null }))
        .mockReturnValueOnce(
          makeAwaitableChain({ data: [{ person_id: 'g2' }, { person_id: 'g3' }], error: null }),
        ) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_instructors
        .mockReturnValueOnce(
          makeAwaitableChain({
            data: [
              { id: 'p2', given_name: '', family_name: '', club_id: null, global_person_id: 'g2' },
            ],
            error: null,
          }),
        ) // staff persons (pass 1)
        .mockReturnValueOnce(
          makeAwaitableChain({
            data: [
              { id: 'g3', given_name: null, family_name: null, display_name: ' ', club_id: null },
            ],
            error: null,
          }),
        ); // global_persons fallback (pass 2)

      const result = await service.listPublicParticipants('fal-2027', MEMBER, {
        includeStaff: true,
      });

      expect(result.map((row) => [row.globalPersonId, row.displayName]).sort()).toEqual([
        ['g1', ''],
        ['g2', ''],
        ['g3', ''],
      ]);
    });
  });

  describe('listEvents (public)', () => {
    it('returns events enriched with tournament_count + org logo_url', async () => {
      const rows = [
        {
          id: 'event-pub',
          name: 'Lyon Spring',
          status: 'published',
          start_date: '2026-06-01',
          end_date: '2026-06-02',
          organizations: {
            name: 'Lyon AMHE',
            slug: 'lyon-amhe',
            logo_url: 'https://cdn/lyon.png',
            brand_color: '#b91c1c',
          },
        },
        {
          id: 'event-pub-2',
          name: 'Paris Open',
          status: 'completed',
          start_date: '2025-12-01',
          end_date: '2025-12-02',
          organizations: {
            name: 'Paris HEMA',
            slug: 'paris-hema',
            logo_url: null,
            brand_color: null,
          },
        },
      ];
      const tournaments = [
        { id: 't-1', event_id: 'event-pub' },
        { id: 't-2', event_id: 'event-pub' },
        { id: 't-3', event_id: 'event-pub' },
        { id: 't-4', event_id: 'event-pub-2' },
      ];
      // Two tournaments on event-pub join the same league → dedupes to
      // one. event-pub also joins a second distinct league via t-3.
      // event-pub-2 has no league links → empty leagues array.
      const linkRows = [
        {
          tournament_id: 't-1',
          leagues: {
            id: 'L1',
            name: 'French Cup',
            slug: 'french-cup',
            status: 'published',
            public_visibility: true,
          },
        },
        {
          tournament_id: 't-2',
          leagues: {
            id: 'L1',
            name: 'French Cup',
            slug: 'french-cup',
            status: 'published',
            public_visibility: true,
          },
        },
        {
          tournament_id: 't-3',
          leagues: {
            id: 'L2',
            name: 'Regional',
            slug: 'regional',
            status: 'published',
            public_visibility: true,
          },
        },
      ];
      const eventsChain = makeAwaitableChain({ data: rows, error: null });
      const tournamentsChain = makeAwaitableChain({ data: tournaments, error: null });
      const linksChain = makeAwaitableChain({ data: linkRows, error: null });
      fromMock
        .mockReturnValueOnce(eventsChain)
        .mockReturnValueOnce(tournamentsChain)
        .mockReturnValueOnce(linksChain);

      const result = (await service.listEvents({})) as Array<{
        id: string;
        tournament_count: number;
        leagues: Array<{ id: string; name: string; slug: string }>;
      }>;

      // Public landing page relies on the joined organization
      // name/slug/logo_url/brand_color; dropping any of these breaks the card
      // subtitle / logo / per-card accent stripe on app.myclash.fr/.
      expect(eventsChain.select).toHaveBeenCalledWith(
        '*, organizations(name, slug, logo_url, brand_color)',
      );
      // Default status filter when no `status` arg is given.
      expect(eventsChain.in).toHaveBeenCalledWith('status', ['published', 'running', 'completed']);
      // Newest events first so the freshly-published event lands at the
      // top of the public list immediately after the admin publish.
      expect(eventsChain.order).toHaveBeenCalledWith('start_date', { ascending: false });
      // tournament_count is folded onto each row from the batched lookup.
      expect(result.find((r) => r.id === 'event-pub')?.tournament_count).toBe(3);
      expect(result.find((r) => r.id === 'event-pub-2')?.tournament_count).toBe(1);
      // Linked-league list is folded on too. event-pub has two
      // tournaments joining the same league (deduped) + a third
      // joining a second league → 2 distinct leagues. event-pub-2
      // has no league links → empty array. The public Upcoming
      // table reads this directly to render the League column.
      const pub = result.find((r) => r.id === 'event-pub');
      expect(pub?.leagues.map((l) => l.id).sort()).toEqual(['L1', 'L2']);
      expect(result.find((r) => r.id === 'event-pub-2')?.leagues).toEqual([]);
    });

    it('leaves the select string untouched when no weapon filter is applied', async () => {
      // Locks the hot path: adding the !inner embed unconditionally would make
      // every public list request pay for a join it does not need.
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);

      await service.listEvents({ country: 'FR', from: '2026-01-01' });

      expect(chain.select).toHaveBeenCalledWith(
        '*, organizations(name, slug, logo_url, brand_color)',
      );
    });

    it('filters by weapon through an inner tournaments embed and strips it from the payload', async () => {
      const weaponChain = makeAwaitableChain({ data: { name: 'Longsword' }, error: null });
      const eventsChain = makeAwaitableChain({
        data: [
          {
            id: 'event-ls',
            name: 'Lyon Spring',
            // The embed the !inner filter injects — a filter mechanism, not
            // part of the public contract.
            tournaments: [{ weapon: 'Longsword' }],
          },
        ],
        error: null,
      });
      const tournamentsChain = makeAwaitableChain({ data: [], error: null });
      fromMock
        .mockReturnValueOnce(weaponChain)
        .mockReturnValueOnce(eventsChain)
        .mockReturnValueOnce(tournamentsChain);

      const result = (await service.listEvents({ weapon: 'longsword' })) as Array<
        Record<string, unknown>
      >;

      expect(eventsChain.select).toHaveBeenCalledWith(
        '*, organizations(name, slug, logo_url, brand_color), tournaments!inner(weapon, status)',
      );
      // Exact eq on the canonical catalog NAME — tournaments.weapon is
      // canonicalised on write, so this is both correct and indexable.
      expect(eventsChain.eq).toHaveBeenCalledWith('tournaments.weapon', 'Longsword');
      expect(result[0]).not.toHaveProperty('tournaments');
    });

    it('returns an empty list for an unknown weapon slug without querying events', async () => {
      // These are bookmarked, shared URLs. A retired weapon should read as
      // "no results", not an error page.
      const weaponChain = makeAwaitableChain({ data: null, error: null });
      fromMock.mockReturnValueOnce(weaponChain);

      const result = await service.listEvents({ weapon: 'no-such-weapon' });

      expect(result).toEqual([]);
      expect(fromMock).toHaveBeenCalledTimes(1);
    });

    it('folds a matching organiser into the free-text OR as a bounded id list', async () => {
      const orgChain = makeAwaitableChain({
        data: [{ id: 'org-1' }, { id: 'org-2' }],
        error: null,
      });
      const eventsChain = makeAwaitableChain({ data: [], error: null });
      // events is queried first (the builder is constructed before the
      // free-text clauses resolve), then organizations.
      fromMock.mockReturnValueOnce(eventsChain).mockReturnValueOnce(orgChain);

      await service.listEvents({ q: 'lyon' });

      // The org term cannot ride in the same .or() as the event columns —
      // PostgREST has no cross-table OR — so it arrives pre-resolved.
      expect(orgChain.limit).toHaveBeenCalledWith(50);
      const orArg = eventsChain.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain('name.ilike.%lyon%');
      expect(orArg).toContain('city.ilike.%lyon%');
      expect(orArg).toContain('organization_id.in.(org-1,org-2)');
    });

    it('omits the organisation clause when no organiser matches', async () => {
      const orgChain = makeAwaitableChain({ data: [], error: null });
      const eventsChain = makeAwaitableChain({ data: [], error: null });
      // events is queried first (the builder is constructed before the
      // free-text clauses resolve), then organizations.
      fromMock.mockReturnValueOnce(eventsChain).mockReturnValueOnce(orgChain);

      await service.listEvents({ q: 'zzzz' });

      expect(eventsChain.or.mock.calls[0]?.[0]).not.toContain('organization_id.in.');
    });

    it('strips PostgREST metacharacters out of the free-text term', async () => {
      // A `,` or `)` would close the in.() list early and inject a sibling
      // filter, broadening the WHERE clause past what the query intended.
      const orgChain = makeAwaitableChain({ data: [{ id: 'org-1' }], error: null });
      const eventsChain = makeAwaitableChain({ data: [], error: null });
      // events is queried first (the builder is constructed before the
      // free-text clauses resolve), then organizations.
      fromMock.mockReturnValueOnce(eventsChain).mockReturnValueOnce(orgChain);

      await service.listEvents({ q: 'ly,on)(*' });

      const orArg = eventsChain.or.mock.calls[0]?.[0] as string;
      expect(orArg).toContain('name.ilike.%lyon%');
      expect(orArg).not.toMatch(/lyon[,)(*]/);
      // The only parens/commas left are the ones this method wrote itself.
      expect(orArg).toBe(
        'name.ilike.%lyon%,city.ilike.%lyon%,country.ilike.%lyon%,organization_id.in.(org-1)',
      );
    });

    it('applies the date window as an overlap, not a containment', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);

      await service.listEvents({ from: '2026-06-01', to: '2026-06-30' });

      // An event ending on/after `from` and starting on/before `to` overlaps the
      // window — so a 3-day event surfaces for any day inside it.
      expect(chain.gte).toHaveBeenCalledWith('end_date', '2026-06-01');
      expect(chain.lte).toHaveBeenCalledWith('start_date', '2026-06-30');
    });

    it('sends the last day of the calendar as it is: no day after it to compute (a 500 before)', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);

      await service.listEvents({ to: '9999-12-31' });

      expect(chain.lte).toHaveBeenCalledWith('start_date', '9999-12-31');
    });

    it('filters by country code', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);

      await service.listEvents({ country: 'fr' });

      // ilike, not eq: the column is free text at the DB level even though the
      // write DTOs enforce a 2-char code, so casing is not guaranteed.
      expect(chain.ilike).toHaveBeenCalledWith('country', 'fr');
    });

    it('honours an explicit status filter when the caller passes one', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);

      await service.listEvents({ status: 'completed' });

      expect(chain.eq).toHaveBeenCalledWith('status', 'completed');
      // The default `in('status', [...])` must NOT be applied when the
      // caller narrowed the filter explicitly.
      expect(chain.in).not.toHaveBeenCalled();
    });

    it('fails a supabase error as a 5xx, never as an empty list', async () => {
      // The public landing page treats any non-2xx as "unavailable" and
      // shows a banner with no diagnostic. A failed read is a server fault,
      // not a 400 carrying the database's words; and not `[]`, which would
      // mask the failure as "empty events".
      const chain = makeAwaitableChain({
        data: null,
        error: { message: 'boom' },
      });
      fromMock.mockReturnValueOnce(chain);

      const failure = await service.listEvents({}).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).not.toBeInstanceOf(HttpException);
    });

    it('caps the row count at 100 by default — spectators poll this endpoint every ~30 s', async () => {
      // Default applies when no `limit` is passed. Clamping at 100 keeps
      // per-poll payload bounded regardless of deploy size.
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);
      await service.listEvents({});
      expect(chain.limit).toHaveBeenCalledWith(100);
    });

    it('honours an explicit limit and clamps it back to 100 if larger', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);
      await service.listEvents({ limit: 999 });
      expect(chain.limit).toHaveBeenCalledWith(100);
    });

    it('paginates by cursor — applies start_date < cursor when set', async () => {
      const chain = makeAwaitableChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(chain);
      await service.listEvents({ cursor: '2026-01-01' });
      expect(chain.lt).toHaveBeenCalledWith('start_date', '2026-01-01');
    });
  });

  describe('listTournaments', () => {
    it('decorates each tournament with registered = count of registered + checked_in', async () => {
      // Drives the new "Registered" column on the admin tournament
      // list. Mirrors the capacity-guard semantics in
      // registrations.service.assertCapacity — 'withdrawn' /
      // 'disqualified' / 'waitlist' don't count toward the cap.
      const tournamentsChain = makeChain({
        data: [
          {
            id: 't-1',
            name: 'Longsword',
            max_participants: 12,
            max_waitlist: 5,
            status: 'published',
          },
          {
            id: 't-2',
            name: 'Sabre',
            max_participants: null,
            max_waitlist: null,
            status: 'published',
          },
        ],
        error: null,
      });
      tournamentsChain.order.mockResolvedValue({
        data: [
          {
            id: 't-1',
            name: 'Longsword',
            max_participants: 12,
            max_waitlist: 5,
            status: 'published',
          },
          {
            id: 't-2',
            name: 'Sabre',
            max_participants: null,
            max_waitlist: null,
            status: 'published',
          },
        ],
        error: null,
      });

      const registrationsChain = makeAwaitableChain({
        data: [
          { tournament_id: 't-1', status: 'registered' },
          { tournament_id: 't-1', status: 'registered' },
          { tournament_id: 't-1', status: 'checked_in' },
          // withdrawn doesn't count
        ],
        error: null,
      });
      // Waitlist + phases + pools + matches stubs (added when
      // listTournaments started decorating rows with aggregate counts
      // for the public event home page). Empty results — this test
      // focuses on the registered count, not the new fields.
      const waitlistChain = makeAwaitableChain({ data: [], error: null });
      const phasesChain = makeAwaitableChain({ data: [], error: null });

      const phaseVenuesChain = makeAwaitableChain({ data: [], error: null });
      const regCallQueue = [registrationsChain, waitlistChain];
      fromMock.mockImplementation((table: string) => {
        // The visibility gate reads `events` before the list fans out.
        if (table === 'events') return publishedEventChain(makeChain);
        if (table === 'tournaments') return tournamentsChain;
        if (table === 'registrations') return regCallQueue.shift() ?? waitlistChain;
        if (table === 'phases') return phasesChain;
        if (table === 'tournament_phase_venues') return phaseVenuesChain;
        throw new Error(`unexpected table ${table}`);
      });

      const result = (await service.listTournaments('event-1', MEMBER)) as unknown as Array<{
        id: string;
        registered: number;
        max_participants: number | null;
      }>;

      expect(result).toHaveLength(2);
      expect(result[0]!.id).toBe('t-1');
      expect(result[0]!.registered).toBe(3);
      expect(result[0]!.max_participants).toBe(12);
      expect(result[1]!.id).toBe('t-2');
      expect(result[1]!.registered).toBe(0);
      expect(result[1]!.max_participants).toBeNull();
    });

    it('returns [] without fanning out the registrations fetch when the event has no tournaments', async () => {
      const tournamentsChain = makeChain({ data: [], error: null });
      tournamentsChain.order.mockResolvedValue({ data: [], error: null });
      // Ordered queue: the gate's `events` read is the first from() call now.
      fromMock.mockReturnValueOnce(publishedEventChain(makeChain));
      fromMock.mockReturnValueOnce(tournamentsChain);

      const result = await service.listTournaments('event-1', MEMBER);

      expect(result).toEqual([]);
      // What this spec is really about: an empty tournament list must not fan
      // out into the per-tournament aggregate reads. Asserted by NAME rather
      // than by a call count, which counted the visibility gate's own read as a
      // fan-out and would break again on the next read added ahead of this one.
      expect(fromMock).toHaveBeenCalledWith('tournaments');
      const tables = fromMock.mock.calls.map(([t]) => t);
      expect(tables).not.toContain('registrations');
      expect(tables).not.toContain('phases');
    });
  });

  // ── Public tournament standings — pins post-0063 & visibility refactor ─────

  describe('getPublicTournamentStandings', () => {
    it('returns empty pools + bracket for a draft tournament to a club member, skipping the phases fetch', async () => {
      // An outsider gets the unknown-slug 404 instead (events.draft-tournament-page.test.ts).
      assertOrgRole.mockReset();
      assertOrgRole.mockResolvedValue(undefined);
      const eventChain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      const tournamentChain = makeChain({
        data: {
          id: 'tournament-1',
          name: 'Longsword Open',
          weapon: 'longsword',
          entrant_kind: 'individual',
          ruleset_code: 'TF_v1',
          status: 'draft',
          logo_url: null,
        },
        error: null,
      });
      fromMock.mockImplementation(dispatchWithRulesetResolution([eventChain, tournamentChain]));

      const result = await service.getPublicTournamentStandings(
        'fal-2027',
        'longsword-open',
        MEMBER,
      );

      expect(result).toMatchObject({
        tournament: { name: 'Longsword Open', status: 'draft' },
        pools: [],
        bracketSlots: [],
        bracketSize: 0,
        bracketRounds: 0,
      });
      // Phases (and everything downstream) must not be queried when the
      // tournament itself isn't public — tournament status is the gate.
      expect(fromMock).not.toHaveBeenCalledWith('phases');
      expect(fromMock).not.toHaveBeenCalledWith('pools');
      expect(fromMock).not.toHaveBeenCalledWith('referee_assignments');
    });

    it("reads a published Tournament's phases with no filter of their own", async () => {
      const eventChain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      const tournamentChain = makeChain({
        data: {
          id: 'tournament-1',
          name: 'Longsword Open',
          weapon: 'longsword',
          entrant_kind: 'individual',
          ruleset_code: 'TF_v1',
          status: 'published',
          logo_url: null,
        },
        error: null,
      });
      // The Tournament status alone gates the public read (operator ruling
      // 91): a phase carries no visibility of its own.
      const phasesChain = makeAwaitableChain({
        data: [
          {
            id: 'phase-pool-1',
            type: 'pool',
            config_json: {},
          },
        ],
        error: null,
      });
      // Pools fetch — empty so we don't have to mock the deep registration
      // embed; what matters here is the filter contract.
      const poolsChain = makeAwaitableChain({ data: [], error: null });
      // Aggregate-count chains (participantCount + waitlistCount +
      // completedMatchCount) added when getPublicTournamentStandings
      // started surfacing per-tournament stats on the response header.
      const participantCountChain = makeAwaitableChain({ count: 0, error: null });
      const waitlistCountChain = makeAwaitableChain({ count: 0, error: null });
      const completedMatchCountChain = makeAwaitableChain({ count: 0, error: null });
      // The one reader of the Pool phases (0313): every pool round.
      const poolPhasesChain = makeAwaitableChain({
        data: [{ id: 'phase-pool-1', round: 1 }],
        error: null,
      });
      // Referees fetch fires only when there are pools — pools is empty so
      // referee_assignments shouldn't be queried at all in this test. We
      // assert that below.
      fromMock.mockImplementation(
        dispatchWithRulesetResolution([
          eventChain,
          tournamentChain,
          phasesChain,
          participantCountChain,
          waitlistCountChain,
          completedMatchCountChain,
          poolPhasesChain,
          poolsChain,
        ]),
      );

      const result = await service.getPublicTournamentStandings(
        'fal-2027',
        'longsword-open',
        MEMBER,
      );

      // The phases read filters on its Tournament and nothing else.
      expect(phasesChain.select).toHaveBeenCalledWith('id, type, config_json');
      expect(phasesChain.eq.mock.calls).toEqual([['tournament_id', 'tournament-1']]);

      // Tournament header carries through, and the response shape is the
      // canonical empty-pools shape (not a 404 / not null).
      expect(result.tournament.name).toBe('Longsword Open');
      expect(result.pools).toEqual([]);

      // poolIds === [] short-circuits the referee query — pins the
      // public path against a regression that re-introduces the
      // stale `user_id` column in the select.
      expect(fromMock).not.toHaveBeenCalledWith('referee_assignments');
    });

    it('does not request referee_assignments.user_id (dropped by migration 0063)', async () => {
      const eventChain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      const tournamentChain = makeChain({
        data: {
          id: 'tournament-1',
          name: 'Longsword Open',
          weapon: 'longsword',
          entrant_kind: 'individual',
          ruleset_code: 'TF_v1',
          status: 'published',
          logo_url: null,
        },
        error: null,
      });
      const phasesChain = makeAwaitableChain({
        data: [{ id: 'phase-pool-1', type: 'pool', config_json: {} }],
        error: null,
      });
      // One pool with no members — keeps the test focused on the
      // referee_assignments select shape.
      const poolsChain = makeAwaitableChain({
        data: [{ id: 'pool-1', name: 'Pool A', pool_members: [] }],
        error: null,
      });
      const refereesChain = makeAwaitableChain({ data: [], error: null });
      // getPublishedPools now also reads the pools' matches (pool_id,
      // scheduled_at, lices) to derive each pool's lice + start time. Empty
      // here — this test only pins the referee_assignments select shape.
      const poolMatchesChain = makeAwaitableChain({ data: [], error: null });
      // Aggregate-count chains added when getPublicTournamentStandings
      // started surfacing per-tournament stats on the response header.
      const participantCountChain = makeAwaitableChain({ count: 0, error: null });
      const waitlistCountChain = makeAwaitableChain({ count: 0, error: null });
      const completedMatchCountChain = makeAwaitableChain({ count: 0, error: null });
      // The one reader of the Pool phases (0313): every pool round.
      const poolPhasesChain = makeAwaitableChain({
        data: [{ id: 'phase-pool-1', round: 1 }],
        error: null,
      });

      fromMock.mockImplementation(
        dispatchWithRulesetResolution([
          eventChain,
          tournamentChain,
          phasesChain,
          participantCountChain,
          waitlistCountChain,
          completedMatchCountChain,
          poolPhasesChain,
          poolsChain,
          refereesChain,
          poolMatchesChain,
        ]),
      );

      await service.getPublicTournamentStandings('fal-2027', 'longsword-open', MEMBER);

      // The select string fed to the referee_assignments query MUST NOT
      // include `user_id` — that column was dropped by migration 0063.
      // Asking for it returns 400 from PostgREST and bricks the page.
      const selectCalls = refereesChain.select.mock.calls;
      expect(selectCalls.length).toBeGreaterThan(0);
      for (const call of selectCalls) {
        expect(String(call[0])).not.toMatch(/\buser_id\b/);
      }
      // Sanity: person_id is the canonical key post-0063.
      expect(String(selectCalls[0]![0])).toMatch(/\bperson_id\b/);
      // The Pool's piste and start come from its live bouts: a voided one keeps its old time.
      expect(poolMatchesChain.neq.mock.calls).toEqual([['status', 'voided']]);
    });

    it('attaches match-scoped referees to bracket slots (and [] when none)', async () => {
      const eventChain = makeChain({ data: { id: 'event-1', slug: 'fal-2027' }, error: null });
      const tournamentChain = makeChain({
        data: {
          id: 'tournament-1',
          name: 'Longsword Open',
          weapon: 'longsword',
          entrant_kind: 'individual',
          ruleset_code: 'TF_v1',
          status: 'published',
          logo_url: null,
          color: null,
        },
        error: null,
      });
      // Bracket phase only (no pool phase) — exercises the getPublishedBracket path.
      const phasesChain = makeAwaitableChain({
        data: [
          {
            id: 'phase-br-1',
            type: 'single_elim',
            config_json: { bracketSize: 4, rounds: 2 },
          },
        ],
        error: null,
      });
      const participantCountChain = makeAwaitableChain({ count: 0, error: null });
      const waitlistCountChain = makeAwaitableChain({ count: 0, error: null });
      const completedMatchCountChain = makeAwaitableChain({ count: 0, error: null });
      // The one reader of the Pool phases (0313): none here.
      const noPoolPhases = makeAwaitableChain({ data: [], error: null });
      // slot-1 → match-1 (has a referee); slot-2 → match-2 (no referee); slot-3 → no match.
      const bracketSlotsChain = makeAwaitableChain({
        data: [
          {
            id: 'slot-1',
            round: 2,
            position: 1,
            registration_a_id: 'reg-a',
            registration_b_id: 'reg-b',
          },
          { id: 'slot-2', round: 1, position: 1, registration_a_id: null, registration_b_id: null },
          { id: 'slot-3', round: 1, position: 2, registration_a_id: null, registration_b_id: null },
        ],
        error: null,
      });
      const bracketMatchesChain = makeAwaitableChain({
        data: [
          {
            id: 'match-1',
            bracket_slot_id: 'slot-1',
            status: 'completed',
            red_score: 5,
            blue_score: 3,
            match_number_label: 'F1',
          },
          {
            id: 'match-2',
            bracket_slot_id: 'slot-2',
            status: 'scheduled',
            red_score: null,
            blue_score: null,
            match_number_label: 'M1',
          },
        ],
        error: null,
      });
      const bracketRegsChain = makeAwaitableChain({
        data: [
          {
            id: 'reg-a',
            persons: {
              given_name: 'Alice',
              family_name: 'A',
              clubs: { name: 'Club A', abbreviation: 'CA' },
            },
          },
          {
            id: 'reg-b',
            persons: {
              given_name: 'Bob',
              family_name: 'B',
              clubs: { name: 'Club B', abbreviation: 'CB' },
            },
          },
        ],
        error: null,
      });
      // Only match-1 has an assignment.
      const refereeAssignmentsChain = makeAwaitableChain({
        data: [
          {
            id: 'ra-1',
            match_id: 'match-1',
            role: 'arbitre_declarant',
            status: 'confirmed',
            person_id: 'person-1',
          },
          // Her custom skill was deleted since: no name, and never its id as one.
          {
            id: 'ra-2',
            match_id: 'match-1',
            role: 'custom-8f2a',
            status: 'pending',
            person_id: 'person-1',
          },
        ],
        error: null,
      });
      const globalPersonsChain = makeAwaitableChain({
        data: [{ id: 'person-1', given_name: 'Rita', family_name: 'Ref' }],
        error: null,
      });
      const refereeSkillsChain = makeAwaitableChain({
        data: [{ id: 'arbitre_declarant', color: 'red', name: 'Arbitre déclarant' }],
        error: null,
      });

      fromMock.mockImplementation(
        dispatchWithRulesetResolution([
          eventChain,
          tournamentChain,
          phasesChain,
          participantCountChain,
          waitlistCountChain,
          completedMatchCountChain,
          noPoolPhases,
          bracketSlotsChain,
          bracketMatchesChain,
          // The bouts are read page after page by id: the second page is empty.
          makeAwaitableChain({ data: [], error: null }),
          bracketRegsChain,
          // So are the Fighters' Registrations.
          makeAwaitableChain({ data: [], error: null }),
          refereeAssignmentsChain,
          // So are the bouts' referee duties.
          makeAwaitableChain({ data: [], error: null }),
          globalPersonsChain,
          refereeSkillsChain,
        ]),
      );

      const result = await service.getPublicTournamentStandings(
        'fal-2027',
        'longsword-open',
        MEMBER,
      );

      const slots = result.bracketSlots as Array<{ id: string; referees: unknown[] }>;
      const s1 = slots.find((s) => s.id === 'slot-1');
      const s2 = slots.find((s) => s.id === 'slot-2');
      const s3 = slots.find((s) => s.id === 'slot-3');
      expect(s1?.referees).toEqual([
        {
          role: 'arbitre_declarant',
          roleLabel: 'Arbitre déclarant',
          displayName: 'Rita Ref',
          status: 'confirmed',
          skillColor: 'red',
        },
        {
          role: 'custom-8f2a',
          roleLabel: null,
          displayName: 'Rita Ref',
          status: 'pending',
          skillColor: 'slate',
        },
      ]);
      // The double ignores the projection: without `name` every role would read as gone.
      expect(refereeSkillsChain.select).toHaveBeenCalledWith('id, name, color, sort_order');
      // Match with no assignment → empty; slot with no match → empty.
      expect(s2?.referees).toEqual([]);
      expect(s3?.referees).toEqual([]);
      expect(result.bracketSize).toBe(4);
      expect(result.bracketRounds).toBe(2);

      // The match-scoped referee query must filter scope_type='match', request
      // person_id, and (post-0063) never request the dropped user_id column.
      const selectCalls = refereeAssignmentsChain.select.mock.calls;
      expect(selectCalls.length).toBeGreaterThan(0);
      expect(String(selectCalls[0]![0])).toMatch(/\bmatch_id\b/);
      expect(String(selectCalls[0]![0])).toMatch(/\bperson_id\b/);
      expect(String(selectCalls[0]![0])).not.toMatch(/\buser_id\b/);
      expect(refereeAssignmentsChain.eq).toHaveBeenCalledWith('scope_type', 'match');
    });
  });

  describe('publishTournament', () => {
    it.each([
      ['publishTournament', 'published', 'draft'],
      ['unpublishTournament', 'draft', 'published'],
    ] as const)(
      '%s writes the Tournament status and touches no phase',
      async (method, status, from) => {
        // The Tournament status is the only public switch (operator ruling 91):
        // there is no phase flag left to keep in step.
        const tournamentLookup = makeChain({
          data: { id: 'tourn-1', event_id: 'event-1', status: from },
          error: null,
        });
        const eventLookup = makeChain({
          data: { id: 'event-1', organization_id: 'org-1', status: 'draft' },
          error: null,
        });
        const tournamentUpdate = {
          update: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          select: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'tourn-1', status }, error: null }),
        };
        fromMock
          .mockReturnValueOnce(tournamentLookup)
          .mockReturnValueOnce(eventLookup)
          .mockReturnValueOnce(tournamentUpdate);
        assertOrgRole.mockResolvedValue(undefined);

        await service[method]('tourn-1', 'user-1');

        expect(tournamentUpdate.update).toHaveBeenCalledTimes(1);
        expect(tournamentUpdate.update.mock.calls[0]![0]).toMatchObject({ status });
        // Only from the status the switch moves it from (ruling 1059.7).
        expect(tournamentUpdate.eq.mock.calls).toEqual([
          ['id', 'tourn-1'],
          ['status', from],
        ]);
        expect(fromMock).not.toHaveBeenCalledWith('phases');
      },
    );
  });

  describe('listTournaments aggregates', () => {
    it('returns waitlistCount + poolCount + bracketSize + pool/bracket fight counts + refereeCount per tournament', async () => {
      const tournamentsChain = makeChain({ data: null, error: null });
      tournamentsChain.order.mockResolvedValue({
        data: [{ id: 't-1', name: 'Longsword', max_participants: 12, status: 'published' }],
        error: null,
      });
      // Existing: registered count via grouped registrations fetch
      // (status IN registered/checked_in).
      const registeredChain = makeAwaitableChain({
        data: [
          { tournament_id: 't-1', status: 'registered' },
          { tournament_id: 't-1', status: 'checked_in' },
        ],
        error: null,
      });
      // NEW: grouped waitlist count.
      const waitlistChain = makeAwaitableChain({
        data: [{ tournament_id: 't-1' }, { tournament_id: 't-1' }, { tournament_id: 't-1' }],
        error: null,
      });
      // NEW: phases per tournament (id, type, tournament_id, config_json
      // for bracket size + pool flagging).
      const phasesChain = makeAwaitableChain({
        data: [
          {
            id: 'phase-pool-1',
            tournament_id: 't-1',
            type: 'pool',
            config_json: {},
          },
          {
            id: 'phase-bracket-1',
            tournament_id: 't-1',
            type: 'single_elim',
            config_json: { bracketSize: 16 },
          },
        ],
        error: null,
      });
      // Matches across all phases, bucketed pool vs bracket by phase type:
      // pool → 2 completed / 3 total; bracket → 1 completed / 2 total.
      const matches = [
        { id: 'm1', phase_id: 'phase-pool-1', pool_id: 'pool-a', status: 'completed' },
        { id: 'm2', phase_id: 'phase-pool-1', pool_id: 'pool-a', status: 'completed' },
        { id: 'm3', phase_id: 'phase-pool-1', pool_id: 'pool-b', status: 'scheduled' },
        { id: 'm4', phase_id: 'phase-bracket-1', pool_id: null, status: 'completed' },
        { id: 'm5', phase_id: 'phase-bracket-1', pool_id: null, status: 'running' },
      ];
      // Pools per phase (poolCount + pool→tournament for referee count).
      const poolsChain = makeAwaitableChain({
        data: [
          { id: 'pool-a', phase_id: 'phase-pool-1' },
          { id: 'pool-b', phase_id: 'phase-pool-1' },
          { id: 'pool-c', phase_id: 'phase-pool-1' },
          { id: 'pool-d', phase_id: 'phase-pool-1' },
        ],
        error: null,
      });
      // Duties — distinct persons on the Pools = {ref-1, ref-2, ref-3}: ref-3 holds one bout of
      // pool-a (ruling 1064), ref-4 a bracket bout.
      const duty = (id: string, person: string, on: { pool_id?: string; match_id?: string }) => ({
        id,
        event_id: 'event-1',
        scope_type: on.pool_id ? 'pool' : 'match',
        role: person,
        status: 'assigned',
        person_id: person,
        pool_id: null,
        match_id: null,
        ...on,
      });
      const boutsAndDuties = supabaseFrom({
        matches: { rows: matches },
        referee_assignments: {
          rows: [
            duty('d1', 'ref-1', { pool_id: 'pool-a' }),
            duty('d2', 'ref-2', { pool_id: 'pool-a' }),
            duty('d3', 'ref-1', { pool_id: 'pool-b' }),
            duty('d4', 'ref-3', { match_id: 'm1' }),
            duty('d5', 'ref-4', { match_id: 'm4' }),
          ],
        },
      });

      // Per-phase venues: round 2's Pools @ Hall C, round 1's @ Hall A, bracket @ Hall B (0314).
      const phaseVenuesChain = makeAwaitableChain({
        data: [
          {
            tournament_id: 't-1',
            phase_kind: 'pool',
            round: 2,
            venues: { id: 'v-3', name: 'Hall C' },
          },
          {
            tournament_id: 't-1',
            phase_kind: 'pool',
            round: 1,
            venues: { id: 'v-1', name: 'Hall A' },
          },
          {
            tournament_id: 't-1',
            phase_kind: 'bracket',
            round: 1,
            venues: { id: 'v-2', name: 'Hall B' },
          },
        ],
        error: null,
      });

      // Registrations is queried twice: registered then waitlist. Use a
      // shift queue so the test doesn't couple to call-site indices.
      const regCalls = [registeredChain, waitlistChain];
      fromMock.mockImplementation((table: string) => {
        // The visibility gate reads `events` before the list fans out.
        if (table === 'events') return publishedEventChain(makeChain);
        if (table === 'tournaments') return tournamentsChain;
        if (table === 'registrations') return regCalls.shift() ?? waitlistChain;
        if (table === 'phases') return phasesChain;
        if (table === 'matches') return boutsAndDuties(table);
        if (table === 'pools') return poolsChain;
        if (table === 'referee_assignments') return boutsAndDuties(table);
        if (table === 'tournament_phase_venues') return phaseVenuesChain;
        throw new Error(`unexpected table ${table}`);
      });

      const result = (await service.listTournaments('event-1', MEMBER)) as Array<{
        id: string;
        registered: number;
        waitlistCount: number;
        poolCount: number;
        bracketSize: number;
        poolFightsTotal: number;
        poolFightsCompleted: number;
        bracketFightsTotal: number;
        bracketFightsCompleted: number;
        refereeCount: number;
        scheduledStart: string | null;
        scheduledEnd: string | null;
        phaseVenues: {
          pools: Array<{ round: number; venue: { id: string; name: string } | null }>;
          swiss: { id: string; name: string } | null;
          bracket: { id: string; name: string } | null;
        };
      }>;

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        id: 't-1',
        registered: 2,
        waitlistCount: 3,
        poolCount: 4,
        bracketSize: 16,
        poolFightsTotal: 3,
        poolFightsCompleted: 2,
        bracketFightsTotal: 2,
        bracketFightsCompleted: 1,
        refereeCount: 3,
        phaseVenues: {
          pools: [
            { round: 1, venue: { id: 'v-1', name: 'Hall A' } },
            { round: 2, venue: { id: 'v-3', name: 'Hall C' } },
          ],
          swiss: null,
          bracket: { id: 'v-2', name: 'Hall B' },
        },
      });
      expect(phaseVenuesChain.select).toHaveBeenCalledWith(
        'tournament_id, phase_kind, round, venues(id, name)',
      );
    });

    // Team Tournaments, slice 1b-1: a team Tournament's entrants are its teams. The admin list
    // showed "Registered 0 / 8" beside 6 teams, while the 9th was refused tournament_full.
    it('counts a team Tournament its teams, on its row only; an individual row is unchanged', async () => {
      const tournamentsChain = makeChain({ data: null, error: null });
      tournamentsChain.order.mockResolvedValue({
        data: [
          { id: 't-1', name: 'Longsword', status: 'published', entrant_kind: 'individual' },
          { id: 't-2', name: 'Team Longsword', status: 'published', entrant_kind: 'team' },
          { id: 't-3', name: 'Team Sabre', status: 'published', entrant_kind: 'team' },
        ],
        error: null,
      });
      const empty = () => makeAwaitableChain({ data: [], error: null });
      const teamsChain = makeAwaitableChain({
        data: [{ tournament_id: 't-2' }, { tournament_id: 't-2' }, { tournament_id: 't-2' }],
        error: null,
      });
      fromMock.mockImplementation((table: string) => {
        if (table === 'events') return publishedEventChain(makeChain);
        if (table === 'tournaments') return tournamentsChain;
        if (table === 'teams') return teamsChain;
        return empty();
      });

      const rows = (await service.listTournaments('event-1', MEMBER)) as Array<
        Record<string, unknown>
      >;

      expect(rows.map((row) => [row['id'], row['teamCount']])).toEqual([
        ['t-1', undefined],
        ['t-2', 3],
        ['t-3', 0],
      ]);
      expect(rows[0]).not.toHaveProperty('teamCount');
      expect(selectsFor(fromMock as never, 'teams')).toEqual(['tournament_id']);
      // One grouped read, over the team Tournaments only, of the teams still in (ruling 1347).
      expect(teamsChain.in).toHaveBeenCalledWith('tournament_id', ['t-2', 't-3']);
      expect(teamsChain.is.mock.calls).toEqual([['out_status', null]]);
    });

    it('reads no team when the Event has no team Tournament', async () => {
      const tournamentsChain = makeChain({ data: null, error: null });
      tournamentsChain.order.mockResolvedValue({
        data: [{ id: 't-1', name: 'Longsword', status: 'published', entrant_kind: 'individual' }],
        error: null,
      });
      fromMock.mockImplementation((table: string) => {
        if (table === 'events') return publishedEventChain(makeChain);
        if (table === 'tournaments') return tournamentsChain;
        if (table === 'teams') throw new Error('no team read for an Event without team Tournament');
        return makeAwaitableChain({ data: [], error: null });
      });
      const rows = await service.listTournaments('event-1', MEMBER);
      expect(rows[0]).not.toHaveProperty('teamCount');
    });

    /**
     * One Tournament with a long bout early, a short one last, and one nobody has
     * placed; every other table the list reads is empty. Returns the bouts read.
     */
    function routeTournamentList() {
      const tournamentsChain = makeChain({ data: null, error: null });
      tournamentsChain.order.mockResolvedValue({
        data: [{ id: 't-1', name: 'Longsword', max_participants: 12, status: 'published' }],
        error: null,
      });
      const empty = () => makeAwaitableChain({ data: [], error: null });
      const phasesChain = makeAwaitableChain({
        data: [{ id: 'phase-pool-1', tournament_id: 't-1', type: 'pool', config_json: {} }],
        error: null,
      });
      const bout = (id: string, scheduledAt: string | null, override: number | null) => ({
        id,
        phase_id: 'phase-pool-1',
        planned_duration_override_minutes: override,
        status: 'scheduled',
        scheduled_at: scheduledAt,
      });
      // A long bout early, a short one last, and one nobody has placed.
      const matchesChain = makeAwaitableChain({
        data: [
          bout('m-long', '2027-06-21T09:00:00.000Z', 30),
          bout('m-last', '2027-06-21T09:10:00.000Z', null),
          bout('m-unplaced', null, null),
        ],
        error: null,
      });
      fromMock.mockImplementation((table: string) => {
        if (table === 'events') return publishedEventChain(makeChain);
        if (table === 'tournaments') return tournamentsChain;
        if (table === 'phases') return phasesChain;
        if (table === 'matches') return matchesChain;
        if (
          ['registrations', 'pools', 'referee_assignments', 'tournament_phase_venues'].includes(
            table,
          )
        ) {
          return empty();
        }
        throw new Error(`unexpected table ${table}`);
      });
      return matchesChain;
    }

    type AgendaRow = { scheduledStart: string | null; scheduledEnd: string | null };

    it('ends a Tournament when its last placed bout is planned to finish, not when it starts', async () => {
      const matchesChain = routeTournamentList();
      resolveMatchLengthsMock.mockResolvedValueOnce(
        new Map([
          ['m-long', 30],
          ['m-last', 5],
        ]),
      );

      const [row] = (await service.listTournaments('event-1', MEMBER)) as AgendaRow[];

      expect(row).toMatchObject({
        scheduledStart: '2027-06-21T09:00:00.000Z',
        // The long bout ends at 09:30; the last START was 09:10.
        scheduledEnd: '2027-06-21T09:30:00.000Z',
      });
      expect(resolveMatchLengthsMock).toHaveBeenCalledTimes(1);
      expect(resolveMatchLengthsMock.mock.calls[0]?.[1]).toBe('event-1');
      expect(resolveMatchLengthsMock.mock.calls[0]?.[2]).toEqual([
        { id: 'm-long', phaseId: 'phase-pool-1', plannedDurationOverrideMinutes: 30 },
        { id: 'm-last', phaseId: 'phase-pool-1', plannedDurationOverrideMinutes: null },
      ]);
      // The double ignores the projection: assert the columns the lengths need.
      expect(matchesChain.select).toHaveBeenCalledWith(
        'id, phase_id, planned_duration_override_minutes, status, scheduled_at',
      );
    });

    it('still lists every Tournament when the lengths cannot be read, its end unknown and the reason logged', async () => {
      // The list feeds the public event home and most organiser pages; only the
      // agenda's end needs a length. A failed read must not empty all of them.
      routeTournamentList();
      resolveMatchLengthsMock.mockRejectedValueOnce(new BadRequestException('statement timeout'));
      const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

      try {
        const rows = (await service.listTournaments('event-1', MEMBER)) as AgendaRow[];

        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          scheduledStart: '2027-06-21T09:00:00.000Z',
          scheduledEnd: null,
        });
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('statement timeout'));
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('listPublicParticipants waitlist projection', () => {
    it('marks waitlist registrations with registrationState=waitlist', async () => {
      const eventChain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      const tournamentsChain = makeAwaitableChain({
        data: [{ id: 't-1', slug: 'longsword', name: 'Longsword', color: null }],
        error: null,
      });
      // One person on the waitlist, one person registered.
      const regsChain = makeAwaitableChain({
        data: [
          {
            tournament_id: 't-1',
            person_id: 'p-1',
            status: 'registered',
            waitlist_position: null,
          },
          {
            tournament_id: 't-1',
            person_id: 'p-2',
            status: 'waitlist',
            waitlist_position: 1,
          },
        ],
        error: null,
      });
      const personsChain = makeAwaitableChain({
        data: [
          { id: 'p-1', given_name: 'Alice', family_name: 'A', club_id: null },
          { id: 'p-2', given_name: 'Bob', family_name: 'B', club_id: null },
        ],
        error: null,
      });

      fromMock
        .mockReturnValueOnce(eventChain)
        .mockReturnValueOnce(tournamentsChain)
        .mockReturnValueOnce(regsChain)
        .mockReturnValueOnce(personsChain)
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })) // event_referees
        .mockReturnValueOnce(makeAwaitableChain({ data: [], error: null })); // event_instructors

      const result = await service.listPublicParticipants('fal-2027', MEMBER);

      const bob = result.find((r) => r.personId === 'p-2');
      expect(bob).toBeDefined();
      expect(bob!.tournaments).toHaveLength(1);
      expect(bob!.tournaments[0]).toMatchObject({
        id: 't-1',
        registrationState: 'waitlist',
        waitlistPosition: 1,
      });

      const alice = result.find((r) => r.personId === 'p-1');
      expect(alice).toBeDefined();
      expect(alice!.tournaments[0]).toMatchObject({
        id: 't-1',
        registrationState: 'active',
      });
    });
  });

  describe('getPublicTournamentStandings aggregates', () => {
    // Placed last in the file because a failing assertion in this
    // suite throws before the test can drain its mockReturnValueOnce
    // queue. Subsequent tests would inherit stale mocks otherwise —
    // vi.clearAllMocks() clears call history but NOT the pending
    // implementation queue.
    it('returns participantCount on the tournament header for a published tournament', async () => {
      const eventChain = makeChain({
        data: { id: 'event-1', slug: 'fal-2027' },
        error: null,
      });
      const tournamentChain = makeChain({
        data: {
          id: 'tournament-1',
          name: 'Longsword Open',
          weapon: 'longsword',
          entrant_kind: 'individual',
          ruleset_code: 'TF_v1',
          status: 'published',
          logo_url: null,
        },
        error: null,
      });
      const phasesChain = makeAwaitableChain({ data: [], error: null });
      // NEW — registrations COUNT for participantCount (status IN
      // ('registered','checked_in') AND tournament_id = ?).
      const participantCountChain = makeAwaitableChain({ count: 23, error: null });
      // NEW — registrations COUNT for waitlistCount (status='waitlist').
      const waitlistCountChain = makeAwaitableChain({ count: 4, error: null });
      fromMock.mockImplementation(
        dispatchWithRulesetResolution([
          eventChain,
          tournamentChain,
          phasesChain,
          participantCountChain,
          waitlistCountChain,
        ]),
      );

      const result = await service.getPublicTournamentStandings(
        'fal-2027',
        'longsword-open',
        MEMBER,
      );

      expect(result.tournament).toMatchObject({
        participantCount: 23,
        waitlistCount: 4,
        refereeCount: 0,
        poolCount: 0,
        completedMatchCount: 0,
      });
    });
  });

  describe('getEventReadiness', () => {
    const EVENT = { id: 'event-1', organization_id: 'org-1', status: 'draft' };

    /**
     * Dispatched purely BY TABLE NAME rather than from an ordered queue. The
     * readiness read fires two `Promise.all` batches, so an ordered queue
     * would encode the batching order as if it were a contract and break the
     * moment a lookup moves between batches — see the mock-dispatch note in
     * the readiness slice. Every table it touches is distinct, so names are
     * unambiguous, and an unlisted table throws instead of silently
     * answering `[]` and turning a wrong query into a green test.
     */
    function dispatchByTable(tables: Record<string, unknown>) {
      return (table: string): unknown => {
        if (!(table in tables)) throw new Error(`unexpected table in readiness read: ${table}`);
        // Read page by page: the double must answer the page after the last one.
        if (['referee_assignments', 'matches', 'pool_members'].includes(table))
          return supabaseFrom({ [table]: { rows: tables[table] as SupabaseRow[] } })(table);
        return makeFullChain({ data: tables[table], error: null });
      };
    }

    const BOUT = { id: 'm1', scheduled_at: '2026-08-01T09:00:00Z' };

    /** A one-tournament event that passes every check. */
    function readyTables(overrides: Record<string, unknown> = {}) {
      return {
        events: EVENT,
        tournaments: [{ id: 't1', name: 'Longsword', ruleset_code: 'TF_v1' }],
        registrations: [
          { id: 'r1', tournament_id: 't1', person_id: 'p1', status: 'confirmed' },
          { id: 'r2', tournament_id: 't1', person_id: 'p2', status: 'confirmed' },
        ],
        phases: [{ id: 'ph1', tournament_id: 't1', type: 'pool', config_json: null }],
        lices: [{ id: 'l1' }],
        event_staff_lice_assignments: [{ lice_id: 'l1' }],
        pool_members: ['r1', 'r2'].map((id) => ({
          id: `pm-${id}`,
          pool_id: 'pool1',
          registration_id: id,
        })),
        // One place per Pool in this Event's Staffing; the Tournament has none of its own.
        tournament_slot_config: [],
        event_slot_config_default: [{ phase_type: 'pool' }, { phase_type: 'bracket' }],
        tournament_penalty_reviews: [],
        // Roster quality: both registered fighters fully resolved, so the three
        // roster rows report green and no test below has to account for them.
        persons: ['1', '2'].map((n) => ({
          id: `p${n}`,
          club_id: 'c1',
          hema_ratings_id: `HR-${n}`,
          global_person_id: `gp${n}`,
          global_persons: { hema_ratings_id: `HR-${n}` },
        })),
        pools: [{ id: 'pool1', phase_id: 'ph1' }],
        swiss_rounds: [],
        matches: [{ ...BOUT, phase_id: 'ph1', pool_id: 'pool1', lice_id: 'l1' }],
        referee_assignments: [
          {
            id: 'd1',
            event_id: 'event-1',
            scope_type: 'pool',
            status: 'assigned',
            pool_id: 'pool1',
            match_id: null,
            person_id: 'ref',
            role: 'arbitre_declarant',
          },
        ],
        ...overrides,
      };
    }

    it('gates on the scorekeeper role before reading anything', async () => {
      assertOrgRole.mockRejectedValueOnce(new ForbiddenException('nope'));
      fromMock.mockImplementation(dispatchByTable(readyTables()));

      await expect(service.getEventReadiness('event-1', 'user-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'scorekeeper');
    });

    it('reports a fully prepared event as ok', async () => {
      fromMock.mockImplementation(dispatchByTable(readyTables()));

      const result = await service.getEventReadiness('event-1', 'user-1');

      expect(result.worst).toBe('ok');
      expect(result.counts.warn).toBe(0);
      expect(result.counts.critical).toBe(0);
      expect(result.eventId).toBe('event-1');
      expect(result.eventStatus).toBe('draft');
      expect(result.tournaments).toEqual([{ id: 't1', name: 'Longsword' }]);
    });

    it('turns an unstaffed pool into a warn against its tournament', async () => {
      fromMock.mockImplementation(dispatchByTable(readyTables({ referee_assignments: [] })));

      const result = await service.getEventReadiness('event-1', 'user-1');

      const check = result.checks.find((c) => c.key === 'poolReferees');
      expect(check).toMatchObject({
        level: 'warn',
        tournamentId: 't1',
        values: { places: 1, missing: 1, total: 1 },
      });
      expect(result.worst).toBe('warn');
    });

    it("counts the places of the Tournament's own Staffing, and the three roles with none", async () => {
      const placesLeft = async (tables: Record<string, unknown>) => {
        fromMock.mockImplementation(dispatchByTable(readyTables(tables)));
        const { checks } = await service.getEventReadiness('event-1', 'user-1');
        return checks.find((c) => c.key === 'poolReferees')?.values?.['places'];
      };
      const own = ['pool', 'pool', 'bracket'].map((phase_type) => ({
        tournament_id: 't1',
        phase_type,
      }));
      expect(await placesLeft({ tournament_slot_config: own })).toBe(1);
      expect(await placesLeft({ event_slot_config_default: [] })).toBe(2);
    });

    it('says the piste with no scorekeeper and the Fighter in no Pool', async () => {
      fromMock.mockImplementation(
        dispatchByTable(readyTables({ event_staff_lice_assignments: [], pool_members: [] })),
      );
      const { checks } = await service.getEventReadiness('event-1', 'user-1');
      expect(checks.find((c) => c.key === 'pisteScorers')?.values).toEqual({
        missing: 1,
        total: 1,
      });
      expect(checks.find((c) => c.key === 'pooledFighters')?.values).toEqual({ missing: 2 });
    });

    it('counts what closing the Event would leave open', async () => {
      const bout = {
        phase_id: 'ph1',
        pool_id: 'pool1',
        lice_id: 'l1',
        scheduled_at: BOUT.scheduled_at,
      };
      const matches = ['scheduled', 'paused', 'completed', 'voided'].map((status, n) => ({
        ...bout,
        id: `m${n}`,
        status,
      }));
      const reviews = [{ tournament_id: 't1' }];
      fromMock.mockImplementation(
        dispatchByTable(readyTables({ matches, tournament_penalty_reviews: reviews })),
      );
      const result = await service.getEventReadiness('event-1', 'user-1');
      expect(result.openBouts).toBe(2);
      expect(result.checks.find((c) => c.key === 'penaltyReviews')?.values).toEqual({ count: 1 });
    });

    it('asks for the active accounts and the waiting reviews alone', async () => {
      const chainOf = async (asked: string) => {
        const chain = makeFullChain({ data: [], error: null });
        fromMock.mockImplementation((table: string) =>
          table === asked ? chain : dispatchByTable(readyTables())(table),
        );
        await service.getEventReadiness('event-1', 'user-1');
        // In an object: the chain is a thenable, and a promise of it would run it.
        return { chain };
      };
      const { chain: accounts } = await chainOf('event_staff_lice_assignments');
      expect(accounts['select']).toHaveBeenCalledWith(
        'lice_id, event_staff_accounts!inner(status)',
      );
      expect(accounts['eq']).toHaveBeenCalledWith('event_staff_accounts.status', 'active');
      const { chain: reviews } = await chainOf('tournament_penalty_reviews');
      expect(reviews['in']).toHaveBeenCalledWith('tournament_id', ['t1']);
      expect(reviews['eq']).toHaveBeenCalledWith('status', 'pending');
    });

    it('turns a thin field into a critical', async () => {
      fromMock.mockImplementation(
        dispatchByTable(
          readyTables({
            registrations: [{ tournament_id: 't1', person_id: 'p1', status: 'confirmed' }],
          }),
        ),
      );

      const result = await service.getEventReadiness('event-1', 'user-1');

      expect(result.checks.find((c) => c.key === 'fighters')).toMatchObject({
        level: 'critical',
        values: { count: 1 },
      });
      expect(result.worst).toBe('critical');
    });

    it('warns when the event has no pistes', async () => {
      fromMock.mockImplementation(dispatchByTable(readyTables({ lices: [] })));

      const result = await service.getEventReadiness('event-1', 'user-1');

      expect(result.checks.find((c) => c.key === 'pistes')).toMatchObject({
        level: 'warn',
        tournamentId: null,
      });
    });

    it('reports an event with no tournaments as critical, skipping the downstream reads', async () => {
      fromMock.mockImplementation(dispatchByTable(readyTables({ tournaments: [] })));

      const result = await service.getEventReadiness('event-1', 'user-1');

      expect(result.checks.map((c) => c.key)).toEqual(['tournaments', 'pistes']);
      expect(result.worst).toBe('critical');
      // Nothing hangs off zero tournaments, so no `.in(..., [])` round-trips
      // and no assignment read whose answer could not matter. `persons` is in
      // that set too: with nothing to register for there are no active
      // fighters, the roster-quality rows omit themselves, and reading the
      // roster would buy an answer no rule looks at.
      expect(new Set(fromMock.mock.calls.map(([table]) => table))).toEqual(
        new Set(['events', 'tournaments', 'lices']),
      );
    });

    it('reports roster quality over registered fighters only', async () => {
      // `persons` is event-scoped and carries staff and instructor rows. A
      // volunteer with no club must not appear as a roster gap.
      fromMock.mockImplementation(
        dispatchByTable(
          readyTables({
            persons: [
              {
                id: 'p1',
                club_id: null,
                hema_ratings_id: null,
                global_person_id: null,
                global_persons: null,
              },
              {
                id: 'p2',
                club_id: 'c1',
                hema_ratings_id: 'HR-2',
                global_person_id: 'gp2',
                global_persons: null,
              },
              {
                id: 'volunteer',
                club_id: null,
                hema_ratings_id: null,
                global_person_id: null,
                global_persons: null,
              },
            ],
          }),
        ),
      );

      const result = await service.getEventReadiness('event-1', 'user-1');
      const roster = result.checks.filter((c) => c.key.startsWith('roster'));

      expect(roster.map((c) => [c.key, c.level, c.values])).toEqual([
        ['rosterIdentity', 'warn', { missing: 1, total: 2 }],
        ['rosterClub', 'info', { missing: 1, total: 2 }],
        ['rosterRatings', 'info', { missing: 1, total: 2 }],
      ]);
    });

    it('reads only live pool- and match-scoped assignments', async () => {
      const chain = makeFullChain({ data: [], error: null });
      fromMock.mockImplementation((table: string) =>
        table === 'referee_assignments'
          ? chain
          : dispatchByTable(readyTables())(table as unknown as string),
      );

      await service.getEventReadiness('event-1', 'user-1');

      expect(chain['in']).toHaveBeenCalledWith('scope_type', ['pool', 'match']);
      expect(chain['in']).toHaveBeenCalledWith('status', ['assigned', 'confirmed', 'pending']);
    });

    it('surfaces a query failure rather than reporting a green event', async () => {
      quietFailedCalls();
      fromMock.mockImplementation((table: string) =>
        table === 'lices'
          ? makeFullChain({ data: null, error: { message: 'lices exploded' } })
          : dispatchByTable(readyTables())(table as unknown as string),
      );

      const err = await service.getEventReadiness('event-1', 'user-1').catch((e: unknown) => e);
      expect(err).toBeInstanceOf(OwnWordsError);
      expect((err as Error).message).toBe('the read of lices: no code');
    });
  });
});
