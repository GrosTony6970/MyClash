import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { ProgrammeService } from './programme.service';

/**
 * A group laid again across pistes (a bracket round given other pistes, a Swiss round dropped on the
 * referee board) leaves its bouts that have started where they are (ruling 1851).
 */
const at = (time: string) => `2026-12-19T${time}:00.000Z`;
const bout = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  red_registration_id: `${id}-red`,
  blue_registration_id: `${id}-blue`,
  red_team_id: null,
  blue_team_id: null,
  pool_id: null,
  match_number_label: id,
  phase_id: 'phase-1',
  bracket_slot_id: null,
  planned_duration_override_minutes: 10,
  status: 'scheduled',
  lice_id: null,
  scheduled_at: null,
  phases: { tournament_id: 't-1', tournaments: { event_id: 'event-1' } },
  ...over,
});

function refan(
  rows: SupabaseRow[],
  body: { pinned?: true; startTime?: string } = {},
  others: SupabaseRow[] = [],
  opts?: { whatFits: boolean },
) {
  const supabase = mockSupabase({
    event_programme_configs: {
      rows: [{ event_id: 'event-1', config_json: { matchGapSeconds: 0, minRestMinutes: 0 } }],
    },
    matches: { rows: [...rows, ...others] },
    phases: { rows: [{ id: 'phase-1', type: 'swiss', tournament_id: 't-1' }] },
    lices: { rows: [{ id: 'l1', name: 'Piste 1', sort_order: 0, event_id: 'event-1' }] },
    events: { rows: [{ id: 'event-1', start_date: '2026-12-19', timezone: 'America/New_York' }] },
  });
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  const service = new ProgrammeService(supabase as never, {} as never, placement as never);
  const group = {
    matchIds: rows.map((row) => row['id'] as string),
    liceIds: ['l1'],
    startTime: at('09:00'),
    mode: 'pool' as const,
    ...body,
  };
  const answer = service.scheduleGroupUnchecked('event-1', group, opts);
  return { answer, placement };
}

describe('scheduleGroup with bouts that have started', () => {
  it('lays the ones that wait around them', async () => {
    const { answer } = refan([
      // Fought with no place: it holds none.
      bout('m0', { status: 'completed' }),
      bout('m1', { status: 'completed', lice_id: 'l1', scheduled_at: at('09:00') }),
      bout('m2', { status: 'running', lice_id: 'l1', scheduled_at: at('09:15') }),
      // Its fighter also fought m0.
      bout('m3', { red_registration_id: 'm0-red' }),
    ]);
    expect((await answer).scheduled).toEqual([
      { matchId: 'm3', liceId: 'l1', scheduledAt: at('09:25') },
    ]);
  });

  it.each([
    ['a hand gave it its pistes', { pinned: true as const }, true],
    ['MyClash places it', {}, undefined],
  ])('pins the group when %s', async (_, body, pinned) => {
    const { answer, placement } = refan([bout('m1')], body);
    await answer;
    const [, rows] = placement.placeMatches.mock.calls[0] as unknown as [string, object[]];
    expect(rows).toEqual([
      { matchId: 'm1', liceId: 'l1', scheduledAt: at('09:00'), ...(pinned ? { pinned } : {}) },
    ]);
  });

  it('refuses a group that is all started, by the code', async () => {
    const { answer, placement } = refan([
      bout('m1', { status: 'completed', lice_id: 'l1', scheduled_at: at('09:00') }),
    ]);
    await expect(answer).rejects.toMatchObject({ response: { code: 'bout_started', count: 1 } });
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });
});

describe('scheduleGroup and the other bouts of the pistes', () => {
  const other = (id: string, scheduledAt: string) =>
    bout(id, { lice_id: 'l1', scheduled_at: scheduledAt });

  it("goes after the day's own bouts, and does not follow those of another day", async () => {
    // New York is UTC-5: 02:00Z on the 20th is still the evening of the 19th.
    const evening = other('evening', '2026-12-20T02:00:00.000Z');
    const sunday = other('sunday', '2026-12-20T15:00:00.000Z');
    const body = { startTime: '2026-12-19T15:00:00.000Z' };
    expect((await refan([bout('m1')], body, [sunday]).answer).scheduled).toEqual([
      { matchId: 'm1', liceId: 'l1', scheduledAt: '2026-12-19T15:00:00.000Z' },
    ]);
    expect((await refan([bout('m1')], body, [sunday, evening]).answer).scheduled).toEqual([
      { matchId: 'm1', liceId: 'l1', scheduledAt: '2026-12-20T02:10:00.000Z' },
    ]);
  });
});

describe('scheduleGroup before the Event begins', () => {
  it('lays a Swiss round paired the evening before from the opening hour of the first day', async () => {
    // Friday 21:00 in New York. The Event is on Saturday the 19th; the sheet opens at 08:00 (13:00Z).
    const body = { startTime: '2026-12-19T02:00:00.000Z' };
    expect((await refan([bout('m1')], body).answer).scheduled).toEqual([
      { matchId: 'm1', liceId: 'l1', scheduledAt: '2026-12-19T13:00:00.000Z' },
    ]);
    // After what Saturday already holds on that piste.
    const pool = bout('p1', { lice_id: 'l1', scheduled_at: '2026-12-19T13:00:00.000Z' });
    expect((await refan([bout('m1')], body, [pool]).answer).scheduled).toEqual([
      { matchId: 'm1', liceId: 'l1', scheduledAt: '2026-12-19T13:10:00.000Z' },
    ]);
  });
});

describe('a Swiss round and the hours of the day (rulings 1875 to 1878)', () => {
  // The Event opens at 08:00 in New York (13:00Z) and closes at 19:00 (00:00Z).
  const round = [bout('m1'), bout('m2'), bout('m3')];
  const laid = async (startTime: string, opts?: { whatFits: boolean }) => {
    const { scheduled } = await refan(round, { startTime }, [], opts).answer;
    return scheduled.map(({ matchId, scheduledAt }) => `${matchId} ${scheduledAt.slice(11, 16)}`);
  };

  it('starts at the opening when it is paired before', async () => {
    expect(await laid(at('12:40'), { whatFits: true })).toEqual([
      'm1 13:00',
      'm2 13:10',
      'm3 13:20',
    ]);
  });

  it('places the bouts that fit when it is paired late, and none after the end', async () => {
    expect(await laid(at('23:35'), { whatFits: true })).toEqual(['m1 23:35', 'm2 23:45']);
    expect(await laid('2026-12-20T00:10:00.000Z', { whatFits: true })).toEqual([]);
  });

  it("leaves a hand's drop as it is: the placement owner refuses it with the reason", async () => {
    expect(await laid(at('12:40'))).toEqual(['m1 12:40', 'm2 12:50', 'm3 13:00']);
    expect(await laid(at('23:45'))).toHaveLength(3);
  });
});
