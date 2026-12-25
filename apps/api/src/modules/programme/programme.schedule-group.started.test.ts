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

function refan(rows: SupabaseRow[], body: { pinned?: true } = {}) {
  const supabase = mockSupabase({
    event_programme_configs: {
      rows: [{ event_id: 'event-1', config_json: { matchGapSeconds: 0, minRestMinutes: 0 } }],
    },
    matches: { rows },
    phases: { rows: [{ id: 'phase-1', type: 'swiss', tournament_id: 't-1' }] },
    lices: { rows: [{ id: 'l1', name: 'Piste 1', sort_order: 0, event_id: 'event-1' }] },
  });
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  const service = new ProgrammeService(supabase as never, {} as never, placement as never);
  const answer = service.scheduleGroupUnchecked('event-1', {
    matchIds: rows.map((row) => row['id'] as string),
    liceIds: ['l1'],
    startTime: at('09:00'),
    mode: 'pool',
    ...body,
  });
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
