import { BadRequestException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, supabaseChain } from '../../common/testing/supabase-chain';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { asSupabase as as, readState } from './swiss.fixtures';
import { SwissPairingService } from './swiss-pairing.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Ruling 1162. A Swiss round, once written, is handed to the programme to land on the pistes.
 * Its two reads (the Event of the phase, its pistes) dropped their error: a blip read as "no
 * piste", and the round stayed off the pistes with no word anywhere. The round's commit still
 * never fails for it (the round is written; an unscheduled round is placed from the schedule
 * grid), but the failure is now logged in our words and reported.
 */

const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };

function commitWithBlipOn(table: string, select: string) {
  const [tables, functions] = withStampedRules({
    ...readState(),
    lices: { rows: [{ id: 'lice-a', event_id: 'e1', sort_order: 1 }] },
  });
  const supabase = mockSupabase(tables, {
    ...functions,
    swiss_commit_round: () => ({
      data: { status: 'committed', roundId: 'sr1', matchIds: ['m1', 'm2'] },
      error: null,
    }),
  });
  const seeded = supabase.from.getMockImplementation()!;
  supabase.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const read = chain.select;
    chain.select = vi.fn((columns?: string, ...rest: unknown[]) =>
      columns === select
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : (read as (...a: unknown[]) => unknown)(columns, ...rest),
    ) as never;
    return chain;
  });
  const programme = { scheduleGroupUnchecked: vi.fn(async () => ({})) };
  const service = new SwissPairingService(as(supabase), programme as never);
  return { service, programme, supabase };
}

describe('SwissPairingService — the read of the phase', () => {
  it('a blip is a fault, never "not a Swiss phase": the next round is not skipped in silence', async () => {
    quietFailedCalls();
    const { service, supabase } = commitWithBlipOn(
      'phases',
      'id, type, config_json, tournament_id',
    );
    const fault = new OwnWordsError('the read of phases: no code');

    await expect(service.commitNextRound('p1')).rejects.toEqual(fault);
    await expect(service.requireContext('p1')).rejects.toEqual(fault);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});

describe('SwissPairingService — the reads that put a written round on the pistes', () => {
  it('a refusal of the programme is logged, not reported', async () => {
    vi.mocked(captureApiException).mockClear();
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const { service, programme } = commitWithBlipOn('no table', '');
    programme.scheduleGroupUnchecked.mockRejectedValue(new BadRequestException('no room'));

    await service.commitNextRound('p1');

    expect(warned).toHaveBeenCalledWith('swiss round scheduling failed for phase p1: no room');
    expect(captureApiException).not.toHaveBeenCalled();
  });

  it.each([
    ['the Event of the phase', 'phases', 'tournaments(event_id)', 'the read of phases'],
    ['its pistes', 'lices', 'id', 'the read of lices'],
  ])(
    'a blip on %s: the round stands, and the failure is logged in our words',
    async (_what, table, select, words) => {
      quietFailedCalls();
      vi.mocked(captureApiException).mockClear();
      const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
      const { service, programme } = commitWithBlipOn(table, select);

      await service.commitNextRound('p1');

      expect(programme.scheduleGroupUnchecked).not.toHaveBeenCalled();
      expect(warned).toHaveBeenCalledWith(
        `swiss round scheduling failed for phase p1: ${words}: no code`,
      );
      expect(vi.mocked(captureApiException).mock.calls).toEqual([
        [new OwnWordsError(`${words}: no code`), { door: 'swiss/schedule-round' }],
      ]);
    },
  );
});
