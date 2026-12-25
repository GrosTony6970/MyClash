import { BadRequestException } from '@nestjs/common';
import { zonedToUtcIso } from '@myclash/time';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Event's zone in these cases. The service reads bar times on it (ruling 411), so every
 * expected instant is built on it too, never on the runner's clock. The zone-specific cases
 * (New York, Tokyo) are in `programme.event-clock.test.ts`.
 */
const ZONE = 'Europe/Paris';
const pad2 = (n: number) => String(n).padStart(2, '0');
/** A `scheduled_at` for a wall-clock time on the Event's clock. */
const wallAt = (y: number, m: number, d: number, hh: number, mm: number): string =>
  zonedToUtcIso(`${y}-${pad2(m)}-${pad2(d)}`, `${pad2(hh)}:${pad2(mm)}`, ZONE)!;

/** Org-role check stands in for OrganizationsService; see the authz suite. */
const mockOrgs = { assertOrgRole: vi.fn() };
const CALLER = 'user-1';
const READER = { userId: CALLER, staff: null };
import { englishName } from './block-row';
import { ProgrammeService, decidePoolAffinity } from './programme.service';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { ProgrammeConfigDto, SaveProgrammeDto } from './dto/programme.dto';
import { PROGRAMME_CONFIG_DEFAULTS } from './dto/programme.dto';
import {
  DEFAULT_SWISS_POINTS,
  DEFAULT_SWISS_TIEBREAK_CHAIN,
  type SwissConfig,
} from '../swiss/dto/swiss-config.dto';
import { resolveMatchLengths } from '../schedule/match-lengths';

// The re-fan asks the length helper, which has reads of its own and its own
// test (every kind, the Tournament row, the override, two brackets). Mocked so
// the ordered `from()` queues below stay the service's reads only. Every bout is
// five minutes unless a test says otherwise.
import type * as MatchLengths from '../schedule/match-lengths';

// No bout has started here; `programme.started-bouts.test.ts` reads the started ones.
vi.mock('./started-bouts', () => ({ readStartedBouts: vi.fn().mockResolvedValue([]) }));

vi.mock('../schedule/match-lengths', async (importOriginal) => ({
  // The real module, with only the read doubled. A hand-written `embeddedOne`
  // here would be a second copy of it: green the day it is written, silently
  // stale the day the real one grows a guard.
  ...(await importOriginal<typeof MatchLengths>()),
  resolveMatchLengths: vi.fn((_db: unknown, _eventId: string, inputs: Array<{ id: string }>) =>
    Promise.resolve(new Map(inputs.map((input) => [input.id, 5]))),
  ),
}));
const resolveMatchLengthsMock = vi.mocked(resolveMatchLengths);

const fromMock = vi.fn();
/**
 * The programme's two bout writes are rpc calls (0231). Every call is recorded; the answer is the
 * number of rows sent, unless a test queues its own.
 */
function answerRowCount(_fn: string, args: { p_rows: unknown[] }) {
  return Promise.resolve({
    data: args.p_rows.length as unknown,
    error: null as { code?: string; message: string } | null,
  });
}
const rpcMock = vi.fn(answerRowCount);
const mockSupabase = { service: { from: fromMock, rpc: rpcMock } };

/** The rows the `n`-th call to the programme write `fn` sent. */
function rowsSentTo(fn: string, n = 0): Array<Record<string, unknown>> {
  const call = rpcMock.mock.calls.filter(([name]) => name === fn)[n];
  if (!call) throw new Error(`no call ${n} to ${fn}`);
  return call[1].p_rows as Array<Record<string, unknown>>;
}

function makeChain(result: unknown) {
  const promise = Promise.resolve(result);
  const chain = Object.assign(promise, {
    select: vi.fn(),
    eq: vi.fn(),
    in: vi.fn(),
    gte: vi.fn(),
    lt: vi.fn(),
    limit: vi.fn(),
    order: vi.fn(),
    insert: vi.fn(),
    update: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    not: vi.fn(),
    single: vi.fn().mockResolvedValue(result),
    maybeSingle: vi.fn().mockResolvedValue(result),
  });

  for (const key of [
    'select',
    'eq',
    'in',
    'gte',
    'lt',
    'limit',
    'order',
    'insert',
    'update',
    'upsert',
    'delete',
    'not',
  ]) {
    (chain as unknown as Record<string, unknown>)[key] = vi.fn().mockReturnValue(chain);
  }

  return chain;
}

/**
 * The planner sheet read that Generate and the re-fan open with
 * (`readProgrammeSheet`). No argument is an Event with no saved sheet, which
 * reads as the schema's defaults.
 */
function sheetChain(config?: Record<string, unknown>) {
  return makeChain({ data: config ? { config_json: config } : null, error: null });
}

/**
 * One read of the two `saveBlocks` opens with when its bars name a Tournament
 * and a Workshop, as `programmeDto()`'s do: the named id comes back as this
 * Event's. The refusal itself is tested in programme.bars-in-event.test.ts.
 */
function ownBarRead() {
  return makeChain({ data: [{ id: 'own' }], error: null });
}

/** A config that actually satisfies swissConfigSchema — the estimate parses it,
 *  and an unparseable one silently counts zero Swiss bouts. */
const SWISS_CONFIG: SwissConfig = {
  roundCount: 5,
  seedingStrategy: 'random',
  pairingMethod: 'fold',
  grouping: { kind: 'points' },
  rankBy: 'swissPts',
  points: { ...DEFAULT_SWISS_POINTS },
  tiebreakChain: [...DEFAULT_SWISS_TIEBREAK_CHAIN],
};

/** The suggest payload every duration case starts from. */
const SUGGEST_DTO: ProgrammeConfigDto = {
  dayStartTime: '08:00',
  dayEndTime: '18:00',
  middayBreakStart: '12:00',
  middayBreakMinutes: 60,
  poolMatchDurationMinutes: 5,
  eliminationMatchDurationMinutes: 8,
  finalsMatchDurationMinutes: 10,
  matchGapSeconds: 15,
  minRestMinutes: 10,
  tournaments: [],
  breakBetweenSessionsMinutes: 10,
  refereeMeetingDurationMinutes: 15,
  arrivalAndGearCheckMinutes: 45,
};

/** 'HH:MM' as minutes past midnight, for measuring a block's length. */
function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function programmeDto(overrides: Partial<SaveProgrammeDto> = {}): SaveProgrammeDto {
  return {
    blocks: [
      {
        id: 'new-admin',
        dayIndex: 0,
        sortOrder: 0,
        blockType: 'admin',
        label: 'Registration',
        competitionId: null,
        competitionPhase: null,
        workshopId: null,
        liceCount: 0,
        startTime: '08:00',
        endTime: '09:00',
      },
      {
        id: 'new-break',
        dayIndex: 0,
        sortOrder: 1,
        blockType: 'break',
        label: 'Break',
        competitionId: null,
        competitionPhase: null,
        workshopId: null,
        liceCount: 0,
        startTime: '09:00',
        endTime: '09:15',
      },
      {
        id: 'new-workshop',
        dayIndex: 0,
        sortOrder: 2,
        blockType: 'workshop',
        label: 'Workshop',
        competitionId: null,
        competitionPhase: null,
        workshopId: '00000000-0000-0000-0000-000000000001',
        liceCount: 0,
        startTime: '09:15',
        endTime: '10:15',
      },
      {
        id: 'new-competition',
        dayIndex: 0,
        sortOrder: 3,
        blockType: 'competition',
        label: 'Longsword - Pools',
        competitionId: '00000000-0000-0000-0000-000000000002',
        competitionPhase: 'pool',
        workshopId: null,
        liceCount: 2,
        startTime: '10:15',
        endTime: '11:15',
      },
    ],
    ...overrides,
  };
}

/** A bracket match row as PostgREST returns it to loadBracketMatches. */
function mkBracketMatch(id: string, label: string, slotId: string) {
  return {
    id,
    status: 'scheduled',
    red_registration_id: `${id}-red`,
    blue_registration_id: `${id}-blue`,
    pool_id: null,
    match_number_label: label,
    phase_id: 'p1',
    bracket_slot_id: slotId,
  };
}

/** Baseline suggest config with distinct pool / elimination / finals durations. */
function suggestCfg(): ProgrammeConfigDto {
  return {
    dayStartTime: '08:00',
    dayEndTime: '20:00',
    middayBreakStart: '12:00',
    middayBreakMinutes: 60,
    poolMatchDurationMinutes: 5,
    eliminationMatchDurationMinutes: 8,
    finalsMatchDurationMinutes: 10,
    matchGapSeconds: 0,
    minRestMinutes: 10,
    tournaments: [],
    breakBetweenSessionsMinutes: 10,
    refereeMeetingDurationMinutes: 15,
    arrivalAndGearCheckMinutes: 45,
  };
}

/**
 * Every write in this service that moves or clears a match time owes the
 * queued "your fight starts soon" a refresh. The service takes the refresher
 * optionally so the suites above can build it with two arguments; the cases
 * that assert the refresh build it with three, through `withAlerts()`.
 */
const mockMatchAlerts = {
  refresh: vi.fn().mockResolvedValue(undefined),
};

