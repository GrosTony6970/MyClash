import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { ScheduleGridService, sideSource } from './schedule-grid.service';
import { readableEvent } from '../../common/auth/competition-visibility';

/**
 * The visibility gate is mocked, not exercised, for one reason: `queueTables`
 * below drives `fromMock` as an ORDERED mockReturnValueOnce sequence, so the
 * gate's own `events` read would shift every queued chain by one and desync
 * every spec in this file. schedule-grid.drafts.test.ts owns its behaviour
 * (ruling 129); this file owns that it is CALLED, before any data is read.
 */
vi.mock('../../common/auth/competition-visibility', () => ({
  readableEvent: vi.fn((_deps: unknown, id: string) => Promise.resolve({ id })),
  visibleTournaments: vi.fn((...args: unknown[]) => Promise.resolve(args[2])),
}));
const readableEventMock = vi.mocked(readableEvent);

/**
 * The length helper is mocked for the same reason: it makes reads of its own
 * (the sheet, the phases, sometimes the bracket) and each would shift the queue.
 * What it resolves is owned by `match-lengths.test.ts`; what this file owns is
 * the rows handed to it and that its answer reaches the card — both asserted in
 * `schedule-grid.service.lengths.test.ts`, which drives the same queue.
 */
vi.mock('./match-lengths', () => ({
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));
// The sheet read too (the lengths and the Pools' rests), for the same reason.
vi.mock('../programme/programme-sheet', () => ({
  readProgrammeSheet: vi.fn(() => Promise.resolve({ minRestMinutes: 10, tournaments: [] })),
}));

const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock } };
const mockOrgs = { assertOrgRole: vi.fn() };
/** Every spec below reads a published event; the gate is asserted separately. */
const anyCaller = { userId: 'user-1', staff: null };

function makeChain(result: unknown) {
  const promise = Promise.resolve(result);
  const chain = Object.assign(promise, {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    order: vi.fn(),
    limit: vi.fn(),
  });
  for (const key of ['select', 'eq', 'in', 'order', 'gt', 'limit']) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }
  return chain;
}

/**
 * Sets up the supabase `from()` mock for the sequential table fetches the
 * service performs:
 *   tournaments → phases → matches → [pools] → [bracket_slots] → vw_tournament_query_matches
 * Pools / bracket_slots are only queried when at least one match has a
 * pool_id / bracket_slot_id. Fighter names come from the
 * vw_tournament_query_matches view, queried whenever there is ≥1 match —
 * so a `names` chain is queued for any non-empty `matches`.
 */
function queueTables(opts: {
  tournaments: unknown;
  phases?: unknown;
  matches?: unknown;
  pools?: unknown;
  bracketSlots?: unknown;
  names?: unknown;
}) {
  fromMock.mockReturnValueOnce(makeChain({ data: opts.tournaments, error: null }));
  if (opts.phases !== undefined) {
    fromMock.mockReturnValueOnce(makeChain({ data: opts.phases, error: null }));
  }
  if (opts.matches !== undefined) {
    fromMock.mockReturnValueOnce(makeChain({ data: opts.matches, error: null }));
    // Paged by id: a non-empty page is followed by an empty one.
    const paged = Array.isArray(opts.matches) && opts.matches.length > 0;
    if (paged) fromMock.mockReturnValueOnce(makeChain({ data: [], error: null }));
  }
  if (opts.pools !== undefined) {
    fromMock.mockReturnValueOnce(makeChain({ data: opts.pools, error: null }));
  }
  if (opts.bracketSlots !== undefined) {
    fromMock.mockReturnValueOnce(makeChain({ data: opts.bracketSlots, error: null }));
  }
  // The service queries the names view after the early-return guard, i.e.
  // only when matches is a non-empty array.
  if (Array.isArray(opts.matches) && opts.matches.length > 0) {
    fromMock.mockReturnValueOnce(makeChain({ data: opts.names ?? [], error: null }));
  }
}

describe('sideSource', () => {
  it.each([
    ['winner_of', 'winner of R1P1', { kind: 'winner_of', ref: 'R1P1' }],
    ['loser_of', 'loser of R4P2', { kind: 'loser_of', ref: 'R4P2' }],
    ['winner_of', 'R1P1', { kind: 'winner_of', ref: 'R1P1' }],
    ['seed', '3', { kind: 'seed', ref: '3' }],
  ])('reads %s %j', (type, ref, source) => {
    expect(sideSource(type, ref)).toEqual(source);
  });

  it('is null for a source no screen has words for, and for none', () => {
    expect(sideSource('made_up', 'foo')).toBeNull();
    expect(sideSource(null, 'R1P1')).toBeNull();
    expect(sideSource('winner_of', null)).toBeNull();
  });
});

