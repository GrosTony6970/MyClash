/**
 * `PhasesService.setPoolRefereeRoleAssignment` — the Pools page's Pool strip: one referee
 * for one role on every bout of a Pool.
 *
 * The door keeps its bar and its refusal of a started Pool, and hands the rest to the board's one
 * owner of a Pool-wide write (`AssignmentBoardService.setPoolRole`, ruling 1064). That owner is
 * doubled and its CALL asserted; what it does is `assignment-board.pool-role.test.ts`'s.
 */
import { ConflictException, ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

const POOLS: SupabaseRow[] = [
  {
    id: 'pool-1',
    name: 'A',
    phase_id: 'phase-1',
    sort_order: 0,
    phases: {
      id: 'phase-1',
      tournament_id: 'tournament-1',
      tournaments: {
        event_id: 'event-1',
        weapon: 'longsword',
        entrant_kind: 'individual',
        tournament_id: 'tournament-1',
        events: { organization_id: 'org-1' },
      },
    },
  },
];

function makeService(options: { status?: string; noBoard?: boolean } = {}) {
  const supabase = mockSupabase({
    pools: { rows: POOLS },
    matches: {
      rows: [
        { id: 'm-1', pool_id: 'pool-1', status: options.status ?? 'scheduled' },
        { id: 'm-9', pool_id: 'pool-9', status: 'completed' },
      ],
    },
    // Seeded so a write of the service's own is RECORDED, not thrown.
    referee_assignments: { rows: [] },
  });
  const setPoolRole = vi
    .fn()
    .mockResolvedValue({ skippedMatchIds: ['m-1', 'm-3'], startedMatchIds: [] });
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const service = new PhasesService(
    supabase as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    orgs as never,
    undefined,
    undefined,
    undefined,
    undefined,
    options.noBoard ? undefined : ({ setPoolRole } as never),
  );
  const press = (who: string | null, confirm?: boolean) =>
    service.setPoolRefereeRoleAssignment('pool-1', 'arbitre_declarant', who, 'user-1', confirm);
  return { supabase, setPoolRole, orgs, press };
}

describe('the per-Pool referee door (ADR-016)', () => {
  it('hands the Pool to the board, and answers the bouts left out because she fights them', async () => {
    const { supabase, setPoolRole, press } = makeService();
    await expect(press('person-7', true)).resolves.toEqual({
      poolId: 'pool-1',
      role: 'arbitre_declarant',
      refereeId: 'person-7',
      skippedMatchIds: ['m-1', 'm-3'],
    });
    expect(setPoolRole.mock.calls).toEqual([
      [
        'event-1',
        { poolId: 'pool-1', role: 'arbitre_declarant', personId: 'person-7', confirm: true },
      ],
    ]);
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
  });

  it.each(['person-7', null])('does not confirm unless the request did (%s)', async (who) => {
    const { setPoolRole, press } = makeService();
    await press(who);
    expect(setPoolRole).toHaveBeenCalledWith(
      'event-1',
      expect.objectContaining({ personId: who, confirm: false }),
    );
  });

  it.each(['running', 'paused', 'completed'])(
    'refuses a Pool with a %s bout, and writes nothing',
    async (status) => {
      const { setPoolRole, press } = makeService({ status });
      await expect(press('person-7')).rejects.toThrow('Pool is locked because scoring has started');
      expect(setPoolRole).not.toHaveBeenCalled();
    },
  );

  it('asks the bar first', async () => {
    const { setPoolRole, orgs, press } = makeService();
    orgs.assertOrgRole.mockRejectedValue(new ForbiddenException());
    await expect(press('person-7')).rejects.toBeInstanceOf(ForbiddenException);
    expect(orgs.assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'admin');
    expect(setPoolRole).not.toHaveBeenCalled();
  });

  it("a refusal reaches the caller as the board's 409", async () => {
    const { setPoolRole, press } = makeService();
    const refusal = new ConflictException({ code: 'referee_needs_confirmation' });
    setPoolRole.mockRejectedValue(refusal);
    await expect(press('person-7')).rejects.toBe(refusal);
  });

  it('without the board wired in it is a plain Error', async () => {
    const failure = makeService({ noBoard: true }).press('person-7');
    await expect(failure).rejects.toThrow('PhasesService has no referee checker wired in');
    await expect(failure).rejects.not.toHaveProperty('status');
  });
});
