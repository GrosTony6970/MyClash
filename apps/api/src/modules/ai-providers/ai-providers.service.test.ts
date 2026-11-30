import { describe, it, expect, vi, beforeEach } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { AIProvidersService } from './ai-providers.service';
import { encryptAiKey } from './ai-key-crypto';
import { prepareCall } from './ai-meter';

// ── Adapter mocks ──────────────────────────────────────────────────────────
const mockGenerate = vi.fn();
vi.mock('./adapters/anthropic.adapter', () => ({
  AnthropicAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('./adapters/openai.adapter', () => ({
  OpenAIAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('./adapters/mistral.adapter', () => ({
  MistralAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('./adapters/google.adapter', () => ({
  GoogleAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));

// ── Supabase mock ──────────────────────────────────────────────────────────
const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock } };

/** Chainable + awaitable query mock resolving to `result`. */
function chain(result: unknown) {
  const c: Record<string, unknown> = {};
  for (const m of [
    'select',
    'eq',
    'in',
    'gte',
    'order',
    'limit',
    // The spend paths page and sum in JS now — PostgREST rejects
    // `cost_eur.sum()` (see `common/pg-aggregate.ts`).
    'range',
    'insert',
    'update',
    'upsert',
    'delete',
  ]) {
    c[m] = vi.fn(() => c);
  }
  c['single'] = vi.fn().mockResolvedValue(result);
  c['maybeSingle'] = vi.fn().mockResolvedValue(result);
  c['then'] = (resolve: (v: unknown) => unknown) => resolve(result);
  return c;
}

const AI_KEY_SECRET = 'a'.repeat(64); // 32-byte hex (64 hex chars)
const SECRET_BUF = Buffer.from(AI_KEY_SECRET, 'hex');

function activeKeyRow(
  rawKey: string,
  opts: { id?: string; provider?: string; model?: string | null; budget?: number | null } = {},
) {
  const { ciphertext, iv } = encryptAiKey(SECRET_BUF, rawKey);
  return {
    id: opts.id ?? 'k1',
    provider: opts.provider ?? 'anthropic',
    model: opts.model ?? null,
    api_key_enc: ciphertext,
    api_key_iv: iv,
    monthly_budget_eur: opts.budget ?? null,
  };
}

describe('AIProvidersService', () => {
  let service: AIProvidersService;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env['AI_KEY_SECRET'] = AI_KEY_SECRET;
    fromMock.mockReturnValue(chain({ data: null, error: null }));
    service = new AIProvidersService(mockSupabase as never);
    service.onModuleInit();
  });

  it('throws if AI_KEY_SECRET is not set', () => {
    delete process.env['AI_KEY_SECRET'];
    const s = new AIProvidersService(mockSupabase as never);
    expect(() => s.onModuleInit()).toThrow('AI_KEY_SECRET env var is required');
  });

  it('throws if AI_KEY_SECRET is wrong length', () => {
    process.env['AI_KEY_SECRET'] = 'tooshort';
    const s = new AIProvidersService(mockSupabase as never);
    expect(() => s.onModuleInit()).toThrow();
  });

  const REQUEST = { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 };
  const OWNER = { eventId: 'event-1', organizationId: 'org-1' };
  /** The organisation's active key, and the pending row's id where a usage row is written. */
  function orgTables(key: ReturnType<typeof activeKeyRow>) {
    fromMock.mockImplementation((table: string) => {
      if (table === 'organization_ai_keys') return chain({ data: key, error: null });
      if (table === 'ai_usage_log') return chain({ data: { id: 'usage-1' }, error: null });
      return chain({ data: null, error: null });
    });
  }

  it('prepare + run resolve the active org key, decrypt it, and call the adapter', async () => {
    const originalKey = 'sk-anthropic-secret-key';
    orgTables(activeKeyRow(originalKey));
    mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1, costEur: 0.001 });

    const prepared = await service.prepare('org-1', REQUEST);
    const result = await service.run(prepared, OWNER, 'nlq');

    expect(result.text).toBe('ok');
    expect(result.keyId).toBe('k1');
    expect(result.provider).toBe('anthropic');
    // decrypted key + provider default model (no stored model)
    expect(mockGenerate).toHaveBeenCalledWith(
      originalKey,
      expect.objectContaining({ model: 'claude-sonnet-5-5', user: 'u' }),
    );
  });

  it('prepare honors the stored model for the "default" sentinel', async () => {
    orgTables(activeKeyRow('sk-key', { model: 'claude-opus-5-5' }));
    mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1, costEur: 0 });

    await service.run(await service.prepare('org-1', REQUEST), OWNER, 'nlq');
    expect(mockGenerate).toHaveBeenCalledWith(
      'sk-key',
      expect.objectContaining({ model: 'claude-opus-5-5' }),
    );
  });

  it('prepare throws when no active org key is configured', async () => {
    fromMock.mockReturnValue(chain({ data: null, error: null }));
    await expect(service.prepare('org-1', REQUEST)).rejects.toThrow(/No AI provider configured/);
  });

  it('prepare blocks when the active key is over its per-key budget', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'organization_ai_keys')
        return chain({ data: activeKeyRow('sk-key', { budget: 5 }), error: null });
      // Rows, not an aggregate: the per-key spend is summed in JS now.
      if (table === 'ai_usage_log') return chain({ data: [{ cost_eur: '10' }], error: null });
      return chain({ data: null, error: null });
    });
    await expect(service.prepare('org-1', REQUEST)).rejects.toMatchObject({ status: 402 });
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  // The whole pending row, once per scope (the mocks ignore columns): the organisation's.
  it('run writes the organisation’s pending row before the call', async () => {
    const insert = vi.fn(() => chain({ data: { id: 'usage-1' }, error: null }));
    fromMock.mockImplementation((table: string) => {
      if (table === 'organization_ai_keys') return chain({ data: activeKeyRow('sk'), error: null });
      if (table === 'ai_usage_log') return { ...chain({ data: null, error: null }), insert };
      return chain({ data: null, error: null });
    });
    mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1, costEur: 0 });

    const prepared = await service.prepare('org-1', REQUEST);
    await service.run(prepared, OWNER, 'nlq');

    expect(insert).toHaveBeenCalledWith({
      event_id: 'event-1',
      organization_id: 'org-1',
      organization_ai_key_id: 'k1',
      feature: 'nlq',
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      status: 'pending',
      cost_eur: prepared.estimateEur,
    });
    expect(insert.mock.invocationCallOrder[0]).toBeLessThan(
      mockGenerate.mock.invocationCallOrder[0]!,
    );
  });

  it('getProviderConfig returns null when no config row and no active key', async () => {
    fromMock.mockReturnValue(chain({ data: null, error: null }));
    expect(await service.getProviderConfig('org-1')).toBeNull();
  });

  it('getProviderConfig returns ceiling + flags + hasKey when configured', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'organization_ai_settings')
        return chain({
          data: {
            monthly_budget_eur: 12,
            ai_features_disabled: false,
            organizer_chat_disabled: true,
            updated_at: '2026-01-01T00:00:00Z',
          },
          error: null,
        });
      if (table === 'organization_ai_keys') return chain({ data: { id: 'k1' }, error: null });
      return chain({ data: null, error: null });
    });
    expect(await service.getProviderConfig('org-1')).toEqual({
      hasKey: true,
      monthlyBudgetEur: 12,
      aiFeaturesDisabled: false,
      organizerChatDisabled: true,
      updatedAt: '2026-01-01T00:00:00Z',
    });
  });

  // The whole pending row, once per scope (the mocks ignore columns): the Fighter's.
  it('generateForFighter runs on the fighter key and writes its pending row first', async () => {
    const insertSpy = vi.fn(() => chain({ data: { id: 'usage-1' }, error: null }));
    fromMock.mockImplementation((table: string) => {
      if (table === 'fighter_ai_keys')
        return chain({ data: activeKeyRow('sk-fighter', { id: 'fk1' }), error: null });
      if (table === 'fighter_ai_usage_log') {
        const c = chain({ data: null, error: null });
        c['insert'] = insertSpy;
        return c;
      }
      return chain({ data: null, error: null });
    });
    mockGenerate.mockResolvedValue({
      text: 'insight',
      inputTokens: 2,
      outputTokens: 3,
      costEur: 0.02,
    });

    const result = await service.generateForFighter(
      'gp-1',
      { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 },
      'fighter_insight',
    );

    expect(result.text).toBe('insight');
    expect(result.keyId).toBe('fk1');
    expect(insertSpy).toHaveBeenCalledWith({
      global_person_id: 'gp-1',
      fighter_ai_key_id: 'fk1',
      feature: 'fighter_insight',
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      status: 'pending',
      cost_eur: prepareCall(
        { id: 'fk1', provider: 'anthropic', model: null, apiKey: 'x', monthlyBudgetEur: null },
        { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 },
      ).estimateEur,
    });
    expect(insertSpy.mock.invocationCallOrder[0]).toBeLessThan(
      mockGenerate.mock.invocationCallOrder[0]!,
    );
  });

  // Ruling 1161: the AI settings read dropped its error, the two writes threw the database's
  // text, and a Fighter's usage write dropped its error.
  describe('a failed read or write of the AI settings and usage', () => {
    const FAULT = { data: null, error: { message: 'fetch to lea@example.com failed' } };
    const failure = (call: Promise<unknown>) =>
      call.then(
        () => null,
        (e: unknown) => e,
      );
    async function expectFault(call: Promise<unknown>, message: string) {
      const fault = await failure(call);
      expect(fault).toBeInstanceOf(OwnWordsError);
      expect((fault as Error).message).toBe(message);
    }

    beforeEach(() => quietDatabaseLog());

    it('a failed settings read is a fault, never "no ceiling, nothing switched off"', async () => {
      fromMock.mockImplementation((table: string) =>
        table === 'organization_ai_settings' ? chain(FAULT) : chain({ data: null, error: null }),
      );
      await expectFault(
        service.getProviderConfig('org-1'),
        'the read of organization_ai_settings: no code',
      );
    });

    it('a failed ceiling or switch write answers in our words, a refusal the 400', async () => {
      fromMock.mockReturnValue(chain(FAULT));
      await expectFault(
        service.updateBudget('org-1', 20),
        'the write of organization_ai_settings: no code',
      );
      await expectFault(
        service.updateFlags('org-1', { aiFeaturesDisabled: true }),
        'the write of organization_ai_settings: no code',
      );
      fromMock.mockReturnValue(chain({ data: null, error: { message: 'x', code: '23514' } }));
      const refused = await failure(service.updateBudget('org-1', -1));
      expect(refused).toBeInstanceOf(BadRequestException);
      expect((refused as BadRequestException).getResponse()).toMatchObject({
        code: 'database_refused',
      });
    });

    // Ruling 1163: the usage row is what the key's monthly budget sums, so a call whose pending
    // row cannot be written never runs, and the provider never bills it.
    it("a failed write of a Fighter's pending row stops the call before the provider", async () => {
      fromMock.mockImplementation((table: string) => {
        if (table === 'fighter_ai_keys')
          return chain({ data: activeKeyRow('sk-fighter', { id: 'fk1' }), error: null });
        if (table === 'fighter_ai_usage_log') return chain(FAULT);
        return chain({ data: null, error: null });
      });
      await expectFault(
        service.generateForFighter(
          'gp-1',
          { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 },
          'fighter_insight',
        ),
        'the write of fighter_ai_usage_log: no code',
      );
      expect(mockGenerate).not.toHaveBeenCalled();
    });
  });
});