describe('ProgrammeService', () => {
  let service: ProgrammeService;

  /** The same service, wired to the alert refresher and with authz stubbed. */
  function withAlerts(): ProgrammeService {
    const svc = new ProgrammeService(
      mockSupabase as never,
      mockOrgs as never,
      { placeMatches: vi.fn() } as never,
      mockMatchAlerts as never,
    );
    vi.spyOn(
      svc as never as { assertWriter: () => Promise<void> },
      'assertWriter',
    ).mockResolvedValue(undefined);
    return svc;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    // Drain any queued `mockReturnValueOnce` values from a prior
    // failed/early-exited test — clearAllMocks only resets call
    // history, not the FIFO return queue, so a test that throws
    // before consuming all its mocks would otherwise leak fixtures
    // into the next test in file order.
    fromMock.mockReset();
    // Every answer of a block ends with one read of the Event's drawn parts (S4, its "estimated"
    // mark): unqueued, it answers none drawn. Any other read a test did not queue still fails.
    fromMock.mockImplementation((table: string) =>
      table === 'phases' ? makeChain({ data: [], error: null }) : undefined,
    );
    rpcMock.mockReset();
    rpcMock.mockImplementation(answerRowCount);
    service = new ProgrammeService(
      mockSupabase as never,
      mockOrgs as never,
      { placeMatches: vi.fn() } as never,
    );
    mockMatchAlerts.refresh.mockClear();
    // The org-role assertion reads `events` before every write, and the
    // visibility gate reads the Event and its Tournaments before the two public
    // reads. These suites drive their mocks as ORDERED queues, so letting either
    // through would desync every one of them. Authorization has its own tests in
    // programme.authz.test.ts and programme.drafts.test.ts, which do NOT stub these.
    vi.spyOn(
      service as never as { assertWriter: () => Promise<void> },
      'assertWriter',
    ).mockResolvedValue(undefined);
    vi.spyOn(
      service as never as { readableVisibility: () => Promise<{ hidden: Set<string> }> },
      'readableVisibility',
    ).mockResolvedValue({ hidden: new Set() });
  });

  it('strips seconds from start_time / end_time when listing saved blocks', async () => {
    // Postgres column is TIME, which PostgREST serialises as "HH:MM:SS".
    // The FE then PUT-saves that string back, and the DTO regex
    // ^\d{2}:\d{2}$ rejects it → "blocks.0.startTime must match …" 400.
    // The mapper must normalise to HH:MM so the round-trip survives.
    const blockRow = {
      id: 'block-1',
      event_id: 'event-1',
      day_index: 0,
      sort_order: 0,
      block_type: 'admin',
      label: 'Registration',
      competition_id: null,
      competition_phase: null,
      workshop_id: null,
      lice_count: 0,
      start_time: '08:00:00',
      end_time: '09:00:00',
      generated_at: null,
    };
    fromMock.mockReturnValueOnce(makeChain({ data: [blockRow], error: null }));

    const blocks = await service.listBlocks('event-1', READER);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.startTime).toBe('08:00');
    expect(blocks[0]!.endTime).toBe('09:00');
  });

  it('saves auto-suggested non-competition blocks', async () => {
    const deleteChain = makeChain({ data: null, error: null });
    const upsertChain = makeChain({
      data: [
        {
          id: 'saved-admin',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'admin',
          label: 'Registration',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '08:00',
          end_time: '09:00',
          generated_at: null,
        },
      ],
      error: null,
    });
    // Upsert FIRST, prune second — the order that keeps the previous
    // programme intact when the write is refused. Before either, the bars'
    // Tournament and Workshop are read back as this Event's.
    fromMock
      .mockReturnValueOnce(ownBarRead())
      .mockReturnValueOnce(ownBarRead())
      .mockReturnValueOnce(upsertChain)
      .mockReturnValueOnce(deleteChain);

    const saved = await service.saveBlocks('event-1', programmeDto(), CALLER);

    expect(saved).toHaveLength(1);
    expect(upsertChain.upsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ block_type: 'admin' }),
        expect.objectContaining({ block_type: 'break' }),
        expect.objectContaining({ block_type: 'workshop' }),
      ]),
      { onConflict: 'id' },
    );
  });

  /**
   * `PUT /programme` is what the planner calls on every save, and it used to
   * DELETE the event's blocks before inserting the replacements. Any insert
   * failure therefore left the event with NO programme at all and answered
   * 400 — the day plan destroyed by the act of saving it.
   */
  describe('saveBlocks cannot destroy the programme it is replacing', () => {
    it('does not delete anything when the write is refused', async () => {
      quietFailedCalls();
      const upsertChain = makeChain({
        data: null,
        error: { code: '40P01', message: 'deadlock detected' },
      });
      const deleteChain = makeChain({ data: null, error: null });
      fromMock
        .mockReturnValueOnce(ownBarRead())
        .mockReturnValueOnce(ownBarRead())
        .mockReturnValueOnce(upsertChain)
        .mockReturnValueOnce(deleteChain);

      const answer = await service
        .saveBlocks('event-1', programmeDto(), CALLER)
        .catch((e: unknown) => e);
      expect(answer).toBeInstanceOf(OwnWordsError);
      expect((answer as Error).message).toBe(
        'the write of event_programme_blocks: deadlock_detected (40P01)',
      );

      // The point of the slice: the previous programme is still there.
      expect(deleteChain.delete).not.toHaveBeenCalled();
    });

    /**
     * The client mints a block id with `crypto.randomUUID()` and falls back to
     * `tmp-…` when that is unavailable — which is what happens on a non-secure
     * origin. The old guard only skipped ids starting `new-`, so a `tmp-` id
     * went into a `uuid` column, the insert failed on the cast, and the
     * delete had already run.
     */
    it('mints a fresh id for a client id that is not a UUID', async () => {
      const upsertChain = makeChain({ data: [], error: null });
      fromMock.mockReturnValueOnce(upsertChain).mockReturnValueOnce(makeChain({ error: null }));

      await service.saveBlocks(
        'event-1',
        programmeDto({
          blocks: [{ ...programmeDto().blocks[0]!, id: `tmp-${Date.now()}-abc` }],
        }),
        CALLER,
      );

      const rows = upsertChain.upsert.mock.calls[0]?.[0] as Array<{ id: string }>;
      expect(rows[0]?.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    });

    it('keeps a UUID the client sent, so an edit updates the row it names', async () => {
      const existingId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
      const upsertChain = makeChain({ data: [], error: null });
      fromMock
        .mockReturnValueOnce(makeChain({ data: [], error: null })) // the bars it names
        .mockReturnValueOnce(upsertChain)
        .mockReturnValueOnce(makeChain({ error: null }));

      await service.saveBlocks(
        'event-1',
        programmeDto({ blocks: [{ ...programmeDto().blocks[0]!, id: existingId }] }),
        CALLER,
      );

      const rows = upsertChain.upsert.mock.calls[0]?.[0] as Array<{ id: string }>;
      expect(rows[0]?.id).toBe(existingId);
    });

    it('prunes only the rows the new programme did not keep', async () => {
      const existingId = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
      const upsertChain = makeChain({ data: [], error: null });
      const deleteChain = makeChain({ data: null, error: null });
      fromMock
        .mockReturnValueOnce(makeChain({ data: [], error: null })) // the bars it names
        .mockReturnValueOnce(upsertChain)
        .mockReturnValueOnce(deleteChain);

      await service.saveBlocks(
        'event-1',
        programmeDto({ blocks: [{ ...programmeDto().blocks[0]!, id: existingId }] }),
        CALLER,
      );

      expect(deleteChain.delete).toHaveBeenCalled();
      expect(deleteChain.not).toHaveBeenCalledWith('id', 'in', `(${existingId})`);
    });

    it('still clears the programme when the operator saves an empty one', async () => {
      const deleteChain = makeChain({ data: null, error: null });
      fromMock.mockReturnValueOnce(deleteChain);

      await expect(service.saveBlocks('event-1', { blocks: [] }, CALLER)).resolves.toEqual([]);
      expect(deleteChain.delete).toHaveBeenCalled();
    });
  });

  it('creates a single programme block and returns it mapped (next sort_order on the day)', async () => {
    fromMock
      // existing blocks on the day → highest sort_order is 2, so the new one is 3
      .mockReturnValueOnce(makeChain({ data: [{ sort_order: 2 }], error: null }))
      // insert → returns the created row
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'blk-new',
            event_id: 'e1',
            day_index: 0,
            sort_order: 3,
            block_type: 'break',
            label: 'Lunch',
            competition_id: null,
            competition_phase: null,
            workshop_id: null,
            lice_count: 0,
            start_time: '12:00:00',
            end_time: '12:30:00',
            generated_at: null,
          },
          error: null,
        }),
      );

    const { block } = await service.createBlock(
      'e1',
      {
        dayIndex: 0,
        blockType: 'break',
        label: 'Lunch',
        startTime: '12:00',
        endTime: '12:30',
      } as never,
      CALLER,
    );

    expect(block).toMatchObject({
      id: 'blk-new',
      blockType: 'break',
      label: 'Lunch',
      startTime: '12:00',
      endTime: '12:30',
      sortOrder: 3,
    });
  });

  it('round-trips a block color through create', async () => {
    fromMock
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // existing sort_orders
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'blk-c',
            event_id: 'e1',
            day_index: 0,
            sort_order: 0,
            block_type: 'break',
            label: 'Coffee',
            competition_id: null,
            competition_phase: null,
            workshop_id: null,
            lice_count: 0,
            start_time: '10:00:00',
            end_time: '10:15:00',
            color_hex: '#0ea5e9',
            generated_at: null,
          },
          error: null,
        }),
      );

    const { block } = await service.createBlock(
      'e1',
      {
        dayIndex: 0,
        blockType: 'break',
        label: 'Coffee',
        startTime: '10:00',
        endTime: '10:15',
        colorHex: '#0ea5e9',
      } as never,
      CALLER,
    );

    expect(block.colorHex).toBe('#0ea5e9');
  });

  it('resizes a block from the top edge by setting start_time (end fixed)', async () => {
    fromMock
      // load the block
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'b1',
            event_id: 'e1',
            day_index: 0,
            sort_order: 0,
            block_type: 'break',
            label: 'Lunch',
            competition_id: null,
            competition_phase: null,
            workshop_id: null,
            lice_count: 0,
            start_time: '12:00:00',
            end_time: '13:00:00',
            generated_at: null,
          },
          error: null,
        }),
      )
      // update → returns the row with the new start
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: 'b1',
            event_id: 'e1',
            day_index: 0,
            sort_order: 0,
            block_type: 'break',
            label: 'Lunch',
            competition_id: null,
            competition_phase: null,
            workshop_id: null,
            lice_count: 0,
            start_time: '12:15:00',
            end_time: '13:00:00',
            generated_at: null,
          },
          error: null,
        }),
      );

    const { block } = await service.resizeBlock('e1', 'b1', { newStartTime: '12:15' }, CALLER);
    expect(block).toMatchObject({ startTime: '12:15', endTime: '13:00' });
  });

  it('rejects a top-edge resize that would meet or cross the end', async () => {
    fromMock.mockReturnValueOnce(
      makeChain({
        data: {
          id: 'b1',
          event_id: 'e1',
          day_index: 0,
          sort_order: 0,
          block_type: 'break',
          label: 'Lunch',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '12:00:00',
          end_time: '13:00:00',
          generated_at: null,
        },
        error: null,
      }),
    );

    await expect(
      service.resizeBlock('e1', 'b1', { newStartTime: '13:00' }, CALLER),
    ).rejects.toThrow(BadRequestException);
  });

  it('does not suggest workshop blocks (workshops live on their own board)', async () => {
    // buildSuggestion reads tournaments then lices; with no tournaments it
    // builds only admin/break blocks — and never a workshop block.
    fromMock
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournaments
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })); // lices

    const suggestion = await service.suggest('event-1', SUGGEST_DTO, CALLER);

    expect(suggestion.blocks.length).toBeGreaterThan(0);
    expect(suggestion.blocks.some((b) => b.blockType === 'workshop')).toBe(false);
  });

  it('proposes no bar for a break or admin block the sheet sets to 0 minutes', async () => {
    // The programme save refuses a bar that ends where it starts, and the sheet
    // keeps the 0, so a zero-minute bar would fail every Suggest until changed.
    fromMock
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournaments
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })); // lices

    const suggestion = await service.suggest(
      'event-1',
      { ...SUGGEST_DTO, arrivalAndGearCheckMinutes: 0, refereeMeetingDurationMinutes: 0 },
      CALLER,
    );

    expect(suggestion.blocks.filter((b) => b.blockType === 'admin')).toEqual([]);
  });

  it('builds the Swiss block on the Swiss bout length, not the pool one', async () => {
    // The organiser typed 12 minutes for a Swiss bout and 5 for a pool bout.
    // `suggest` used to assemble its config without the Swiss field at all, so
    // `buildSuggestion`'s `?? poolMatchDurationMinutes` fallback was the only
    // path that ever ran and the day plan was always built on the pool clock.
    //
    // Reads, in order: tournaments, lices, phase venues, registrations, phases (stats), phases (bracket
    // loader, none here), swiss_entrants. `assertWriter` is stubbed in
    // beforeEach, so the authz read of `events` is not in this queue.
    fromMock
      .mockReturnValueOnce(makeChain({ data: [{ id: 't1', name: 'Longsword' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // registrations (the head count, S4)
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'ph1', type: 'swiss', config_json: SWISS_CONFIG }], error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // no bracket phases
      .mockReturnValueOnce(
        makeChain({
          data: Array.from({ length: 8 }, () => ({ phase_id: 'ph1' })),
          error: null,
        }),
      ); // swiss_entrants

    const suggestion = await service.suggest(
      'event-1',
      { ...SUGGEST_DTO, poolMatchDurationMinutes: 5, swissMatchDurationMinutes: 12 },
      CALLER,
    );

    const swiss = suggestion.blocks.find((b) => b.competitionPhase === 'swiss');
    // 8 entrants x 5 rounds = 20 bouts on one lice, at 12 min + 15 s each =
    // 245 min. Sized to fit inside 08:00-18:00 on purpose: an overrunning block
    // is clamped to the window remainder, which is the same number for 5 and 12
    // and would make this assertion a constant. On the pool clock it is 105.
    expect(timeToMinutes(swiss!.endTime) - timeToMinutes(swiss!.startTime)).toBe(245);
  });

  it("builds a Tournament's Swiss block on that Tournament's own length", async () => {
    // The sheet's row for a Tournament is read before the Event's number
    // (ADR-018), so an Event at 12 minutes and this Tournament at 20 plans the
    // block at 20. Same reads, in the same order, as the test above.
    fromMock
      .mockReturnValueOnce(makeChain({ data: [{ id: 't1', name: 'Longsword' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // registrations (the head count, S4)
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'ph1', type: 'swiss', config_json: SWISS_CONFIG }], error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // no bracket phases
      .mockReturnValueOnce(
        makeChain({
          data: Array.from({ length: 8 }, () => ({ phase_id: 'ph1' })),
          error: null,
        }),
      ); // swiss_entrants

    const suggestion = await service.suggest(
      'event-1',
      {
        ...SUGGEST_DTO,
        swissMatchDurationMinutes: 12,
        tournaments: [{ tournamentId: 't1', swissMatchDurationMinutes: 20 }],
      },
      CALLER,
    );

    const swiss = suggestion.blocks.find((b) => b.competitionPhase === 'swiss');
    // 20 bouts at 20 min + 15 s each = 405 min, still inside the day.
    expect(timeToMinutes(swiss!.endTime) - timeToMinutes(swiss!.startTime)).toBe(405);
  });

  describe('the planner sheet', () => {
    it('reads the defaults when the Event has no sheet yet', async () => {
      const chain = makeChain({ data: null, error: null });
      fromMock.mockReturnValueOnce(chain);

      const sheet = await service.getConfig('event-1', READER);

      expect(sheet).toEqual(PROGRAMME_CONFIG_DEFAULTS);
      expect(fromMock).toHaveBeenCalledWith('event_programme_configs');
      // The mock answers whatever the projection asks for, so the read itself
      // is only proved by the string it sends.
      expect(chain.select).toHaveBeenCalledWith('config_json');
      expect(chain.eq).toHaveBeenCalledWith('event_id', 'event-1');
    });

    it('fills a stored sheet that lacks a field from the defaults', async () => {
      fromMock.mockReturnValueOnce(
        makeChain({ data: { config_json: { poolMatchDurationMinutes: 7 } }, error: null }),
      );

      const sheet = await service.getConfig('event-1', READER);

      expect(sheet.poolMatchDurationMinutes).toBe(7);
      expect(sheet.finalsMatchDurationMinutes).toBe(10);
    });

    it('opens a stored sheet that still carries a field the schema dropped', async () => {
      // A sheet saved under an older field list, from a restored archive say.
      // Refusing it would leave the planner unable to load, and so unable to
      // save the sheet that fixes it.
      fromMock.mockReturnValueOnce(
        makeChain({
          data: { config_json: { parallelLiceCount: 2, poolMatchDurationMinutes: 7 } },
          error: null,
        }),
      );

      const sheet = await service.getConfig('event-1', READER);

      expect(sheet.poolMatchDurationMinutes).toBe(7);
      expect(sheet).not.toHaveProperty('parallelLiceCount');
    });

    it('stores the sheet whole, one row per Event', async () => {
      const dto: ProgrammeConfigDto = { ...PROGRAMME_CONFIG_DEFAULTS, poolMatchDurationMinutes: 7 };
      const chain = makeChain({ data: { config_json: dto }, error: null });
      fromMock.mockReturnValueOnce(chain);

      const stored = await service.putConfig('event-1', dto, CALLER);

      expect(fromMock).toHaveBeenCalledWith('event_programme_configs');
      expect(chain.upsert).toHaveBeenCalledWith(
        expect.objectContaining({ event_id: 'event-1', config_json: dto }),
        { onConflict: 'event_id' },
      );
      expect(chain.select).toHaveBeenCalledWith('config_json');
      expect(stored.poolMatchDurationMinutes).toBe(7);
    });
  });

  it('carves the final round into a separate Finals block at the finals duration', async () => {
    // A 4-match single-elim: two semis (round 1) + final + bronze (round 2).
    // The final round (gold + bronze) becomes its own 'finals' block at the
    // finals duration; the earlier rounds stay in the 'bracket' block.
    fromMock
      .mockReturnValueOnce(makeChain({ data: [{ id: 't1', name: 'Longsword' }], error: null })) // tournaments
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }, { id: 'l2' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // registrations (the head count, S4)
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // stats phases
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // loadBracketMatches phases
      .mockReturnValueOnce(
        makeChain({
          data: [
            mkBracketMatch('m1', 'SF1', 's1'),
            mkBracketMatch('m2', 'SF2', 's2'),
            mkBracketMatch('m3', 'F', 's3'),
            mkBracketMatch('m4', 'BM', 's4'),
          ],
          error: null,
        }),
      ) // bracket matches
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 's1', round: 1, position: 1 },
            { id: 's2', round: 1, position: 2 },
            { id: 's3', round: 2, position: 1 },
            { id: 's4', round: 2, position: 2 },
          ],
          error: null,
        }),
      ); // bracket_slots coords

    const suggestion = await service.suggest('event-1', suggestCfg(), CALLER);

    const bracket = suggestion.blocks.find((b) => b.competitionPhase === 'bracket');
    const finals = suggestion.blocks.find((b) => b.competitionPhase === 'finals');
    // Two bouts a round on two pistes: one round each, at 8 and at 10 minutes.
    expect(timeToMinutes(bracket!.endTime) - timeToMinutes(bracket!.startTime)).toBe(8);
    expect(bracket?.label).toBeNull();
    expect(englishName(bracket!)).toBe('Longsword — Bracket');
    expect(timeToMinutes(finals!.endTime) - timeToMinutes(finals!.startTime)).toBe(10);
    expect(finals?.label).toBeNull();
    expect(englishName(finals!)).toBe('Longsword — Finals');
  });

  it('emits only a Finals block when the whole bracket is a single final match', async () => {
    fromMock
      .mockReturnValueOnce(makeChain({ data: [{ id: 't1', name: 'Rapier' }], error: null })) // tournaments
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // registrations (the head count, S4)
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // stats phases
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // loadBracketMatches phases
      .mockReturnValueOnce(makeChain({ data: [mkBracketMatch('m1', 'F', 's1')], error: null })) // bracket matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 's1', round: 1, position: 1 }], error: null })); // coords

    const suggestion = await service.suggest('event-1', suggestCfg(), CALLER);

    expect(suggestion.blocks.some((b) => b.competitionPhase === 'bracket')).toBe(false);
    const finals = suggestion.blocks.find((b) => b.competitionPhase === 'finals');
    expect(timeToMinutes(finals!.endTime) - timeToMinutes(finals!.startTime)).toBe(10);
  });

  it('generates match schedules from persisted programme blocks', async () => {
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '10:30',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              id: 'match-1',
              status: 'scheduled',
              red_registration_id: 'red-1',
              blue_registration_id: 'blue-1',
              pool_id: 'pool-1',
            },
          ],
          error: null,
        }),
      )
      // (the bout write is the rpc: matchesScheduled is the count it answers,
      // not the scheduler's optimistic intent)
      // realized-window sync: rewrite the competition block's end_time + lice_count
      .mockReturnValueOnce(makeChain({ data: null, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    const result = await service.generate('event-1', {}, CALLER);

    expect(result.matchesScheduled).toBe(1);
    expect(rowsSentTo('programme_place_bouts').map((r) => r['id'])).toEqual(['match-1']);
  });

  it('keeps the final round in a lone bracket block when no finals block exists (legacy programme)', async () => {
    // A pre-per-phase-durations programme has a single 'bracket' block covering
    // the whole bracket. Without a sibling 'finals' block the bracket must still
    // schedule the final round (gold + bronze), not drop it as unscheduled.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Bracket',
        competition_id: 'tournament-1',
        competition_phase: 'bracket',
        workshop_id: null,
        lice_count: 2,
        start_time: '10:00',
        end_time: '14:00',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 'lice-1', name: 'Lice 1', sort_order: 0, venue_id: null },
            { id: 'lice-2', name: 'Lice 2', sort_order: 1, venue_id: null },
          ],
          error: null,
        }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // loadBracketMatches phases
      .mockReturnValueOnce(
        makeChain({
          data: [
            mkBracketMatch('m1', 'SF1', 's1'),
            mkBracketMatch('m2', 'SF2', 's2'),
            mkBracketMatch('m3', 'F', 's3'),
            mkBracketMatch('m4', 'BM', 's4'),
          ],
          error: null,
        }),
      ) // bracket matches
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 's1', round: 1, position: 1 },
            { id: 's2', round: 1, position: 2 },
            { id: 's3', round: 2, position: 1 },
            { id: 's4', round: 2, position: 2 },
          ],
          error: null,
        }),
      ) // bracket_slots coords
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // realized-window sync
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    await service.generate('event-1', {}, CALLER);

    const scheduledIds = rowsSentTo('programme_place_bouts').map((r) => r['id']);
    expect(scheduledIds).toContain('m3'); // gold final
    expect(scheduledIds).toContain('m4'); // bronze
    expect(scheduledIds).toHaveLength(4);
  });

  it("spaces each pool bout at the sheet's length, gap and rest, and clears overrides", async () => {
    // The bar carries no numbers (ADR-018). The Tournament's own pool length (7)
    // beats the Event's (5), the gap is one minute and the rest twenty.
    const T = 'a1a1a1a1-1111-4111-8111-111111111111';
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Pools',
        competition_id: T,
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '12:00',
        generated_at: null,
      },
    ];
    const bout = (id: string, red: string, blue: string) => ({
      id,
      status: 'scheduled',
      red_registration_id: red,
      blue_registration_id: blue,
      pool_id: 'pool-1',
      match_number_label: id,
      phase_id: 'phase-1',
    });
    // a meets b, c meets d, then a meets c. Three bouts of one Pool, so the
    // queue breaks once after the first (half of three, rounded down).
    const bouts = [bout('M1', 'a', 'b'), bout('M2', 'c', 'd'), bout('M3', 'a', 'c')];
    const sheet = sheetChain({
      poolMatchDurationMinutes: 5,
      matchGapSeconds: 60,
      // The Event's 20 is deliberately NOT the number expected below: the bar
      // names a Tournament, and a reader that took the Event's rest would space
      // this Pool differently.
      minRestMinutes: 20,
      tournaments: [{ tournamentId: T, poolMatchDurationMinutes: 7, minRestMinutes: 12 }],
    });
    fromMock
      .mockReturnValueOnce(sheet)
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null })) // phases
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null })) // pools
      .mockReturnValueOnce(makeChain({ data: bouts, error: null })) // matches
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // realized-window sync
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    expect(sheet.select).toHaveBeenCalledWith('config_json');
    const rows = rowsSentTo('programme_place_bouts') as Array<{
      id: string;
      scheduled_at: string;
    }>;
    const after = (id: string) =>
      (Date.parse(rows.find((r) => r.id === id)!.scheduled_at) -
        Date.parse(rows[0]!.scheduled_at)) /
      60_000;
    // M1 runs 7 minutes, then the 1-minute gap, then the Tournament's 12-minute
    // break lands: M2 starts at 20 and M3 follows it at 28. Nobody waits on a
    // rest of their own any more — a is free from 7 and c from 27.
    expect([after('M1'), after('M2'), after('M3')]).toEqual([0, 20, 28]);
    // The write that only moves bouts that exist (0231): its one parameter, and each row exactly.
    // The override is cleared by the function itself.
    expect(rpcMock).toHaveBeenCalledWith('programme_place_bouts', {
      p_rows: bouts.map((b) => ({ id: b.id, scheduled_at: expect.any(String), lice_id: 'lice-1' })),
    });
  });

  it('spaces a final at the finals length inside a lone bracket bar', async () => {
    // The bar is a bracket bar, but its final round is finals bouts: each Match
    // takes the length of its own kind, not the bar's.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Bracket',
        competition_id: 'tournament-1',
        competition_phase: 'bracket',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '14:00',
        generated_at: null,
      },
    ];
    fromMock
      .mockReturnValueOnce(
        sheetChain({
          eliminationMatchDurationMinutes: 8,
          finalsMatchDurationMinutes: 10,
          matchGapSeconds: 0,
          minRestMinutes: 0,
        }),
      )
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(
        makeChain({
          data: [{ id: 'lice-1', name: 'Lice 1', sort_order: 0, venue_id: null }],
          error: null,
        }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'p1', type: 'single_elim' }], error: null })) // loadBracketMatches phases
      .mockReturnValueOnce(
        makeChain({
          data: [
            mkBracketMatch('m1', 'SF1', 's1'),
            mkBracketMatch('m2', 'SF2', 's2'),
            mkBracketMatch('m3', 'F', 's3'),
            mkBracketMatch('m4', 'BM', 's4'),
          ],
          error: null,
        }),
      ) // bracket matches
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 's1', round: 1, position: 1 },
            { id: 's2', round: 1, position: 2 },
            { id: 's3', round: 2, position: 1 },
            { id: 's4', round: 2, position: 2 },
          ],
          error: null,
        }),
      ) // bracket_slots coords
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // realized-window sync
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    const rows = rowsSentTo('programme_place_bouts') as Array<{
      id: string;
      scheduled_at: string;
    }>;
    expect(rows).toHaveLength(4);
    // One piste, no gap, no rest: each bout starts when the one before it ends,
    // so the stride after a bout is that bout's own length.
    const own: Record<string, number> = { m1: 8, m2: 8, m3: 10, m4: 10 };
    const ordered = [...rows].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    ordered.slice(1).forEach((row, i) => {
      const before = ordered[i]!;
      expect(
        (Date.parse(row.scheduled_at) - Date.parse(before.scheduled_at)) / 60_000,
        `the stride after ${before.id}`,
      ).toBe(own[before.id]);
    });
  });

  it("spaces each bracket's own final at the finals length when a Tournament has two", async () => {
    // A main bracket (p1: semis in round 1, final in round 2) and a second bracket
    // (p2: its final is its round 1). Counted over the whole Tournament, the
    // final round was 2 and p2's final ran at the elimination length.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Bracket',
        competition_id: 'tournament-1',
        competition_phase: 'bracket',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '14:00',
        generated_at: null,
      },
    ];
    fromMock
      .mockReturnValueOnce(
        sheetChain({
          eliminationMatchDurationMinutes: 8,
          finalsMatchDurationMinutes: 10,
          matchGapSeconds: 0,
          minRestMinutes: 0,
        }),
      )
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(
        makeChain({
          data: [{ id: 'lice-1', name: 'Lice 1', sort_order: 0, venue_id: null }],
          error: null,
        }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 'p1', type: 'single_elim' },
            { id: 'p2', type: 'single_elim' },
          ],
          error: null,
        }),
      ) // loadBracketMatches phases
      .mockReturnValueOnce(
        makeChain({
          data: [
            mkBracketMatch('m1', 'SF1', 's1'),
            mkBracketMatch('m2', 'SF2', 's2'),
            mkBracketMatch('m3', 'F', 's3'),
            { ...mkBracketMatch('p2f', 'F2', 's4'), phase_id: 'p2' },
          ],
          error: null,
        }),
      ) // bracket matches
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 's1', round: 1, position: 1 },
            { id: 's2', round: 1, position: 2 },
            { id: 's3', round: 2, position: 1 },
            { id: 's4', round: 1, position: 1 },
          ],
          error: null,
        }),
      ) // bracket_slots coords
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // realized-window sync
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    const rows = rowsSentTo('programme_place_bouts') as Array<{
      id: string;
      scheduled_at: string;
    }>;
    expect(rows).toHaveLength(4);
    const own: Record<string, number> = { m1: 8, m2: 8, m3: 10, p2f: 10 };
    const ordered = [...rows].sort((a, b) => a.scheduled_at.localeCompare(b.scheduled_at));
    // The stride after a bout measures that bout, so the second bracket's final
    // must not be the last one placed, or nothing here would measure it.
    expect(ordered.at(-1)!.id).not.toBe('p2f');
    ordered.slice(1).forEach((row, i) => {
      const before = ordered[i]!;
      expect(
        (Date.parse(row.scheduled_at) - Date.parse(before.scheduled_at)) / 60_000,
        `the stride after ${before.id}`,
      ).toBe(own[before.id]);
    });
  });

  // Generate's bout write silently swallowed any DB-side rejection
  // before this fix, so a stale "Generated N matches" banner could
  // appear even when zero rows actually persisted. The check matches
  // the existing pattern in the same file at the .resetEventProgramme
  // matches-clear UPDATE (programme.service.ts:147-152).
  it('throws BadRequestException when the bout write errors', async () => {
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '10:30',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              id: 'match-1',
              status: 'scheduled',
              red_registration_id: 'red-1',
              blue_registration_id: 'blue-1',
              pool_id: 'pool-1',
            },
          ],
          error: null,
        }),
      );
    // The bout write — Supabase rejects with an error in the response
    // body. Service must surface it, not silently ignore.
    quietFailedCalls();
    rpcMock.mockResolvedValueOnce({
      data: null,
      error: { code: '23503', message: 'mock FK violation on lice_id' },
    });

    const answer = await service.generate('event-1', {}, CALLER).catch((e: unknown) => e);
    expect(answer).toBeInstanceOf(BadRequestException);
    expect((answer as BadRequestException).getResponse()).toEqual({
      code: 'database_refused',
      message: 'The database refused this request.',
    });
  });

  // ── Bug-fix coverage: missing-matches diagnostics ───────────────────────────

  it('throws a clear error when the event has competition blocks but zero lices', async () => {
    // The operator's symptom: "Generate" succeeds but the grid stays
    // empty. Root cause: `allLices = []` → `blockLices = []` → every
    // competition block silently skipped → matchesScheduled = 0 with
    // no warning. The fix: fail loud so the operator goes to add a
    // lice instead of staring at an empty grid.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 2,
        start_time: '10:00',
        end_time: '11:00',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // ← no lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })); // tournament_phase_venues

    await expect(service.generate('event-1', {}, CALLER)).rejects.toThrow(/lice/i);
  });

  it('returns per-block diagnostics so the operator can see what each block produced', async () => {
    // Without this the operator only sees a success banner with a
    // total count — they can't tell which block fetched zero matches
    // (a missed draw, an empty pool) or which block ran out of lice
    // capacity. The diagnostics surface that per-block context.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Longsword — Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '10:30',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              id: 'match-1',
              status: 'scheduled',
              red_registration_id: 'red-1',
              blue_registration_id: 'blue-1',
              pool_id: 'pool-1',
            },
          ],
          error: null,
        }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'match-1' }], error: null }))
      // realized-window sync: rewrite the competition block's end_time + lice_count
      .mockReturnValueOnce(makeChain({ data: null, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    const result = await service.generate('event-1', {}, CALLER);

    expect(result.blockDiagnostics).toHaveLength(1);
    expect(result.blockDiagnostics![0]).toMatchObject({
      blockId: 'block-1',
      blockLabel: 'Longsword — Pools',
      blockType: 'competition',
      fetchedMatches: 1,
      scheduledMatches: 1,
      licesAvailable: 1,
    });
  });

  it('rewrites the competition block end_time + lice_count from the realized schedule', async () => {
    // The planner estimates 10:00–10:30, but 8 distinct-fighter matches at
    // 5 min each on one lice actually run 40 min → rounds up to a 60-min
    // window (11:00) on a single lice. Generate must sync the block to that.
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '10:00',
        end_time: '10:30',
        generated_at: null,
      },
    ];
    const matches = Array.from({ length: 8 }, (_, i) => ({
      id: `m${i}`,
      status: 'scheduled',
      red_registration_id: `r${i}`,
      blue_registration_id: `b${i}`,
      pool_id: 'pool-1',
    }));

    let syncPayload: Record<string, unknown> | null = null;
    const syncChain = (() => {
      const result = { data: null, error: null };
      const promise = Promise.resolve(result);
      const chain = Object.assign(promise, {
        select: vi.fn(),
        eq: vi.fn(),
        in: vi.fn(),
        order: vi.fn(),
        insert: vi.fn(),
        update: vi.fn(),
        upsert: vi.fn(),
        delete: vi.fn(),
        single: vi.fn().mockResolvedValue(result),
      });
      chain.update = vi.fn((p: Record<string, unknown>) => {
        syncPayload = p;
        return chain;
      });
      for (const k of ['select', 'eq', 'in', 'order', 'insert', 'upsert', 'delete']) {
        (chain as unknown as Record<string, unknown>)[k] = vi.fn().mockReturnValue(chain);
      }
      return chain;
    })();

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: matches, error: null }))
      .mockReturnValueOnce(syncChain) // realized-window sync update
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    // The block is first on its day, so its start stays 10:00; end + lice_count
    // sync to the realized run. (start_time is now always written by the pack.)
    expect(syncPayload).toEqual({ start_time: '10:00', end_time: '11:00', lice_count: 1 });
  });

  /**
   * A generated day that runs past midnight has to SAY SO.
   *
   * `clampedMinToTime` pins the bar at 23:59 because `event_programme_blocks`
   * stores a Postgres `TIME` and 24:30 is not a value it can hold. The bouts
   * inside that block are placed by millisecond arithmetic and roll onto the
   * next calendar day. So the bar says 23:59 and the fights are tomorrow, and
   * before this nothing anywhere reported it.
   *
   * That is the same fault a bar drag is REFUSED for. `generate` may not refuse
   * — it warns and continues on purpose, so one over-long block does not throw
   * away a whole programme — so the requirement here is that it stops being
   * silent, not that it fails.
   */
  it('warns when a generated block runs past midnight instead of clamping in silence', async () => {
    const blockRows = [
      {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Late Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        // 23:00 + a run that rounds to 60 min lands at 24:00 — one minute past
        // the last minute the column can hold.
        start_time: '23:00',
        end_time: '23:30',
        generated_at: null,
      },
    ];
    const matches = Array.from({ length: 8 }, (_, i) => ({
      id: `m${i}`,
      status: 'scheduled',
      red_registration_id: `r${i}`,
      blue_registration_id: `b${i}`,
      pool_id: 'pool-1',
    }));

    let syncPayload: Record<string, unknown> | null = null;
    const syncChain = (() => {
      const result = { data: null, error: null };
      const promise = Promise.resolve(result);
      const chain = Object.assign(promise, {
        select: vi.fn(),
        eq: vi.fn(),
        in: vi.fn(),
        order: vi.fn(),
        insert: vi.fn(),
        update: vi.fn(),
        upsert: vi.fn(),
        delete: vi.fn(),
        single: vi.fn().mockResolvedValue(result),
      });
      chain.update = vi.fn((p: Record<string, unknown>) => {
        syncPayload = p;
        return chain;
      });
      for (const k of ['select', 'eq', 'in', 'order', 'insert', 'upsert', 'delete']) {
        (chain as unknown as Record<string, unknown>)[k] = vi.fn().mockReturnValue(chain);
      }
      return chain;
    })();

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: matches, error: null }))
      .mockReturnValueOnce(syncChain)
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    const result = await service.generate('event-1', {}, CALLER);

    // The clamp still happened — it has to, the column cannot hold 24:00.
    expect(syncPayload).toMatchObject({ end_time: '23:59' });
    // And now it is reported rather than swallowed.
    const midnight = result.warnings.find((w) => /past midnight/.test(w.message));
    expect(
      midnight,
      'a block clamped at 23:59 while its fights rolled onto the next day must be reported',
    ).toBeDefined();
    expect(midnight!.blockId).toBe('block-1');
    // Named, so the operator knows WHICH block to shorten.
    expect(midnight!.message).toContain('Late Pools');
  });

  it('clamps a competition block to start after a preceding admin block (no overlap)', async () => {
    // Admin 08:00–10:00 (sort 0) then a pool whose STORED start is a stale
    // 09:00 (sort 1). The sequential pack must push the pool's matches to 10:00
    // — after the admin block — and persist the block's start_time as 10:00.
    const blockRows = [
      {
        id: 'admin-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'admin',
        label: 'Registration & Gear Check',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '08:00',
        end_time: '10:00',
        generated_at: null,
      },
      {
        id: 'pool-block',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 1,
        block_type: 'competition',
        label: 'Longsword — Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '09:00',
        end_time: '09:30',
        generated_at: null,
      },
    ];

    let syncPayload: Record<string, unknown> | null = null;
    const syncChain = makeChain({ data: null, error: null });
    syncChain.update = vi.fn((p: Record<string, unknown>) => {
      syncPayload = p;
      return syncChain;
    });

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      // admin block is first + unshifted → no DB write; then the pool block:
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null })) // phases
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null })) // pools
      .mockReturnValueOnce(
        makeChain({
          data: [
            {
              id: 'match-1',
              status: 'scheduled',
              red_registration_id: 'r1',
              blue_registration_id: 'b1',
              pool_id: 'pool-1',
            },
          ],
          error: null,
        }),
      ) // matches select
      .mockReturnValueOnce(syncChain) // competition block sync update
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    // Block start clamped to 10:00 (after admin), not its stale 09:00.
    expect(syncPayload).toMatchObject({ start_time: '10:00' });
    // The match itself lands at 10:00 on the Event's clock, whatever the runner's zone.
    expect(rowsSentTo('programme_place_bouts')[0]!['scheduled_at']).toBe(
      zonedToUtcIso('2026-05-21', '10:00', ZONE),
    );
  });

  it('cascades a later break after a competition run that overflows its slot', async () => {
    // A pool that actually runs 09:00–12:30 (7 bouts at the sheet's 30 min on one
    // lice, no gap, and its mid-queue break switched off so the overflow is the
    // only thing moving anything) must push a
    // Lunch break stored at 12:00–13:00 down to 12:30–13:30 — no overlap. This
    // covers the case the old break-only shift handled, now via the unified pack.
    const blockRows = [
      {
        id: 'pool-block',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Longsword — Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 1,
        start_time: '09:00',
        end_time: '09:30',
        generated_at: null,
      },
      {
        id: 'lunch',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 1,
        block_type: 'break',
        label: 'Lunch',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '12:00',
        end_time: '13:00',
        generated_at: null,
      },
    ];
    const matches = Array.from({ length: 7 }, (_, i) => ({
      id: `m${i}`,
      status: 'scheduled',
      red_registration_id: `r${i}`,
      blue_registration_id: `b${i}`,
      pool_id: 'pool-1',
    }));

    let breakPayload: Record<string, unknown> | null = null;
    const breakChain = makeChain({ data: null, error: null });
    breakChain.update = vi.fn((p: Record<string, unknown>) => {
      breakPayload = p;
      return breakChain;
    });

    fromMock
      .mockReturnValueOnce(
        sheetChain({ poolMatchDurationMinutes: 30, matchGapSeconds: 0, minRestMinutes: 0 }),
      )
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null })) // phases
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null })) // pools
      .mockReturnValueOnce(makeChain({ data: matches, error: null })) // matches select
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // competition sync update
      .mockReturnValueOnce(breakChain) // break shift update
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    await service.generate('event-1', {}, CALLER);

    expect(breakPayload).toEqual({ start_time: '12:30', end_time: '13:30' });
  });

  it('leaves already-sequential blocks untouched (idempotent; preserves gaps)', async () => {
    // Admin 08:00–09:00 then a break at 10:00–10:30 (an intentional 1 h gap).
    // Neither overlaps, so the pack shifts nothing — only generated_at writes.
    // Re-running Generate Grid on a clean layout is a no-op.
    const blockRows = [
      {
        id: 'admin-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'admin',
        label: 'Registration',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '08:00',
        end_time: '09:00',
        generated_at: null,
      },
      {
        id: 'coffee',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 1,
        block_type: 'break',
        label: 'Coffee',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '10:00',
        end_time: '10:30',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null })) // blocks
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      ) // event
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null })) // lices
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // generated_at stamp

    const result = await service.generate('event-1', {}, CALLER);

    expect(result.matchesScheduled).toBe(0);
    // sheet + blocks + event + lices + stamp = 5; no per-block shift writes.
    expect(fromMock).toHaveBeenCalledTimes(5);
  });

  // ── Slice 5: drag a fixed block + cascade-shift later matches ──────────────

  describe('moveBlock', () => {
    /**
     * A `scheduled_at` for a WALL-CLOCK time on the Event's day, on the Event's
     * clock. Never a hard-coded `...Z` string and never the runner's clock:
     * moveBlock reads a bout on the Event's clock (ruling 411), so a fixture on
     * any other clock means something different on every machine.
     */
    const at = wallAt;

    /** A match row as PostgREST returns it to the move's candidate read. */
    type MoveMatchRow = {
      id: string;
      scheduled_at: string | null;
      phase_id?: string;
      status?: string;
      match_number_label?: string | null;
      /** The bout code's inputs (`ROUND_CODE_INPUTS`). */
      phases?: { config_json: unknown; tournaments: { weapon: string } };
      pools?: { sort_order: number };
    };

    /**
     * Queue the reads and writes `moveBlock` makes, in order.
     *
     * READ EVERYTHING, DECIDE, THEN WRITE. The day's bars are now read BEFORE
     * the bouts are written, because the plan can refuse the whole move and a
     * refusal after the bouts had landed would be the half-applied shift the
     * refusal exists to prevent. The bouts then go in ONE write
     * (`programme_retime_bouts`, 0231), not one round trip each.
     */
    function buildMoveMocks(opts: {
      block: Record<string, unknown>;
      eventStartDate: string;
      tournamentIds?: string[];
      phaseIds?: string[];
      matches?: MoveMatchRow[];
      /** The day's bars. Defaults to the moved one alone, so nothing cascades onto it. */
      dayBlocks?: Array<{ id: string; label: string; start_time: string; end_time: string }>;
      /** Make the batched shift write fail, to test the count's honesty. */
      updateError?: { code?: string; message: string };
      /** Answer the batched write with only these ids, as a partial persist would. */
      persistedIds?: string[];
    }) {
      const tournamentIds = opts.tournamentIds ?? ['tournament-1'];
      const phaseIds = opts.phaseIds ?? ['phase-1'];
      // Every fixture row is a waiting bout under `phase-1` unless it says
      // otherwise — the columns the read added, defaulted so the older cases
      // still read as they did.
      const matches = (opts.matches ?? []).map((m) => ({
        phase_id: 'phase-1',
        status: 'scheduled',
        match_number_label: null,
        ...m,
      }));
      const dayBlocks = opts.dayBlocks ?? [
        {
          id: opts.block['id'] as string,
          label: opts.block['label'] as string,
          start_time: opts.block['start_time'] as string,
          end_time: opts.block['end_time'] as string,
        },
      ];

      const updates: Array<{ id: string; scheduled_at: string }> = [];
      const written: Array<Record<string, unknown>> = [];
      /** Times the batched write ran. One cascade must be one round trip. */
      const writeCalls = { count: 0 };

      rpcMock.mockImplementation((fn: string, args: { p_rows: unknown[] }) => {
        const rows = args.p_rows as Array<Record<string, unknown>>;
        if (fn !== 'programme_retime_bouts') return answerRowCount(fn, args);
        writeCalls.count++;
        written.push(...rows);
        for (const row of rows) {
          updates.push({
            id: row['id'] as string,
            scheduled_at: row['scheduled_at'] as string,
          });
        }
        // The database answers how many bouts it moved; the service reports
        // that, never the rows it asked for.
        return Promise.resolve(
          opts.updateError
            ? { data: null, error: opts.updateError }
            : { data: (opts.persistedIds ?? rows).length, error: null },
        );
      });

      fromMock
        .mockReturnValueOnce(makeChain({ data: opts.block, error: null })) // block fetch
        .mockReturnValueOnce(
          makeChain({ data: { start_date: opts.eventStartDate, timezone: ZONE }, error: null }),
        ) // event fetch
        .mockReturnValueOnce(makeChain({ data: tournamentIds.map((id) => ({ id })), error: null })) // tournaments fetch
        .mockReturnValueOnce(makeChain({ data: phaseIds.map((id) => ({ id })), error: null })) // phases fetch
        .mockReturnValueOnce(makeChain({ data: matches, error: null })) // matches fetch
        .mockReturnValueOnce(makeChain({ data: dayBlocks, error: null })); // day-blocks fetch

      // One block UPDATE per cascaded bar.
      for (let i = 0; i < dayBlocks.length; i++) {
        fromMock.mockReturnValueOnce(
          makeChain({
            data: { ...opts.block, start_time: '', end_time: '' },
            error: null,
          }),
        );
      }

      return { updates, written, writeCalls };
    }

    it('shifts matches scheduled at-or-after the block forward by Δ when the block moves forward', async () => {
      // Event date 2026-06-02. Block was 09:00 → 09:30. Operator drags
      // it to 10:00. Δ = +60 min. Match at 09:15 should shift to 10:15.
      // Match at 08:30 (before the block) stays put.
      const { updates } = buildMoveMocks({
        block: {
          id: 'block-1',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'admin',
          label: 'Registration',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '09:00',
          end_time: '09:30',
          generated_at: null,
        },
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'match-before', scheduled_at: at(2026, 6, 2, 8, 30) },
          { id: 'match-after', scheduled_at: at(2026, 6, 2, 9, 15) },
          { id: 'match-other-day', scheduled_at: at(2026, 6, 3, 9, 15) },
          { id: 'match-unscheduled', scheduled_at: null },
        ],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-1',
        { newStartTime: '10:00' },
        CALLER,
      );

      // Only the at-or-after match on the same day should be shifted.
      expect(updates).toEqual([{ id: 'match-after', scheduled_at: at(2026, 6, 2, 10, 15) }]);
      expect(result.shiftedMatches).toBe(1);
      expect(result.deltaMinutes).toBe(60);
    });

    /**
     * Dragging a bar retimes the fights behind it. Their queued "starts in 10
     * minutes" is timed off the OLD slot and does not move with them, so it
     * fires early — which is precisely the alert this feature exists to get
     * right.
     *
     * The refresh takes exactly the shifted ids, in one call. Refreshing per
     * bout inside the loop would put four database reads on every fight in a
     * cascade that can cover a whole day.
     */
    it('re-queues the alert for every fight the cascade shifts, in one call', async () => {
      buildMoveMocks({
        block: {
          id: 'block-1',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'admin',
          label: 'Registration',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '09:00',
          end_time: '09:30',
          generated_at: null,
        },
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'match-before', scheduled_at: at(2026, 6, 2, 8, 30) },
          { id: 'match-after', scheduled_at: at(2026, 6, 2, 9, 15) },
          { id: 'match-later', scheduled_at: at(2026, 6, 2, 9, 45) },
        ],
      });

      await withAlerts().moveBlock('event-1', 'block-1', { newStartTime: '10:00' }, CALLER);

      // `match-before` did not move, so its alert is still correct and must
      // not be rewritten.
      expect(mockMatchAlerts.refresh).toHaveBeenCalledTimes(1);
      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['match-after', 'match-later']);
    });

    /**
     * `shiftedMatches` is what the operator is told moved. The loop used to
     * increment it without reading `error`, so a refused UPDATE still counted
     * — a partly-cascaded day reported as a complete one, and the grid's
     * refetch then disagreed with the number it had just been given. The count
     * now comes from what the batched write says it persisted.
     */
    it('does not count a match it failed to shift', async () => {
      buildMoveMocks({
        block: {
          id: 'block-1',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'admin',
          label: 'Registration',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '09:00',
          end_time: '09:30',
          generated_at: null,
        },
        eventStartDate: '2026-06-02',
        matches: [{ id: 'match-after', scheduled_at: at(2026, 6, 2, 9, 15) }],
        updateError: { code: '40P01', message: 'deadlock detected' },
      });
      quietFailedCalls();

      const answer = await service
        .moveBlock('event-1', 'block-1', { newStartTime: '10:00' }, CALLER)
        .catch((e: unknown) => e);
      expect(answer).toBeInstanceOf(OwnWordsError);
      expect((answer as Error).message).toBe(
        'the call of programme_retime_bouts: deadlock_detected (40P01)',
      );
    });

    it('shifts later matches backward by Δ when the block moves backward', async () => {
      // Block was at 14:00 → 14:30; operator drags it to 13:00. Δ = -60.
      // Match at 14:45 shifts to 13:45. Match at 12:00 stays put.
      const { updates } = buildMoveMocks({
        block: {
          id: 'block-2',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 1,
          block_type: 'break',
          label: 'Break',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 0,
          start_time: '14:00',
          end_time: '14:30',
          generated_at: null,
        },
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'match-before', scheduled_at: at(2026, 6, 2, 12, 0) },
          { id: 'match-after', scheduled_at: at(2026, 6, 2, 14, 45) },
        ],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-2',
        { newStartTime: '13:00' },
        CALLER,
      );

      expect(updates).toEqual([{ id: 'match-after', scheduled_at: at(2026, 6, 2, 13, 45) }]);
      expect(result.deltaMinutes).toBe(-60);
    });

    /**
     * THE REGRESSION. moveBlock used to compare `getUTCHours()` against a block
     * time the scheduler had written on another clock. The two disagree by the
     * offset, and east of Greenwich the comparison fails low: a 09:00 block is
     * stored 08:00Z, `480 < 540`, and EVERY match is skipped. The bar moved;
     * nothing followed it; nothing threw. `20-schedule.spec.ts` caught it
     * against the real deployment.
     *
     * The fixture is a match at the block's exact start — the boundary the old
     * code got wrong — on the Event's clock, so this holds on every runner.
     */
    it('shifts a match sitting exactly on the block start, whatever the runner zone', async () => {
      const { updates } = buildMoveMocks({
        block: {
          id: 'block-tz',
          event_id: 'event-1',
          day_index: 0,
          sort_order: 0,
          block_type: 'competition',
          label: 'Pools',
          competition_id: null,
          competition_phase: null,
          workshop_id: null,
          lice_count: 2,
          start_time: '09:00',
          end_time: '18:00',
          generated_at: null,
        },
        eventStartDate: '2099-03-01',
        // Both sides of the boundary: the match at the block's exact start is
        // the one the old UTC comparison dropped.
        matches: [
          { id: 'match-before-start', scheduled_at: at(2099, 3, 1, 8, 30) },
          { id: 'match-at-start', scheduled_at: at(2099, 3, 1, 9, 0) },
        ],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-tz',
        { newStartTime: '10:00' },
        CALLER,
      );

      expect(updates).toEqual([{ id: 'match-at-start', scheduled_at: at(2099, 3, 1, 10, 0) }]);
      expect(result.shiftedMatches).toBe(1);
    });

    it('cascades following same-day blocks by Δ (the moved block included)', async () => {
      const movedBlock = {
        id: 'moved',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 1,
        block_type: 'admin',
        label: 'Referee Meeting',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '09:00',
        end_time: '09:30',
        generated_at: null,
      };
      const blockUpdates: Array<{ id: string; payload: Record<string, unknown> }> = [];
      function recChain() {
        let pending: Record<string, unknown> | undefined;
        const result = {
          data: { ...movedBlock, start_time: '10:00', end_time: '10:30' },
          error: null,
        };
        const promise = Promise.resolve(result);
        const chain = Object.assign(promise, {
          select: vi.fn(),
          eq: vi.fn(),
          in: vi.fn(),
          order: vi.fn(),
          insert: vi.fn(),
          update: vi.fn(),
          upsert: vi.fn(),
          delete: vi.fn(),
          single: vi.fn().mockResolvedValue(result),
        });
        chain.update = vi.fn((p: Record<string, unknown>) => {
          pending = p;
          return chain;
        });
        chain.eq = vi.fn((col: string, val: string) => {
          if (col === 'id' && pending) blockUpdates.push({ id: val, payload: pending });
          return chain;
        });
        for (const k of ['select', 'in', 'order', 'insert', 'upsert', 'delete']) {
          (chain as unknown as Record<string, unknown>)[k] = vi.fn().mockReturnValue(chain);
        }
        return chain;
      }

      fromMock
        .mockReturnValueOnce(makeChain({ data: movedBlock, error: null })) // block fetch
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-02', timezone: ZONE }, error: null }),
        ) // event
        .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournaments → skip match shift
        .mockReturnValueOnce(
          makeChain({
            data: [
              { id: 'reg', start_time: '08:00:00', end_time: '09:00:00' },
              { id: 'moved', start_time: '09:00:00', end_time: '09:30:00' },
              { id: 'pool', start_time: '09:30:00', end_time: '12:00:00' },
            ],
            error: null,
          }),
        ) // day-blocks fetch
        .mockReturnValueOnce(recChain()) // update moved
        .mockReturnValueOnce(recChain()); // update pool

      const result = await service.moveBlock('event-1', 'moved', { newStartTime: '10:00' }, CALLER);

      expect(result.deltaMinutes).toBe(60);
      // moved (09:00→10:00) and pool (09:30→10:30) shift +60; reg (08:00) stays.
      expect(blockUpdates).toEqual([
        { id: 'moved', payload: { start_time: '10:00', end_time: '10:30' } },
        { id: 'pool', payload: { start_time: '10:30', end_time: '13:00' } },
      ]);
    });

    /** The bar a fixture drags, 09:00 → 09:30 on day 0. */
    function movedBar(): Record<string, unknown> {
      return {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'break',
        label: 'Lunch',
        competition_id: null,
        competition_phase: null,
        workshop_id: null,
        lice_count: 0,
        start_time: '09:00',
        end_time: '09:30',
        generated_at: null,
      };
    }

    /**
     * A bar drop that pushes something past midnight used to be HALF applied:
     * the bars clamp at 23:59, the bouts are millisecond arithmetic and roll
     * onto the next day, and the two then disagreed permanently with nothing on
     * the board to say so. It is refused whole instead, and refused BEFORE any
     * write — the reads and the decision all happen first.
     */
    it('refuses with a 400, and writes nothing, when a bout would cross midnight', async () => {
      const { writeCalls } = buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'match-late', scheduled_at: at(2026, 6, 2, 23, 30), match_number_label: 'LSW-F' },
        ],
      });

      await expect(
        service.moveBlock('event-1', 'block-1', { newStartTime: '11:00' }, CALLER),
      ).rejects.toThrow(BadRequestException);
      expect(writeCalls.count).toBe(0);
    });

    it('names the fight that would cross midnight by its code, never its stored label', async () => {
      buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [
          {
            id: 'match-late',
            scheduled_at: at(2026, 6, 2, 23, 30),
            match_number_label: 'L1-PD-M01',
            phases: { config_json: null, tournaments: { weapon: 'longsword' } },
            pools: { sort_order: 3 },
          },
        ],
      });

      const refusal = await service
        .moveBlock('event-1', 'block-1', { newStartTime: '11:00' }, CALLER)
        .catch((e: unknown) => e);

      expect(refusal).toBeInstanceOf(BadRequestException);
      expect((refusal as Error).message).toMatch(/the fight LSW-P4-M01 past midnight/);
      // Coded, with its facts: the schedule words it in the organiser's language.
      expect((refusal as BadRequestException).getResponse()).toMatchObject({
        code: 'schedule_past_midnight',
        action: { kind: 'move' },
        crossing: { kind: 'fight', name: 'LSW-P4-M01' },
        from: '23:30',
      });
    });

    it('names the bar that would fall off the end of the day', async () => {
      buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        dayBlocks: [
          { id: 'block-1', label: 'Lunch', start_time: '09:00:00', end_time: '09:30:00' },
          { id: 'finals', label: 'Finals', start_time: '22:00:00', end_time: '23:30:00' },
        ],
      });

      await expect(
        service.moveBlock('event-1', 'block-1', { newStartTime: '10:30' }, CALLER),
      ).rejects.toThrow(
        'Moving "Lunch" by +90 min would carry the bar "Finals" past midnight ' +
          '(23:30 becomes 01:00). Nothing was moved.',
      );
    });

    /**
     * A bar dropped above a bout already fought used to rewrite its planned
     * time, so the plan and the record stopped agreeing. Only a bout still
     * waiting to be fought moves — the same rule the per-piste "+N" control
     * uses.
     */
    it('leaves a bout that has started, finished or been voided where it is', async () => {
      const { updates } = buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'done', scheduled_at: at(2026, 6, 2, 9, 15), status: 'completed' },
          { id: 'on-the-piste', scheduled_at: at(2026, 6, 2, 9, 20), status: 'running' },
          { id: 'clock-stopped', scheduled_at: at(2026, 6, 2, 9, 25), status: 'paused' },
          { id: 'cancelled', scheduled_at: at(2026, 6, 2, 9, 35), status: 'voided' },
          { id: 'waiting', scheduled_at: at(2026, 6, 2, 9, 40), status: 'scheduled' },
        ],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-1',
        { newStartTime: '10:00' },
        CALLER,
      );

      expect(updates).toEqual([{ id: 'waiting', scheduled_at: at(2026, 6, 2, 10, 40) }]);
      expect(result.shiftedMatches).toBe(1);
    });

    /**
     * The cascade used to await one round trip per bout, and it can cover a
     * whole day. It is one write that only moves bouts that exist (0231): each
     * row is the bout and its new time, nothing else.
     */
    it('shifts the whole cascade in one write of each bout and its new time', async () => {
      const { written, writeCalls } = buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'm1', scheduled_at: at(2026, 6, 2, 9, 15) },
          { id: 'm2', scheduled_at: at(2026, 6, 2, 9, 45) },
        ],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-1',
        { newStartTime: '10:00' },
        CALLER,
      );

      expect(writeCalls.count).toBe(1);
      expect(written).toEqual([
        { id: 'm1', scheduled_at: at(2026, 6, 2, 10, 15) },
        { id: 'm2', scheduled_at: at(2026, 6, 2, 10, 45) },
      ]);
      expect(result.shiftedMatches).toBe(2);
    });

    /**
     * The number the operator is shown has to come from the write's own answer.
     * Counting the rows we ASKED for reports a partly-cascaded day as a
     * complete one — the same lie the old per-row loop told by incrementing
     * before it read `error`.
     */
    it('counts the bouts the write says it persisted, not the ones it asked for', async () => {
      buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'm1', scheduled_at: at(2026, 6, 2, 9, 15) },
          { id: 'm2', scheduled_at: at(2026, 6, 2, 9, 45) },
        ],
        persistedIds: ['m1'],
      });

      const result = await service.moveBlock(
        'event-1',
        'block-1',
        { newStartTime: '10:00' },
        CALLER,
      );

      expect(result.shiftedMatches).toBe(1);
    });

    /** A refused move must not touch the alert queue either. */
    it('does not re-queue any alert for a move it refuses', async () => {
      buildMoveMocks({
        block: movedBar(),
        eventStartDate: '2026-06-02',
        matches: [{ id: 'match-late', scheduled_at: at(2026, 6, 2, 23, 30) }],
      });

      await expect(
        withAlerts().moveBlock('event-1', 'block-1', { newStartTime: '11:00' }, CALLER),
      ).rejects.toThrow(BadRequestException);
      expect(mockMatchAlerts.refresh).not.toHaveBeenCalled();
    });
  });

  /**
   * The whole-day running-late control. It shares `moveBlock`'s writer, so the
   * cases here are the ones that are its OWN: that bars move (which the
   * per-piste "+N" never did), and that the cut is the clock rather than a
   * dragged bar.
   */
  describe('delayDay', () => {
    const at = wallAt;

    function buildDelayMocks(opts: {
      eventStartDate: string;
      matches?: Array<{ id: string; scheduled_at: string | null; status?: string }>;
      dayBlocks?: Array<{ id: string; label: string; start_time: string; end_time: string }>;
    }) {
      const matches = (opts.matches ?? []).map((m) => ({
        phase_id: 'phase-1',
        status: 'scheduled',
        match_number_label: null,
        ...m,
      }));
      const dayBlocks = opts.dayBlocks ?? [];
      const updates: Array<{ id: string; scheduled_at: string }> = [];
      const blockUpdates: Array<{ id: string; payload: Record<string, unknown> }> = [];

      rpcMock.mockImplementation((fn: string, args: { p_rows: unknown[] }) => {
        for (const row of args.p_rows as Array<Record<string, unknown>>) {
          updates.push({
            id: row['id'] as string,
            scheduled_at: row['scheduled_at'] as string,
          });
        }
        return answerRowCount(fn, args);
      });

      fromMock
        .mockReturnValueOnce(
          makeChain({ data: { start_date: opts.eventStartDate, timezone: ZONE }, error: null }),
        ) // event
        .mockReturnValueOnce(makeChain({ data: [{ id: 'tournament-1' }], error: null })) // tournaments
        .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1' }], error: null })) // phases
        .mockReturnValueOnce(makeChain({ data: matches, error: null })) // matches
        .mockReturnValueOnce(makeChain({ data: dayBlocks, error: null })); // day blocks

      for (const b of dayBlocks) {
        const row = { data: { ...b }, error: null };
        const chain = makeChain(row);
        let pending: Record<string, unknown> | undefined;
        chain.update = vi.fn((p: Record<string, unknown>) => {
          pending = p;
          return chain;
        });
        chain.eq = vi.fn((col: string, val: string) => {
          if (col === 'id' && pending) {
            blockUpdates.push({ id: val, payload: pending });
            pending = undefined;
          }
          return chain;
        });
        fromMock.mockReturnValueOnce(chain);
      }

      return { updates, blockUpdates };
    }

    /**
     * THE POINT OF THE SLICE. `shiftLiceRemaining` already pushes one piste's
     * fights. What no control did was move the programme bars with them, so a
     * delayed day kept its lunch bar sitting on top of the fights that had been
     * pushed past it.
     */
    it('moves the bars as well as the fights, from the cut onwards', async () => {
      const { updates, blockUpdates } = buildDelayMocks({
        eventStartDate: '2026-06-02',
        dayBlocks: [
          { id: 'lunch', label: 'Lunch', start_time: '12:00:00', end_time: '13:00:00' },
          { id: 'finals', label: 'Finals', start_time: '16:00:00', end_time: '17:00:00' },
        ],
        matches: [
          { id: 'earlier', scheduled_at: at(2026, 6, 2, 13, 30) },
          { id: 'later', scheduled_at: at(2026, 6, 2, 16, 30) },
        ],
      });

      const result = await service.delayDay(
        'event-1',
        { dayIndex: 0, fromTime: '14:00', deltaMinutes: 20 },
        CALLER,
      );

      expect(blockUpdates).toEqual([
        { id: 'finals', payload: { start_time: '16:20', end_time: '17:20' } },
      ]);
      expect(updates).toEqual([{ id: 'later', scheduled_at: at(2026, 6, 2, 16, 50) }]);
      expect(result).toEqual({ deltaMinutes: 20, shiftedMatches: 1, shiftedBlocks: 1 });
    });

    it('leaves a fight that has already begun where it is', async () => {
      const { updates } = buildDelayMocks({
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'on-the-piste', scheduled_at: at(2026, 6, 2, 14, 30), status: 'running' },
          { id: 'waiting', scheduled_at: at(2026, 6, 2, 15, 0) },
        ],
      });

      await service.delayDay(
        'event-1',
        { dayIndex: 0, fromTime: '14:00', deltaMinutes: 20 },
        CALLER,
      );

      expect(updates.map((u) => u.id)).toEqual(['waiting']);
    });

    it('re-queues the alert for every fight it moves, in one call', async () => {
      buildDelayMocks({
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'm1', scheduled_at: at(2026, 6, 2, 15, 0) },
          { id: 'm2', scheduled_at: at(2026, 6, 2, 15, 30) },
        ],
      });

      await withAlerts().delayDay(
        'event-1',
        { dayIndex: 0, fromTime: '14:00', deltaMinutes: 20 },
        CALLER,
      );

      expect(mockMatchAlerts.refresh).toHaveBeenCalledTimes(1);
      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['m1', 'm2']);
    });

    it('refuses the whole delay with a 400 when it would cross midnight', async () => {
      const { updates, blockUpdates } = buildDelayMocks({
        eventStartDate: '2026-06-02',
        dayBlocks: [
          { id: 'finals', label: 'Finals', start_time: '22:00:00', end_time: '23:00:00' },
        ],
        matches: [{ id: 'm1', scheduled_at: at(2026, 6, 2, 22, 30) }],
      });

      await expect(
        service.delayDay('event-1', { dayIndex: 0, fromTime: '14:00', deltaMinutes: 90 }, CALLER),
      ).rejects.toThrow(
        'Pushing the day back by +90 min would carry the bar "Finals" past midnight ' +
          '(23:00 becomes 00:30). Nothing was moved.',
      );
      expect(updates).toEqual([]);
      expect(blockUpdates).toEqual([]);
    });

    /** Nothing to do, and no reads worth making to prove it. */
    it('does nothing for a zero delay', async () => {
      const result = await service.delayDay(
        'event-1',
        { dayIndex: 0, fromTime: '14:00', deltaMinutes: 0 },
        CALLER,
      );

      expect(result).toEqual({ deltaMinutes: 0, shiftedMatches: 0, shiftedBlocks: 0 });
      expect(fromMock).not.toHaveBeenCalled();
    });

    /** Day 1 of a two-day event is start_date + 1, in wall-clock terms. */
    it('scopes the delay to the day the index names', async () => {
      const { updates } = buildDelayMocks({
        eventStartDate: '2026-06-02',
        matches: [
          { id: 'day-0', scheduled_at: at(2026, 6, 2, 15, 0) },
          { id: 'day-1', scheduled_at: at(2026, 6, 3, 15, 0) },
        ],
      });

      await service.delayDay(
        'event-1',
        { dayIndex: 1, fromTime: '14:00', deltaMinutes: 20 },
        CALLER,
      );

      expect(updates).toEqual([{ id: 'day-1', scheduled_at: at(2026, 6, 3, 15, 20) }]);
    });
  });

  describe('deleteBlock', () => {
    /**
     * Capture the bounds + payload the matches `.update()` call sees so
     * we can assert the right `[startIso, endIso)` window made it
     * through to PostgREST.
     */
    function makeMatchesUpdateChain(updatedRows: Array<{ id: string }>) {
      const captured: {
        payload?: Record<string, unknown>;
        gte?: { column: string; value: string };
        lt?: { column: string; value: string };
        phaseIds?: string[];
      } = {};
      const result = { data: updatedRows, error: null };
      const promise = Promise.resolve(result);
      // Loosely typed chain — Object.assign(promise, {...}) is awkward to
      // type strictly because of the Promise<T> + Record<string, unknown>
      // intersection, and the service only cares that each method
      // returns the chain.
      const chain: any = promise;
      chain.update = vi.fn((payload: Record<string, unknown>) => {
        captured.payload = payload;
        return chain;
      });
      chain.in = vi.fn((column: string, value: string[]) => {
        if (column === 'phase_id') captured.phaseIds = value;
        return chain;
      });
      chain.gte = vi.fn((column: string, value: string) => {
        captured.gte = { column, value };
        return chain;
      });
      chain.lt = vi.fn((column: string, value: string) => {
        captured.lt = { column, value };
        return chain;
      });
      chain.select = vi.fn(() => chain);
      return { chain, captured };
    }

    it('unschedules matches inside the block window and deletes the block', async () => {
      // Block: day 0 (2026-06-02), 10:00 → 11:00 window.
      // Expect: matches.update with scheduled_at=null + lice_id=null,
      // gte=2026-06-02T10:00:00Z, lt=2026-06-02T11:00:00Z,
      // phase_id IN [phase-1], then the block row deletion.
      const blockRow = {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        start_time: '10:00',
        end_time: '11:00',
      };
      const { chain: matchesChain, captured } = makeMatchesUpdateChain([
        { id: 'match-inside-1' },
        { id: 'match-inside-2' },
      ]);

      fromMock
        .mockReturnValueOnce(makeChain({ data: blockRow, error: null })) // event_programme_blocks select
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-02', timezone: ZONE }, error: null }),
        ) // events select
        .mockReturnValueOnce(makeChain({ data: [{ id: 'tournament-1' }], error: null })) // tournaments select
        .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1' }], error: null })) // phases select
        .mockReturnValueOnce(matchesChain) // matches update.in.gte.lt.select
        .mockReturnValueOnce(makeChain({ data: null, error: null })); // event_programme_blocks delete

      const result = await service.deleteBlock('event-1', 'block-1', CALLER);

      expect(captured.payload).toEqual({ scheduled_at: null, lice_id: null });
      expect(captured.phaseIds).toEqual(['phase-1']);
      // The bounds are 10:00 and 11:00 on the Event's clock, whatever the runner's zone.
      expect(captured.gte).toEqual({ column: 'scheduled_at', value: wallAt(2026, 6, 2, 10, 0) });
      expect(captured.lt).toEqual({ column: 'scheduled_at', value: wallAt(2026, 6, 2, 11, 0) });
      expect(result).toEqual({
        deletedId: 'block-1',
        unscheduledMatchIds: ['match-inside-1', 'match-inside-2'],
      });
    });

    /**
     * Deleting a bar takes the fights under it off the clock. Their queued
     * "your fight starts in 10 minutes" has to come off with them, or it fires
     * for a fight that is no longer scheduled at all.
     */
    it('cancels the alerts for every fight the delete unschedules', async () => {
      const blockRow = {
        id: 'block-1',
        event_id: 'event-1',
        day_index: 0,
        start_time: '10:00',
        end_time: '11:00',
      };
      const { chain: matchesChain } = makeMatchesUpdateChain([
        { id: 'match-inside-1' },
        { id: 'match-inside-2' },
      ]);
      fromMock
        .mockReturnValueOnce(makeChain({ data: blockRow, error: null }))
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-02', timezone: ZONE }, error: null }),
        )
        .mockReturnValueOnce(makeChain({ data: [{ id: 'tournament-1' }], error: null }))
        .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1' }], error: null }))
        .mockReturnValueOnce(matchesChain)
        .mockReturnValueOnce(makeChain({ data: null, error: null }));

      await withAlerts().deleteBlock('event-1', 'block-1', CALLER);

      expect(mockMatchAlerts.refresh).toHaveBeenCalledWith(['match-inside-1', 'match-inside-2']);
    });

    it("reads the window on the Event's clock, as Generate placed the bouts, so it matches their stored ISOs", async () => {
      // Reproduces the operator-reported bug: deleting a 09:30-10:00
      // block sent matches scheduled at 10:00+ back to unscheduled,
      // because the scheduler stored them at "10:00 local" (08:00 UTC
      // in Paris summer) while the BE used setUTCHours, producing
      // [09:30 UTC, 10:00 UTC) — a window that lands at 11:30-12:00
      // Paris. Both now read the Event's clock (ruling 411).
      const blockRow = {
        id: 'block-tz',
        event_id: 'event-tz',
        day_index: 0,
        start_time: '09:30',
        end_time: '10:00',
      };
      const { chain: matchesChain, captured } = makeMatchesUpdateChain([]);
      fromMock
        .mockReturnValueOnce(makeChain({ data: blockRow, error: null }))
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-27', timezone: ZONE }, error: null }),
        )
        .mockReturnValueOnce(makeChain({ data: [{ id: 'tournament-1' }], error: null }))
        .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1' }], error: null }))
        .mockReturnValueOnce(matchesChain)
        .mockReturnValueOnce(makeChain({ data: null, error: null }));

      await service.deleteBlock('event-tz', 'block-tz', CALLER);

      // A bout at 10:00 on the Event's clock is NOT caught (10:00 is the
      // exclusive end); one at 09:45 is.
      const matchAtExactEnd = wallAt(2026, 6, 27, 10, 0);
      const matchInside = wallAt(2026, 6, 27, 9, 45);

      const gteValue = captured.gte!.value;
      const ltValue = captured.lt!.value;
      expect(matchInside >= gteValue && matchInside < ltValue).toBe(true);
      expect(matchAtExactEnd >= gteValue && matchAtExactEnd < ltValue).toBe(false);
    });

    it('still deletes the block when the event has no tournaments', async () => {
      const blockRow = {
        id: 'block-2',
        event_id: 'event-2',
        day_index: 0,
        start_time: '09:00',
        end_time: '09:30',
      };

      fromMock
        .mockReturnValueOnce(makeChain({ data: blockRow, error: null })) // block select
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-02', timezone: ZONE }, error: null }),
        ) // event select
        .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournaments select — empty
        .mockReturnValueOnce(makeChain({ data: null, error: null })); // block delete

      const result = await service.deleteBlock('event-2', 'block-2', CALLER);

      expect(result).toEqual({ deletedId: 'block-2', unscheduledMatchIds: [] });
    });

    it('throws NotFoundException when the block id does not belong to the event', async () => {
      fromMock.mockReturnValueOnce(makeChain({ data: null, error: null })); // block select returns null

      await expect(service.deleteBlock('event-1', 'missing-block', CALLER)).rejects.toThrow(
        /not found for event/i,
      );
    });

    it('aborts the block delete when the matches unschedule update fails', async () => {
      const blockRow = {
        id: 'block-3',
        event_id: 'event-3',
        day_index: 0,
        start_time: '12:00',
        end_time: '13:00',
      };
      const failingMatchesChain = makeChain({
        data: null,
        error: { message: 'db went away' },
      });
      const blockDeleteChain = makeChain({ data: null, error: null });

      fromMock
        .mockReturnValueOnce(makeChain({ data: blockRow, error: null }))
        .mockReturnValueOnce(
          makeChain({ data: { start_date: '2026-06-02', timezone: ZONE }, error: null }),
        )
        .mockReturnValueOnce(makeChain({ data: [{ id: 'tournament-1' }], error: null }))
        .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1' }], error: null }))
        .mockReturnValueOnce(failingMatchesChain)
        .mockReturnValueOnce(blockDeleteChain); // would fire if not aborted

      quietFailedCalls();
      const answer = await service
        .deleteBlock('event-3', 'block-3', CALLER)
        .catch((e: unknown) => e);
      expect(answer).toBeInstanceOf(OwnWordsError);
      expect((answer as Error).message).toBe('the write of matches: no code');
      // The block delete chain was never consumed — fromMock should have
      // exactly the queued calls used through the matches step (5 total).
      expect(fromMock).toHaveBeenCalledTimes(5);
    });
  });

  it('emits a "no matches to schedule" warning when a competition block fetches zero matches', async () => {
    // Frequent operator gotcha: they configure a Pools block but
    // haven't run the pool draw yet, so the `matches` table has no
    // rows for that tournament. Today the generator silently `continue`s
    // and the operator sees an empty grid with no clue why.
    const blockRows = [
      {
        id: 'block-empty',
        event_id: 'event-1',
        day_index: 0,
        sort_order: 0,
        block_type: 'competition',
        label: 'Sabre — Pools',
        competition_id: 'tournament-1',
        competition_phase: 'pool',
        workshop_id: null,
        lice_count: 2,
        start_time: '10:00',
        end_time: '11:00',
        generated_at: null,
      },
    ];

    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(makeChain({ data: blockRows, error: null }))
      .mockReturnValueOnce(
        makeChain({ data: { start_date: '2026-05-21', timezone: ZONE }, error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'lice-1', name: 'Lice 1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // tournament_phase_venues
      .mockReturnValueOnce(makeChain({ data: [{ id: 'phase-1', type: 'pool' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'pool-1' }], error: null }))
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // ← zero matches
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // event_programme_blocks update

    const result = await service.generate('event-1', {}, CALLER);

    expect(result.matchesScheduled).toBe(0);
    expect(result.warnings.some((w) => /no matches/i.test(w.message))).toBe(true);
    expect(result.blockDiagnostics!.find((d) => d.blockId === 'block-empty')).toMatchObject({
      fetchedMatches: 0,
      scheduledMatches: 0,
    });
  });
});

describe('scheduleGroup', () => {
  let svc: ProgrammeService;
  /**
   * The placement owner, doubled. The re-fan's own reads are what this
   * describe asserts — the sheet, the group, the Lices, the occupants — and the
   * writes now belong to `MatchPlacementService`, whose behaviour is
   * `match-placement.service.test.ts`'s. Its batch is asserted here instead of
   * two queued update chains.
   */
  let placement: { placeMatches: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    fromMock.mockReset();
    resolveMatchLengthsMock.mockClear();
    placement = { placeMatches: vi.fn(() => Promise.resolve()) };
    svc = new ProgrammeService(mockSupabase as never, mockOrgs as never, placement as never);
    vi.spyOn(
      svc as never as { assertWriter: () => Promise<void> },
      'assertWriter',
    ).mockResolvedValue(undefined);
  });

  const START = '2026-05-21T09:00:00.000Z';
  const GROUP_T = 'c3c3c3c3-3333-4333-8333-333333333333';
  const gm = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    status: 'scheduled',
    red_registration_id: `r-${id}`,
    blue_registration_id: `b-${id}`,
    pool_id: 'pool-1',
    match_number_label: id,
    phase_id: 'phase-1',
    bracket_slot_id: null,
    planned_duration_override_minutes: null,
    // The read embeds the group's Tournament, for the rest its Pool takes. A row
    // without it made every case here fall back to the Event's rest instead.
    phases: { tournament_id: GROUP_T },
    ...over,
  });
  /** The membership read: each Match with its Event, through its Phase's Tournament. */
  const matchOf = (id: string, eventId: string) => ({
    id,
    phases: { tournaments: { event_id: eventId } },
  });
  const inEvent = (...ids: string[]) =>
    makeChain({ data: ids.map((id) => matchOf(id, 'event-1')), error: null });

  it('returns empty without querying for an empty group', async () => {
    const res = await svc.scheduleGroup(
      'event-1',
      {
        matchIds: [],
        liceIds: ['l1'],
        startTime: START,
        mode: 'pool',
      },
      CALLER,
    );
    expect(res.scheduled).toEqual([]);
    expect(fromMock).not.toHaveBeenCalled();
  });

  it("refuses another Event's Match before reading the group or placing anything", async () => {
    const membership = makeChain({
      data: [matchOf('m1', 'event-1'), matchOf('m-elsewhere', 'event-2'), matchOf('m2', 'event-1')],
      error: null,
    });
    fromMock.mockReturnValueOnce(sheetChain()).mockReturnValueOnce(membership);
    await expect(
      svc.scheduleGroup(
        'event-1',
        {
          matchIds: ['m1', 'm-elsewhere', 'm2'],
          liceIds: ['l1'],
          startTime: START,
          mode: 'pool',
        },
        CALLER,
      ),
    ).rejects.toThrow('Every Match must belong to this event');
    // The one owner's read, with the request's ids.
    expect(membership.select).toHaveBeenCalledWith('id, phases!inner(tournaments!inner(event_id))');
    expect(membership.in).toHaveBeenCalledWith('id', ['m1', 'm-elsewhere', 'm2']);
    // Refused before the group's rows, the Lices, the occupants or any write.
    expect(fromMock).toHaveBeenCalledTimes(2);
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });

  it("refuses another Event's Lice before placing anything", async () => {
    // Placed on another Event's Lice, the group would count as an occupant
    // there and show on that Event's live board.
    const licesChain = makeChain({ data: [], error: null });
    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(inEvent('m1')) // the Matches are the Event's
      .mockReturnValueOnce(makeChain({ data: [gm('m1')], error: null })) // group matches
      .mockReturnValueOnce(licesChain); // none of the Lices is the Event's

    await expect(
      svc.scheduleGroup(
        'event-1',
        { matchIds: ['m1'], liceIds: ['l-elsewhere'], startTime: START, mode: 'pool' },
        CALLER,
      ),
    ).rejects.toThrow('Every Lice must belong to this event');
    expect(licesChain.eq).toHaveBeenCalledWith('event_id', 'event-1');
    // Refused before the Lices' names, the occupants or any write.
    expect(fromMock).toHaveBeenCalledTimes(4);
  });

  it('keeps a pool group on one lice and persists each match', async () => {
    fromMock
      .mockReturnValueOnce(sheetChain({ matchGapSeconds: 0, minRestMinutes: 20 }))
      .mockReturnValueOnce(inEvent('m1', 'm2')) // the Matches are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [gm('m1'), gm('m2', { red_registration_id: 'r-m1' })], error: null }),
      ) // group matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // the Lices are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })); // occupants
    const res = await svc.scheduleGroup(
      'event-1',
      {
        matchIds: ['m1', 'm2'],
        liceIds: ['l1'],
        startTime: START,
        mode: 'pool',
      },
      CALLER,
    );
    expect(res.scheduled).toHaveLength(2);
    expect(new Set(res.scheduled.map((s) => s.liceId))).toEqual(new Set(['l1']));
    // The return value is built from the scheduler's own answer, so without
    // this the whole describe stays green with the write deleted.
    expect(placement.placeMatches).toHaveBeenCalledExactlyOnceWith(
      'event-1',
      res.scheduled.map((row) => ({
        matchId: row.matchId,
        liceId: row.liceId,
        scheduledAt: row.scheduledAt,
      })),
    );
    // Two bouts of one Pool: half of two is one, so the break falls between them
    // — 5 minutes of bout, then the sheet's 20. It is the BREAK that puts them 25
    // apart, not the shared fighter. The rest after every appearance is gone, and
    // the floor that replaced it is held in `match-scheduler.test.ts`.
    const at = (id: string) =>
      Date.parse(res.scheduled.find((row) => row.matchId === id)!.scheduledAt);
    expect((at('m2') - at('m1')) / 60_000).toBe(25);
  });

  it("takes the group Tournament's own rest, not the Event's", async () => {
    // Without this the new read is held by nothing but the select string: every
    // other case here leaves the Tournament's rest blank, blank reads the Event's,
    // so both numbers agree and either could be the one being used.
    fromMock
      .mockReturnValueOnce(
        sheetChain({
          matchGapSeconds: 0,
          minRestMinutes: 20,
          tournaments: [{ tournamentId: GROUP_T, minRestMinutes: 8 }],
        }),
      )
      .mockReturnValueOnce(inEvent('m1', 'm2'))
      .mockReturnValueOnce(makeChain({ data: [gm('m1'), gm('m2')], error: null }))
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null }))
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [], error: null }));

    const res = await svc.scheduleGroup(
      'event-1',
      { matchIds: ['m1', 'm2'], liceIds: ['l1'], startTime: START, mode: 'pool' },
      CALLER,
    );

    const at = (id: string) =>
      Date.parse(res.scheduled.find((row) => row.matchId === id)!.scheduledAt);
    // 5 minutes of bout, then the Tournament's 8 — not the Event's 20.
    expect((at('m2') - at('m1')) / 60_000).toBe(13);
  });

  it('refuses a group whose Matches sit in two tournaments', async () => {
    // One group is one Pool or one bracket, so one rest. Two Tournaments have no
    // single answer, and taking either one silently spaces the other wrongly.
    fromMock
      .mockReturnValueOnce(sheetChain({ matchGapSeconds: 0 }))
      .mockReturnValueOnce(inEvent('m1', 'm2'))
      .mockReturnValueOnce(
        makeChain({
          data: [gm('m1'), gm('m2', { phases: { tournament_id: 'another-tournament' } })],
          error: null,
        }),
      )
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null }))
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      )
      .mockReturnValueOnce(makeChain({ data: [], error: null }));

    await expect(
      svc.scheduleGroup(
        'event-1',
        { matchIds: ['m1', 'm2'], liceIds: ['l1'], startTime: START, mode: 'pool' },
        CALLER,
      ),
    ).rejects.toThrow('Every Match of a group must be in one tournament');
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });

  it("appends after an occupant at the occupant's own planned length", async () => {
    const occupantsChain = makeChain({
      data: [
        {
          id: 'occ',
          lice_id: 'l1',
          scheduled_at: '2026-05-21T10:00:00.000Z',
          phase_id: 'phase-2',
          planned_duration_override_minutes: null,
        },
      ],
      error: null,
    });
    resolveMatchLengthsMock.mockResolvedValueOnce(
      new Map([
        ['m1', 9],
        ['occ', 7],
      ]),
    );
    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(inEvent('m1')) // the Matches are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [gm('m1', { planned_duration_override_minutes: 9 })], error: null }),
      ) // group matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // the Lices are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      ) // lices
      .mockReturnValueOnce(occupantsChain); // occupants
    const res = await svc.scheduleGroup(
      'event-1',
      {
        matchIds: ['m1'],
        liceIds: ['l1'],
        startTime: START,
        mode: 'pool',
      },
      CALLER,
    );
    // The occupant ends at its planned 7 minutes, so the group starts exactly then.
    expect(res.scheduled[0]!.scheduledAt).toBe('2026-05-21T10:07:00.000Z');
    // One resolution for the group and the occupants, each with its own phase
    // and its own stored override.
    expect(resolveMatchLengthsMock).toHaveBeenCalledTimes(1);
    expect(resolveMatchLengthsMock.mock.calls[0]?.[1]).toBe('event-1');
    expect(resolveMatchLengthsMock.mock.calls[0]?.[2]).toEqual([
      { id: 'm1', phaseId: 'phase-1', plannedDurationOverrideMinutes: 9 },
      { id: 'occ', phaseId: 'phase-2', plannedDurationOverrideMinutes: null },
    ]);
    // The double answers whatever the projection asks for, so the columns a
    // length is resolved from are only proved by the string sent.
    expect(occupantsChain.select).toHaveBeenCalledWith(
      'id, lice_id, scheduled_at, phase_id, planned_duration_override_minutes',
    );
  });

  it("spaces a bracket group at each Match's own planned length", async () => {
    // Two semis (round 1), then the final and the bronze (round 2), on one
    // piste. Which of them are finals is the helper's to say; the re-fan spaces
    // each at the length it is handed.
    const bm = (id: string, slot: string) => gm(id, { pool_id: null, bracket_slot_id: slot });
    const group = [bm('sf1', 's1'), bm('sf2', 's2'), bm('f', 's3'), bm('bm', 's4')];
    const groupChain = makeChain({ data: group, error: null });
    const own: Record<string, number> = { sf1: 8, sf2: 8, f: 10, bm: 10 };
    resolveMatchLengthsMock.mockResolvedValueOnce(new Map(Object.entries(own)));
    fromMock
      .mockReturnValueOnce(sheetChain({ matchGapSeconds: 0, minRestMinutes: 0 }))
      .mockReturnValueOnce(inEvent(...group.map((m) => m.id))) // the Matches are the Event's
      .mockReturnValueOnce(groupChain) // group matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // the Lices are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // occupants
      .mockReturnValueOnce(
        makeChain({
          data: [
            { id: 's1', round: 1, position: 1 },
            { id: 's2', round: 1, position: 2 },
            { id: 's3', round: 2, position: 1 },
            { id: 's4', round: 2, position: 2 },
          ],
          error: null,
        }),
      ) // bracket_slots
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // bracket shape: no phase found
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // update sf1
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // update sf2
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // update f
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // update bm

    const res = await svc.scheduleGroup(
      'event-1',
      {
        matchIds: group.map((m) => m.id),
        liceIds: ['l1'],
        startTime: START,
        mode: 'bracket-branch',
      },
      CALLER,
    );

    expect(res.scheduled).toHaveLength(4);
    const ordered = [...res.scheduled].sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
    ordered.slice(1).forEach((row, i) => {
      const before = ordered[i]!;
      expect(
        (Date.parse(row.scheduledAt) - Date.parse(before.scheduledAt)) / 60_000,
        `the stride after ${before.matchId}`,
      ).toBe(own[before.matchId]);
    });
    // The double answers whatever the projection asks for; the columns a length
    // is resolved from are only proved by the string sent.
    expect(groupChain.select).toHaveBeenCalledWith(
      'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, pool_id, match_number_label, phase_id, bracket_slot_id, planned_duration_override_minutes, status, lice_id, scheduled_at, phases!inner(tournament_id)',
    );
    expect(resolveMatchLengthsMock.mock.calls[0]?.[2]).toEqual(
      group.map((m) => ({ id: m.id, phaseId: 'phase-1', plannedDurationOverrideMinutes: null })),
    );
  });

  it("spaces a Swiss round at its planned length plus the sheet's gap", async () => {
    // Each bout is planned at 13 minutes and the gap is a minute. The Swiss
    // pairing hands a round to the re-fan in 'pool' mode.
    const sm = (id: string) => gm(id, { pool_id: null });
    resolveMatchLengthsMock.mockResolvedValueOnce(
      new Map([
        ['r1', 13],
        ['r2', 13],
      ]),
    );
    fromMock
      .mockReturnValueOnce(sheetChain({ matchGapSeconds: 60 }))
      .mockReturnValueOnce(inEvent('r1', 'r2')) // the Matches are the Event's
      .mockReturnValueOnce(makeChain({ data: [sm('r1'), sm('r2')], error: null })) // group matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // the Lices are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })) // occupants
      .mockReturnValueOnce(makeChain({ data: null, error: null })) // update r1
      .mockReturnValueOnce(makeChain({ data: null, error: null })); // update r2

    const res = await svc.scheduleGroup(
      'event-1',
      { matchIds: ['r1', 'r2'], liceIds: ['l1'], startTime: START, mode: 'pool' },
      CALLER,
    );

    const starts = res.scheduled.map((r) => Date.parse(r.scheduledAt)).sort((a, b) => a - b);
    expect((starts[1]! - starts[0]!) / 60_000).toBe(14);
  });

  it('places nothing when the lengths cannot be resolved, rather than guessing one', async () => {
    // A failed read inside the helper (the sheet, the phases, the bracket rounds)
    // would otherwise space every bout on a length nobody set.
    resolveMatchLengthsMock.mockRejectedValueOnce(new BadRequestException('statement timeout'));
    fromMock
      .mockReturnValueOnce(sheetChain())
      .mockReturnValueOnce(inEvent('m1')) // the Matches are the Event's
      .mockReturnValueOnce(makeChain({ data: [gm('m1')], error: null })) // group matches
      .mockReturnValueOnce(makeChain({ data: [{ id: 'l1' }], error: null })) // the Lices are the Event's
      .mockReturnValueOnce(
        makeChain({ data: [{ id: 'l1', name: 'L1', sort_order: 0 }], error: null }),
      ) // lices
      .mockReturnValueOnce(makeChain({ data: [], error: null })); // occupants

    await expect(
      svc.scheduleGroup(
        'event-1',
        { matchIds: ['m1'], liceIds: ['l1'], startTime: START, mode: 'pool' },
        CALLER,
      ),
    ).rejects.toThrow('statement timeout');
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });
});

