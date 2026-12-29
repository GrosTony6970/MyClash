import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { LICE_MATCH_SELECT } from './lice-matches';
import { PRESENTED_MATCH_SELECT } from './presented-bout';
import { StaffService } from './staff.service';
import {
  ANON,
  EVENT,
  LICE,
  bout,
  build,
  liceRow,
  type LiceCurrent,
} from './staff.service.public-lice.fixtures';

/**
 * The piste's TV goes to the bout that is presented (ruling 1840), also when another one is planned
 * before it. A bout in play always comes first. Only the public door asks: the staff app's piste
 * list and its current bout keep the read they had.
 */

/** The piste's bouts started that day and over: they say which waiting bout was skipped (`readStartedAndOver`). */
const STARTED = 'id,lice_id,status,scheduled_at,started_at,match_number_label';

const MEMBER = { userId: 'u-member', staff: null };

/** `hour`: the bout's time on the day. The final of a single elimination of 8, presented. */
function presented(hour: number, over: SupabaseRow = {}, tournamentStatus = 'running') {
  const row = bout('the-final', 'scheduled', at(hour), tournamentStatus);
  const { tournaments } = row.phases;
  return {
    ...row,
    presentation_step: 1,
    locked_at: null,
    red_registration_id: 'reg-anna',
    blue_registration_id: 'reg-chloe',
    phases: {
      type: 'single_elim',
      config_json: { bracketSize: 8 },
      tournaments: { ...tournaments, presentation_from: 'finals' },
    },
    bracket_slots: { round: 3, position: 1 },
    ...over,
  };
}
const at = (hour: number) => `2026-08-08T${String(hour).padStart(2, '0')}:00:00Z`;
const planned = (count: number) =>
  Array.from({ length: count }, (_, i) => bout(`planned-${i}`, 'scheduled', at(i)));

async function board(matches: Array<Record<string, unknown>>, reader: typeof ANON = ANON) {
  const { service, supabase } = build(matches);
  const answer = (await service.getPublicLiceCurrent(
    `slug-${EVENT}`,
    'Piste 1',
    reader,
  )) as LiceCurrent & { queue: Array<{ id: string }> };
  return { answer, supabase };
}

