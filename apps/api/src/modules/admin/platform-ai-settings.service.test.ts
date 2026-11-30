import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PlatformAISettingsService } from './platform-ai-settings.service';
import { encryptAiKey } from '../ai-providers/ai-key-crypto';
import { estimateMaxCostEur, getDefaultModel } from '../ai-providers/model-registry';

// Adapters are constructed in onModuleInit — mock them so generate() never hits
// a real provider.
const mockGenerate = vi.fn();
vi.mock('../ai-providers/adapters/anthropic.adapter', () => ({
  AnthropicAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('../ai-providers/adapters/openai.adapter', () => ({
  OpenAIAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('../ai-providers/adapters/mistral.adapter', () => ({
  MistralAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));
vi.mock('../ai-providers/adapters/google.adapter', () => ({
  GoogleAdapter: vi.fn(function () {
    return { generate: mockGenerate };
  }),
}));

const fromMock = vi.fn();
const mockSupabase = { service: { from: fromMock } };
const mockFlags = { isEnabled: vi.fn().mockResolvedValue(false) };

const AI_KEY_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
const SECRET_BUF = Buffer.from(AI_KEY_SECRET, 'hex');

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

function activeKeyRow(rawKey: string, budget: number | null = null) {
  const { ciphertext, iv } = encryptAiKey(SECRET_BUF, rawKey);
  return {
    id: 'p1',
    provider: 'openai',
    model: null,
    api_key_enc: ciphertext,
    api_key_iv: iv,
    monthly_budget_eur: budget,
  };
}

function makeService() {
  const service = new PlatformAISettingsService(mockSupabase as never, mockFlags as never);
  service.onModuleInit();
  return service;
}

describe('PlatformAISettingsService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFlags.isEnabled.mockResolvedValue(false);
    process.env['AI_KEY_SECRET'] = AI_KEY_SECRET;
  });

  it('getConfig returns the global ceiling', async () => {
    fromMock.mockReturnValue(
      chain({ data: { monthly_budget_eur: 10, updated_at: '2026-05-11T00:00:00Z' }, error: null }),
    );
    await expect(makeService().getConfig()).resolves.toEqual({
      monthlyBudgetEur: 10,
      updatedAt: '2026-05-11T00:00:00Z',
    });
  });

  it('updateBudget upserts the config row', async () => {
    const upsert = vi.fn(() => chain({ data: null, error: null }));
    fromMock.mockReturnValue({ upsert });
    await makeService().updateBudget(25);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ setting_key: 'super_admin', monthly_budget_eur: 25 }),
      { onConflict: 'setting_key' },
    );
  });

  it('getActiveKeyInfo returns the active key id + provider', async () => {
    fromMock.mockReturnValue(chain({ data: { id: 'p1', provider: 'anthropic' }, error: null }));
    await expect(makeService().getActiveKeyInfo()).resolves.toEqual({
      id: 'p1',
      provider: 'anthropic',
    });
  });

  // The whole pending row, once per scope (the mocks ignore columns): the platform's, with the
  // `model` 0292 added, and an actor that is not a UUID stored as no actor.
  it('generate writes the platform key’s pending row first and returns its keyId', async () => {
    const insert = vi.fn(() => chain({ data: { id: 'usage-1' }, error: null }));
    fromMock.mockImplementation((table: string) => {
      if (table === 'platform_ai_keys')
        return chain({ data: activeKeyRow('sk-super-admin'), error: null });
      if (table === 'platform_ai_usage_log')
        return { ...chain({ data: null, error: null }), insert };
      return chain({ data: null, error: null });
    });
    mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1, costEur: 0.01 });
    const request = { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 };

    const result = await makeService().generate(request, {
      actorUserId: 'unknown',
      feature: 'super_admin_data_quality',
    });
    expect(result.text).toBe('ok');
    expect(result.keyId).toBe('p1');
    expect(mockGenerate).toHaveBeenCalledWith(
      'sk-super-admin',
      expect.objectContaining({ user: 'u' }),
    );
    expect(insert).toHaveBeenCalledWith({
      actor_user_id: null,
      platform_ai_key_id: 'p1',
      feature: 'super_admin_data_quality',
      provider: 'openai',
      model: 'gpt-6.1-sol',
      status: 'pending',
      cost_eur: estimateMaxCostEur(getDefaultModel('openai'), { ...request, model: 'gpt-6.1-sol' }),
    });
    expect(insert.mock.invocationCallOrder[0]).toBeLessThan(
      mockGenerate.mock.invocationCallOrder[0]!,
    );
  });

  it('generate blocks when the active key is over its per-key budget', async () => {
    fromMock.mockImplementation((table: string) => {
      if (table === 'platform_ai_keys')
        return chain({ data: activeKeyRow('sk-super-admin', 5), error: null });
      // Rows, not an aggregate: the per-key spend is summed in JS now.
      if (table === 'platform_ai_usage_log')
        return chain({ data: [{ cost_eur: '9' }], error: null });
      return chain({ data: null, error: null });
    });
    await expect(
      makeService().generate(
        { system: 's', user: 'u', model: 'default', maxTokens: 1, temperature: 0 },
        { actorUserId: null, feature: 'super_admin_data_quality' },
      ),
    ).rejects.toMatchObject({ status: 402 });
    expect(mockGenerate).not.toHaveBeenCalled();
  });
});
