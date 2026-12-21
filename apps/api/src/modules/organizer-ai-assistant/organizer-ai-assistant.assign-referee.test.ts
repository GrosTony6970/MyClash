/**
 * The assistant's `assign_referee` apply asks what every referee write door asks
 * (ADR-016, W1.2) — and never confirms (W1 ruling 3): the organiser assigns by hand to go
 * ahead over a Discouraged reason.
 *
 * The board owns the write, of a whole Pool and of one bout: it is doubled and its CALL asserted.
 * What it does is `assignment-board.pool-role.test.ts`'s and `assignment-board.take-off.test.ts`'s.
 */
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  chain,
  mockSupabaseFrom,
  refereeBoard,
  resetHarness,
  service,
  MATCH_1,
  PERSON_1,
  POOL_1,
} from './organizer-ai-assistant.harness';

/** The Match's Event, awaited after `.in()`. */
function matchRead(eventId: string) {
  const rows = [{ id: MATCH_1, phases: { tournaments: { event_id: eventId } } }];
  const read = Object.assign(Promise.resolve({ data: rows, error: null }), {
    select: vi.fn(() => read),
    in: vi.fn(() => read),
  });
  return read;
}

const draft = (action: Record<string, unknown>) =>
  chain({
    data: {
      id: 'draft-1',
      event_id: 'event-1',
      actor_user_id: 'user-1',
      draft_type: 'referee_assignments',
      status: 'ready',
      proposed_actions_json: [
        { kind: 'assign_referee', userId: PERSON_1, role: 'referee', ...action },
      ],
      events: { organization_id: 'org-1' },
    },
    error: null,
  });

/** Routes the assistant's reads. A read or a write of `referee_assignments` throws: there is none. */
function route(action: Record<string, unknown>) {
  const drafts = draft(action);
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'matches') return matchRead('event-1');
    if (table === 'pools') {
      return chain({ data: { id: POOL_1, phases: { tournaments: { event_id: 'event-1' } } } });
    }
    if (table === 'referee_assignments') throw new Error('the board writes the duty, not this');
    if (table === 'organizer_ai_assistant_drafts') return drafts;
    return chain();
  });
  return { drafts };
}

describe('the assistant assigns a referee only past the checker (ADR-016)', () => {
  beforeEach(() => resetHarness());

  it('hands one bout to the board, never confirming, and writes no row beside the holder', async () => {
    route({ matchId: MATCH_1 });

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(refereeBoard.setBoutRole.mock.calls).toEqual([
      ['event-1', { matchId: MATCH_1, role: 'referee', personId: PERSON_1, confirm: false }],
    ]);
    expect(refereeBoard.setPoolRole).not.toHaveBeenCalled();
  });

  it('hands a whole Pool to the board, never confirming, and writes no row beside the holder', async () => {
    route({ poolId: POOL_1 });

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(refereeBoard.setPoolRole.mock.calls).toEqual([
      ['event-1', { poolId: POOL_1, role: 'referee', personId: PERSON_1, confirm: false }],
    ]);
    expect(refereeBoard.setBoutRole).not.toHaveBeenCalled();
  });

  it("a refusal reaches the caller as the board's 409, and the failed draft keeps the reasons", async () => {
    const { drafts } = route({ matchId: MATCH_1 });
    refereeBoard.setBoutRole.mockRejectedValueOnce(
      new ConflictException({
        code: 'referee_needs_confirmation',
        message: 'Assigning this referee needs confirmation: own_pool (Longsword · Pool A)',
      }),
    );

    await expect(service().applyDraft('event-1', 'draft-1', 'user-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(drafts.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        error:
          'Partially applied 0/1 action(s) before failing: Assigning this referee needs confirmation: own_pool (Longsword · Pool A)',
      }),
    );
  });
});