describe("the piste's TV and the presented bout", () => {
  it('shows the presented bout before an earlier planned one, which goes on in the queue', async () => {
    const { answer } = await board([...planned(1), presented(9)]);
    expect(answer.current?.id).toBe('the-final');
    expect(answer.queue.map((row) => row.id)).toEqual(['planned-0']);
  });

  it('shows a bout in play before both, and does not look for a presented one', async () => {
    for (const status of ['running', 'paused']) {
      const inPlay = bout('in-play', status, at(12));
      const { answer, supabase } = await board([...planned(1), presented(9), inPlay]);
      expect(answer.current?.id).toBe('in-play');
      expect(selectsFor(supabase.from, 'matches')).toEqual([LICE_MATCH_SELECT, STARTED]);
    }
  });

  it('shows the first planned bout when none is presented', async () => {
    const { answer } = await board([...planned(2), presented(9, { presentation_step: null })]);
    expect(answer.current?.id).toBe('planned-0');
  });

  // The board reads eight bouts: the final is the twelfth of the piste.
  it('finds a presented bout past the eight the board reads', async () => {
    const { answer } = await board([...planned(11), presented(12)]);
    expect(answer.current?.id).toBe('the-final');
    expect(answer.queue).toHaveLength(5);
  });

  it('keeps the one planned first, when a moved bout left two on the piste', async () => {
    const { answer } = await board([presented(10, { id: 'the-bronze' }), presented(9)]);
    expect(answer.current?.id).toBe('the-final');
  });

  // Two steps left on one piste, and the first bout can no longer be shown: it does not hide the other.
  it.each<[string, SupabaseRow]>([
    ['locked', { locked_at: at(8) }],
    ['without its blue Fighter', { blue_registration_id: null }],
  ])('finds the presented bout behind one that is %s', async (_name, over) => {
    const { answer } = await board([
      ...planned(1),
      presented(9, { id: 'the-bronze', ...over }),
      presented(10),
    ]);
    expect(answer.current?.id).toBe('the-final');
  });

  it.each<[string, SupabaseRow]>([
    ['one that lost a side', { blue_registration_id: null }],
    ['a locked one', { locked_at: at(8) }],
    [
      'one the setting leaves out now',
      { ...withSetting('off'), bracket_slots: { round: 3, position: 1 } },
    ],
    ['one of an Event that is over', withEvent('completed')],
    ['one of another piste', { lice_id: 'lice-2' }],
  ])('does not go to %s', async (_name, over) => {
    const { answer } = await board([...planned(1), presented(9, over)]);
    expect(answer.current?.id).toBe('planned-0');
  });

  // The organiser completed the Tournament with its bronze bout left on a step: nobody will fight it.
  it('does not go to one of a Tournament that is completed', async () => {
    const { answer } = await board([...planned(1), presented(9, {}, 'completed')]);
    expect(answer.current?.id).toBe('planned-0');
  });

  it('gives an outsider no presented bout of an unpublished Tournament', async () => {
    const matches = [...planned(1), presented(9, {}, 'draft')];
    expect((await board(matches)).answer.current?.id).toBe('planned-0');
    expect((await board(matches, MEMBER)).answer.current?.id).toBe('the-final');
  });

  it('asks for the waiting bouts with a step, by their time, with each column that decides', async () => {
    const { supabase } = await board([...planned(1), presented(9)]);

    expect(selectsFor(supabase.from, 'matches')).toEqual([
      LICE_MATCH_SELECT,
      STARTED,
      PRESENTED_MATCH_SELECT,
    ]);
    expect(PRESENTED_MATCH_SELECT).toMatch(/^red_team_id,blue_team_id,/);
    expect(PRESENTED_MATCH_SELECT).toContain(
      'phases!inner(type,config_json,tournaments!inner(id,name,weapon,status,scoring_config_json,presentation_from,events(status)))',
    );
    expect(PRESENTED_MATCH_SELECT).toContain('bracket_slots(round,position)');
    expect(filtersFor(supabase.from, 'matches', 'eq').slice(2)).toEqual([
      ['lice_id', LICE],
      ['status', 'scheduled'],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'not').at(-1)).toEqual([
      'presentation_step',
      'is',
      null,
    ]);
    expect(filtersFor(supabase.from, 'matches', 'order').at(-1)).toEqual([
      'scheduled_at',
      { ascending: true, nullsFirst: false },
    ]);
    expect(filtersFor(supabase.from, 'matches', 'limit').at(-1)).toEqual([8]);
  });
});

function withSetting(from: string) {
  const { phases } = presented(9);
  return {
    phases: { ...phases, tournaments: { ...phases.tournaments, presentation_from: from } },
  };
}

function withEvent(status: string) {
  const { phases } = presented(9);
  return { phases: { ...phases, tournaments: { ...phases.tournaments, events: { status } } } };
}

describe("the staff app's reads of a piste, with a presented bout on it", () => {
  function staffService() {
    const supabase = mockSupabase({
      lices: { rows: [liceRow(LICE, 'Piste 1', EVENT, 0)] },
      matches: { rows: [...planned(1), presented(9)] },
      event_staff_lice_assignments: {
        rows: [{ staff_account_id: 'staff-1', lices: { id: LICE, name: 'Piste 1' } }],
      },
    });
    const service = new StaffService(supabase as never, {} as never, {} as never, {} as never);
    const internals = service as unknown as Record<string, unknown>;
    internals['requireStaffFromRequest'] = vi.fn().mockResolvedValue({ id: 'staff-1' });
    internals['isLiceAssigned'] = vi.fn().mockResolvedValue(true);
    return { service, supabase };
  }

  it("the piste's current bout is still the first planned one, by the same reads", async () => {
    const { service, supabase } = staffService();
    const answer = (await service.getAssignedLiceCurrent({} as never, LICE)) as LiceCurrent;
    expect(answer.current?.id).toBe('planned-0');
    expect(selectsFor(supabase.from, 'matches')).toEqual([LICE_MATCH_SELECT, STARTED]);
  });

  it('and so is it in the list of the pistes', async () => {
    const { service, supabase } = staffService();
    const [lice] = (await service.listAssignedLices({} as never)) as unknown as Array<{
      currentMatch: { id: string };
    }>;
    expect(lice?.currentMatch.id).toBe('planned-0');
    expect(selectsFor(supabase.from, 'matches')).toEqual([LICE_MATCH_SELECT, STARTED]);
  });
});
