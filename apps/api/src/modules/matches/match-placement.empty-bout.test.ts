import { describe, expect, it } from 'vitest';
import { selectsFor } from '../../common/testing/supabase-chain';
import { EVENT, LICE, alerts, at, makeService, poolMatch, seed } from './match-placement.fixtures';

/**
 * A bout of a pool round prepared and not drawn has nobody in it. Marie gives it a piste and a time
 * from Claude (S7): `draft_match_schedule` asks the real owner with `checkOnly`
 * (`draft-match-schedule.round.test.ts` doubles it). Here the owner itself, on the seeded double: it
 * takes such a bout as any other, and with `checkOnly` it writes nothing.
 */
describe('MatchPlacementService.placeMatches, a bout with nobody in it', () => {
  it('is checked and accepted with checkOnly, and nothing is written', async () => {
    const nobody = poolMatch('m-1', {
      pool_id: 'pool-6',
      red_registration_id: null,
      blue_registration_id: null,
    });
    const { service, supabase } = makeService(seed({ matches: { rows: [nobody] } }));

    await expect(
      service.placeMatches(EVENT, [{ matchId: 'm-1', liceId: LICE, scheduledAt: at('16:00') }], {
        checkOnly: true,
      }),
    ).resolves.toBeUndefined();

    // No read asks who is in the bout: the batch, then what holds the piste.
    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'id, phase_id, planned_duration_override_minutes, status, lice_id, scheduled_at',
      'id, phase_id, lice_id, scheduled_at, planned_duration_override_minutes',
    ]);
    expect(supabase.writes).toEqual([]);
    expect(alerts.refresh).not.toHaveBeenCalled();
  });
});
