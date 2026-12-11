import { describe, expect, it, vi } from 'vitest';
import { PhasesController } from './phases.controller';

/**
 * The answer of "Auto-populate bracket" is the organiser's. `moved` (ruling 1214) is what the
 * completion's own populate reads of the service, so the door leaves it out.
 */
const TOURNAMENT = '33333333-3333-4333-8333-333333333333';

describe('POST tournaments/:id/populate-bracket', () => {
  it('answers what was seeded, without the signal of the completion', async () => {
    const phases = {
      populateBracket: vi.fn(async () => ({ phaseId: 'p-1', slotsSeeded: 4, moved: true })),
    };
    const supabase = { getAuthUser: vi.fn(async () => ({ id: 'user-1' })) };
    const controller = new PhasesController(phases as never, supabase as never, {} as never);

    const answer = await controller.populateBracket(
      TOURNAMENT,
      {} as never,
      {
        headers: { authorization: 'Bearer token' },
      } as never,
    );

    expect(answer).toEqual({ phaseId: 'p-1', slotsSeeded: 4 });
    expect(phases.populateBracket).toHaveBeenCalledWith(TOURNAMENT, {}, 'user-1', {
      seats: 'drop-out',
    });
  });
});
