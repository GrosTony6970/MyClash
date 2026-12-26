import { describe, expect, it } from 'vitest';
import { EVENT, LICE, at, makeService, poolMatch, seed } from './match-placement.fixtures';

describe('MatchPlacementService.placeMatches, for an Undo', () => {
  // An Undo puts back two bouts that overlapped before the change: that is where they were.
  it('lets the bouts of the change overlap each other, one that stays included, and no other bout', async () => {
    const { service } = makeService(
      seed({
        matches: {
          rows: [
            poolMatch('m-1'),
            poolMatch('m-2'),
            poolMatch('occ', { lice_id: LICE, scheduled_at: at('11:00') }),
            poolMatch('m-3', { lice_id: LICE, scheduled_at: at('10:01'), status: 'running' }),
          ],
        },
      }),
    );
    const undo = (first: string) =>
      service.placeMatches(
        EVENT,
        [
          { matchId: 'm-1', liceId: LICE, scheduledAt: at(first) },
          { matchId: 'm-2', liceId: LICE, scheduledAt: at('10:02') },
        ],
        { checkOnly: true, undoOf: ['m-1', 'm-2', 'm-3'] },
      );
    await expect(undo('10:00')).resolves.toBeUndefined();
    await expect(undo('11:02')).rejects.toThrow(/Piste already busy/);
  });
});
