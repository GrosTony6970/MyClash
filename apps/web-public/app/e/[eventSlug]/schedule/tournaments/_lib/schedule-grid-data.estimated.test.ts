import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * S4, ruling 75 on the public timetable. Marie's Longsword has round 1 drawn and placed, round 2
 * prepared (its bouts placed, no names yet), and its bracket not made. Visitors see round 2's
 * block with an "Estimated" chip, once, and the bracket as a full-width bar from its programme
 * block: it has no bouts, so before S4 it did not show at all.
 */
vi.mock('../../../_lib/event-or-not-found', () => ({
  eventOrNotFound: vi.fn(async () => ({
    id: 'event-1',
    timezone: 'UTC',
    startDate: '2026-12-19',
    endDate: '2026-12-19',
  })),
}));
vi.mock('@/lib/login-cookie', () => ({ requestLoginHeader: async () => ({}) }));

const { loadTournamentSchedule } = await import('./schedule-grid-data');
const { createTranslator, messages } = await import('@myclash/i18n');

const bout = (id: string, poolId: string, round: number, at: string) => ({
  id,
  liceId: 'l1',
  scheduledAt: `2026-12-19T${at}:00.000Z`,
  poolId,
  poolName: `Pool ${poolId}`,
  phaseType: 'pool',
  tournamentName: 'Longsword',
  tournamentColor: 'red',
  tournamentSlug: 'longsword',
  durationMinutes: 10,
  tournamentId: 't-1',
  poolRound: round,
});
const block = (id: string, phase: string, round: number, estimated: boolean, from: string) => ({
  id,
  dayIndex: 0,
  blockType: 'competition',
  label: `Longsword — ${phase}`,
  startTime: from,
  endTime: `${String(Number(from.slice(0, 2)) + 1).padStart(2, '0')}:00`,
  colorHex: null,
  competitionId: 't-1',
  competitionPhase: phase === 'Bracket' ? 'bracket' : 'pool',
  competitionRound: round,
  competitionName: 'Longsword',
  estimated,
});

function serve(answers: Record<string, unknown>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const key = Object.keys(answers).find((path) => url.endsWith(path));
      if (key) return Response.json(answers[key]);
      // No sheet named: the hours are not read, and the timetable is drawn from 08:00 to 20:00.
      return Response.json([], { status: url.endsWith('/programme/config') ? 503 : 200 });
    }),
  );
}
afterEach(() => vi.unstubAllGlobals());

describe('the public timetable, before the draw', () => {
  it('a prepared round: its one bout-built block carries the mark; round 1 does not', async () => {
    serve({
      '/schedule': [bout('a1', 'p1', 1, '09:00'), bout('b1', 'p5', 2, '13:00')],
      '/lices': [{ id: 'l1', name: 'Piste 1', sort_order: 0, venues: null }],
      '/programme': [
        block('bar-1', 'Pools, round 1', 1, false, '09:00'),
        block('bar-2', 'Pools, round 2', 2, true, '13:00'),
      ],
    });

    const data = await loadTournamentSchedule(
      'open',
      'http://api',
      (token) => token,
      (key) => key,
    );

    expect(data.blocks.map((b) => [b.label, b.estimated])).toEqual([
      ['Pool p1', false],
      ['Pool p5', true],
    ]);
    // Never twice: the part with placed bouts is not drawn again from its programme block.
    expect(data.estimates).toEqual([]);
  });

  it('a part with no bouts: drawn from its programme block, full width, its Tournament colour', async () => {
    serve({
      '/schedule': [bout('a1', 'p1', 1, '09:00')],
      '/lices': [{ id: 'l1', name: 'Piste 1', sort_order: 0, venues: null }],
      '/programme': [
        block('bar-1', 'Pools, round 1', 1, false, '09:00'),
        block('bar-b', 'Bracket', 1, true, '14:00'),
      ],
    });

    const data = await loadTournamentSchedule(
      'open',
      'http://api',
      (token) => token,
      (key) => key,
    );

    expect(data.estimates).toEqual([
      expect.objectContaining({
        id: 'bar-b',
        label: 'Longsword — Bracket',
        tournamentColor: 'red',
        startTime: '14:00',
      }),
    ]);
  });
});

