import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiSwitchedOffException } from '../../common/ai-switched-off.exception';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { SpendCapExceededException } from '../ai-usage/spend-cap.exception';
import { TournamentQueryService } from './tournament-query.service';
import { makeSupabase, tournamentId, userId } from './tournament-query.service.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const PAID = {
  text: '',
  toolCall: { name: 'get_schedule_status', arguments: {} },
  inputTokens: 50,
  outputTokens: 20,
  costEur: 0.004,
};

/** Léa's question answers a list of 60 rows, so a second paid call would summarise it. */
function ask(generateWithCap: ReturnType<typeof vi.fn>, execute?: () => Promise<never>) {
  const db = makeSupabase();
  const tools = {
    getToolContext: vi.fn(async () => ({
      weapons: ['Longsword'],
      poolNames: [],
      liceNumbers: [1],
      divisions: ['open'],
    })),
    execute: vi.fn(
      execute ??
        (async () => ({
          tool_name: 'get_schedule_status',
          title: 'Fighters',
          render_hint: 'table',
          columns: [],
          rows: [],
          metadata: { row_count: 60 },
        })),
    ),
  };
  const aiUsage = {
    generateWithCap,
    getUsageSummary: vi.fn(async () => ({ totalSpendEur: 4.989, cap: 5 })),
  };
  const service = new TournamentQueryService(
    db as never,
    { assertOrgRole: vi.fn(async () => undefined) } as never,
    aiUsage as never,
    tools as never,
  );
  return {
    answer: service.query(tournamentId, userId, { question: 'Who fights?', locale: 'en' }),
    history: () => db.queries.filter((q) => q.table === 'tournament_query_history'),
  };
}

const paidThen = (failure: unknown) =>
  vi.fn().mockResolvedValueOnce(PAID).mockRejectedValueOnce(failure);

describe('a question already paid for', () => {
  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.clearAllMocks();
    logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  // The cap is 5.00 EUR and 4.985 is spent: the first call fits, the summary's estimate does not.
  it.each([
    ['the Event cap', new SpendCapExceededException(), 0],
    ['a switch turned off meanwhile', new AiSwitchedOffException('off'), 0],
    ['a fault', new OwnWordsError('the read of events: no code'), 1],
    ['a provider failure', new Error('Incorrect API key sk-live-1234'), 1],
  ])(
    'is answered without its summary when %s stops it, and counted',
    async (_case, failure, faults) => {
      const { answer, history } = ask(paidThen(failure));

      const response = await answer;

      expect(response).toMatchObject({
        kind: 'result',
        toolCalled: 'get_schedule_status',
        costEur: 0.004,
        totalSpendEur: 4.989,
      });
      expect(response.summary).toBeUndefined();
      // The row the hourly limit counts, with the cost of the first call.
      expect(history()).toHaveLength(1);
      expect(history()[0]!.payload).toMatchObject({
        user_id: userId,
        tool_name: 'get_schedule_status',
        summary: 'Fighters',
        cost_eur: 0.004,
      });
      // A refusal is an answer; a fault is reported, in our words in the log.
      expect(captureApiException).toHaveBeenCalledTimes(faults);
      if (faults) {
        expect(captureApiException).toHaveBeenCalledWith(failure, { door: 'tournaments/query' });
        expect(logged.mock.calls).toEqual([
          [
            `The summary of a query answer failed: ${failure instanceof OwnWordsError ? failure.message : 'Error'}`,
          ],
        ]);
      }
    },
  );

  it('keeps its summary when the second call answers', async () => {
    const second = { ...PAID, toolCall: undefined, text: ' Sixty fighters. ', costEur: 0.002 };
    const { answer, history } = ask(
      vi.fn().mockResolvedValueOnce(PAID).mockResolvedValueOnce(second),
    );

    expect(await answer).toMatchObject({ summary: 'Sixty fighters.', costEur: 0.006 });
    expect(history()[0]!.payload).toMatchObject({ summary: 'Sixty fighters.', cost_eur: 0.006 });
  });

  it('is counted too when the data behind it cannot be read, which is still a failure', async () => {
    const fault = new OwnWordsError('the read of registrations: no code');
    const { answer, history } = ask(vi.fn().mockResolvedValueOnce(PAID), async () => {
      throw fault;
    });

    await expect(answer).rejects.toBe(fault);
    expect(history()).toHaveLength(1);
    expect(history()[0]!.payload).toMatchObject({
      tool_name: 'get_schedule_status',
      summary: null,
      cost_eur: 0.004,
    });
  });

  it('is not counted when the first call is refused: nothing was paid', async () => {
    const { answer, history } = ask(vi.fn().mockRejectedValueOnce(new SpendCapExceededException()));

    await expect(answer).rejects.toBeInstanceOf(SpendCapExceededException);
    expect(history()).toEqual([]);
  });
});
