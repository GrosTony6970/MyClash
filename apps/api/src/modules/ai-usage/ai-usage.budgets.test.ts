import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { AIUsageService } from './ai-usage.service';
import { BudgetExceededException } from './budget-exceeded.exception';
import { SpendCapExceededException } from './spend-cap.exception';

// Ruling 1165, with Marc's numbers: a €5.00 limit, a call estimated at €0.05 (`PREPARED`).
// Spent 4.98: 5.03 would go over it, refused. Spent 4.90: allowed. Spent 4.95: exactly 5.00,
// allowed (4.95 + 0.05 is 5 exactly in IEEE double).
const BOUNDARY = [
  ['refuses a call that would go over it (4.98 + 0.05)', 4.98, false],
  ['allows a call that stays under it (4.90 + 0.05)', 4.9, true],
  ['allows a call that lands exactly on it (4.95 + 0.05)', 4.95, true],
] as const;

const PREPARED = { estimateEur: 0.05 };
const request = { system: 's', user: 'u', model: 'm', maxTokens: 100, temperature: 0 };
const answer = { text: 'ok', inputTokens: 10, outputTokens: 5, costEur: 0.001 };

const run = vi.fn();
const providers = { prepare: vi.fn(async () => PREPARED), run };
const flags = { isEnabled: vi.fn(async () => false) };

/**
 * One €5.00 limit, `spent` this month on the organisations' keys (the Event's and the
 * organisation's own), and `platformKey` on the platform key. Simulated usage tables, so the
 * month and the owner filters apply.
 */
function serviceIn(
  limit: 'platform' | 'organization' | 'event',
  spent: number,
  platformKey = 0,
): AIUsageService {
  const now = new Date().toISOString();
  const db = mockSupabase({
    platform_ai_settings: {
      data: { monthly_budget_eur: limit === 'platform' ? 5 : null },
      error: null,
    },
    organization_ai_settings: {
      data: { monthly_budget_eur: limit === 'organization' ? 5 : null },
      error: null,
    },
    events: { data: { ai_spend_cap_eur: limit === 'event' ? 5 : null }, error: null },
    ai_usage_log: {
      rows: [
        {
          organization_id: 'org-1',
          event_id: 'event-1',
          called_at: now,
          cost_eur: String(spent),
          status: 'done',
        },
      ],
    },
    platform_ai_usage_log: {
      rows: [{ created_at: now, cost_eur: String(platformKey), status: 'done' }],
    },
  });
  return new AIUsageService(providers as never, db as never, flags as never);
}

const outcome = (service: AIUsageService) =>
  service.generateWithCap('org-1', 'event-1', 'nlq', request).then(
    () => 'ran',
    (e: unknown) => e,
  );

beforeEach(() => {
  vi.clearAllMocks();
  run.mockResolvedValue(answer);
});

describe('AIUsageService budgets count this call (ruling 1165)', () => {
  describe.each([
    [
      'the platform budget',
      'platform',
      BudgetExceededException,
      "This call would go over the platform's AI budget.",
    ],
    [
      'the organisation budget',
      'organization',
      BudgetExceededException,
      "This call would go over the organisation's AI budget.",
    ],
    [
      'the Event cap',
      'event',
      SpendCapExceededException,
      "This call would go over this Event's AI cap.",
    ],
  ] as const)('%s', (_name, limit, refusal, sentence) => {
    it.each(BOUNDARY)('%s', async (_case, spent, runs) => {
      const result = await outcome(serviceIn(limit, spent));
      if (runs) expect(result).toBe('ran');
      else expect(result).toBeInstanceOf(refusal);
      expect(run).toHaveBeenCalledTimes(runs ? 1 : 0);
    });

    // The limit in true words, with no amount and no id.
    it('refuses with its own sentence', async () => {
      expect(((await outcome(serviceIn(limit, 4.98))) as Error).message).toBe(sentence);
    });
  });

  // Ruling 1167: the platform key's own spend counts toward the platform budget.
  it('counts the platform key’s spend in the platform budget', async () => {
    expect(await outcome(serviceIn('platform', 4.9, 0.08))).toBeInstanceOf(BudgetExceededException);
  });

  it('sums both usage tables in one platform month spend', async () => {
    expect(await serviceIn('platform', 1.25, 0.5).platformMonthlySpend()).toBeCloseTo(1.75, 12);
  });

  // A switch or a limit that cannot be read refuses the call before it is paid (ruling 1162): an
  // organisation that switched AI off is never read as "on", a cap never as "none".
  it.each([
    ['the organisation’s settings', 'organization_ai_settings'],
    ['the Event’s cap', 'events'],
  ])('refuses the call when %s cannot be read', async (_case, table) => {
    quietDatabaseLog();
    const db = mockSupabase({
      organization_ai_settings: { data: null, error: null },
      platform_ai_settings: { data: null, error: null },
      events: { data: null, error: null },
      [table]: { data: null, error: { message: 'relation down' } },
    });
    const failure = await outcome(
      new AIUsageService(providers as never, db as never, flags as never),
    );
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(`the read of ${table}: no code`);
    expect(run).not.toHaveBeenCalled();
  });

  it('answers a fault, not "no cap", when the Event meter cannot read the cap', async () => {
    quietDatabaseLog();
    const db = mockSupabase({
      events: { data: null, error: { message: 'relation down' } },
      ai_usage_log: { rows: [] },
    });
    const service = new AIUsageService(providers as never, db as never, flags as never);
    await expect(service.getUsageSummary('event-1')).rejects.toThrow('the read of events: no code');
  });

  it('fails the usage report rather than show buckets with no names', async () => {
    quietDatabaseLog();
    const db = mockSupabase({
      ai_usage_log: {
        rows: [{ organization_id: 'org-1', event_id: 'e1', cost_eur: 1, status: 'done' }],
      },
      events: { data: null, error: { message: 'relation down' } },
    });
    const service = new AIUsageService(providers as never, db as never, flags as never);
    await expect(service.getOrgUsageRollup('org-1')).rejects.toThrow('the read of events: no code');
  });

  // A budget that cannot be read is not "no budget": the call is refused before it is paid.
  it('refuses the call when the platform budget cannot be read', async () => {
    quietDatabaseLog();
    const db = mockSupabase({
      organization_ai_settings: { data: null, error: null },
      platform_ai_settings: { data: null, error: { message: 'relation down' } },
    });
    const service = new AIUsageService(providers as never, db as never, flags as never);
    const failure = await outcome(service);
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the read of platform_ai_settings: no code');
    expect(run).not.toHaveBeenCalled();
  });
});
