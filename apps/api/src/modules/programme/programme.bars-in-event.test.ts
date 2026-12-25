import { describe, expect, it, vi } from 'vitest';
import {
  type TableSeed,
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { PROGRAMME_CONFIG_DEFAULTS, type SaveProgrammeDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * A programme bar and a sheet row name a Tournament or a Workshop by id, and
 * nothing in the database ties that id to the bar's Event
 * (`event_programme_blocks.competition_id` references `tournaments(id)` alone,
 * migration 0028). Generate reads a bar's Tournament's bouts by id alone, so
 * another Event's id there made it read that Event's bouts and fail partway
 * through on migration 0197, after earlier bars' bouts were written. Each door
 * refuses one before it writes anything.
 */

const EVENT = 'event-1';
const CALLER = 'user-1';
const OWN_TOURNAMENT = '11111111-1111-4111-8111-111111111111';
const FOREIGN_TOURNAMENT = '22222222-2222-4222-8222-222222222222';
const OWN_WORKSHOP = '33333333-3333-4333-8333-333333333333';
const FOREIGN_WORKSHOP = '44444444-4444-4444-8444-444444444444';

type Bar = SaveProgrammeDto['blocks'][number];

/** A Tournament and a Workshop of this Event, one of each of another, and the programme's own tables. */
function seeded(
  // createBlock reads the day's sort orders, then inserts and reads the bar back.
  bars: TableSeed = [
    { data: [], error: null },
    { data: { id: 'bar-new', event_id: EVENT, start_time: '09:00', end_time: '10:00' } },
  ],
) {
  return mockSupabase({
    tournaments: {
      rows: [
        { id: OWN_TOURNAMENT, event_id: EVENT },
        { id: FOREIGN_TOURNAMENT, event_id: 'event-2' },
      ],
    },
    workshops: {
      rows: [
        { id: OWN_WORKSHOP, event_id: EVENT },
        { id: FOREIGN_WORKSHOP, event_id: 'event-2' },
      ],
    },
    event_programme_blocks: bars,
    event_programme_configs: { data: { config_json: PROGRAMME_CONFIG_DEFAULTS }, error: null },
    // The drawn parts, for the "estimated" mark of the answer (S4): none.
    phases: { rows: [] },
  });
}

/** The service, with the org-role check stubbed: authorization has its own suite. */
function programme(supabase: ReturnType<typeof seeded>): ProgrammeService {
  const service = new ProgrammeService(
    supabase as never,
    {} as never,
    { placeMatches: vi.fn() } as never,
  );
  vi.spyOn(
    service as never as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return service;
}

const competitionBar = (competitionId: string, id = 'bar-1'): Bar => ({
  id,
  dayIndex: 0,
  sortOrder: 0,
  blockType: 'competition',
  label: 'Pools',
  competitionId,
  competitionPhase: 'pool',
  workshopId: null,
  liceCount: 1,
  startTime: '09:00',
  endTime: '10:00',
});

const workshopBar = (workshopId: string): Bar => ({
  ...competitionBar(OWN_TOURNAMENT, 'bar-w'),
  blockType: 'workshop',
  label: 'Drills',
  competitionId: null,
  competitionPhase: null,
  workshopId,
  liceCount: 0,
});

describe('saveBlocks', () => {
  it("refuses another Event's Tournament before writing any bar", async () => {
    const supabase = seeded();
    const bars = [competitionBar(OWN_TOURNAMENT), competitionBar(FOREIGN_TOURNAMENT, 'bar-2')];

    await expect(programme(supabase).saveBlocks(EVENT, { blocks: bars }, CALLER)).rejects.toThrow(
      'Every Tournament must belong to this event',
    );

    expect(writesTo(supabase, 'event_programme_blocks')).toEqual([]);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(supabase.from, 'tournaments', 'in')).toEqual([
      ['id', [OWN_TOURNAMENT, FOREIGN_TOURNAMENT]],
    ]);
  });

  it("refuses another Event's Workshop before writing any bar", async () => {
    const supabase = seeded();
    const bars = [competitionBar(OWN_TOURNAMENT), workshopBar(FOREIGN_WORKSHOP)];

    await expect(programme(supabase).saveBlocks(EVENT, { blocks: bars }, CALLER)).rejects.toThrow(
      'Every Workshop must belong to this event',
    );

    expect(writesTo(supabase, 'event_programme_blocks')).toEqual([]);
    expect(selectsFor(supabase.from, 'workshops')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'workshops', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(supabase.from, 'workshops', 'in')).toEqual([['id', [FOREIGN_WORKSHOP]]]);
  });

  it("writes bars that name the Event's own Tournament and Workshop", async () => {
    const supabase = seeded({ rows: [], returning: (row) => row });
    const bars = [competitionBar(OWN_TOURNAMENT), workshopBar(OWN_WORKSHOP)];

    await programme(supabase).saveBlocks(EVENT, { blocks: bars }, CALLER);

    const [upsert] = writesTo(supabase, 'event_programme_blocks');
    expect(upsert?.op).toBe('upsert');
    expect(upsert?.row).toEqual([
      expect.objectContaining({ competition_id: OWN_TOURNAMENT, workshop_id: null }),
      expect.objectContaining({ competition_id: null, workshop_id: OWN_WORKSHOP }),
    ]);
  });
});

describe('saveBlocks and the bars it names by id', () => {
  const OWN_BAR = '55555555-5555-4555-8555-555555555abc';
  const FOREIGN_BAR = '66666666-6666-4666-8666-666666666666';
  const NEW_BAR = '77777777-7777-4777-8777-777777777777';

  /** Saves the bars over the two stored ones, both of pool round 2, and answers the rows written. */
  async function save(bars: Bar[]) {
    const stored = (id: string, event_id: string) => ({ id, event_id, competition_round: 2 });
    const supabase = seeded({
      rows: [stored(OWN_BAR, EVENT), stored(FOREIGN_BAR, 'event-2')],
      returning: (row) => row,
    });
    await programme(supabase).saveBlocks(EVENT, { blocks: bars }, CALLER);
    const [upsert, prune] = writesTo(supabase, 'event_programme_blocks');
    const rows = upsert!.row as Array<{ id: string; event_id: string; competition_round: number }>;
    return { supabase, rows, prune: prune! };
  }

  it("gives another Event's id a new bar of this Event, and keeps the other ids", async () => {
    const { supabase, rows, prune } = await save(
      [OWN_BAR, FOREIGN_BAR, NEW_BAR].map((id) => competitionBar(OWN_TOURNAMENT, id)),
    );

    const [own, foreign, added] = rows;
    expect(own!.id).toBe(OWN_BAR);
    expect(added!.id).toBe(NEW_BAR);
    expect(foreign!.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(foreign!.id).not.toBe(FOREIGN_BAR);
    expect(rows.every((row) => row.event_id === EVENT)).toBe(true);
    // Its round is not read off the other Event's bar.
    expect(rows.map((row) => row.competition_round)).toEqual([2, 1, 1]);
    // What the save drops is what it did not write, of this Event alone.
    expect(prune.op).toBe('delete');
    expect(prune.filters).toEqual([
      { method: 'eq', args: ['event_id', EVENT] },
      { method: 'not', args: ['id', 'in', `(${rows.map((row) => row.id).join(',')})`] },
    ]);
    expect(selectsFor(supabase.from, 'event_programme_blocks')[0]).toBe(
      'id, event_id, competition_round',
    );
    expect(filtersFor(supabase.from, 'event_programme_blocks', 'in')[0]).toEqual([
      'id',
      [OWN_BAR, FOREIGN_BAR, NEW_BAR],
    ]);
  });

  it('knows a bar by its id in capitals too', async () => {
    const { rows } = await save(
      [OWN_BAR, FOREIGN_BAR].map((id) => competitionBar(OWN_TOURNAMENT, id.toUpperCase())),
    );
    expect(rows[0]!.id).toBe(OWN_BAR);
    expect(rows[1]!.id).not.toBe(FOREIGN_BAR);
  });

  it('leaves the pool round behind when a Pools bar becomes a bracket bar', async () => {
    const { rows } = await save([
      { ...competitionBar(OWN_TOURNAMENT, OWN_BAR), competitionPhase: 'bracket' },
    ]);
    expect(rows).toMatchObject([{ id: OWN_BAR, competition_round: 1 }]);
  });
});

describe('createBlock', () => {
  it("refuses another Event's Tournament before reading or writing the day", async () => {
    const supabase = seeded();
    const dto = { ...competitionBar(FOREIGN_TOURNAMENT), sortOrder: undefined };

    await expect(programme(supabase).createBlock(EVENT, dto as never, CALLER)).rejects.toThrow(
      'Every Tournament must belong to this event',
    );

    expect(queriedTables(supabase.from)).toEqual(['tournaments']);
    expect(writesTo(supabase, 'event_programme_blocks')).toEqual([]);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(supabase.from, 'tournaments', 'in')).toEqual([['id', [FOREIGN_TOURNAMENT]]]);
  });

  it("writes a bar that names the Event's own Workshop", async () => {
    const supabase = seeded();

    await programme(supabase).createBlock(EVENT, workshopBar(OWN_WORKSHOP) as never, CALLER);

    const [insert] = writesTo(supabase, 'event_programme_blocks');
    expect(insert?.op).toBe('insert');
    expect(insert?.row).toMatchObject({ event_id: EVENT, workshop_id: OWN_WORKSHOP });
    expect(filtersFor(supabase.from, 'workshops', 'in')).toEqual([['id', [OWN_WORKSHOP]]]);
    // The bar is read back whole, its Tournament's name with it (S4): the planner shows it.
    expect(selectsFor(supabase.from, 'event_programme_blocks')).toEqual([
      'sort_order',
      '*, tournaments(name, format_json)',
    ]);
  });
});

describe('putConfig', () => {
  const sheetNaming = (tournamentId: string) => ({
    ...PROGRAMME_CONFIG_DEFAULTS,
    tournaments: [{ tournamentId, poolMatchDurationMinutes: 7 }],
  });

  it("refuses a row of lengths for another Event's Tournament before storing the sheet", async () => {
    const supabase = seeded();

    await expect(
      programme(supabase).putConfig(EVENT, sheetNaming(FOREIGN_TOURNAMENT), CALLER),
    ).rejects.toThrow('Every Tournament must belong to this event');

    expect(writesTo(supabase, 'event_programme_configs')).toEqual([]);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(supabase.from, 'tournaments', 'in')).toEqual([['id', [FOREIGN_TOURNAMENT]]]);
  });

  it("stores a row of lengths for the Event's own Tournament", async () => {
    const supabase = seeded();

    await programme(supabase).putConfig(EVENT, sheetNaming(OWN_TOURNAMENT), CALLER);

    const [upsert] = writesTo(supabase, 'event_programme_configs');
    expect(upsert?.op).toBe('upsert');
    expect(upsert?.row).toMatchObject({
      event_id: EVENT,
      config_json: sheetNaming(OWN_TOURNAMENT),
    });
  });
});
