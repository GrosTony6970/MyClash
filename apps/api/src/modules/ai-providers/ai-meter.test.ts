import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  selectsFor,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import { AiCallFailure } from './adapters/ai-call-failure';
import type { GenerationRequest, ProviderAdapter } from './adapters/provider-adapter.interface';
import type { ResolvedActiveKey } from './ai-key-store';
import { meteredCall, prepareCall } from './ai-meter';
import { estimateMaxCostEur, findModel } from './model-registry';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const ACTIVE: ResolvedActiveKey = {
  id: 'k1',
  provider: 'anthropic',
  model: null,
  apiKey: 'sk-meter',
  monthlyBudgetEur: null,
};
const REQUEST: GenerationRequest = {
  system: 'You answer questions.',
  user: 'How many pools?',
  model: 'default',
  maxTokens: 100,
  temperature: 0,
};
const PREPARED = prepareCall(ACTIVE, REQUEST);
const ESTIMATE = PREPARED.estimateEur;
const OWNER = { event_id: 'event-1', organization_id: 'org-1' };
const ANSWER = { text: 'Three pools.', inputTokens: 40, outputTokens: 6, costEur: 0.0012 };
const ROW = { data: { id: 'usage-1' }, error: null };
const FAULT = { data: null, error: { message: 'connection to db.internal refused' } };

const generate = vi.fn();
const adapter: ProviderAdapter = { generate, listModels: vi.fn() };

function meterOn(usage: ChainResult[]) {
  const db = mockSupabase({ ai_usage_log: usage });
  const meter = {
    supabase: db as never,
    scope: { usageTable: 'ai_usage_log', usageKeyColumn: 'organization_ai_key_id' } as const,
  };
  return { db, run: () => meteredCall(meter, PREPARED, OWNER, 'nlq', adapter) };
}

const outcome = (call: Promise<unknown>) =>
  call.then(
    () => null,
    (e: unknown) => e,
  );

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});

describe('prepareCall', () => {
  it('resolves the key’s model for "default" and prices the resolved request', () => {
    const prepared = prepareCall({ ...ACTIVE, model: 'claude-opus-5-5' }, REQUEST);
    expect(prepared.model.id).toBe('claude-opus-5-5');
    expect(prepared.request).toEqual({ ...REQUEST, model: 'claude-opus-5-5' });
    expect(prepared.estimateEur).toBe(
      estimateMaxCostEur(findModel('anthropic', 'claude-opus-5-5')!, prepared.request),
    );
  });

  it('lets a concrete model in the request win over the key’s', () => {
    const prepared = prepareCall(
      { ...ACTIVE, model: 'claude-opus-5-5' },
      { ...REQUEST, model: 'claude-haiku-5-5' },
    );
    expect(prepared.model.id).toBe('claude-haiku-5-5');
  });
});

describe('meteredCall (ruling 1163)', () => {
  it('writes the pending row, with the estimate, before the provider is called', async () => {
    const { db, run } = meterOn([ROW]);
    let writtenBeforeCall: unknown[] = [];
    generate.mockImplementation(async () => {
      writtenBeforeCall = writesTo(db, 'ai_usage_log').map((w) => [w.op, w.row]);
      return ANSWER;
    });

    const result = await run();

    expect(writtenBeforeCall).toEqual([
      [
        'insert',
        {
          event_id: 'event-1',
          organization_id: 'org-1',
          organization_ai_key_id: 'k1',
          feature: 'nlq',
          provider: 'anthropic',
          model: 'claude-sonnet-5-5',
          status: 'pending',
          cost_eur: ESTIMATE,
        },
      ],
    ]);
    expect(selectsFor(db.from, 'ai_usage_log')).toEqual(['id']);
    expect(generate).toHaveBeenCalledWith('sk-meter', PREPARED.request);
    expect(result).toEqual({
      ...ANSWER,
      model: 'claude-sonnet-5-5',
      provider: 'anthropic',
      keyId: 'k1',
    });
  });

  it('completes the row it wrote with the tokens and the real cost', async () => {
    const { db, run } = meterOn([ROW]);
    generate.mockResolvedValue(ANSWER);

    await run();

    const [, done] = writesTo(db, 'ai_usage_log');
    expect(done?.op).toBe('update');
    expect(done?.row).toEqual({
      status: 'done',
      input_tokens: 40,
      output_tokens: 6,
      cost_eur: 0.0012,
    });
    expect(scopedTo(done, 'id')).toBe('usage-1');
  });

  // Billed, with no usage numbers: settled at 0 it left every budget.
  it('keeps the estimate of an answer that carries no usage numbers', async () => {
    const { db, run } = meterOn([ROW, { data: null, error: null }]);
    generate.mockResolvedValue({ ...ANSWER, inputTokens: 0, outputTokens: 0, costEur: 0 });

    await expect(run()).resolves.toMatchObject({ text: 'Three pools.', costEur: ESTIMATE });

    expect(writesTo(db, 'ai_usage_log')[1]?.row).toEqual({
      status: 'done',
      input_tokens: 0,
      output_tokens: 0,
      cost_eur: ESTIMATE,
    });
  });

  // A refusal can write nothing: its real cost is the prompt's.
  it('takes the real cost of an answer with no output', async () => {
    const { db, run } = meterOn([ROW, { data: null, error: null }]);
    generate.mockResolvedValue({ ...ANSWER, outputTokens: 0, costEur: 0.0004 });

    await expect(run()).resolves.toMatchObject({ costEur: 0.0004 });

    expect(writesTo(db, 'ai_usage_log')[1]?.row).toMatchObject({ cost_eur: 0.0004 });
  });

  it('never calls the provider when the pending row cannot be written', async () => {
    const { run } = meterOn([FAULT]);

    const failure = await outcome(run());

    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the write of ai_usage_log: no code');
    expect(generate).not.toHaveBeenCalled();
  });

  it('returns the text and reports the fault when the completing write fails', async () => {
    const { run } = meterOn([ROW, FAULT]);
    generate.mockResolvedValue(ANSWER);
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const result = await run();

    expect(result.text).toBe('Three pools.');
    expect(captureApiException).toHaveBeenCalledOnce();
    const [reported] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe('the write of ai_usage_log: no code');
    expect(String(logged.mock.calls.at(-1)?.[0])).not.toContain('db.internal');
  });

  // Ruling 1166: a refusal the provider answered costs nothing; a call it may have billed keeps
  // its estimate.
  it.each([
    ['a refusal the provider answered', new AiCallFailure(true, new Error('401')), 0],
    ['a timeout or a lost connection', new AiCallFailure(false, new Error('timeout')), ESTIMATE],
    ['an error that is not the SDK’s', new Error('parse'), ESTIMATE],
  ])('marks the row failed on %s, and throws the error on', async (_case, thrown, cost) => {
    const { db, run } = meterOn([ROW]);
    generate.mockRejectedValue(thrown);

    expect(await outcome(run())).toBe(thrown);

    const [, failed] = writesTo(db, 'ai_usage_log');
    expect(failed?.row).toEqual({ status: 'failed', cost_eur: cost });
    expect(scopedTo(failed, 'id')).toBe('usage-1');
  });

  it('reports a failed write of the failure, and still throws the provider’s error', async () => {
    const { run } = meterOn([ROW, FAULT]);
    const thrown = new AiCallFailure(false, new Error('timeout'));
    generate.mockRejectedValue(thrown);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    expect(await outcome(run())).toBe(thrown);
    expect(captureApiException).toHaveBeenCalledOnce();
  });
});
