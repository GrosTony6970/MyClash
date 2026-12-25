import { describe, expect, it } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { EVENT, LICE, at, makeService, seed } from './match-placement.fixtures';

/**
 * The mark of a hand (ruling 1852): a door a hand places through says `true`, an undo can
 * say `false`, and a bout that another one pushed says nothing, so its mark stays as it is.
 */
describe('MatchPlacementService.placeMatches — a bout placed by hand', () => {
  it.each([true, false])('writes the mark as told: %s', async (pinned) => {
    const { service, supabase } = makeService(seed());
    await service.placeMatches(EVENT, [
      { matchId: 'm-1', liceId: LICE, scheduledAt: at('10:00'), pinned },
    ]);
    expect(writesTo(supabase, 'matches')[0]!.row).toMatchObject({ pinned });
  });

  it('leaves the mark alone when it is told nothing', async () => {
    const { service, supabase } = makeService(seed());
    await service.placeMatches(EVENT, [{ matchId: 'm-1', liceId: LICE, scheduledAt: at('10:00') }]);
    expect(writesTo(supabase, 'matches')[0]!.row).not.toHaveProperty('pinned');
  });
});
