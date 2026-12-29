import { ConflictException, HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { PROGRAMME_CONFIG_DEFAULTS, type ProgrammeConfigDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * The hours of the day at the programme's doors (rulings 1875 to 1878). The Event opens from 08:00 to
 * 19:00, on Paris time; its Sunday (day 2) closes at 16:00.
 */
const EVENT = 'event-1';
const T1 = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
const BAR = '3f2504e0-4f89-41d3-9a0c-0305e82c3302';
const SUNDAY = { dayIndex: 1, start: '09:00', end: '16:00' };
const sheet = (over: Partial<ProgrammeConfigDto> = {}): ProgrammeConfigDto => ({
  ...PROGRAMME_CONFIG_DEFAULTS,
  poolMatchDurationMinutes: 10,
  dayHours: [SUNDAY],
  ...over,
});
const stored = (over: SupabaseRow = {}): SupabaseRow => ({
  id: BAR,
  event_id: EVENT,
  day_index: 0,
  sort_order: 0,
  block_type: 'break',
  label: 'Drinks',
  lice_count: 0,
  start_time: '17:00:00',
  end_time: '18:00:00',
  ...over,
});
/** A Pool bout at an instant: 18:50 in Paris in May is 16:50 in UTC. */
const bout = (id: string, scheduled_at: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  phase_id: 'phase-1',
  status: 'scheduled',
  scheduled_at,
  planned_duration_override_minutes: null,
  match_number_label: id,
  'phases.tournaments.event_id': EVENT,
  ...over,
});
const session = (starts_at: string | null, ends_at: string | null, status = 'scheduled') => ({
  starts_at,
  ends_at,
  status,
  'workshops.event_id': EVENT,
});

function programme(seeded: {
  bars?: SupabaseRow[];
  bouts?: SupabaseRow[];
  sessions?: SupabaseRow[];
  breaks?: SupabaseRow[];
  config?: Partial<ProgrammeConfigDto>;
}) {
  const count = (args: Record<string, unknown>) => ({
    data: (args['p_rows'] as unknown[]).length,
    error: null,
  });
  const db = mockSupabase(
    {
      events: {
        rows: [
          { id: EVENT, start_date: '2026-05-23', end_date: '2026-05-24', timezone: 'Europe/Paris' },
        ],
      },
      event_programme_configs: { rows: [{ event_id: EVENT, config_json: sheet(seeded.config) }] },
      event_programme_blocks: { rows: seeded.bars ?? [stored()] },
      tournaments: { rows: [{ id: T1, event_id: EVENT, name: 'Longsword', format_json: null }] },
      phases: { rows: [{ id: 'phase-1', type: 'pool', tournament_id: T1 }] },
      matches: { rows: seeded.bouts ?? [] },
      workshop_sessions: { rows: seeded.sessions ?? [] },
      workshop_breaks: { rows: seeded.breaks ?? [] },
    },
    {
      save_programme: () => ({ data: 'saved', error: null }),
      programme_retime_bouts: count,
    },
  );
  const service = new ProgrammeService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as never as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return { db, service };
}

/** What the door answered: its refusal's facts, or null when it let the change through. */
async function refusalOf(change: Promise<unknown>) {
  try {
    await change;
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    return (err as HttpException).getResponse() as Record<string, unknown>;
  }
}

beforeEach(quietFailedCalls);

describe('a bar outside the hours of its day', () => {
  const late = {
    dayIndex: 1,
    blockType: 'competition' as const,
    competitionId: T1,
    competitionPhase: 'pool' as const,
    label: null,
    liceCount: 1,
    startTime: '15:30',
    endTime: '16:30',
  };

  it('is not created: the refusal names it, its day and the hours that would hold it', async () => {
    const { db, service } = programme({ bars: [] });
    const refusal = await refusalOf(service.createBlock(EVENT, late as never, 'u-1'));
    expect(refusal).toMatchObject({
      code: 'outside_day_hours',
      dayIndex: 1,
      hours: { start: '09:00', end: '16:00' },
      hold: { start: '09:00', end: '17:00' },
      thing: { kind: 'bar', name: { competitionName: 'Longsword', competitionPhase: 'pool' } },
      from: '15:30',
      to: '16:30',
      count: 1,
    });
    expect(db.writes).toEqual([]);
  });

  it('is not saved with the programme, and nothing else is', async () => {
    const { db, service } = programme({});
    const bars = [
      { ...late, id: 'new-1', sortOrder: 0, startTime: '10:00', endTime: '11:00' },
      { ...late, id: 'new-2', sortOrder: 1 },
    ];
    const save = service.saveBlocks(EVENT, { blocks: bars, seen: [] } as never, 'u-1');
    expect(await refusalOf(save)).toMatchObject({ code: 'outside_day_hours', from: '15:30' });
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('is not stretched past the end of the day', async () => {
    const { db, service } = programme({});
    const resize = (newEndTime: string) =>
      refusalOf(service.resizeBlock(EVENT, BAR, { newEndTime }, 'u-1'));
    expect(await resize('19:30')).toMatchObject({
      code: 'outside_day_hours',
      hold: { end: '20:00' },
    });
    expect(db.writes).toEqual([]);
    expect(await resize('19:00')).toBeNull();
  });
});

describe('a bar outside already, after two saves at one moment', () => {
  const past = stored({ start_time: '18:30:00', end_time: '19:30:00' });
  const sent = { id: BAR, dayIndex: 0, blockType: 'break', label: 'Drinks', liceCount: 0 };
  const asRead = { ...sent, sortOrder: 0, startTime: '18:30', endTime: '19:30' };

  it('does not hold back the save of another bar, and may come nearer', async () => {
    const save = (bar: object) => {
      const other = { ...sent, id: 'new-1', sortOrder: 1, startTime: '10:00', endTime: '11:00' };
      const body = { blocks: [{ ...asRead, ...bar }, other], seen: [asRead] };
      return refusalOf(programme({ bars: [past] }).service.saveBlocks(EVENT, body as never, 'u-1'));
    };
    expect(await save({})).toBeNull();
    expect(await save({ endTime: '19:15' })).toBeNull();
    expect(await save({ endTime: '19:45' })).toMatchObject({ code: 'outside_day_hours' });
    // On another day it is a new place, however little it is outside.
    const sunday = { dayIndex: 1, startTime: '15:30', endTime: '16:10' };
    expect(await save(sunday)).toMatchObject({ code: 'outside_day_hours', dayIndex: 1 });
  });

  it('is shortened, and moved earlier with its bouts', async () => {
    const { service } = programme({
      bars: [past],
      // Longer than when it was placed: it ends at 19:05.
      bouts: [bout('M1', '2026-05-23T16:55:00.000Z')],
    });
    const resize = service.resizeBlock(EVENT, BAR, { newEndTime: '19:15' }, 'u-1');
    expect(await refusalOf(resize)).toBeNull();
    const shift = (deltaMinutes: number) =>
      refusalOf(service.delayDay(EVENT, { dayIndex: 0, fromTime: '18:00', deltaMinutes }, 'u-1'));
    expect(await shift(-2)).toBeNull();
    expect(await shift(2)).toMatchObject({ code: 'outside_day_hours' });
  });
});

describe('a shift that would push the day past its end (ruling 1877)', () => {
  // A ten-minute bout at 18:40, and one that is over.
  const bouts = [
    bout('M1', '2026-05-23T16:40:00.000Z'),
    bout('M0', '2026-05-23T16:55:00.000Z', { status: 'completed' }),
  ];

  it.each([
    [
      'its bars',
      [stored({ end_time: '18:55:00' })],
      [],
      { kind: 'bar', name: { label: 'Drinks' } },
    ],
    ['its bouts, judged by their end', [], bouts, { kind: 'bout', matchId: 'M1' }],
  ])('is refused whole for %s', async (_, bars, shifted, thing) => {
    const { db, service } = programme({ bars, bouts: shifted });
    const dto = { dayIndex: 0, fromTime: '16:00', deltaMinutes: 15 };
    const refusal = await refusalOf(service.delayDay(EVENT, dto, 'u-1'));
    expect(refusal).toMatchObject({ code: 'outside_day_hours', thing, hold: { end: '20:00' } });
    expect(db.writes).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('goes through to the last minute of the day', async () => {
    const { db, service } = programme({ bars: [], bouts });
    const dto = { dayIndex: 0, fromTime: '16:00', deltaMinutes: 10 };
    expect(await refusalOf(service.delayDay(EVENT, dto, 'u-1'))).toBeNull();
    expect(db.rpc).toHaveBeenCalledWith('programme_retime_bouts', {
      p_rows: [{ id: 'M1', scheduled_at: '2026-05-23T16:50:00.000Z' }],
    });
  });

  it('is refused for a bar dragged there too', async () => {
    const { db, service } = programme({});
    const move = service.moveBlock(EVENT, BAR, { newStartTime: '18:30' }, 'u-1');
    expect(await refusalOf(move)).toMatchObject({ code: 'outside_day_hours', from: '18:30' });
    expect(db.writes).toEqual([]);
  });
});

/** The window of a bar sends its new start and its new end as one move. */
describe('a bar moved with a new end', () => {
  const party = stored({ day_index: 2, start_time: '20:00:00', end_time: '24:00:00' });
  const open = { dayHours: [{ dayIndex: 2, start: '08:00', end: '23:59' }] };
  const moved = (dto: { newStartTime: string; newEndTime?: string }, bars = [party]) => {
    const { db, service } = programme({ bars, config: open });
    return { db, refusal: refusalOf(service.moveBlock(EVENT, BAR, dto, 'u-1')) };
  };

  it('goes from 20:00-24:00 to 21:00-24:00: its old end is not carried past midnight', async () => {
    const { db, refusal } = moved({ newStartTime: '21:00', newEndTime: '24:00' });
    expect(await refusal).toBeNull();
    expect(db.writes.map((write) => write.row)).toEqual([
      { start_time: '21:00', end_time: '24:00' },
    ]);
  });

  it('pushes the bars after it by the change of its start, never of its end', async () => {
    const bars = [
      stored({ day_index: 2, start_time: '17:00:00', end_time: '18:00:00' }),
      stored({ id: 'later', day_index: 2, start_time: '19:00:00', end_time: '20:00:00' }),
    ];
    const { db, refusal } = moved({ newStartTime: '17:30', newEndTime: '19:15' }, bars);
    expect(await refusal).toBeNull();
    expect(db.writes.map((write) => write.row)).toEqual([
      { start_time: '17:30', end_time: '19:15' },
      { start_time: '19:30', end_time: '20:30' },
    ]);
  });

  it('sets the end alone when the start stays', async () => {
    const { db, refusal } = moved({ newStartTime: '20:00', newEndTime: '22:00' });
    expect(await refusal).toBeNull();
    expect(db.writes.map((write) => write.row)).toEqual([{ end_time: '22:00' }]);
  });

  it('is refused when it would end before it starts, and moves nothing', async () => {
    const { db, refusal } = moved({ newStartTime: '21:00', newEndTime: '21:00' });
    expect(await refusal).toMatchObject({ message: expect.stringContaining('after start') });
    expect(db.writes).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('dragged with no new end keeps its length, so past midnight it is still refused', async () => {
    const { db, refusal } = moved({ newStartTime: '21:00' });
    expect(await refusal).toMatchObject({ code: 'schedule_past_midnight', from: '00:00' });
    expect(db.writes).toEqual([]);
  });
});

describe('new hours for the Event (ruling 1876)', () => {
  const put = (seeded: Parameters<typeof programme>[0], over: Partial<ProgrammeConfigDto>) => {
    const { db, service } = programme(seeded);
    return { db, refusal: refusalOf(service.putConfig(EVENT, sheet(over), 'u-1')) };
  };

  it('are refused with what they would leave outside, by day', async () => {
    const { db, refusal } = put(
      {
        bars: [
          stored(),
          stored({ id: 'b2', day_index: 1, start_time: '15:00', end_time: '16:00' }),
        ],
        bouts: [
          // 17:00 in Paris; it ends at 17:10.
          bout('M1', '2026-05-23T15:00:00.000Z'),
          bout('M2', '2026-05-23T14:55:00.000Z'),
          bout('M3', '2026-05-23T14:50:00.000Z'),
          bout('M4', '2026-05-23T15:00:00.000Z', { status: 'voided' }),
          bout('M5', '2026-05-23T15:00:00.000Z', { 'phases.tournaments.event_id': 'event-2' }),
        ],
        sessions: [
          session('2026-05-24T13:00:00.000Z', '2026-05-24T14:00:00.000Z'),
          session('2026-05-24T13:00:00.000Z', '2026-05-24T14:00:00.000Z', 'cancelled'),
          session(null, null),
        ],
        breaks: [{ event_id: EVENT, day_index: 0, start_time: '17:00', end_time: '17:30' }],
      },
      { dayEndTime: '17:00', dayHours: [{ ...SUNDAY, end: '15:30' }] },
    );
    expect(await refusal).toMatchObject({
      code: 'day_hours_not_empty',
      outside: [
        { dayIndex: 0, bouts: 2, bars: 1, sessions: 0, breaks: 1 },
        { dayIndex: 1, bouts: 0, bars: 1, sessions: 1, breaks: 0 },
      ],
    });
    expect(db.writes).toEqual([]);
    expect(selectsFor(db.from, 'matches')[0]).toBe(
      'id, phase_id, scheduled_at, planned_duration_override_minutes, phases!inner(tournaments!inner(event_id))',
    );
  });

  it('are stored when all of it stays inside', async () => {
    const { db, refusal } = put({}, { dayEndTime: '18:00' });
    await refusal;
    expect(db.writes.map((write) => write.table)).toEqual(['event_programme_configs']);
  });

  it('do not count what was outside already: a day never locks', async () => {
    const past = [stored({ start_time: '19:00:00', end_time: '20:00:00' })];
    const { db, refusal } = put({ bars: past }, { dayEndTime: '18:30' });
    await refusal;
    expect(db.writes).toHaveLength(1);
  });

  it('are not checked when only a length changed', async () => {
    const { db, refusal } = put({}, { poolMatchDurationMinutes: 12 });
    await refusal;
    expect(selectsFor(db.from, 'matches')).toEqual([]);
    expect(db.writes).toHaveLength(1);
  });

  it.each([
    ['the Event', { dayStartTime: '19:00' }],
    ['one day', { dayHours: [{ ...SUNDAY, end: '09:00' }] }],
    ['a day whose start is the Event’s', { dayHours: [{ dayIndex: 1, end: '07:00' }] }],
  ])('are refused when %s would end before it starts', async (_, over) => {
    const { db, refusal } = put({}, over);
    expect(await refusal).toMatchObject({ statusCode: 400 });
    expect(db.writes).toEqual([]);
  });

  it('is a conflict, not a bad request: the sheet itself is right', async () => {
    const { service } = programme({});
    const change = service.putConfig(EVENT, sheet({ dayEndTime: '17:30' }), 'u-1');
    await expect(change).rejects.toBeInstanceOf(ConflictException);
  });
});
