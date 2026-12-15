/**
 * The bracket waits for the last pool round (S2 part 2, spec "Faults of today"): every finished
 * Pool bout asked to fill the bracket, so the last bout of round 1 of 2 would have filled it from
 * round 1. A bout of a round that is not the format's last asks nothing, and nobody is told.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { MatchCompletionService } from './match-completion.service';

const T = 't-1';
const TWO_ROUNDS = { poolRounds: 2, cuts: [{ goOn: 4, by: 'overall' }], ranking: 'last-round' };

const bout = (id: string, round: number | null, format: unknown): SupabaseRow => ({
  id,
  phases: { type: 'pool', tournament_id: T, round, tournaments: { format_json: format } },
});

function completion(rows: SupabaseRow[]) {
  const supabase = mockSupabase({ matches: { rows } });
  const phases = { populateBracket: vi.fn(() => Promise.resolve({ moved: true })) };
  const notifications = { sendImmediate: vi.fn(() => Promise.resolve()) };
  const service = new MatchCompletionService(
    supabase as never,
    { assertResultMutationAllowed: vi.fn(() => Promise.resolve()) } as never,
    undefined,
    phases as never,
    undefined,
    undefined,
    notifications as never,
    { get: vi.fn(() => 'myclash.test') } as never,
  );
  return { supabase, service, phases, notifications };
}

describe('the bracket waits for the last pool round', () => {
  it('the last bout of round 1 of 2 asks no fill, and tells nobody', async () => {
    const { service, phases, notifications, supabase } = completion([bout('m-1', 1, TWO_ROUNDS)]);

    await expect(service.onMatchCompleted('m-1')).resolves.toBe(false);

    expect(phases.populateBracket).not.toHaveBeenCalled();
    expect(notifications.sendImmediate).not.toHaveBeenCalled();
    expect(selectsFor(supabase.from, 'matches')).toEqual([
      'phases!inner(type, tournament_id, round, tournaments(format_json))',
    ]);
  });

  it('a bout of round 2 of 2 asks the fill', async () => {
    const { service, phases } = completion([bout('m-2', 2, TWO_ROUNDS)]);

    await expect(service.onMatchCompleted('m-2')).resolves.toBe(true);

    expect(phases.populateBracket).toHaveBeenCalledWith(T, {}, 'system', {
      silentIfGateNotMet: true,
      seats: 'keep-seated',
    });
  });

  it('one round, no format stored: every Pool bout asks the fill, as before', async () => {
    const { service, phases } = completion([bout('m-3', 1, null)]);

    await service.onMatchCompleted('m-3');

    expect(phases.populateBracket).toHaveBeenCalledTimes(1);
  });
});
