/**
 * A Staffing save that drops a place takes its referees off, but a bout that has started keeps the
 * referee it had (ruling 1068). The tables are seeded, so the reads' filters decide; the database
 * function is doubled and its payload asserted.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import type { StaffingConfigPayloadDto } from './dto/staffing.dto';
import { HARD_CODED_DEFAULT_SLOTS, StaffingService } from './staffing.service';

const bout = (id: string, pool: string | null, status: string) => ({
  id,
  phase_id: pool ? 'ph-pool' : 'ph-bracket',
  pool_id: pool,
  status,
  match_number_label: null,
});
const duty = (id: string, on: { pool?: string; match?: string }) => ({
  id,
  event_id: 'event-1',
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'arbitre_table',
  status: 'assigned',
  scope_type: on.pool ? 'pool' : 'match',
});

/** Pool "over" is fought, "half" is under way, "empty" has no bout; a bracket bout waits, one is over. */
const TABLES = {
  tournaments: { rows: [{ id: 't-1', event_id: 'event-1' }] },
  events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
  phases: {
    rows: [
      { id: 'ph-pool', type: 'pool', tournament_id: 't-1' },
      { id: 'ph-bracket', type: 'single_elim', tournament_id: 't-1' },
    ],
  },
  pools: { rows: ['over', 'half', 'empty'].map((id) => ({ id, phase_id: 'ph-pool', name: id })) },
  matches: {
    rows: [
      bout('o1', 'over', 'completed'),
      bout('o2', 'over', 'voided'),
      bout('h1', 'half', 'running'),
      bout('h2', 'half', 'scheduled'),
      bout('b1', null, 'completed'),
      bout('b2', null, 'scheduled'),
    ],
  },
  referee_assignments: {
    rows: [
      duty('d-over', { pool: 'over' }),
      duty('d-half', { pool: 'half' }),
      duty('d-empty', { pool: 'empty' }),
      duty('d-started', { match: 'h1' }),
      duty('d-waits', { match: 'h2' }),
      duty('d-b1', { match: 'b1' }),
      duty('d-b2', { match: 'b2' }),
    ],
  },
};

function world(confirmDestructive: boolean) {
  const db = mockSupabase(TABLES, {
    take_off_referees: () => ({ data: { said: 'done', gone: 4, stayed: 1 }, error: null }),
  });
  const service = new StaffingService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
  );
  vi.spyOn(
    service as unknown as { replaceTournamentRows: () => Promise<void> },
    'replaceTournamentRows',
  ).mockResolvedValue(undefined);
  // The Table goes from every phase.
  const slots = HARD_CODED_DEFAULT_SLOTS.filter(
    (s) => !s.allowedSkillIds.includes('arbitre_table'),
  );
  const payload = { pool: slots, bracket: slots, finals: slots, confirmDestructive };
  const save = () =>
    service.putTournamentConfig('t-1', payload as unknown as StaffingConfigPayloadDto, 'u-1');
  return { db, save };
}

const GOES = ['d-half', 'd-empty', 'd-waits', 'd-b2'];

describe('a Staffing save over bouts that have started (ruling 1068)', () => {
  it('asks about the duties that would go, never about one whose every bout has started', async () => {
    const { db, save } = world(false);
    const refusal = (await save().catch((e: unknown) => e)) as ConflictException;
    expect(refusal).toBeInstanceOf(ConflictException);
    const body = refusal.getResponse() as { affectedAssignments: { id: string }[] };
    expect(body.affectedAssignments.map((a) => a.id)).toEqual(GOES);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('takes them off through the one take-off, which keeps the bouts under way', async () => {
    const { db, save } = world(true);
    await save();
    expect(db.rpc.mock.calls).toEqual([
      ['take_off_referees', { p_event_id: 'event-1', p_row_ids: GOES }],
    ]);
    expect(writesTo(db, 'referee_assignments')).toEqual([]);
  });
});
