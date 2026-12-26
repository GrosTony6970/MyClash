import { describe, expect, it } from 'vitest';
import { EVENT, LICE, at, makeService, poolMatch, seed } from './match-placement.fixtures';

describe('MatchPlacementService.placeMatches, for an Undo', () => {
  // An Undo puts back two bouts that overlapped before the change: that is where they were.
  it('ownOverlapsAllowed lets two bouts of the batch overlap, and never one that is not in it', async () => {
    const { service } = makeService(
      seed({
        matches: {
          rows: [
            poolMatch('m-1'),
            poolMatch('m-2'),
            poolMatch('occ', { lice_id: LICE, scheduled_at: at('11:00') }),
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
        { checkOnly: true, ownOverlapsAllowed: true },
      );
    await expect(undo('10:00')).resolves.toBeUndefined();
    await expect(undo('11:02')).rejects.toThrow(/Piste already busy/);
  });
});
