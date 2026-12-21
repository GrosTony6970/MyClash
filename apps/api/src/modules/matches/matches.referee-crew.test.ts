/**
 * `MatchesService.setRefereeRoleAssignment` — the per-bout crew door (Pools page, bracket
 * override).
 *
 * The door finds the bout's Event and hands the write to the board's one owner of a bout's role
 * (`AssignmentBoardService.setBoutRole`): the lock, the checker and the database call are
 * `assignment-board.take-off.test.ts`'s.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';

function makeService() {
  const supabase = mockSupabase({
    matches: { rows: [{ id: 'match-1', phases: { tournaments: { event_id: 'event-1' } } }] },
    // Seeded so a write of the service's own is RECORDED, not thrown.
    referee_assignments: { rows: [] },
  });
  const setBoutRole = vi.fn().mockResolvedValue(undefined);
  const service = new MatchesService(
    supabase as never,
    {} as never,
    {} as never,
    {} as never,
    { setBoutRole } as never,
  );
  return { service, supabase, setBoutRole };
}

describe('the per-bout referee door (ADR-016)', () => {
  it.each([
    ['an assign', 'person-1', true],
    ['an assign that does not confirm', 'person-1', undefined],
    ['a clear', null, undefined],
  ])("%s goes to the board's one write, in the bout's Event", async (_what, who, confirm) => {
    const { service, supabase, setBoutRole } = makeService();

    await expect(
      service.setRefereeRoleAssignment('match-1', 'arbitre_declarant', who, confirm),
    ).resolves.toEqual({ matchId: 'match-1', role: 'arbitre_declarant', refereeId: who });

    expect(setBoutRole.mock.calls).toEqual([
      [
        'event-1',
        {
          matchId: 'match-1',
          role: 'arbitre_declarant',
          personId: who,
          confirm: confirm === true,
        },
      ],
    ]);
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
    expect(selectsFor(supabase.from, 'matches')).toEqual(['phases ( tournaments ( event_id ) )']);
  });

  it("a refusal reaches the caller as the board's 409", async () => {
    const { service, setBoutRole } = makeService();
    const refusal = new ConflictException({ code: 'referee_impossible' });
    setBoutRole.mockRejectedValue(refusal);
    await expect(
      service.setRefereeRoleAssignment('match-1', 'arbitre_declarant', 'person-1'),
    ).rejects.toBe(refusal);
  });

  it('a bout that is not there is a 404, and nothing is asked', async () => {
    const { service, setBoutRole } = makeService();
    await expect(
      service.setRefereeRoleAssignment('match-9', 'arbitre_declarant', null),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(setBoutRole).not.toHaveBeenCalled();
  });
});