describe('decidePoolAffinity', () => {
  it('keeps pools strict', () => {
    expect(decidePoolAffinity({ isPool: true, matches: [] })).toBe('strict');
  });

  it('uses bracket-branch for a single-elim bracket with slot coordinates', () => {
    expect(
      decidePoolAffinity({
        isPool: false,
        matches: [
          { bracket_round: 1, bracket_position: 1, phase_type: 'single_elim' },
          { bracket_round: 2, bracket_position: 1, phase_type: 'single_elim' },
        ],
      }),
    ).toBe('bracket-branch');
  });

  it('uses branch grouping for double-elim too', () => {
    // Double-elim spreads its WINNERS bracket across lices and converges the
    // losers bracket (which consumes WB losers, so it cannot run in parallel).
    // It used to fall back to greedy, which ignored the tree entirely.
    expect(
      decidePoolAffinity({
        isPool: false,
        matches: [{ bracket_round: 1, bracket_position: 1, phase_type: 'double_elim' }],
      }),
    ).toBe('bracket-branch');
  });

  it('falls back to greedy for a non-bracket phase type', () => {
    expect(
      decidePoolAffinity({
        isPool: false,
        matches: [{ bracket_round: 1, bracket_position: 1, phase_type: 'swiss' }],
      }),
    ).toBe('off');
  });

  it('falls back to greedy when there is no bracket tree', () => {
    expect(
      decidePoolAffinity({
        isPool: false,
        matches: [{ bracket_round: null, bracket_position: null, phase_type: 'single_elim' }],
      }),
    ).toBe('off');
  });

  it('falls back to greedy for an empty match set', () => {
    expect(decidePoolAffinity({ isPool: false, matches: [] })).toBe('off');
  });
});