describe('the first hour of the public timetable', () => {
  const load = (schedule: unknown[], programme: unknown[]) => {
    serve({
      '/schedule': schedule,
      '/lices': [{ id: 'l1', name: 'Piste 1', sort_order: 0, venues: null }],
      '/programme': programme,
    });
    return loadTournamentSchedule(
      'open',
      'http://api',
      (token) => token,
      (key) => key,
    );
  };
  const registration = {
    ...block('bar-r', 'Registration', 1, false, '07:00'),
    blockType: 'admin',
    endTime: '07:30',
  };

  it('is the hour of the earliest bar, and every slot is counted from it', async () => {
    const data = await load([bout('a1', 'p1', 1, '09:00')], [registration]);
    expect(data.startHourByDay[0]).toBe(7);
    expect(data.breaks.map((b) => [b.startSlot, b.span])).toEqual([[0, 6]]);
    // 07:00 to 20:00.
    expect(data.gridEndByDay).toEqual([156]);
  });

  it('is the hour of an early bout when no bar starts that early', async () => {
    expect((await load([bout('a1', 'p1', 1, '06:40')], [])).startHourByDay[0]).toBe(6);
  });

  it('stays 08:00 for an ordinary day, or for a bout that is on no piste', async () => {
    expect((await load([bout('a1', 'p1', 1, '09:00')], [])).startHourByDay[0]).toBe(8);
    const waiting = { ...bout('a1', 'p1', 1, '06:40'), liceId: null };
    expect((await load([waiting], [])).startHourByDay[0]).toBe(8);
  });

  it('is the hour the day opens, and its last one the hour it closes (ruling 1878)', async () => {
    serve({
      '/schedule': [bout('a1', 'p1', 1, '12:00')],
      '/lices': [{ id: 'l1', name: 'Piste 1', sort_order: 0, venues: null }],
      '/programme': [{ ...registration, startTime: '11:00', endTime: '11:30' }],
      '/programme/config': {
        dayStartTime: '08:00',
        dayEndTime: '19:00',
        dayHours: [{ dayIndex: 0, start: '10:00', end: '16:00' }],
      },
    });
    const data = await loadTournamentSchedule(
      'open',
      'http://api',
      (token) => token,
      (key) => key,
    );
    expect(data.startHourByDay).toEqual([10]);
    // 10:00 to 16:00, and the 11:00 bar an hour down.
    expect(data.gridEndByDay).toEqual([72]);
    expect(data.breaks.map((b) => b.startSlot)).toEqual([12]);
  });

  it('counts nothing the timetable does not draw', async () => {
    const otherDay = { ...bout('a1', 'p1', 1, '06:40'), scheduledAt: '2026-12-26T06:40:00.000Z' };
    const drawn = block('bar-p', 'Pools', 1, false, '06:00');
    const late = { ...registration, dayIndex: 4 };
    expect((await load([otherDay], [drawn, late])).startHourByDay[0]).toBe(8);
    expect((await load([], [{ ...drawn, estimated: true }])).startHourByDay[0]).toBe(6);
  });
});

describe("the public timetable names a block in the visitor's language (ruling 85)", () => {
  it('a block with no typed name: its Tournament and part; a bar: its kind', async () => {
    serve({
      '/schedule': [],
      '/lices': [{ id: 'l1', name: 'Piste 1', sort_order: 0, venues: null }],
      '/programme': [
        { ...block('bar-b', 'Bracket', 1, true, '14:00'), label: null },
        {
          id: 'bar-lunch',
          dayIndex: 0,
          blockType: 'break',
          label: null,
          nameKind: 'lunch',
          startTime: '12:00',
          endTime: '13:00',
          colorHex: null,
        },
      ],
    });
    const fr = createTranslator(messages.fr);

    const data = await loadTournamentSchedule('open', 'http://api', (token) => token, fr);

    expect(data.estimates.map((e) => e.label)).toEqual(['Longsword — Tableau']);
    expect(data.breaks.map((b) => b.label)).toEqual(['Pause déjeuner']);
  });
});