describe('ScheduleGridService', () => {
  let service: ScheduleGridService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new ScheduleGridService(mockSupabase as never, mockOrgs as never);
  });

  it('returns matches across pool + bracket phases for the event', async () => {
    queueTables({
      tournaments: [
        { id: 't1', name: 'Longsword Open', color: 'red' },
        { id: 't2', name: 'Saber Cup', color: 'blue' },
      ],
      phases: [
        { id: 'ph-pool', type: 'pool', tournament_id: 't1' },
        { id: 'ph-bracket', type: 'single_elim', tournament_id: 't1' },
        { id: 'ph-pool-2', type: 'pool', tournament_id: 't2' },
      ],
      matches: [
        {
          id: 'match-pool',
          match_number_label: 'P1-M1',
          status: 'scheduled',
          lice_id: 'lice-1',
          scheduled_at: '2026-05-30T10:00:00.000Z',
          phase_id: 'ph-pool',
          red_registration_id: 'reg-red',
          blue_registration_id: 'reg-blue',
        },
        {
          id: 'match-bracket',
          match_number_label: 'QF-1',
          status: 'scheduled',
          lice_id: 'lice-2',
          scheduled_at: '2026-05-30T14:00:00.000Z',
          phase_id: 'ph-bracket',
          red_registration_id: null,
          blue_registration_id: null,
        },
      ],
      names: [
        { match_id: 'match-pool', red_name: 'Red Fighter', blue_name: 'Blue Fighter' },
        // match-bracket has no resolved fighters yet (no view row).
      ],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    expect(result).toHaveLength(2);
    const pool = result.find((m) => m.id === 'match-pool')!;
    const bracket = result.find((m) => m.id === 'match-bracket')!;
    expect(pool.tournamentName).toBe('Longsword Open');
    expect(pool.phaseType).toBe('pool');
    expect(pool.redFighterName).toBe('Red Fighter');
    expect(bracket.phaseType).toBe('single_elim');
    expect(bracket.tournamentName).toBe('Longsword Open');
    // Bracket round 2+ matches have null registrations until the bracket advances.
    expect(bracket.redFighterName).toBeNull();
    // Tournament color projected onto every match so the FE can tint
    // cards by their parent tournament.
    expect(pool.tournamentColor).toBe('red');
    expect(bracket.tournamentColor).toBe('red');
  });

  it('returns matches with null scheduled_at so the unscheduled sidebar can render them', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Cup' }],
      phases: [{ id: 'ph-pool', type: 'pool', tournament_id: 't1' }],
      matches: [
        {
          id: 'match-1',
          match_number_label: 'P1-M1',
          status: 'scheduled',
          lice_id: null,
          scheduled_at: null,
          phase_id: 'ph-pool',
          red_registration_id: null,
          blue_registration_id: null,
        },
      ],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    expect(result).toHaveLength(1);
    expect(result[0]!.scheduledAt).toBeNull();
    expect(result[0]!.liceId).toBeNull();
  });

  it('returns an empty list when the event has no tournaments', async () => {
    queueTables({ tournaments: [] });
    await expect(service.listEventSchedule('event-1', anyCaller)).resolves.toEqual([]);
  });

  it('returns an empty list when phases exist but no matches do', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Cup' }],
      phases: [{ id: 'ph-pool', type: 'pool', tournament_id: 't1' }],
      matches: [],
    });
    await expect(service.listEventSchedule('event-1', anyCaller)).resolves.toEqual([]);
  });

  it('projects the canonical roundCode (LSW-P1-M1) for a pool match', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Longsword Open', weapon: 'Longsword' }],
      phases: [{ id: 'ph-pool', type: 'pool', tournament_id: 't1', config_json: null }],
      matches: [
        {
          id: 'm1',
          match_number_label: 'L1-PA-M1',
          status: 'scheduled',
          lice_id: null,
          scheduled_at: null,
          phase_id: 'ph-pool',
          pool_id: 'pool-1',
          bracket_slot_id: null,
          red_registration_id: null,
          blue_registration_id: null,
        },
      ],
      pools: [{ id: 'pool-1', name: 'Pool A', tier: 'upper', sort_order: 0 }],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    expect(result).toHaveLength(1);
    expect(result[0]!.roundCode).toBe('LSW-P1-M1');
    expect([result[0]!.poolName, result[0]!.poolTier]).toEqual(['Pool A', 'upper']); // S2 part 3
  });

  // bracket_size lives on phases.config_json (jsonb), NOT on tournaments —
  // the column was never created at the SQL level. Without this lookup
  // the bracket round label degrades to `B{round}` (e.g. LSW-B-B2-M1
  // instead of LSW-B-SF-M1) which is how operators previously had to
  // read bracket cards.
  it('resolves bracketSize from phases.config_json for bracket matches', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Longsword Open', weapon: 'Longsword' }],
      phases: [
        { id: 'ph-br', type: 'single_elim', tournament_id: 't1', config_json: { bracketSize: 8 } },
      ],
      matches: [
        {
          id: 'm1',
          match_number_label: '1',
          status: 'scheduled',
          lice_id: null,
          scheduled_at: null,
          phase_id: 'ph-br',
          pool_id: null,
          bracket_slot_id: 'slot-sf-1',
          red_registration_id: null,
          blue_registration_id: null,
        },
      ],
      bracketSlots: [
        { id: 'slot-sf-1', round: 2, source_a_type: 'winner_of', source_a_ref: 'winner of R1P1' },
      ].map((slot) => ({ ...slot, source_b_type: 'seed', source_b_ref: '3' })),
      names: [{ match_id: 'm1', red_name: null, blue_name: 'Bob' }],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    expect(result).toHaveLength(1);
    // bracketSize 8 + round 2 → semifinal (4 fighters remaining)
    expect(result[0]!.roundCode).toBe('LSW-B-SF-M1');
    // Who the empty side waits for, as facts; nothing for the side that has its Fighter.
    expect(result[0]).toMatchObject({
      ...{ redFighterName: null, redSource: { kind: 'winner_of', ref: 'R1P1' } },
      ...{ blueFighterName: 'Bob', blueSource: null },
    });
  });

  // mainBracketSize is the double-elim losers-bracket fallback; the
  // helper at matches.service.ts:148 reads either key.
  it('falls back to mainBracketSize when bracketSize is missing', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Longsword Open', weapon: 'Longsword' }],
      phases: [
        {
          id: 'ph-br',
          type: 'double_elim',
          tournament_id: 't1',
          config_json: { mainBracketSize: 8 },
        },
      ],
      matches: [
        {
          id: 'm1',
          match_number_label: '1',
          status: 'scheduled',
          lice_id: null,
          scheduled_at: null,
          phase_id: 'ph-br',
          pool_id: null,
          bracket_slot_id: 'slot-f-1',
          red_registration_id: null,
          blue_registration_id: null,
        },
      ],
      bracketSlots: [{ id: 'slot-f-1', round: 3 }],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    // mainBracketSize 8 + round 3 → final (2 fighters remaining)
    expect(result[0]!.roundCode).toBe('LSW-B-F-M1');
  });

  it('resolves fighter names from the vw_tournament_query_matches view', async () => {
    queueTables({
      tournaments: [{ id: 't1', name: 'Cup' }],
      phases: [{ id: 'ph', type: 'pool', tournament_id: 't1' }],
      matches: [
        {
          id: 'm1',
          match_number_label: 'P1-M1',
          status: 'scheduled',
          lice_id: null,
          scheduled_at: null,
          phase_id: 'ph',
          red_registration_id: 'reg-a',
          blue_registration_id: 'reg-b',
        },
      ],
      names: [{ match_id: 'm1', red_name: 'Alice', blue_name: 'Bob' }],
    });

    const result = await service.listEventSchedule('event-1', anyCaller);
    expect(result[0]!.redFighterName).toBe('Alice');
    expect(result[0]!.blueFighterName).toBe('Bob');

    // queueTables pushes chains in order: tournaments, phases, matches, the empty last page of
    // matches, names. The names view lookup is the 5th from() call.
    const namesChain = fromMock.mock.results[4]!.value;
    expect(namesChain.limit).toHaveBeenCalledWith(1);
  });

  /**
   * Every row this service returns carries both fighters' names, and the route
   * is @Public(). Before the gate, a draft event's whole roster was one request
   * away for anyone holding the id — which `GET /events/:slug`, also public,
   * hands out. The gate has to run BEFORE the reads, not filter after them.
   */
  describe('visibility gate', () => {
    it('gates on the event before reading a single row', async () => {
      queueTables({ tournaments: [] });

      await service.listEventSchedule('event-1', anyCaller);

      expect(readableEventMock).toHaveBeenCalledWith(
        expect.objectContaining({ supabase: mockSupabase, orgs: mockOrgs }),
        'event-1',
        anyCaller,
      );
      expect(readableEventMock.mock.invocationCallOrder[0]!).toBeLessThan(
        fromMock.mock.invocationCallOrder[0]!,
      );
    });

    it('returns nothing at all when the gate refuses', async () => {
      readableEventMock.mockRejectedValueOnce(new NotFoundException('Event not found'));
      queueTables({
        tournaments: [{ id: 't1', name: 'Cup' }],
        phases: [{ id: 'ph', type: 'pool', tournament_id: 't1' }],
        matches: [
          {
            id: 'm1',
            match_number_label: 'P1-M1',
            status: 'scheduled',
            lice_id: null,
            scheduled_at: null,
            phase_id: 'ph',
            red_registration_id: 'reg-a',
            blue_registration_id: 'reg-b',
          },
        ],
        names: [{ match_id: 'm1', red_name: 'Alice', blue_name: 'Bob' }],
      });

      await expect(service.listEventSchedule('event-1', anyCaller)).rejects.toThrow(
        NotFoundException,
      );
      // Not "threw after fetching" — the roster must never have been read.
      expect(fromMock).not.toHaveBeenCalled();
    });
  });
});
