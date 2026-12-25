import { beforeEach, describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { writesTo } from '../../common/testing/supabase-chain';
import { EVENT, LICE, alerts, at, makeService, poolMatch, seed } from './match-placement.fixtures';

/**
 * A batch whose write meets a blip fails as a fault (a 500, in our words), never as a 400 that
 * quotes the database (recon J: the rejected row's own message was carried into the 400). A row
 * the database refuses is `match-placement.service.test.ts`'s.
 */
beforeEach(() => {
  alerts.refresh.mockClear();
  quietFailedCalls();
});

describe('MatchPlacementService: a write that meets a blip', () => {
  it('fails the batch as a fault, after the refresh of what landed', async () => {
    // The order is the service's own: the batch read, the occupant read, then one update per row.
    const { service, supabase } = makeService({
      ...seed(),
      matches: [
        { data: [poolMatch('m-1'), poolMatch('m-2')], error: null },
        { data: [], error: null },
        { data: [{ id: 'm-1' }], error: null },
        { data: null, error: { code: '', message: 'TypeError: fetch failed' } },
      ],
    });

    await expect(
      service.placeMatches(EVENT, [
        { matchId: 'm-1', liceId: LICE, scheduledAt: at('10:00') },
        { matchId: 'm-2', liceId: LICE, scheduledAt: at('10:20') },
      ]),
    ).rejects.toEqual(new OwnWordsError('the write of matches: no code'));

    expect(alerts.refresh).toHaveBeenCalledExactlyOnceWith(['m-1']);
    expect(writesTo(supabase, 'matches')).toHaveLength(2);
  });

  it('a row the database refuses keeps the code of its refusal, and says what landed', async () => {
    const { service } = makeService({
      ...seed(),
      matches: [
        { data: [poolMatch('m-1'), poolMatch('m-2')], error: null },
        { data: [], error: null },
        { data: [{ id: 'm-1' }], error: null },
        { data: null, error: { code: '23514', message: 'matches_planned_duration_check' } },
      ],
    });

    await expect(
      service.placeMatches(EVENT, [
        { matchId: 'm-1', liceId: LICE, scheduledAt: at('10:00') },
        { matchId: 'm-2', liceId: LICE, scheduledAt: at('10:20') },
      ]),
    ).rejects.toMatchObject({
      status: 400,
      response: {
        code: 'database_refused',
        applied: 1,
        total: 2,
        message:
          '1/2 placements applied. Reload the schedule before retrying. ' +
          'First failure: The database refused this request.',
      },
    });
  });

  it('a blip on the read of the batch is a fault too', async () => {
    const { service, supabase } = makeService({
      ...seed(),
      matches: { data: null, error: { code: '', message: 'TypeError: fetch failed' } },
    });

    await expect(
      service.placeMatches(EVENT, [{ matchId: 'm-1', liceId: LICE, scheduledAt: at('10:00') }]),
    ).rejects.toEqual(new OwnWordsError('the read of matches: no code'));
    expect(supabase.writes).toEqual([]);
  });
});
