import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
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
 * month and the owner filters apply. €1.00 of each spend is a call still under way, whose pending row
 * holds its estimate (ruling 1163): a sum that leaves it out spends it twice.
 */
function worldOf(limit: 'platform' | 'organization' | 'event', spent: number, platformKey = 1) {
  const now = new Date().toISOString();
  const split = (total: number, columns: Record<string, string>) =>
    [
      ['done', total - 1],
      ['pending', 1],
    ].map(([status, cost]) => ({ ...columns, status, cost_eur: String(cost) }));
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
      rows: split(spent, { organization_id: 'org-1', event_id: 'event-1', called_at: now }),
    },
    platform_ai_usage_log: { rows: split(platformKey, { created_at: now }) },
  });
  return { db, service: new AIUsageService(providers as never, db as never, flags as never) };
}
const serviceIn = (...world: Parameters<typeof worldOf>) => worldOf(...world).service;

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
      // The platform budget counts the platform key too: €1.00 of it here.
      const onKeys = limit === 'platform' ? spent - 1 : spent;
      const result = await outcome(serviceIn(limit, onKeys));
      if (runs) expect(result).toBe('ran');
      else expect(result).toBeInstanceOf(refusal);
      expect(run).toHaveBeenCalledTimes(runs ? 1 : 0);
    });

    // A projection with no cost sums to nothing, and every budget allows.
    it('sums the cost column of every row it counts', async () => {
      const { db, service } = worldOf(limit, 4.98);
      await outcome(service);
      const asked = [
        ...selectsFor(db.from, 'ai_usage_log'),
        ...selectsFor(db.from, 'platform_ai_usage_log'),
      ];
      expect(asked).toEqual(limit === 'platform' ? ['cost_eur', 'cost_eur'] : ['cost_eur']);
    });

    // The limit in true words, with no amount and no id.
    it('refuses with its own sentence', async () => {
      expect(((await outcome(serviceIn(limit, 4.98))) as Error).message).toBe(sentence);
    });
  });

  // Ruling 1167: the platform key's own spend counts toward the platform budget.
  it('counts the platform key’s spend in the platform budget', async () => {
    expect(await outcome(serviceIn('platform', 3.9, 1.08))).toBeInstanceOf(BudgetExceededException);
  });

  it('sums both usage tables in one platform month spend', async () => {
    expect(await serviceIn('platform', 1.25, 1.5).platformMonthlySpend()).toBeCloseTo(2.75, 12);
  });

  // A switch or a limit that cannot be read refuses the call before it is paid (ruling 1162): an
  // organisation that switched AI off is never read as "on", a cap never as "none".
  it.each([
    ['the organisation’s settings', 'organization_ai_settings'],
    ['the Event’s cap', 'events'],
  ])('refuses the call when %s cannot be read', async (_case, table) => {
    quietFailedCalls();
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
    quietFailedCalls();
    const db = mockSupabase({
      events: { data: null, error: { message: 'relation down' } },
      ai_usage_log: { rows: [] },
    });
    const service = new AIUsageService(providers as never, db as never, flags as never);
    await expect(service.getUsageSummary('event-1')).rejects.toThrow('the read of events: no code');
  });

  it('fails the usage report rather than show buckets with no names', async () => {
    quietFailedCalls();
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
    quietFailedCalls();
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
