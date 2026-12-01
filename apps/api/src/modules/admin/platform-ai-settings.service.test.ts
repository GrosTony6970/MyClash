import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { PlatformAISettingsService } from './platform-ai-settings.service';
import { encryptAiKey } from '../ai-providers/ai-key-crypto';
import { estimateMaxCostEur, getDefaultModel } from '../ai-providers/model-registry';
import { AIUsageService } from '../ai-usage/ai-usage.service';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type * as Registry from '../ai-providers/model-registry';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

// Every call is estimated at €0.05: Marc's numbers for the budget boundary (ruling 1165).
vi.mock('../ai-providers/model-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof Registry>()),
  estimateMaxCostEur: () => 0.05,
}));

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

const FAULT = { data: null, error: { message: 'connection to db.internal refused' } };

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

// The real budget owner over the same tables: the platform budget's check and its screen number.
function makeService() {
  const usage = new AIUsageService({} as never, mockSupabase as never, mockFlags as never);
  const service = new PlatformAISettingsService(mockSupabase as never, mockFlags as never, usage);
  service.onModuleInit();
  return service;
}

/** A usage table: its spend rows on a read, the pending row's id on the meter's insert. */
function usageTable(spent: string) {
  const usage = chain({ data: [{ cost_eur: spent }], error: null });
  usage['single'] = vi.fn().mockResolvedValue({ data: { id: 'usage-1' }, error: null });
  return usage;
}

/** One €5.00 limit (the platform key's own, or the platform's), and the spend on each table. */
function platformWorld(
  limit: 'key' | 'platform',
  spent: { organizations: string; platformKey: string },
) {
  fromMock.mockImplementation((table: string) => {
    if (table === 'platform_ai_keys')
      return chain({ data: activeKeyRow('sk', limit === 'key' ? 5 : null), error: null });
    if (table === 'platform_ai_settings')
      return chain({ data: { monthly_budget_eur: limit === 'platform' ? 5 : null }, error: null });
    if (table === 'ai_usage_log') return usageTable(spent.organizations);
    if (table === 'platform_ai_usage_log') return usageTable(spent.platformKey);
    return chain({ data: null, error: null });
  });
}

const RANKING = { system: 's', user: 'u', model: 'default', maxTokens: 10, temperature: 0 };
const META = { actorUserId: null, feature: 'super_admin_data_quality' };
const ranAt = (service: PlatformAISettingsService) =>
  service.generate(RANKING, META).then(
    () => 'ran',
    (e: { status?: number; message?: string }) => [e.status, e.message],
  );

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
      spentMtdEur: 0,
      updatedAt: '2026-05-11T00:00:00Z',
    });
  });

  // Ruling 1167: the screens read the number the check reads, the platform key's spend included.
  it('getConfig answers the platform month spend: the organisations’ keys + the platform key', async () => {
    platformWorld('platform', { organizations: '1.25', platformKey: '0.50' });
    await expect(makeService().getConfig()).resolves.toMatchObject({ spentMtdEur: 1.75 });
  });

  // Ruling 1165, with Marc's numbers: a €5.00 limit, a call estimated at €0.05. The platform
  // key's own budget, then the platform budget, which stops the platform key too (ruling 1171).
  describe.each([
    ['the platform key’s own budget', 'key', "This call would go over your key's AI budget."],
    ['the platform budget', 'platform', "This call would go over the platform's AI budget."],
  ] as const)('%s counts this call', (_name, limit, sentence) => {
    it.each([
      ['refuses a call that would go over it (4.98 + 0.05)', '4.98', false],
      ['allows a call that stays under it (4.90 + 0.05)', '4.90', true],
      ['allows a call that lands exactly on it (4.95 + 0.05)', '4.95', true],
    ])('%s', async (_case, spent, runs) => {
      platformWorld(limit, { organizations: '0', platformKey: spent });
      mockGenerate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1, costEur: 0 });

      expect(await ranAt(makeService())).toEqual(runs ? 'ran' : [402, sentence]);
      expect(mockGenerate).toHaveBeenCalledTimes(runs ? 1 : 0);
    });
  });

  // Ruling 1167 on the platform key's own path: the organisations' spend counts toward it too.
  it('stops the platform key when the organisations’ spend fills the platform budget', async () => {
    platformWorld('platform', { organizations: '4.98', platformKey: '0' });
    expect(await ranAt(makeService())).toEqual([
      402,
      "This call would go over the platform's AI budget.",
    ]);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  // A fault is never "no key", "no ceiling" or a save with the database's own words (ruling 1162).
  describe('a failed read or write of the platform AI settings', () => {
    beforeEach(() => quietFailedCalls());

    it('the active key read answers a fault, not "no key"', async () => {
      fromMock.mockReturnValue(chain(FAULT));
      await expect(makeService().getActiveKeyInfo()).rejects.toThrow(
        new OwnWordsError('the read of platform_ai_keys: no code'),
      );
    });

    it('the ceiling read answers a fault, not "no ceiling"', async () => {
      fromMock.mockReturnValue(chain(FAULT));
      await expect(makeService().getConfig()).rejects.toThrow(
        new OwnWordsError('the read of platform_ai_settings: no code'),
      );
    });

    it('the ceiling write answers in our words, a refusal as the 400', async () => {
      fromMock.mockReturnValue({ upsert: () => chain(FAULT) });
      await expect(makeService().updateBudget(5)).rejects.toThrow(
        new OwnWordsError('the write of platform_ai_settings: no code'),
      );
      fromMock.mockReturnValue({
        upsert: () => chain({ data: null, error: { message: 'x', code: '23514' } }),
      });
      await expect(makeService().updateBudget(-1)).rejects.toMatchObject({
        response: { code: 'database_refused' },
      });
    });
  });

  describe('saveBudget', () => {
    const SAVED = { data: { monthly_budget_eur: 25, updated_at: '2026-11-01' }, error: null };
    const spend = (result: unknown) => ({
      platform_ai_settings: () => chain(SAVED),
      ai_usage_log: () => chain(result),
      platform_ai_usage_log: () => chain({ data: [{ cost_eur: 2 }], error: null }),
    });
    const over = (tables: Record<string, () => unknown>) =>
      fromMock.mockImplementation((table: string) => tables[table]!());

    beforeEach(() => vi.mocked(captureApiException).mockClear());

    it('answers the settings as saved', async () => {
      over(spend({ data: [{ cost_eur: 3 }], error: null }));
      await expect(makeService().saveBudget(25)).resolves.toEqual({
        monthlyBudgetEur: 25,
        spentMtdEur: 5,
        updatedAt: '2026-11-01',
      });
      expect(captureApiException).not.toHaveBeenCalled();
    });

    it('a spend that cannot be read after the save is reported: the save is answered', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      over(spend(FAULT));
      await expect(makeService().saveBudget(25)).resolves.toEqual({
        monthlyBudgetEur: 25,
        spentMtdEur: null,
        updatedAt: null,
      });
      expect(captureApiException).toHaveBeenCalledTimes(1);
      expect(captureApiException).toHaveBeenCalledWith(expect.any(Error), {
        door: 'admin/ai-settings/budget',
      });
    });

    it('a ceiling that is not saved is a fault, and nothing is read after it', async () => {
      vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      fromMock.mockClear();
      over({ platform_ai_settings: () => chain(FAULT) });
      await expect(makeService().saveBudget(25)).rejects.toThrow(
        new OwnWordsError('the write of platform_ai_settings: no code'),
      );
      expect(fromMock).toHaveBeenCalledTimes(1);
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
