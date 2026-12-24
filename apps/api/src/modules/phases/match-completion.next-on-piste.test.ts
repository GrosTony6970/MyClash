/**
 * A bout is over: the next Fighters of its piste are told ("You are next", ruling 1701), for every way a bout
 * ends, as each of them calls `onMatchCompleted`. This runs inside the pad's save: it is never waited for.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { MatchCompletionService } from './match-completion.service';

function owner() {
  const order: string[] = [];
  const movedOn = vi.fn((..._ids: string[]) => void order.push('piste'));
  const advance = { onMatchCompleted: vi.fn(async () => (order.push('bracket'), true)) };
  const settle = {
    settleAfterBout: vi.fn(async () => (order.push('tournament'), false)),
  };
  const db = mockSupabase({
    matches: { rows: [{ id: 'm1', phases: { type: 'single_elim', tournament_id: 't-1' } }] },
  });
  const service = new MatchCompletionService(
    db as never,
    {} as never,
    advance as never,
    undefined,
    undefined,
    settle as never,
    undefined,
    undefined,
    { movedOn } as never,
  );
  return { service, movedOn, order };
}

describe('the piste of a bout that is over moves on', () => {
  it('last: the bracket may have just named the Fighters of the next bout', async () => {
    const { service, movedOn, order } = owner();

    await expect(service.onMatchCompleted('m1')).resolves.toBe(true);

    expect(movedOn.mock.calls).toEqual([['m1']]);
    expect(order).toEqual(['bracket', 'tournament', 'piste']);
  });

  it('a voided bout too', async () => {
    const { service, movedOn } = owner();

    await service.onMatchVoided('m1');

    expect(movedOn.mock.calls).toEqual([['m1']]);
  });

  it('a bout put back waits again: its alert may have been dropped while it was over', async () => {
    const { service, movedOn } = owner();

    await service.onBoutPutBack('m1');

    expect(movedOn.mock.calls).toEqual([['m1']]);
  });

  it('every bout a Fighter or a team who goes out forfeits, in one call', () => {
    const { service, movedOn } = owner();

    service.pistesMoveOn(['m1', 'm2']);
    service.pistesMoveOn([]);

    expect(movedOn.mock.calls).toEqual([['m1', 'm2']]);
  });
});
